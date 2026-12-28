// Host updates: which hosts are behind on OS and package updates, which known vulnerabilities affect
// what they run, and updates run from BmhDrives (by hand, on a schedule, or many hosts in turn).
//
// Agents check with the system's own tools and send what they found (POST /api/agent/updates). CVEs come
// from the package manager where it knows them (dnf, Windows Update), and from OSV (osv.dev) for the
// packages installed on Debian, Ubuntu and Alpine. CISA's list of known exploited vulnerabilities marks
// the ones attackers use. An update runs only on a host allowed twice: on the machine itself (the agent's
// BMHDRIVES_UPDATES=allow) and here (the host's update settings). The server sends only which updates
// (security or all) and whether to reboot: the agent runs a fixed command for its package manager.
import { db, newId, parseJson, prefs } from './db.js';
import { HttpError } from './http.js';
import { queueCommand, hostKind } from './hosts.js';
import { nextRun } from './schedules.js';
import { emit, bus } from './events.js';
import { logger } from './log.js';
import { cleanChecks, hostPosture, fleetPosture, recordDay, history, shortRestart } from './posture.js';
import { audit } from './auth.js';
import { config } from './config.js';
import * as local from './local-updates.js';

const log = logger('updates');
const OSV_URL = () => (process.env.OSV_URL || 'https://api.osv.dev').replace(/\/+$/, '');
const KEV_URL = () => process.env.KEV_URL || 'https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json';
const MAX_LOG = 512 * 1024; // kept per run: the end of the output
const ACTIVE = ['waiting', 'queued', 'running'];
// How long a run may go without word from its host before it ends (an hour; the tests make it shorter).
const QUIET_MS = () => Number(process.env.UPDATE_QUIET_MS) || 60 * 60000;
const QUIET_MESSAGE = 'No word from the host for an hour. Check the host, then look at its package manager’s log.';
const SEVERITIES = ['critical', 'high', 'medium', 'low'];
const clip = (v, n) => (v == null ? null : String(v).slice(0, n));

// ---- CVSS v3 base score, from the vector (OSV gives the vector, not the score) -----------------------
const CVSS = {
  AV: { N: 0.85, A: 0.62, L: 0.55, P: 0.2 }, AC: { L: 0.77, H: 0.44 }, UI: { N: 0.85, R: 0.62 },
  C: { H: 0.56, L: 0.22, N: 0 }, I: { H: 0.56, L: 0.22, N: 0 }, A: { H: 0.56, L: 0.22, N: 0 },
};
const roundUp = (x) => { const i = Math.round(x * 100000); return i % 10000 === 0 ? i / 100000 : (Math.floor(i / 10000) + 1) / 10; };
export function cvss3(vector) {
  const m = Object.fromEntries(String(vector || '').split('/').slice(1).map((p) => p.split(':')));
  if (!/^CVSS:3\.[01]\//.test(String(vector)) || !m.AV || !m.AC || !m.PR || !m.UI || !m.S || !m.C || !m.I || !m.A) return null;
  const changed = m.S === 'C';
  const pr = { N: 0.85, L: changed ? 0.68 : 0.62, H: changed ? 0.5 : 0.27 }[m.PR];
  const iss = 1 - (1 - CVSS.C[m.C]) * (1 - CVSS.I[m.I]) * (1 - CVSS.A[m.A]);
  const impact = changed ? 7.52 * (iss - 0.029) - 3.25 * (iss - 0.02) ** 15 : 6.42 * iss;
  const expl = 8.22 * CVSS.AV[m.AV] * CVSS.AC[m.AC] * pr * CVSS.UI[m.UI];
  if ([pr, CVSS.AV[m.AV], CVSS.AC[m.AC], CVSS.UI[m.UI]].some((x) => x == null)) return null;
  if (impact <= 0) return 0;
  return roundUp(Math.min(changed ? 1.08 * (impact + expl) : impact + expl, 10));
}
export const rating = (score) => (score == null ? null : score >= 9 ? 'critical' : score >= 7 ? 'high' : score >= 4 ? 'medium' : score > 0 ? 'low' : null);
// Words distributions use for severity, as ours.
const WORD = { critical: 'critical', important: 'high', high: 'high', moderate: 'medium', medium: 'medium', low: 'low', negligible: 'low', unimportant: 'low' };
export const severityWord = (w) => WORD[String(w || '').toLowerCase()] || null;

// OSV's record of one vulnerability, cut to what BmhDrives shows.
export function summarizeVuln(v) {
  let score = null; let severity = null;
  for (const s of v.severity || []) {
    if (/^CVSS_V3/.test(s.type)) { const x = cvss3(s.score); if (x != null && (score == null || x > score)) score = x; }
  }
  severity = rating(score);
  if (!severity) {
    const words = [...(v.severity || []).filter((s) => !/^CVSS/.test(s.type)).map((s) => s.score), v.database_specific?.severity,
      ...(v.affected || []).flatMap((a) => [a.ecosystem_specific?.severity, a.ecosystem_specific?.urgency, a.database_specific?.severity, a.database_specific?.urgency])];
    severity = words.map(severityWord).filter(Boolean).sort((a, b) => SEVERITIES.indexOf(a) - SEVERITIES.indexOf(b))[0] || null;
  }
  const affected = (v.affected || []).map((a) => {
    const fixed = (a.ranges || []).flatMap((r) => (r.events || []).filter((e) => e.fixed).map((e) => e.fixed));
    // Debian's own rating for that release: "unimportant" means its packages aren't affected in practice.
    const urgency = String(a.ecosystem_specific?.urgency || '').toLowerCase().slice(0, 30) || null;
    return { name: a.package?.name || null, ecosystem: a.package?.ecosystem || null, fixed: fixed.length ? fixed[fixed.length - 1] : null, urgency };
  });
  const aliases = [...new Set([v.id, ...(v.aliases || []), ...(v.upstream || [])])].filter((x) => /^CVE-\d{4}-\d+$/.test(x));
  const text = String(v.summary || v.details?.split('\n')[0] || '');
  // Cut at a word, with … so it doesn't read as the whole description.
  const summary = text.length > 300 ? `${text.slice(0, 299).replace(/\s+\S*$/, '')}…` : text;
  return { v: 2, id: v.id, modified: v.modified || null, summary, severity, score, aliases, affected, published: v.published || null };
}

// The entry of a vulnerability for this host's own release: Debian:13, not Debian:12. OSV lists one entry
// per release, each with its own fix, and a fix for another release says nothing about this one (an older
// bookworm version listed as the fix for a trixie host). With no entry for the release itself, only an
// entry for the whole ecosystem (no release named) counts.
export function affectedFor(d, name, ecosystem) {
  const list = (d?.affected || []).filter((a) => !a.name || a.name === name);
  const eco = String(ecosystem || '');
  return list.find((a) => a.ecosystem === eco) || list.find((a) => a.ecosystem === eco.split(':')[0]) || null;
}

// ---- known exploited vulnerabilities (CISA), fetched once a day -----------------------------------------
let kev = { set: new Set(), at: 0 };
async function loadKev() {
  const saved = await db.get("SELECT value FROM settings WHERE key = 'kev'");
  if (saved && !kev.at) { const s = parseJson(saved.value, null); if (s?.ids) kev = { set: new Set(s.ids), at: s.at || 0 }; }
  const p = await prefs();
  if (!p.kevLookups || Date.now() - kev.at < 24 * 3600000) return kev;
  try {
    const r = await fetch(KEV_URL(), { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`${r.status}`);
    const d = await r.json();
    const ids = (d.vulnerabilities || []).map((x) => x.cveID).filter((x) => /^CVE-\d{4}-\d+$/.test(x));
    if (ids.length) {
      kev = { set: new Set(ids), at: Date.now() };
      await db.run("INSERT INTO settings(key, value) VALUES('kev', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", [JSON.stringify({ ids, at: kev.at })]);
    }
  } catch (e) { log.warn(`CISA’s known exploited list couldn’t be fetched: ${e.message}`); kev.at = Date.now() - 23 * 3600000; /* again in an hour */ }
  return kev;
}

// ---- OSV lookups ---------------------------------------------------------------------------------------
// Which vulnerabilities OSV lists for each (ecosystem, package, version): cached a day, so a fleet of
// similar hosts asks once. Only package names and versions are sent, never host names.
async function osvIds(ecosystem, pkgs) {
  const out = new Map();
  const ask = [];
  const now = Date.now();
  for (const p of pkgs) {
    const key = `${ecosystem}|${p.name}|${p.version}`;
    const c = await db.get('SELECT ids, ts FROM vuln_cache WHERE key = ?', [key]);
    if (c && now - c.ts < 24 * 3600000) out.set(key, parseJson(c.ids, []));
    else ask.push({ key, p });
  }
  // At most 5,000 new lookups a scan, so one host can't make this server flood osv.dev (the rest come next time).
  ask.splice(5000);
  for (let i = 0; i < ask.length; i += 1000) {
    const part = ask.slice(i, i + 1000);
    const r = await fetch(`${OSV_URL()}/v1/querybatch`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ queries: part.map(({ p }) => ({ package: { name: p.name, ecosystem }, version: p.version })) }),
    });
    if (!r.ok) throw new Error(`osv.dev answered ${r.status}`);
    const d = await r.json();
    await db.tx(async (t) => {
      for (const [j, { key }] of part.entries()) {
        const ids = (d.results?.[j]?.vulns || []).map((v) => ({ id: String(v.id).slice(0, 80), modified: v.modified || null })).slice(0, 500);
        out.set(key, ids);
        await t.run('INSERT INTO vuln_cache(key, ids, ts) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET ids = excluded.ids, ts = excluded.ts', [key, JSON.stringify(ids), now]);
      }
    });
  }
  return out;
}

// The details of each vulnerability, fetched once (again when OSV says it changed).
async function osvDetails(list) {
  const out = new Map();
  const need = [];
  for (const { id, modified } of list) {
    const row = await db.get('SELECT data, modified FROM vulns WHERE id = ?', [id]);
    const data = row ? parseJson(row.data, null) : null;
    // A summary from before 1.0.11 lacks Debian's rating: it's used until it's fetched again (2,000 a scan).
    if (data) out.set(id, data);
    if (!(data?.v >= 2 && (!modified || row.modified === modified))) need.push(id);
  }
  // At most 2,000 a scan (the rest come next time), eight at a time.
  const todo = need.slice(0, 2000);
  for (let i = 0; i < todo.length; i += 8) {
    await Promise.all(todo.slice(i, i + 8).map(async (id) => {
      try {
        const r = await fetch(`${OSV_URL()}/v1/vulns/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(30000) });
        if (!r.ok) return;
        const s = summarizeVuln(await r.json());
        out.set(id, s);
        await db.run('INSERT INTO vulns(id, modified, data, ts) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET modified = excluded.modified, data = excluded.data, ts = excluded.ts', [id, s.modified, JSON.stringify(s), Date.now()]);
      } catch { /* next scan */ }
    }));
  }
  return out;
}

// ---- what an agent sends ---------------------------------------------------------------------------------
const cleanPending = (list) => (Array.isArray(list) ? list : []).slice(0, 2000).map((p) => ({
  name: clip(p.name, 200) || '?', from: clip(p.from, 80), to: clip(p.to, 80), repo: clip(p.repo, 120), security: Boolean(p.security),
  severity: severityWord(p.severity), kb: Array.isArray(p.kb) ? p.kb.slice(0, 5).map((k) => clip(k, 20)) : undefined,
  cves: Array.isArray(p.cves) ? p.cves.filter((c) => /^CVE-\d{4}-\d+$/.test(c)).slice(0, 200) : undefined, restart: p.restart ? true : undefined,
}));

export function cleanCheck(b) {
  const pending = cleanPending(b.pending);
  return {
    manager: clip(b.manager, 20), supported: Boolean(b.supported), installs: Boolean(b.installs), reason: clip(b.reason, 40),
    modes: (Array.isArray(b.modes) ? b.modes : []).filter((m) => ['security', 'all'].includes(m)), allowed: Boolean(b.allowed),
    allowed_modes: Array.isArray(b.allowed_modes) ? b.allowed_modes.filter((m) => ['security', 'all'].includes(m)) : null, reboots: b.reboots !== false,
    pending, security: pending.filter((p) => p.security).length,
    reboot: { required: Boolean(b.reboot?.required), reason: clip(b.reboot?.reason, 200),
      // Restarted, but on an older kernel than the newest installed: it isn't the one the machine boots.
      boots_older: b.reboot?.boots_older && typeof b.reboot.boots_older === 'object' ? { running: clip(b.reboot.boots_older.running, 60), newest: clip(b.reboot.boots_older.newest, 60), pinned: clip(b.reboot.boots_older.pinned, 60) || null, reason: b.reboot.boots_older.reason === 'pinned' ? 'pinned' : 'default' } : undefined },
    os: b.os && typeof b.os === 'object' ? { id: clip(b.os.id, 40), version: clip(b.os.version, 40), codename: clip(b.os.codename, 40), name: clip(b.os.name, 120) } : null,
    ecosystem: /^(Debian:\d+|Ubuntu:\d+\.\d+(:LTS)?|Alpine:v\d+\.\d+)$/.test(String(b.ecosystem || '')) ? b.ecosystem : null,
    virt: b.virt && typeof b.virt === 'object' ? { kind: ['vm', 'container'].includes(b.virt.kind) ? b.virt.kind : null, type: clip(b.virt.type, 30) } : null,
    guests: Number.isFinite(Number(b.guests)) ? Number(b.guests) : null, proxmox: Boolean(b.proxmox) || undefined,
    advisories: (Array.isArray(b.advisories) ? b.advisories : []).slice(0, 5000).map((a) => ({ id: clip(a.id, 80), severity: severityWord(a.severity), package: clip(a.package, 200), security: Boolean(a.security), cve: /^CVE-\d{4}-\d+$/.test(a.cve) ? a.cve : null })),
    error: clip(b.error, 500), took_ms: Number(b.took_ms) || null,
    checks: cleanChecks(b.checks),
    // The ZFS dataset the system disk is on (rpool/ROOT/pve-1), for Snapshot Before Updating.
    // Not in a container: a Proxmox CT's root is a ZFS dataset too, but only its host can snapshot it.
    snapshot: b.virt?.kind !== 'container' && /^[\w.:/-]{1,200}$/.test(String(b.snapshot || '')) && !String(b.snapshot).startsWith('-') ? String(b.snapshot) : null,
    installed_hash: /^[a-f0-9]{8,64}$/.test(String(b.installed_hash || '')) ? b.installed_hash : null, installed_count: Number(b.installed_count) || null,
  };
}

export async function receiveCheck(host, b) {
  if (!b || typeof b !== 'object') throw new HttpError(400, 'The update check couldn’t be read.');
  const c = cleanCheck(b);
  const old = parseJson(host.updates, null);
  const now = Date.now();
  // How long security updates have waited, for the reminder after a few days.
  c.security_since = c.security ? (old?.security ? old.security_since || now : now) : null;
  c.security_warned = c.security && old?.security ? old.security_warned || null : null;
  await db.run('UPDATE hosts SET updates = ?, updates_at = ? WHERE id = ?', [JSON.stringify(c), now, host.id]);
  let want = false;
  if (Array.isArray(b.installed)) {
    const list = b.installed.slice(0, 20000).map((p) => ({ name: clip(p.name, 200), version: clip(p.version, 120), source: clip(p.source || p.name, 200), source_version: clip(p.source_version || p.version, 120) })).filter((p) => p.name && p.version);
    await db.run('INSERT INTO host_packages(host_id, hash, ecosystem, list, ts) VALUES(?,?,?,?,?) ON CONFLICT(host_id) DO UPDATE SET hash = excluded.hash, ecosystem = excluded.ecosystem, list = excluded.list, ts = excluded.ts',
      [host.id, c.installed_hash, c.ecosystem, JSON.stringify(list), now]);
  } else if (c.installed_hash) {
    const have = await db.get('SELECT hash FROM host_packages WHERE host_id = ?', [host.id]);
    want = have?.hash !== c.installed_hash;
  }
  const fresh = await db.get('SELECT * FROM hosts WHERE id = ?', [host.id]);
  // Updates that weren't waiting at the last check (security ones have their own alert above).
  const before = new Set((old?.pending || []).map((x) => `${x.name}|${x.to}`));
  const fresh_ = old ? c.pending.filter((x) => !x.security && !before.has(`${x.name}|${x.to}`)) : [];
  if (fresh_.length) await emit('updates_available', { level: 'info', host: fresh, title: `${fresh_.length} new update${fresh_.length === 1 ? '' : 's'} on ${host.name}`, message: fresh_.slice(0, 8).map(pkgLine).join('\n') + (fresh_.length > 8 ? `\n…and ${fresh_.length - 8} more` : '') });
  if (c.security && !old?.security) await emit('updates_security', { level: 'warning', host: fresh, title: `${c.security} security update${c.security === 1 ? '' : 's'} waiting on ${host.name}`, message: securityNames(c) });
  if (c.reboot.required && !old?.reboot?.required) await emit('reboot_needed', { level: 'info', host: fresh, title: `${host.name} needs a restart to finish updates`, message: c.reboot.reason || '' });
  bus.emit('changed', { kinds: ['updates'], host: host.id });
  if (!want) scanHost(host.id).catch((e) => log.warn(`vulnerability scan of ${host.name}: ${e.message}`));
  return { check_hours: await agentCheckHours(), want_installed: want };
}
// "openssl 3.0.15"; a Windows update's title already names its KB, so the KB isn't said twice.
const pkgLine = (p) => `${p.name}${p.to && !String(p.name).includes(p.to) ? ` ${p.to}` : ''}`;
const securityNames = (c) => c.pending.filter((p) => p.security).slice(0, 8).map(pkgLine).join('\n') + (c.security > 8 ? `\n…and ${c.security - 8} more` : '');

// ---- vulnerabilities of one host -------------------------------------------------------------------------
const scanning = new Map();
export function scanHost(hostId) {
  if (scanning.has(hostId)) return scanning.get(hostId);
  const p = doScan(hostId).finally(() => scanning.delete(hostId));
  scanning.set(hostId, p);
  return p;
}
async function doScan(hostId) {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [hostId]);
  if (!h) return;
  const u = parseJson(h.updates, null);
  if (!u) return;
  const p = await prefs();
  const k = await loadKev();
  const rows = [];
  // Which source packages have an update waiting: their vulnerabilities are fixed by updating.
  const pkgsRow = await db.get('SELECT * FROM host_packages WHERE host_id = ?', [hostId]);
  const installed = parseJson(pkgsRow?.list, []) || [];
  const srcOf = new Map(installed.map((x) => [x.name, x.source]));
  const pendingNames = new Set(u.pending.map((x) => x.name));
  const pendingSrc = new Set(u.pending.map((x) => srcOf.get(x.name) || x.name));
  let osvError = null; let hidden = 0;
  if (p.osvLookups && pkgsRow && u.ecosystem && installed.length) {
    const unique = new Map();
    for (const x of installed) unique.set(`${x.source}|${x.source_version}`, { name: x.source, version: x.source_version });
    try {
      const ids = await osvIds(u.ecosystem, [...unique.values()]);
      const all = new Map();
      for (const list of ids.values()) for (const v of list) all.set(v.id, v);
      const details = await osvDetails([...all.values()]);
      for (const x of unique.values()) {
        for (const { id } of ids.get(`${u.ecosystem}|${x.name}|${x.version}`) || []) {
          const d = details.get(id);
          const aff = affectedFor(d, x.name, u.ecosystem);
          // Debian rates it unimportant for this release: left out, unless it's on CISA's exploited list.
          if (aff?.urgency === 'unimportant' && !(d?.aliases || []).some((x) => k.set.has(x)) && !k.set.has(id)) { hidden++; continue; }
          rows.push({ vuln_id: id, package: x.name, version: x.version, fixed: aff?.fixed || null, severity: d?.severity || null, score: d?.score ?? null, summary: d?.summary || null, aliases: d?.aliases || [], source: 'osv', fix_pending: pendingSrc.has(x.name) && Boolean(aff?.fixed) });
        }
      }
    } catch (e) { osvError = e.message; log.warn(`OSV lookup for ${h.name}: ${e.message}`); }
  }
  // CVEs the package manager names itself: Windows Update and dnf.
  for (const x of u.pending) {
    for (const cve of x.cves || []) rows.push({ vuln_id: cve, package: x.kb?.[0] ? `${x.kb[0]}` : x.name, version: null, fixed: x.kb?.[0] || x.to, severity: x.severity, score: null, summary: x.name, aliases: [cve], source: 'manager', fix_pending: true });
  }
  for (const a of u.advisories || []) {
    if (!a.cve) continue;
    const pend = u.pending.find((x) => x.name === a.package);
    rows.push({ vuln_id: a.cve, package: a.package || '?', version: pend?.from || null, fixed: pend?.to || null, severity: a.severity, score: null, summary: a.id !== a.cve ? a.id : null, aliases: [a.cve], source: 'manager', fix_pending: Boolean(pend) || pendingNames.has(a.package) });
  }
  const seen = new Map((await db.all('SELECT vuln_id, package, first_seen FROM host_vulns WHERE host_id = ?', [hostId])).map((r) => [`${r.vuln_id}|${r.package}`, r.first_seen]));
  const now = Date.now();
  const fresh = [];
  const uniq = new Map();
  for (const r of rows) {
    const key = `${r.vuln_id}|${r.package}`;
    if (uniq.has(key)) continue;
    r.kev = r.aliases.some((a) => k.set.has(a)) || k.set.has(r.vuln_id);
    r.first_seen = seen.get(key) || now;
    if (!seen.has(key) && (r.kev || r.severity === 'critical')) fresh.push(r);
    uniq.set(key, r);
  }
  await db.tx(async (t) => {
    await t.run('DELETE FROM host_vulns WHERE host_id = ?', [hostId]);
    for (const r of uniq.values()) {
      await t.run('INSERT INTO host_vulns(host_id, vuln_id, package, version, fixed, severity, score, summary, aliases, kev, source, fix_pending, first_seen) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
        [hostId, r.vuln_id, r.package, r.version, r.fixed, r.severity, r.score, r.summary, JSON.stringify(r.aliases), r.kev ? 1 : 0, r.source, r.fix_pending ? 1 : 0, r.first_seen]);
    }
  });
  await db.run('UPDATE hosts SET vulns_at = ?, vulns_error = ?, vulns_hidden = ? WHERE id = ?', [now, osvError, hidden, hostId]);
  // The first scan of a host isn't news: only what turns up afterwards.
  if (fresh.length && seen.size) {
    const kevs = fresh.filter((r) => r.kev);
    await emit('vuln_found', { level: 'negative', host: h, title: `${fresh.length} new ${kevs.length ? 'known exploited' : 'critical'} vulnerabilit${fresh.length === 1 ? 'y' : 'ies'} on ${h.name}`, message: fresh.slice(0, 8).map((r) => `${r.aliases[0] || r.vuln_id} in ${r.package}${r.fixed ? ` (fixed in ${r.fixed})` : ' (no fix yet)'}`).join('\n') });
  }
  bus.emit('changed', { kinds: ['updates'], host: hostId });
}

// ---- where each host stands --------------------------------------------------------------------------------
export async function vulnCounts(hostId) {
  const rows = await db.all('SELECT severity, kev, fixed, fix_pending FROM host_vulns WHERE host_id = ?', [hostId]);
  const c = { total: rows.length, fixable: 0, kev: 0, critical: 0, high: 0, medium: 0, low: 0, unknown: 0, urgent: 0, critical_fix: 0, high_fix: 0, kev_pending: 0, critical_pending: 0, high_pending: 0 };
  for (const r of rows) {
    c[SEVERITIES.includes(r.severity) ? r.severity : 'unknown']++;
    if (r.fixed) c.fixable++;
    if (r.kev) c.kev++;
    if (r.fixed && (r.severity === 'critical' || r.severity === 'high')) c[`${r.severity}_fix`]++;
    // Fixed by an update that's already waiting: installing it clears these.
    if (r.fix_pending) { if (r.kev) c.kev_pending++; if (r.severity === 'critical' || r.severity === 'high') c[`${r.severity}_pending`]++; }
    // Worth acting on now: critical or high with a fix out, or attacked in the wild.
    if (r.kev || (r.fixed && (r.severity === 'critical' || r.severity === 'high'))) c.urgent++;
  }
  return c;
}

export function updatePolicy(h) {
  const p = parseJson(h.update_policy, {}) || {};
  const a = p.auto || {};
  return {
    allow: Boolean(p.allow),
    hidden: Boolean(p.hidden), // left off the Updates page (a host whose updates come from elsewhere)
    auto: { enabled: Boolean(a.enabled), mode: a.mode === 'all' ? 'all' : 'security', reboot: a.reboot === 'if-needed' ? 'if-needed' : 'never', frequency: ['daily', 'weekly', 'monthly'].includes(a.frequency) ? a.frequency : 'weekly', weekday: Number.isInteger(a.weekday) ? a.weekday : 0, monthday: Number.isInteger(a.monthday) ? a.monthday : null, time: /^([01]\d|2[0-3]):[0-5]\d$/.test(a.time || '') ? a.time : '03:00' },
    next_auto: p.next_auto || null, last_auto: p.last_auto || null, last_auto_result: p.last_auto_result || null,
  };
}

export function cleanPolicy(b, old) {
  const auto = b.auto || {};
  if (auto.mode && !['security', 'all'].includes(auto.mode)) throw new HttpError(400, 'Choose security updates or all updates.');
  if (auto.reboot && !['never', 'if-needed'].includes(auto.reboot)) throw new HttpError(400, 'Choose whether to restart.');
  if (auto.frequency && !['daily', 'weekly', 'monthly'].includes(auto.frequency)) throw new HttpError(400, 'Choose daily, weekly or monthly.');
  if (auto.time != null && !/^([01]\d|2[0-3]):[0-5]\d$/.test(auto.time)) throw new HttpError(400, 'Enter a time such as 03:00.');
  if (auto.weekday != null && !(Number.isInteger(auto.weekday) && auto.weekday >= 0 && auto.weekday <= 6)) throw new HttpError(400, 'Choose a day of the week.');
  if (auto.monthday != null && !(Number.isInteger(auto.monthday) && auto.monthday >= 1 && auto.monthday <= 28)) throw new HttpError(400, 'Choose a day of the month from 1 to 28.');
  const next = { allow: 'allow' in b ? Boolean(b.allow) : old.allow, auto: { ...old.auto, ...Object.fromEntries(Object.entries(auto).filter(([k]) => ['enabled', 'mode', 'reboot', 'frequency', 'weekday', 'monthday', 'time'].includes(k))) } };
  next.auto.enabled = Boolean(next.auto.enabled);
  if (next.auto.enabled && !next.allow) throw new HttpError(400, 'Allow updates from BmhDrives on this host first.');
  const sched = { frequency: next.auto.frequency, weekday: next.auto.frequency === 'daily' ? null : next.auto.weekday, monthday: next.auto.frequency === 'monthly' ? next.auto.monthday : null, time: next.auto.time };
  return { ...next, hidden: old.hidden, next_auto: next.auto.enabled ? nextRun(sched) : null, last_auto: old.last_auto, last_auto_result: old.last_auto_result };
}

// Why a host can't run an update from here, or null when it can.
export function cannotUpdate(h, u, mode) {
  const info = parseJson(h.agent_info, null) || {};
  const policy = updatePolicy(h);
  if (h.local) {
    if (!config.localUpdates) return 'BmhDrives can’t update the machine it runs on from inside its container or service. Run the updates-only agent on it: Add Host → VM, CT Or VPS.';
    if (h.disabled) return 'This host is turned off in BmhDrives.';
    if (!u) return 'It hasn’t checked for updates yet.';
    if (!policy.allow) return 'Install From BmhDrives is off for this host: turn it on under Remote Updates on its Updates tab.';
    if (!config.localUpdatesAllowed) return 'The BmhDrives app doesn’t allow updates yet: in Home Assistant, turn on Allow Updates in the app’s Configuration tab.';
    if (mode === 'security') return 'Home Assistant has no separate security updates: choose all updates.';
    return null;
  }
  if (h.disabled) return 'This host is turned off in BmhDrives.';
  if (!info.caps?.includes('packages')) return 'Its agent is too old to check updates: update the agent first.';
  if (!u) return 'It hasn’t checked for updates yet.';
  if (!u.supported) return u.reason === 'container' ? 'Its agent runs in a container, which can’t see the host’s packages.' : u.reason === 'homeassistant' ? 'Home Assistant updates itself: update it in Home Assistant.' : u.reason === 'truenas_api' ? 'TrueNAS updates itself: update it in TrueNAS (System → Update). To see its updates here, give the agent TrueNAS’s middleware: add /var/run/middleware:/var/run/middleware to the app’s volumes.' : 'BmhDrives doesn’t know this system’s updates.';
  if (!u.installs) return u.manager === 'truenas' ? 'TrueNAS updates itself: update it in TrueNAS (System → Update).' : u.manager === 'unraid' ? 'Unraid updates itself: update it in Unraid (Tools → Update OS).' : u.manager === 'softwareupdate' ? 'macOS updates need the Mac’s owner: install them in System Settings → Software Update.' : 'BmhDrives only reports this system’s updates.';
  if (!policy.allow) return 'Install From BmhDrives is off for this host: turn it on under Remote Updates on its Updates tab.';
  if (!info.updates_allowed && !u.allowed) return 'The machine hasn’t allowed updates from BmhDrives yet: run the command under Remote Updates on its Updates tab.';
  if (!String(info.url || '').startsWith('https:') || info.trusted === false) return 'Its agent connects over plain HTTP, and updates run only over HTTPS set up by the install command. Install it again with the HTTPS command.';
  if (h.offline || !h.last_seen) return 'It isn’t reporting.';
  if (mode && !u.modes.includes(mode)) return 'This system has no separate security updates: choose all updates.';
  const there = info.allowed_modes || u.allowed_modes;
  if (mode && there && !there.includes(mode)) return 'The machine allows only security updates from BmhDrives (BMHDRIVES_UPDATES=security).';
  return null;
}

// A failed check's reason in words a person can act on. A Docker agent before 1.0.5 on TrueNAS tried
// TrueNAS's own command, which isn't in its container: what fixes it is the newer agent.
function plainError(u, info) {
  const e = u?.error || null;
  if (e && u.manager === 'truenas' && /midclt/.test(e) && info.managed === 'docker') return `The agent (${info.version || 'old'}) can’t ask TrueNAS for its updates from inside Docker. Pull the new agent image once, then add /var/run/middleware:/var/run/middleware to the app’s volumes.`;
  return e;
}

export async function hostSummary(h, runs = null) {
  const u = parseJson(h.updates, null);
  const info = parseJson(h.agent_info, null) || {};
  const p = await prefs();
  const v = await vulnCounts(h.id);
  const policy = updatePolicy(h);
  const stale = Boolean(h.updates_at && Date.now() - h.updates_at > p.updatesStaleDays * 86400000);
  let state;
  if (h.local && !config.localUpdates) state = 'unsupported';
  else if (h.local && !u) state = 'waiting';
  else if (h.local) state = u.pending.length ? 'behind' : 'current';
  else if (!info.caps?.includes('packages')) state = 'agent_old';
  else if (!u) state = 'waiting';
  else if (!u.supported) state = 'unsupported';
  // A check that failed and found nothing proves nothing: it isn't called up to date or scored.
  else if (u.error && !u.pending.length) state = 'failed';
  else if (v.urgent) state = 'vulnerable';
  else if (u.security) state = 'security';
  else if (u.reboot?.required) state = 'reboot';
  else if (u.pending.length) state = 'behind';
  else state = 'current';
  const run = runs ? runs.find((r) => r.host_id === h.id && ACTIVE.includes(r.status)) : await db.get(`SELECT id, status, mode, created_at, started_at, source FROM update_runs WHERE host_id = ? AND status IN ('waiting','queued','running') ORDER BY created_at DESC LIMIT 1`, [h.id]);
  const why = u ? cannotUpdate(h, u, null) : cannotUpdate(h, null, null);
  return {
    id: h.id, name: h.name, platform: h.platform, os: h.os, hostname: h.hostname, local: Boolean(h.local), offline: Boolean(h.offline), disabled: Boolean(h.disabled), last_seen: h.last_seen,
    agent_version: h.agent_version, state, stale, checked_at: h.updates_at || null, manager: u?.manager || null, reason: u?.reason || null,
    pending: u?.pending.length ?? null, security: u?.security ?? null, reboot: u?.reboot ? { ...u.reboot, reason: shortRestart(u.reboot.reason), full: u.reboot.reason || null } : null, error: plainError(u, info), guests: u?.guests ?? null,
    virt: hostKind(h).kind ? { kind: hostKind(h).kind, type: hostKind(h).type } : null, kind: hostKind(h).kind,
    vulns: v, vulns_at: h.vulns_at || null, vulns_error: h.vulns_error || null, vulns_hidden: h.vulns_hidden || 0, modes: u?.modes || [], installs: Boolean(u?.installs),
    allowed_here: policy.allow, allowed_there: Boolean(info.updates_allowed || u?.allowed), allowed_modes: info.allowed_modes || u?.allowed_modes || null, reboots: info.reboots !== false && u?.reboots !== false, can_update: !why, why_not: why, auto: policy.auto, next_auto: policy.next_auto, last_auto: policy.last_auto, last_auto_result: policy.last_auto_result,
    drives_off: info.drives === false, run: run || null, security_since: u?.security_since || null,
    // The dataset a snapshot would be of, where one can be taken; snapshot_default is whether the install dialog starts ticked.
    snapshot: u?.snapshot && hostKind(h).kind !== 'container' ? u.snapshot : null, snapshot_default: Boolean(p.updatesSnapshot),
    posture: (({ score, grade: g, gain, after, scored }) => ({ score, grade: g, gain, after, scored }))(hostPosture({ s: { state, stale, local: Boolean(h.local) }, v, u, policy, info, p })),
  };
}

export async function overview() {
  const hosts = await db.all('SELECT * FROM hosts ORDER BY local DESC, name');
  const runs = await db.all(`SELECT id, host_id, batch_id, status, mode, created_at, started_at, source FROM update_runs WHERE status IN ('waiting','queued','running')`);
  const list = []; const hidden = [];
  for (const h of hosts) {
    if (h.local && !showLocal(h, hosts)) continue;
    if (updatePolicy(h).hidden) hidden.push({ id: h.id, name: h.name, platform: h.platform, os: h.os, local: Boolean(h.local) });
    else list.push(await hostSummary(h, runs));
  }
  const counts = { current: 0, behind: 0, security: 0, vulnerable: 0, reboot: 0, unchecked: 0, total: list.length };
  for (const s of list) {
    if (['agent_old', 'waiting', 'unsupported', 'failed'].includes(s.state)) counts.unchecked++;
    else counts[s.state]++;
    if (s.reboot?.required && s.state !== 'reboot') counts.reboot++;
  }
  const p = await prefs();
  const fleet = fleetPosture(list);
  // Whether any channel sends update notifications (for the Get Alerts link): a count, nothing about the channel.
  const chans = await db.all('SELECT events FROM channels WHERE enabled = 1');
  const alerts = chans.filter((c) => (parseJson(c.events, []) || []).some((k) => ['update_run', 'updates_available'].includes(k))).length;
  const qu = await quietNow();
  return { hosts: list, hidden, counts, quiet_until: qu, osv: p.osvLookups, kev: { on: p.kevLookups, updated_at: kev.at || null }, check_hours: p.updatesCheckHours, posture: { ...fleet, ...(await history(30)) }, alerts };
}

// The machine BmhDrives runs on is listed too: with its own updates in the Home Assistant app, and
// elsewhere with how to add them, until an updates agent on that same machine (same name) reports them.
function showLocal(h, hosts) {
  if (config.localUpdates) return true;
  if (!config.localDrives && !h.last_seen) return false;
  const name = String(h.hostname || '').toLowerCase();
  return !(name && hosts.some((x) => !x.local && String(x.hostname || '').toLowerCase() === name && String(x.agent_info || '').includes('packages')));
}

export async function hostDetail(h) {
  const u = parseJson(h.updates, null);
  const vulns = (await db.all('SELECT * FROM host_vulns WHERE host_id = ?', [h.id])).map((r) => ({ ...r, kev: Boolean(r.kev), fix_pending: Boolean(r.fix_pending), aliases: parseJson(r.aliases, []) }));
  const rank = (r) => (r.kev ? 0 : 1) * 10 + (r.fixed ? 0 : 5) + (SEVERITIES.includes(r.severity) ? SEVERITIES.indexOf(r.severity) : 4);
  vulns.sort((a, b) => rank(a) - rank(b) || (b.score || 0) - (a.score || 0) || a.vuln_id.localeCompare(b.vuln_id));
  const pk = await db.get('SELECT ts, hash, ecosystem, json_array_length(list) AS n FROM host_packages WHERE host_id = ?', [h.id]);
  const p = await prefs();
  const s = await hostSummary(h);
  const posture = hostPosture({ s, v: s.vulns, u, policy: updatePolicy(h), info: parseJson(h.agent_info, null) || {}, p });
  return {
    summary: s, posture, pending: u?.pending || [], advisories: u?.advisories?.length || 0, os: u?.os || null, ecosystem: u?.ecosystem || null,
    vulns: vulns.slice(0, 3000), vulns_total: vulns.length, packages: pk ? { count: pk.n, at: pk.ts, ecosystem: pk.ecosystem } : null, policy: updatePolicy(h),
    runs: await db.all('SELECT id, batch_id, source, requested_by, mode, reboot, status, created_at, started_at, finished_at, message, exit_code, before_pending, before_security, after_pending, after_security, reboot_required FROM update_runs WHERE host_id = ? ORDER BY created_at DESC LIMIT 30', [h.id]),
  };
}

// ---- running updates -----------------------------------------------------------------------------------------
// takeSnapshot: the choice made in the install dialog; null (Update All, schedules) goes by Snapshot Before Updating.
async function insertRun(h, { mode, reboot, by, source, batch = null, status = 'queued', parallel = null, stopOnFailure = null, takeSnapshot = null }) {
  const u = parseJson(h.updates, null);
  const run = { id: newId('ur_'), host_id: h.id, batch_id: batch, source, requested_by: by || null, mode, reboot, status, created_at: Date.now(), before_pending: u?.pending.length ?? null, before_security: u?.security ?? null, take_snapshot: takeSnapshot == null ? null : takeSnapshot ? 1 : 0 };
  await db.run('INSERT INTO update_runs(id, host_id, batch_id, source, requested_by, mode, reboot, status, created_at, before_pending, before_security, parallel, stop_on_failure, take_snapshot) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
    [run.id, run.host_id, run.batch_id, run.source, run.requested_by, run.mode, run.reboot, run.status, run.created_at, run.before_pending, run.before_security, parallel, stopOnFailure == null ? null : stopOnFailure ? 1 : 0, run.take_snapshot]);
  return run;
}

// ---- before installing: what the new versions fix, and what they still carry ---------------------------------------
// The updates a run would install, checked against osv.dev at their new versions (Debian, Ubuntu, Alpine), and
// against what this host is known to have now. `fixes` are vulnerabilities on the host that the run clears;
// `remaining` still affect a new version; `introduced` affect a new version and aren't on the host today.
export async function precheck(h, mode) {
  const u = parseJson(h.updates, null);
  const out = { mode, at: Date.now(), packages: 0, scanned: false, reason: null, fixes: { total: 0, kev: 0, critical: 0, high: 0 }, remaining: [], introduced: [], checked: [], fixed: [], ecosystem: null };
  if (!u) { out.reason = 'Not checked yet.'; return out; }
  const targets = u.pending.filter((x) => mode === 'all' || x.security);
  out.packages = targets.length;
  // What was looked at, for the run's output: each package and its new version, and what the update fixes.
  out.checked = targets.slice(0, 200).map((x) => ({ name: x.name, from: x.from || null, to: x.to || null, security: Boolean(x.security) }));
  out.ecosystem = u.ecosystem || null;
  const pk = await db.get('SELECT list FROM host_packages WHERE host_id = ?', [h.id]);
  const installed = parseJson(pk?.list, []) || [];
  const srcOf = new Map(installed.map((x) => [x.name, x.source || x.name]));
  const sources = new Set(targets.map((x) => srcOf.get(x.name) || x.name));
  const now = await db.all('SELECT vuln_id, package, severity, kev, fix_pending FROM host_vulns WHERE host_id = ?', [h.id]);
  for (const r of now) {
    if (!r.fix_pending || !sources.has(r.package)) continue;
    if (out.fixed.length < 100) out.fixed.push({ id: r.vuln_id, package: r.package, severity: r.severity || null, kev: Boolean(r.kev) });
    out.fixes.total++; if (r.kev) out.fixes.kev++; if (r.severity === 'critical') out.fixes.critical++; if (r.severity === 'high') out.fixes.high++;
  }
  const p = await prefs();
  if (!p.osvLookups) { out.reason = 'Vulnerability lookups on osv.dev are off in Settings.'; return out; }
  if (!u.ecosystem) { out.reason = 'osv.dev has no data for this system, so only what the updates fix is shown.'; return out; }
  // The new version of each source package (the binary package's version where they differ is close enough to ask).
  const ask = new Map();
  for (const x of targets) { const src = srcOf.get(x.name) || x.name; if (x.to && !ask.has(src)) ask.set(src, { name: src, version: x.to }); }
  if (!ask.size) { out.scanned = true; return out; }
  try {
    const k = await loadKev();
    const ids = await osvIds(u.ecosystem, [...ask.values()]);
    const all = new Map();
    for (const list of ids.values()) for (const v of list) all.set(v.id, v);
    const details = await osvDetails([...all.values()]);
    const have = new Set(now.map((r) => `${r.vuln_id}|${r.package}`));
    for (const x of ask.values()) {
      for (const { id } of ids.get(`${u.ecosystem}|${x.name}|${x.version}`) || []) {
        const d = details.get(id);
        const aliases = d?.aliases || [];
        const kevHit = aliases.some((a) => k.set.has(a)) || k.set.has(id);
        // As on the host's own list: Debian rates it unimportant for this release, so it holds nothing
        // (unless it's on CISA's exploited list). Left in, it read as brought in, since the list hides it.
        if (affectedFor(d, x.name, u.ecosystem)?.urgency === 'unimportant' && !kevHit) continue;
        const row = { id, package: x.name, version: x.version, severity: d?.severity || null, score: d?.score ?? null, summary: d?.summary || null, kev: kevHit, aliases };
        out.remaining.push(row);
        if (!have.has(`${id}|${x.name}`)) out.introduced.push(row);
      }
    }
    const rank = (r) => (r.kev ? 0 : 10) + (SEVERITIES.includes(r.severity) ? SEVERITIES.indexOf(r.severity) : 5);
    out.remaining.sort((a, b) => rank(a) - rank(b)); out.introduced.sort((a, b) => rank(a) - rank(b));
    out.remaining = out.remaining.slice(0, 200); out.introduced = out.introduced.slice(0, 200);
    out.scanned = true;
  } catch (e) { out.reason = `osv.dev couldn’t be reached (${e.message}), so the new versions weren’t checked.`; }
  return out;
}
const withTimeout = (p, ms) => Promise.race([p, new Promise((resolve) => setTimeout(() => resolve(null), ms))]);

// Hold Updates (Settings): which vulnerabilities in the new versions stop an install. By default only one
// on CISA's exploited list that the host doesn't have now; it can be critical or high too, and any such one
// the new versions still carry.
const HOLD = {
  exploited: (v) => v.kev,
  critical: (v) => v.kev || v.severity === 'critical',
  high: (v) => v.kev || v.severity === 'critical' || v.severity === 'high',
};
export function heldBy(pre, p) {
  if (!pre?.scanned || !HOLD[p.updatesHold]) return [];
  return (p.updatesHoldAll ? pre.remaining : pre.introduced).filter(HOLD[p.updatesHold]);
}
const cveOf = (v) => v.aliases?.find((a) => /^CVE-/.test(a)) || v.id;
export function heldMessage(held, p, name) {
  const kind = p.updatesHold === 'exploited' ? 'known exploited' : p.updatesHold === 'critical' ? 'exploited or critical' : 'exploited, critical or high';
  const list = held.slice(0, 3).map((v) => `${cveOf(v)} in ${v.package}`).join(', ') + (held.length > 3 ? ` and ${held.length - 3} more` : '');
  return `Held back: the new versions ${p.updatesHoldAll ? 'still carry' : 'bring in'} ${held.length === 1 ? `${/^[aeiou]/.test(kind) ? 'an' : 'a'} ${kind} vulnerability` : `${held.length} ${kind} vulnerabilities`}${p.updatesHoldAll ? '' : ` that ${name} doesn’t have now`} (${list}). Nothing was installed. Install Anyway from the host’s Updates tab, or change Hold Updates in Settings.`;
}

// The hold check reads the versions of the host's last update check, while the agent installs what's
// newest when it runs. When that check is over an hour old, the host checks again first (up to a minute,
// then the run goes on with what it has), so the versions checked are the ones that install. An agent that
// can't check (BMHDRIVES_UPDATES_CHECK=off) says so at once, and the run goes on without waiting.
const FRESH_MS = () => Number(process.env.UPDATE_FRESH_MS) || 60 * 60000;
export async function freshCheck(h, { wait = 60000, every = 2000 } = {}) {
  if (!h || h.local || h.offline || Date.now() - (h.updates_at || 0) < FRESH_MS()) return h;
  if (!(parseJson(h.agent_info, null) || {}).caps?.includes('packages')) return h;
  const before = h.updates_at || 0;
  let c;
  try { c = await queueCommand(h.id, { action: 'updates_check' }); } catch { return h; }
  for (let waited = 0; waited < wait; waited += every) {
    await new Promise((r) => setTimeout(r, every));
    const x = await db.get('SELECT * FROM hosts WHERE id = ?', [h.id]);
    if (!x) return null;
    if ((x.updates_at || 0) > before) return x;
    if ((await db.get('SELECT status FROM commands WHERE id = ?', [c.id]))?.status === 'error') return x;
  }
  return h;
}

async function sendRun(run, { anyway = false } = {}) {
  // Only one caller sends a run: Update All's loop and a batch that goes on after a finished run can both
  // reach the same waiting run, and one that was cancelled meanwhile must stay cancelled.
  if (run.status === 'waiting') {
    const claimed = await db.run("UPDATE update_runs SET status = 'queued', last_activity = ? WHERE id = ? AND status = 'waiting' AND command_id IS NULL", [Date.now(), run.id]);
    if (!claimed.changes) return false;
    run.status = 'queued';
  }
  // Before anything installs, the new versions are checked; a run holds back when they'd bring in a
  // vulnerability that Hold Updates names (by default, a known exploited one the host doesn't have now).
  const h = await freshCheck(await db.get('SELECT * FROM hosts WHERE id = ?', [run.host_id]));
  const pre = h ? await withTimeout(precheck(h, run.mode).catch(() => null), 25000) : null;
  // A run with nothing to install (a restart) has nothing to check.
  if (pre && pre.packages > 0) await db.run('UPDATE update_runs SET precheck = ? WHERE id = ?', [JSON.stringify(pre), run.id]);
  const p = await prefs();
  const held = h && !anyway ? heldBy(pre, p) : [];
  if (held.length) {
    const message = heldMessage(held, p, h.name);
    await finishRun(run, { status: 'failed', message, notice: { level: 'negative', title: `Updates held back on ${h.name}: the new versions carry vulnerabilities` } });
    // In Update All the batch goes on (or stops, as asked) like after any failure.
    if (run.source === 'batch') return false;
    throw new HttpError(409, message, { held: held.slice(0, 10).map((v) => ({ id: cveOf(v), package: v.package, severity: v.severity, kev: v.kev })) });
  }
  // A restart with nothing waiting runs no package manager on agents that know restart_only (1.0.7 on).
  const restartOnly = run.before_pending === 0 && run.reboot === 'if-needed';
  // Snapshot Before Updating: where the agent reported a system disk on ZFS (agent 1.0.9 on). The install
  // dialog's own choice wins; Update All and schedules go by the setting.
  const wanted = run.take_snapshot == null ? p.updatesSnapshot : Boolean(run.take_snapshot);
  const snapshot = !restartOnly && wanted && Boolean(parseJson(h?.updates, null)?.snapshot) && hostKind(h || {}).kind !== 'container';
  // Cancelled or ended while the new versions were checked: nothing goes to the host.
  const cur = await db.get('SELECT status, command_id FROM update_runs WHERE id = ?', [run.id]);
  if (cur?.status !== 'queued' || cur.command_id) return false;
  const c = await queueCommand(run.host_id, { action: 'os_update', args: { run: run.id, mode: run.mode, reboot: run.reboot, ...(restartOnly ? { restart_only: true } : {}), ...(snapshot ? { snapshot: true } : {}) } });
  await db.run("UPDATE update_runs SET status = 'queued', command_id = ?, last_activity = ? WHERE id = ?", [c.id, Date.now(), run.id]);
  bus.emit('changed', { kinds: ['updates'], host: run.host_id });
}

const cleanMode = (m) => { if (!['security', 'all'].includes(m)) throw new HttpError(400, 'Choose security updates or all updates.'); return m; };
const cleanReboot = (r) => { if (r != null && !['never', 'if-needed'].includes(r)) throw new HttpError(400, 'Choose whether to restart.'); return r || 'never'; };

export async function requestRun(hostId, { mode, reboot, by, confirm, source = 'manual', anyway = false, snapshot = null }) {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [hostId]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  mode = cleanMode(mode); reboot = cleanReboot(reboot);
  if (source === 'manual' && String(confirm || '').trim() !== h.name) throw new HttpError(400, `Type the host’s name, ${h.name}, to confirm.`);
  const u = parseJson(h.updates, null);
  const why = cannotUpdate(h, u, mode);
  if (why) throw new HttpError(409, why);
  // Nothing to install and no restart owed (or none asked for): a run would do nothing and look stuck.
  const restartOwed = reboot === 'if-needed' && u?.reboot?.required && (parseJson(h.agent_info, null) || {}).reboots !== false && u?.reboots !== false;
  if (source === 'manual' && u && !(mode === 'security' ? u.security : u.pending.length) && !restartOwed) throw new HttpError(409, u.reboot?.required ? `Nothing is waiting on ${h.name}. Turn on Restart If Needed to restart it.` : `Nothing is waiting on ${h.name}.`);
  if (await db.get(`SELECT id FROM update_runs WHERE host_id = ? AND status IN ('waiting','queued','running')`, [h.id])) throw new HttpError(409, `An update is already waiting or running on ${h.name}.`);
  const run = await insertRun(h, { mode, reboot, by, source, takeSnapshot: source === 'manual' && typeof snapshot === 'boolean' ? snapshot : null });
  await sendRun(run, { anyway: source === 'manual' && anyway });
  return run;
}

// ---- Quiet Times: when no host installs or restarts on its own --------------------------------------------------
// A window is days of the week (0 Sunday) with a start and an end; one that ends at or before it starts runs
// past midnight (22:00 to 07:00), and 00:00 to 00:00 is the whole day. Scheduled updates and the rest of a
// tested Update All wait for it to end. An install started by hand still runs.
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
export function cleanQuiet(v) {
  if (!Array.isArray(v) || v.length > 6) return null;
  const out = [];
  for (const w of v) {
    const days = Array.isArray(w?.days) ? [...new Set(w.days.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : [];
    if (!days.length || !HHMM.test(String(w.from)) || !HHMM.test(String(w.to))) return null;
    out.push({ days, from: String(w.from), to: String(w.to) });
  }
  return out;
}
// When the quiet time that covers `now` ends (following windows that join up), or null when it isn't quiet.
export function quietUntil(windows, now = Date.now()) {
  let at = now; let end = null;
  for (let i = 0; i < 14; i++) {
    let found = null;
    for (const w of windows || []) {
      const [fh, fm] = w.from.split(':').map(Number); const [th, tm] = w.to.split(':').map(Number);
      for (const back of [0, 1]) {
        const s = new Date(at); s.setDate(s.getDate() - back); s.setHours(fh, fm, 0, 0);
        if (!w.days.includes(s.getDay())) continue;
        const e = new Date(s); if (th * 60 + tm <= fh * 60 + fm) e.setDate(e.getDate() + 1); e.setHours(th, tm, 0, 0);
        if (at >= s.getTime() && at < e.getTime() && (!found || e.getTime() > found)) found = e.getTime();
      }
    }
    if (!found) break;
    end = found; at = found;
  }
  return end;
}
export async function quietNow(now = Date.now()) { return quietUntil((await prefs()).quietTimes, now); }
const clock = (t) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

// Update all: the chosen hosts one after another (or a few at a time), stopping at the first failure if asked.
export async function plan(mode, ids = null) {
  mode = cleanMode(mode);
  const hosts = await db.all('SELECT * FROM hosts WHERE local = 0 ORDER BY name');
  const busy = new Set((await db.all(`SELECT host_id FROM update_runs WHERE status IN ('waiting','queued','running')`)).map((r) => r.host_id));
  const ready = []; const skipped = [];
  for (const h of hosts) {
    if (ids && !ids.includes(h.id)) continue;
    const u = parseJson(h.updates, null);
    const why = cannotUpdate(h, u, mode) || (busy.has(h.id) ? 'An update is already waiting or running.' : null)
      || (u && !(mode === 'security' ? u.security : u.pending.length) ? (mode === 'security' ? 'No security updates waiting.' : 'Already up to date.') : null);
    const fixes = (await db.get(`SELECT COUNT(*) AS n FROM host_vulns WHERE host_id = ? AND fix_pending = 1`, [h.id])).n;
    const entry = { id: h.id, name: h.name, platform: h.platform, os: h.os, kind: hostKind(h).kind, pending: u?.pending.length ?? null, security: u?.security ?? null, guests: u?.guests ?? null, fixes };
    if (why) skipped.push({ ...entry, reason: why }); else ready.push(entry);
  }
  return { mode, ready, skipped };
}

export async function runMany({ mode, reboot, hosts: ids, parallel = 1, stop_on_failure = true, confirm, by, first = null, wait_hours = 2 }) {
  mode = cleanMode(mode); reboot = cleanReboot(reboot);
  const n = Math.round(Number(parallel) || 1);
  if (!(n >= 1 && n <= 10)) throw new HttpError(400, 'Update 1 to 10 hosts at a time.');
  const p = await plan(mode, Array.isArray(ids) ? ids.map(String) : null);
  if (!p.ready.length) throw new HttpError(409, mode === 'security' ? 'No host can take security updates now.' : 'No host can be updated now.');
  if (String(confirm || '').trim() !== String(p.ready.length)) throw new HttpError(400, `Type ${p.ready.length} to confirm updating ${p.ready.length} host${p.ready.length === 1 ? '' : 's'}.`);
  // Test One Host First: that host updates alone, and the rest start once it has reported well for a while.
  const test = first ? p.ready.find((x) => x.id === String(first)) : null;
  if (first && !test) throw new HttpError(400, 'Choose one of the hosts being updated to test first.');
  const wait = Math.round(Number(wait_hours) * 60);
  if (test && !(wait >= 0 && wait <= 24 * 60)) throw new HttpError(400, 'Wait 0 to 24 hours after the test host.');
  if (test && p.ready.length < 2) throw new HttpError(400, 'Testing one host first needs at least two hosts.');
  const order = test ? [test, ...p.ready.filter((x) => x !== test)] : p.ready;
  const batch = newId('ub_');
  const runs = [];
  for (const e of order) {
    const h = await db.get('SELECT * FROM hosts WHERE id = ?', [e.id]);
    const r = await insertRun(h, { mode, reboot, by, source: 'batch', batch, status: 'waiting', parallel: n, stopOnFailure: Boolean(stop_on_failure) });
    if (test && e === test) { await db.run('UPDATE update_runs SET canary = 1, wait_minutes = ? WHERE id = ?', [wait, r.id]); Object.assign(r, { canary: 1, wait_minutes: wait }); }
    runs.push(r);
  }
  const now = test ? runs.slice(0, 1) : runs.slice(0, n);
  // Side by side, and the page has its answer within 10 seconds: a host that checks again first (its last
  // check is over an hour old) can take up to a minute, and the rest of the sending goes on without the page.
  await withTimeout(Promise.all(now.map((r) => sendRun(r).catch((e) => log.warn(`Update All: ${e.message}`)))), 10000);
  return { batch, started: now.length, waiting: runs.length - now.length, hosts: order.map((x) => x.name), skipped: p.skipped, first: test?.name || null, wait_hours: test ? wait / 60 : null };
}

async function continueBatch(batchId) {
  if (!batchId) return;
  const runs = await db.all('SELECT * FROM update_runs WHERE batch_id = ? ORDER BY created_at', [batchId]);
  const test = runs.find((r) => r.canary);
  if (test && runs.some((r) => r.status === 'waiting' && !r.canary)) {
    const gate = await testGate(test);
    if (gate.stop) {
      const stopped = await db.run("UPDATE update_runs SET status = 'cancelled', finished_at = ?, message = ? WHERE batch_id = ? AND status = 'waiting'", [Date.now(), `Not started: ${gate.stop}`, batchId]);
      const h = await db.get('SELECT * FROM hosts WHERE id = ?', [test.host_id]);
      if (stopped.changes) await emit('update_run', { level: 'warning', host: h, title: `Update All stopped after testing ${h?.name || 'the first host'}`, message: `${gate.stop} The other ${stopped.changes} host${stopped.changes === 1 ? '' : 's'} weren’t updated.` });
      bus.emit('changed', { kinds: ['updates'] });
      return;
    }
    if (!gate.go) return;
    if (!test.resumed_at) {
      await db.run('UPDATE update_runs SET resumed_at = ? WHERE id = ?', [Date.now(), test.id]);
      log.info(`batch ${batchId}: the test host came through, updating the rest`);
    }
  }
  const failed = runs.some((r) => r.status === 'failed');
  if (failed && runs[0]?.stop_on_failure) {
    const stopped = await db.run("UPDATE update_runs SET status = 'cancelled', finished_at = ?, message = 'Not started: an earlier host in this batch failed.' WHERE batch_id = ? AND status = 'waiting'", [Date.now(), batchId]);
    if (stopped.changes) log.info(`batch ${batchId}: stopped after a failure (${stopped.changes} not started)`);
    return;
  }
  const active = runs.filter((r) => r.status === 'queued' || r.status === 'running').length;
  const room = Math.max(0, (runs[0]?.parallel || 1) - active);
  for (const r of runs.filter((x) => x.status === 'waiting').slice(0, room)) {
    const h = await db.get('SELECT * FROM hosts WHERE id = ?', [r.host_id]);
    const why = h ? cannotUpdate(h, parseJson(h.updates, null), r.mode) : 'The host was deleted.';
    if (why) { await finishRun(r, { status: 'cancelled', message: `Not started: ${why}` }); continue; }
    await sendRun(r);
  }
}

// The test host of Update All: the rest go once it has installed, waited the time asked, and reported since.
// Until then they wait; after a failure, or silence, they don't start.
async function testGate(test, now = Date.now()) {
  if (['waiting', 'queued', 'running'].includes(test.status)) return {};
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [test.host_id]);
  if (test.status !== 'done') return { stop: `The test host, ${h?.name || 'deleted'}, didn’t finish its update.` };
  if (test.resumed_at) return { go: true };
  const at = test.finished_at + (test.wait_minutes ?? 120) * 60000;
  if (now < at) return {};
  if (await quietNow(now)) return {};
  if (!h || h.disabled) return { stop: 'The test host was removed.' };
  // Reported since the update (and, if it restarted, after the restart): it came back.
  const restarted = h.away_until && h.away_until > test.finished_at;
  if (!h.last_seen || h.last_seen <= test.finished_at + (restarted ? 3 * 60000 : 0)) {
    return now - at > 2 * 3600000 ? { stop: `${h.name} hasn’t reported since its update.` } : {};
  }
  return { go: true };
}

async function finishRun(run, { status, message = null, exit = null, after = {}, rebootRequired = null, notice = null }) {
  await db.run('UPDATE update_runs SET status = ?, finished_at = ?, message = COALESCE(?, message), exit_code = COALESCE(?, exit_code), after_pending = COALESCE(?, after_pending), after_security = COALESCE(?, after_security), reboot_required = COALESCE(?, reboot_required) WHERE id = ?',
    [status, Date.now(), message, exit, after.pending ?? null, after.security ?? null, rebootRequired == null ? null : rebootRequired ? 1 : 0, run.id]);
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [run.host_id]);
  if (h && status !== 'cancelled') {
    const what = run.mode === 'security' ? 'Security updates' : 'Updates';
    await emit('update_run', {
      level: notice?.level || (status === 'done' ? 'positive' : 'warning'), host: h,
      title: notice?.title || (status === 'done' ? `${what} installed on ${h.name}` : `${what} failed on ${h.name}`),
      message: [message, status === 'done' && after.pending ? `${after.pending} update${after.pending === 1 ? '' : 's'} still waiting.` : null, rebootRequired && !/restart/i.test(message || '') ? 'Restart it to finish.' : null,
        run.canary && status === 'done' ? await restLine(run) : null].filter(Boolean).join('\n'),
    });
  }
  bus.emit('changed', { kinds: ['updates'], host: run.host_id });
  await continueBatch(run.batch_id);
}

// "The other 4 hosts start at 3:40 PM if pve-01 is still reporting then."
async function restLine(run) {
  const rest = (await db.get("SELECT COUNT(*) AS n FROM update_runs WHERE batch_id = ? AND status = 'waiting' AND id <> ?", [run.batch_id, run.id])).n;
  if (!rest) return null;
  const h = await db.get('SELECT name FROM hosts WHERE id = ?', [run.host_id]);
  const at = Date.now() + (run.wait_minutes ?? 120) * 60000;
  return `The other ${rest} host${rest === 1 ? '' : 's'} start${rest === 1 ? 's' : ''} ${run.wait_minutes ? `at ${clock(at)}` : 'now'} if ${h?.name} is still reporting then.`;
}

// The agent's answer to the os_update command: it started (the run goes on and reports itself), or it refused.
bus.on('command_result', ({ command, ok, message }) => {
  if (command.action !== 'os_update') return;
  (async () => {
    const run = await db.get('SELECT * FROM update_runs WHERE command_id = ?', [command.id]);
    if (!run || !['queued', 'running'].includes(run.status)) return;
    if (ok) await db.run("UPDATE update_runs SET status = 'running', started_at = ?, last_activity = ?, message = ? WHERE id = ? AND status = 'queued'", [Date.now(), Date.now(), clip(message, 300), run.id]);
    else await finishRun(run, { status: 'failed', message: clip(message, 1000) });
    bus.emit('changed', { kinds: ['updates'], host: run.host_id });
  })().catch((e) => log.warn(`update run: ${e.message}`));
});

// Progress from the agent: more output, and at the end the result.
export async function runProgress(host, b) {
  const run = await db.get('SELECT * FROM update_runs WHERE id = ? AND host_id = ?', [String(b.run || ''), host.id]);
  if (!run) throw new HttpError(404, 'That update run wasn’t found.');
  const chunk = typeof b.log === 'string' ? b.log.slice(0, 512 * 1024) : '';
  // Still installing with nothing to show (Windows Update prints nothing while it downloads and installs):
  // agent 1.0.11 says so every few minutes, so the run isn't taken for one that went quiet.
  if (!chunk && !b.done && ['queued', 'running'].includes(run.status)) await db.run("UPDATE update_runs SET last_activity = ?, status = CASE WHEN status = 'queued' THEN 'running' ELSE status END, started_at = COALESCE(started_at, ?) WHERE id = ?", [Date.now(), Date.now(), run.id]);
  if (chunk) {
    // Kept once per offset: a resend after a dropped answer doesn't double the output.
    const have = run.log_offset || 0;
    const offset = Number(b.offset) || 0;
    if (offset + Buffer.byteLength(chunk) > have) {
      const fresh = offset >= have ? chunk : Buffer.from(chunk).subarray(have - offset).toString('utf8');
      let log2 = (run.log || '') + fresh;
      if (log2.length > MAX_LOG) log2 = `…\n${log2.slice(-MAX_LOG)}`;
      await db.run('UPDATE update_runs SET log = ?, log_offset = ?, last_activity = ?, status = CASE WHEN status = \'queued\' THEN \'running\' ELSE status END, started_at = COALESCE(started_at, ?) WHERE id = ?', [log2, offset + Buffer.byteLength(chunk), Date.now(), Date.now(), run.id]);
    }
  }
  if (typeof b.snapshot === 'string' && /^[\w.:/-]+@bmhdrives-[\w-]+$/.test(b.snapshot) && b.snapshot.length <= 200) await db.run('UPDATE update_runs SET snapshot = ? WHERE id = ?', [b.snapshot, run.id]);
  let reboot = false;
  // A run failed only for going quiet takes its real result when that comes after all.
  const late = run.status === 'failed' && run.message === QUIET_MESSAGE;
  if (b.done && (['queued', 'running'].includes(run.status) || late)) {
    const exit = Number.isFinite(Number(b.exit)) ? Number(b.exit) : null;
    const ok = Boolean(b.ok) && exit === 0;
    const rebootNote = typeof b.reboot === 'string' ? b.reboot.slice(0, 120) : null;
    reboot = rebootNote === 'in a minute' && run.reboot === 'if-needed';
    if (reboot) await db.run('UPDATE hosts SET away_until = ? WHERE id = ?', [Date.now() + 20 * 60000, host.id]);
    const restartOnly = run.before_pending === 0 && run.reboot === 'if-needed';
    const msg = ok && restartOnly ? (reboot ? 'Restarting in a minute.' : b.reboot_required ? 'It still needs a restart, but restarts aren’t allowed on this machine.' : 'It no longer needs a restart, so it wasn’t restarted.')
      : ok ? (b.reboot_required ? (reboot ? 'Installed. Restarting to finish.' : rebootNote ? `Installed. Restart ${rebootNote}.` : 'Installed. Restart it to finish.') : 'Installed.')
      : `Failed (exit code ${exit ?? 'unknown'}). The end of the output shows why.`;
    // The rest of its Update All was stopped when this run went quiet, and the late result doesn't start them.
    const notStarted = late && run.batch_id ? (await db.get("SELECT COUNT(*) AS n FROM update_runs WHERE batch_id = ? AND status = 'cancelled' AND message LIKE 'Not started:%'", [run.batch_id])).n : 0;
    const lateNote = notStarted ? ` The rest of this Update All stopped while ${host.name} was quiet, so ${notStarted} host${notStarted === 1 ? ' wasn’t' : 's weren’t'} updated: start ${notStarted === 1 ? 'it' : 'them'} again from Update All.` : '';
    await finishRun(run, { status: ok ? 'done' : 'failed', message: msg + lateNote, exit, after: { pending: b.pending, security: b.security }, rebootRequired: Boolean(b.reboot_required) });
  } else bus.emit('changed', { kinds: ['updates'], host: host.id });
  return { reboot };
}

export async function cancelRun(id) {
  const run = await db.get('SELECT * FROM update_runs WHERE id = ?', [id]);
  if (!run) throw new HttpError(404, 'That update run wasn’t found.');
  if (run.status === 'running') throw new HttpError(409, 'It’s already running on the host. Stopping a package manager midway can break the system, so it runs to the end.');
  if (!['waiting', 'queued'].includes(run.status)) throw new HttpError(409, 'It already finished.');
  if (run.status === 'queued' && !run.command_id) throw new HttpError(409, 'It’s being sent to the host right now. Try again in a moment.');
  if (run.status === 'queued') {
    const c = await db.run("UPDATE commands SET status = 'error', result = 'Cancelled' WHERE id = ? AND status = 'pending'", [run.command_id]);
    if (!c.changes) throw new HttpError(409, 'The host already picked it up, so it runs to the end.');
  }
  await finishRun(run, { status: 'cancelled', message: 'Cancelled before it started.' });
  return run;
}

// How often agents check on their own: as set, or once a day when checks run at set times (BmhDrives asks then).
export async function agentCheckHours() { const p = await prefs(); return p.updatesCheckTimes?.length ? 24 : p.updatesCheckHours; }

// Check Again, and checks at set times: every host that can check, the machine BmhDrives runs on too.
export async function checkAll() {
  const ids = (await db.all("SELECT id FROM hosts WHERE local = 0 AND disabled = 0 AND offline = 0 AND json_extract(agent_info, '$.caps') LIKE '%packages%'")).map((r) => r.id);
  for (const id of ids) await requestCheck(id).catch(() => {});
  return ids.length;
}

// The next time checks run at set times (server time), for the Settings page.
export function nextCheckAt(times, from = Date.now()) {
  if (!times?.length) return null;
  for (let day = 0; day < 2; day++) {
    for (const t of times) {
      const [hh, mm] = t.split(':').map(Number);
      const d = new Date(from); d.setDate(d.getDate() + day); d.setHours(hh, mm, 0, 0);
      if (d.getTime() > from) return d.getTime();
    }
  }
  return null;
}

export async function requestCheck(hostId) {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [hostId]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  if (h.local && !config.localUpdates) throw new HttpError(400, 'BmhDrives can’t check the machine it runs on from inside its container or service. Run the updates-only agent on it (Add Host → VM, CT Or VPS).');
  if (h.local) { await queueCommand(h.id, { action: 'updates_check' }); return; }
  const info = parseJson(h.agent_info, null);
  if (!info?.caps?.includes('packages')) throw new HttpError(409, `The agent on ${h.name} is too old to check updates. Update the agent first.`);
  await queueCommand(h.id, { action: 'updates_check' });
}

// ---- once a minute: scheduled updates, runs that went quiet, stale vulnerability data ----------------------------
let lastDay = 0;
const checksDone = new Set();
// One tick at a time: starting a run can take up to a minute (a fresh check first), and a second tick
// meanwhile would start the same scheduled update again, or end the same quiet run twice.
let ticking = false;
export async function updatesTick() {
  if (ticking) return;
  ticking = true;
  try { await tick(); } finally { ticking = false; }
}

// A scheduled update that comes due while BmhDrives is off runs when it's back, but not hours later: an
// install (and a restart) at 03:00 shouldn't happen at midday. Late is counted from the end of a quiet time
// that held it.
const LATE_MS = 3 * 3600000;
export const tooLate = (due, now, quietTimes) => now - Math.max(due, quietUntil(quietTimes, due) || 0) > LATE_MS;
async function runScheduled(h, pol, now, quietTimes) {
  const u = parseJson(h.updates, null);
  let result;
  const fresh = h.updates_at && now - h.updates_at < 6 * 3600000;
  const nothing = u && fresh && !(pol.auto.mode === 'security' ? u.security : u.pending.length) && !(pol.auto.reboot === 'if-needed' && u.reboot?.required);
  if (tooLate(pol.next_auto, now, quietTimes)) result = `Skipped: BmhDrives wasn’t running at ${clock(pol.next_auto)}, and it was more than ${LATE_MS / 3600000} hours late by the time it was. It runs again at the next scheduled time.`;
  else if (nothing) result = 'Nothing to install';
  else {
    try {
      await requestRun(h.id, { mode: pol.auto.mode, reboot: pol.auto.reboot, by: 'schedule', source: 'auto' });
      result = 'Started';
      await audit({ req: null, user: null, username: 'schedule', action: 'host.os_update', entity_type: 'host', entity_id: h.id, summary: `Started scheduled ${pol.auto.mode === 'all' ? 'all updates' : 'security updates'} on ${h.name}${pol.auto.reboot === 'if-needed' ? ', restarting if needed' : ''}` }).catch(() => {});
    } catch (e) { result = e.extra?.held ? 'Held back: the new versions carry vulnerabilities' : `Skipped: ${e.message}`; }
  }
  const sched = { frequency: pol.auto.frequency, weekday: pol.auto.frequency === 'daily' ? null : pol.auto.weekday, monthday: pol.auto.frequency === 'monthly' ? pol.auto.monthday : null, time: pol.auto.time };
  const raw = parseJson((await db.get('SELECT update_policy FROM hosts WHERE id = ?', [h.id]))?.update_policy, {}) || {};
  await db.run('UPDATE hosts SET update_policy = ? WHERE id = ?', [JSON.stringify({ ...raw, next_auto: nextRun(sched, now + 60000), last_auto: now, last_auto_result: result }), h.id]);
  if (result.startsWith('Skipped')) await emit('update_run', { level: 'warning', host: h, title: `Scheduled updates skipped on ${h.name}`, message: result.replace(/^Skipped: /, '') });
  bus.emit('changed', { kinds: ['updates'], host: h.id });
}

async function tick() {
  const now = Date.now();
  // The day's posture, for the trend and the streak: at most once an hour.
  if (now - lastDay > 3600000) { lastDay = now; try { await recordDay((await overview()).posture); } catch (e) { log.warn(`posture: ${e.message}`); } }
  // A run that stopped reporting: the host may have gone down mid-update.
  for (const r of await db.all("SELECT * FROM update_runs WHERE status = 'running' AND last_activity < ?", [now - QUIET_MS()])) {
    await finishRun(r, { status: 'failed', message: QUIET_MESSAGE });
  }
  // Queued for an hour with no word: not picked up, or picked up by an agent that never answered (it
  // restarted while it took the snapshot or checked). Either way it ends, so the host can be updated again.
  // One still being sent (its host checking again first, up to a minute) has two minutes more.
  for (const r of await db.all("SELECT ur.*, c.status AS command_status FROM update_runs ur LEFT JOIN commands c ON c.id = ur.command_id WHERE ur.status = 'queued' AND COALESCE(ur.last_activity, ur.created_at) < ? - CASE WHEN ur.command_id IS NULL THEN 120000 ELSE 0 END", [now - QUIET_MS()])) {
    if (r.command_id) await db.run("UPDATE commands SET status = 'error', result = 'No answer in time' WHERE id = ? AND status IN ('pending','sent')", [r.command_id]);
    await finishRun(r, { status: 'failed', message: r.command_status === 'sent' ? 'The host took the update but never said it started. Check that its agent is running, then try again.' : 'The host didn’t pick up the update within an hour.' });
  }
  // Quiet Times: scheduled updates that come due wait for the end (they run then, once). The hosts due
  // start side by side, since each can take up to a minute to check again first.
  const quiet = await quietNow(now);
  const quietTimes = (await prefs()).quietTimes;
  const due = [];
  for (const h of await db.all("SELECT * FROM hosts WHERE local = 0 AND update_policy IS NOT NULL AND json_extract(update_policy, '$.auto.enabled') = 1")) {
    const pol = updatePolicy(h);
    if (!pol.next_auto || pol.next_auto > now || quiet) continue;
    due.push(runScheduled(h, pol, now, quietTimes).catch((e) => log.warn(`scheduled updates on ${h.name}: ${e.message}`)));
  }
  await Promise.all(due);
  // Update All batches whose rest waits (on a test host, or on the end of a quiet time).
  for (const b of await db.all("SELECT DISTINCT batch_id FROM update_runs WHERE status = 'waiting' AND batch_id IS NOT NULL")) {
    await continueBatch(b.batch_id).catch((e) => log.warn(`batch ${b.batch_id}: ${e.message}`));
  }
  // Checks at set times: every host, once at each time (a minute's tick may land a little after it).
  const p = await prefs();
  if (p.updatesCheckTimes?.length) {
    const d = new Date(now);
    const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    for (const t of p.updatesCheckTimes) {
      const [hh, mm] = t.split(':').map(Number);
      const at = new Date(now); at.setHours(hh, mm, 0, 0);
      const key = `${today} ${t}`;
      if (now < at.getTime() || now - at.getTime() > 10 * 60000 || checksDone.has(key)) continue;
      checksDone.add(key);
      if (checksDone.size > 50) checksDone.delete(checksDone.values().next().value);
      const asked = await checkAll();
      await audit({ req: null, user: null, username: 'schedule', action: 'updates.check', summary: `Asked ${asked} host${asked === 1 ? '' : 's'} to check for updates, as set for ${t}` });
    }
  }
  // Security updates left waiting for days: one reminder per stretch.
  if (p.securityWarnDays > 0) {
    for (const h of await db.all("SELECT * FROM hosts WHERE local = 0 AND json_extract(updates, '$.security') > 0")) {
      const u = parseJson(h.updates, null);
      if (!u?.security_since || u.security_warned || now - u.security_since < p.securityWarnDays * 86400000) continue;
      await db.run('UPDATE hosts SET updates = ? WHERE id = ?', [JSON.stringify({ ...u, security_warned: now }), h.id]);
      await emit('updates_security', { level: 'warning', host: h, title: `Security updates have waited ${p.securityWarnDays} days on ${h.name}`, message: securityNames(u) });
    }
  }
  // Vulnerability data a day old: look again (the cache keeps this cheap).
  for (const h of await db.all("SELECT id FROM hosts WHERE local = 0 AND updates IS NOT NULL AND (vulns_at IS NULL OR vulns_at < ?) LIMIT 5", [now - 24 * 3600000])) {
    await scanHost(h.id).catch((e) => log.warn(`vulnerability scan: ${e.message}`));
  }
  // Home Assistant's own updates (the app), as often as agents check.
  if (config.localUpdates) {
    const h = await local.localHostRow();
    if (h && !h.disabled && (!h.updates_at || now - h.updates_at > p.updatesCheckHours * 3600000) && now - localTried > 10 * 60000) {
      localTried = now;
      await checkLocalUpdates(h).catch((e) => log.warn(`Home Assistant updates: ${e.message}`));
    }
  }
  // Old runs and cache entries.
  await db.run(`DELETE FROM update_runs WHERE status NOT IN ('waiting','queued','running') AND id NOT IN (SELECT id FROM update_runs u2 WHERE u2.host_id = update_runs.host_id ORDER BY created_at DESC LIMIT 100)`);
  await db.run('DELETE FROM vuln_cache WHERE ts < ?', [now - 7 * 86400000]);
}

// ---- the machine BmhDrives runs on (Home Assistant) ------------------------------------------------------------
let localTried = 0;
export async function checkLocalUpdates(h) {
  let body;
  try { body = await local.localCheck(); } catch (e) {
    const old = parseJson(h.updates, null);
    if (old) { await db.run('UPDATE hosts SET updates = ? WHERE id = ?', [JSON.stringify({ ...old, error: clip(e.message, 300) }), h.id]); bus.emit('changed', { kinds: ['updates'], host: h.id }); return null; }
    body = { manager: 'homeassistant', supported: true, installs: true, modes: ['all'], allowed: config.localUpdatesAllowed, pending: [], error: e.message, checks: [] };
  }
  return receiveCheck(h, body);
}

// The local host's commands: a check, or a run that installs Home Assistant's updates one by one.
export async function runLocalCommand(h, c, done) {
  if (c.action === 'updates_check') { await checkLocalUpdates(h); return done({ ok: true, message: 'Checked' }); }
  const a = parseJson(c.args, {});
  const run = await db.get('SELECT * FROM update_runs WHERE id = ? AND host_id = ?', [String(a.run || ''), h.id]);
  if (!run) return done({ ok: false, message: 'That update run wasn’t found.' });
  if (!config.localUpdatesAllowed) return done({ ok: false, message: 'The BmhDrives app doesn’t allow updates: turn on Allow Updates in its Configuration tab in Home Assistant.' });
  await done({ ok: true, message: 'Installing Home Assistant’s updates' });
  let sent = 0;
  const say = async (line) => { const chunk = `${line}\n`; await runProgress(h, { run: run.id, log: chunk, offset: sent }); sent += Buffer.byteLength(chunk); };
  let ok = false;
  try { ({ ok } = await local.installAll(say)); } catch (e) { await say(`Stopped: ${e.message}`); }
  await finishLocalRun(h, run.id, ok);
}

async function finishLocalRun(h, runId, ok, note = null) {
  await checkLocalUpdates(await db.get('SELECT * FROM hosts WHERE id = ?', [h.id])).catch(() => null);
  const u = parseJson((await db.get('SELECT updates FROM hosts WHERE id = ?', [h.id]))?.updates, null);
  const run = await db.get('SELECT * FROM update_runs WHERE id = ?', [runId]);
  if (!run || !ACTIVE.includes(run.status)) return;
  if (note) await runProgress(h, { run: run.id, log: `${note}\n`, offset: run.log_offset || 0 });
  await runProgress(h, { run: run.id, done: true, ok, exit: ok ? 0 : 1, pending: u?.pending.length ?? null, security: 0, reboot_required: false });
}

// After BmhDrives restarts (its own update, or the OS's), a run that was installing ends from what's still waiting.
export async function resumeLocalRuns() {
  if (!config.localUpdates) return;
  const h = await local.localHostRow();
  if (!h) return;
  for (const r of await db.all("SELECT * FROM update_runs WHERE host_id = ? AND status = 'running'", [h.id])) {
    await new Promise((res) => setTimeout(res, 60000)); // Home Assistant may still be starting
    const before = r.before_pending ?? 0;
    await checkLocalUpdates(h).catch(() => null);
    const u = parseJson((await db.get('SELECT updates FROM hosts WHERE id = ?', [h.id]))?.updates, null);
    const ok = u ? u.pending.length < before || !u.pending.length : false;
    await finishLocalRun(h, r.id, ok, ok ? 'BmhDrives restarted during the update and is back.' : 'BmhDrives restarted during the update, and the updates are still waiting.');
  }
}

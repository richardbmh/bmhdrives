// Hosts: this server (its own drives, read directly) and the machines running the agent.
// Work for a host (start or stop a self-test, report now) waits in `commands`: the server runs its
// own at once; an agent picks them up through a long poll, so no port needs opening on the agent.
import crypto from 'node:crypto';
import { db, newId, sha256, parseJson, prefs, settings, NEW_HOST_POLICY } from './db.js';
import { config } from './config.js';
import { HttpError } from './http.js';
import { ingestReport } from './drives.js';
import { selfTests, testLogSignature } from './health.js';
import { emit, bus, driveName } from './events.js';
import * as collector from './collector.js';
import { logger } from './log.js';
import { tlsState } from './tls.js';
import { newer } from './release.js';
import fs from 'node:fs';
import path from 'node:path';

const log = logger('hosts');
const MAX_DRIVES = 256; // per report: more is a broken or hostile agent, not a machine
const SAFE_DEV = /^(?!-)[\w./:,+\-\\[\]]{1,200}$/; // no leading dash: it would be a smartctl option

// Machine, VM or container (a Proxmox CT, LXC): from the agent (0.6.0 or newer), or its last update check.
export function hostKind(h) {
  const info = parseJson(h.agent_info, null) || {};
  const v = info.virt || parseJson(h.updates, null)?.virt;
  if (v?.kind === 'vm' || v?.kind === 'container') return { kind: v.kind, type: v.type || null };
  if (h.local || v || info.caps?.includes('packages') || ['proxmox', 'truenas', 'unraid', 'windows', 'macos'].includes(h.platform)) return { kind: 'machine', type: null };
  return { kind: null, type: null };
}

export function publicHost(h, extra = {}) {
  if (!h) return null;
  const { key_hash, updates, update_policy, ...rest } = h;
  return {
    kind: hostKind(h).kind, virt: hostKind(h).type,
    ...rest, local: Boolean(h.local), offline: Boolean(h.offline), disabled: Boolean(h.disabled),
    system: parseJson(h.system, null), storage: parseJson(h.storage, null), options: hostOptions(h), layout: parseJson(h.layout, null),
    secure: h.secure == null ? null : Boolean(h.secure), agent: parseJson(h.agent_info, null), ...extra,
  };
}

export function hostOptions(h) {
  const o = parseJson(h.options, {}) || {};
  return {
    extra: Array.isArray(o.extra) ? o.extra : [], exclude: Array.isArray(o.exclude) ? o.exclude : [], storage: o.storage !== false, standby: o.standby ?? null,
    interval_min: o.interval_min || null, scan_hours: o.scan_hours ?? null, wake_hours: o.wake_hours ?? null,
  };
}

export function cleanOptions(o = {}) {
  const extra = (Array.isArray(o.extra) ? o.extra : []).slice(0, 64).map((x) => ({ name: String(x.name || '').trim(), type: String(x.type || '').trim() || null }))
    .filter((x) => SAFE_DEV.test(x.name) && (!x.type || SAFE_DEV.test(x.type)));
  const exclude = (Array.isArray(o.exclude) ? o.exclude : []).map((x) => String(x).trim()).filter((x) => SAFE_DEV.test(x)).slice(0, 64);
  const interval = o.interval_min == null || o.interval_min === '' ? null : Math.round(Number(o.interval_min));
  if (interval != null && !(interval >= 1 && interval <= 1440)) throw new HttpError(400, 'Report every 1 to 1440 minutes.');
  const hours = (v, lo, label) => {
    if (v == null || v === '') return null;
    const n = Math.round(Number(v));
    if (!(n >= lo && n <= 168)) throw new HttpError(400, `${label} ${lo} to 168 hours.`);
    return n;
  };
  return {
    extra, exclude, storage: o.storage !== false, standby: o.standby == null ? null : Boolean(o.standby), interval_min: interval,
    scan_hours: hours(o.scan_hours, 1, 'Look for new drives every'), wake_hours: hours(o.wake_hours, 0, 'Wake sleeping drives every'),
  };
}

// How a host reads its drives: its own choices, else the defaults from Settings.
export async function readingFor(h) {
  const o = hostOptions(h); const p = await prefs();
  return { standby: o.standby ?? p.standby, scan_hours: o.scan_hours ?? p.scanHours, wake_hours: o.wake_hours ?? p.wakeHours };
}

// The bays of a host, drawn like the front of the real machine: drive bays in a grid plus M.2
// (NVMe) slots, and which drive sits in each. Slot ids: b1, b2, … and m1, m2, …
export function cleanLayout(l, driveIds) {
  if (l == null) return null;
  const int = (v, lo, hi, d) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const bays = { count: int(l.bays?.count, 0, 60, 4), cols: int(l.bays?.cols, 1, 24, 4), form: l.bays?.form === '2.5' ? '2.5' : '3.5', orientation: l.bays?.orientation === 'horizontal' ? 'horizontal' : 'vertical', order: l.bays?.order === 'columns' ? 'columns' : 'rows', start: int(l.bays?.start, 0, 1, 1) };
  const m2 = { count: int(l.m2?.count, 0, 8, 0) };
  const slots = {};
  const used = new Set();
  for (const [slot, id] of Object.entries(l.slots || {})) {
    const m = /^(b|m)(\d{1,2})$/.exec(slot);
    if (!m || !id || !driveIds.has(id) || used.has(id)) continue;
    const n = Number(m[2]);
    if (n < 1 || n > (m[1] === 'b' ? bays.count : m2.count)) continue;
    slots[slot] = id; used.add(id);
  }
  return { model: String(l.model || '').trim().slice(0, 60), preset: String(l.preset || 'custom').slice(0, 40), bays, m2, slots };
}

// "Bay 3" or "M.2 slot 1" for a drive, from its host's layout.
export function bayName(layout, driveId) {
  if (!layout?.slots) return null;
  const slot = Object.keys(layout.slots).find((k) => layout.slots[k] === driveId);
  if (!slot) return null;
  const n = Number(slot.slice(1));
  return slot[0] === 'm' ? `M.2 slot ${n}` : `Bay ${n - 1 + (layout.bays?.start ?? 1)}`;
}

export async function intervalFor(h) {
  const o = hostOptions(h);
  return o.interval_min || (await prefs()).intervalMin;
}

export async function listHosts() {
  const rows = await db.all(`SELECT h.*, (SELECT COUNT(*) FROM drives d WHERE d.host_id = h.id AND d.archived = 0) AS drive_count,
    (SELECT COUNT(*) FROM drives d WHERE d.host_id = h.id AND d.archived = 0 AND d.grade = 'unhealthy') AS unhealthy,
    (SELECT COUNT(*) FROM drives d WHERE d.host_id = h.id AND d.archived = 0 AND d.grade = 'replace_soon') AS replace_soon
    FROM hosts h ORDER BY h.local DESC, h.name`);
  // With this server's own drives turned off, its host is only shown while it still has drives from before.
  const shown = rows.filter((h) => !h.local || config.localDrives || h.drive_count > 0);
  // This server's machine with the updates-only agent on it is one machine: the agent's host is marked as
  // its twin, so Hosts shows one row and This Server's Updates tab shows the agent's updates.
  const local = shown.find((h) => h.local);
  const twin = local && sameMachine(local, shown);
  return Promise.all(shown.map(async (h) => publicHost(h, { interval: await intervalFor(h), reading: await readingFor(h), ...(twin && h.id === twin.id ? { twin_of: local.id } : {}), ...(twin && h.id === local.id ? { twin_id: twin.id, kind: hostKind(twin).kind || 'machine', virt: hostKind(twin).type } : {}) })));
}

// The agent host on the same machine as this server: same host name, reporting updates.
export function sameMachine(local, hosts) {
  const name = String(local?.hostname || '').toLowerCase();
  return (name && hosts.find((x) => !x.local && String(x.hostname || '').toLowerCase() === name && String(x.agent_info || '').includes('packages'))) || null;
}

// ---- agents ---------------------------------------------------------------------------------------
export async function createHost(name) {
  const key = 'bda_' + crypto.randomBytes(30).toString('base64url');
  const h = { id: newId('h_'), name: String(name || 'New host').trim().slice(0, 80) || 'New host', key_hash: sha256(key), key_prefix: key.slice(0, 10), created_at: Date.now() };
  await db.run('INSERT INTO hosts(id, name, local, key_hash, key_prefix, created_at, update_policy) VALUES(?,?,0,?,?,?,?)', [h.id, h.name, h.key_hash, h.key_prefix, h.created_at, NEW_HOST_POLICY]);
  return { host: publicHost(await db.get('SELECT * FROM hosts WHERE id = ?', [h.id])), key };
}

export async function newHostKey(id) {
  const key = 'bda_' + crypto.randomBytes(30).toString('base64url');
  await db.run('UPDATE hosts SET key_hash = ?, key_prefix = ?, key_replaced = 1 WHERE id = ? AND local = 0', [sha256(key), key.slice(0, 10), id]);
  return key;
}

export async function agentAuth(req) {
  const h = String(req.headers.authorization || '');
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!token.startsWith('bda_')) throw new HttpError(401, 'This agent key isn’t valid. Copy it again from Hosts in BmhDrives.');
  const host = await db.get('SELECT * FROM hosts WHERE key_hash = ? AND local = 0', [sha256(token)]);
  if (!host) throw new HttpError(401, 'This agent key isn’t valid. Copy it again from Hosts in BmhDrives.');
  if (host.disabled) throw new HttpError(403, 'This host is turned off in BmhDrives.');
  if (host.key_replaced) await db.run('UPDATE hosts SET key_replaced = 0 WHERE id = ?', [host.id]); // the new key is in use
  return host;
}

// ZFS pools and RAID arrays: healthy is ONLINE (zfs), healthy, clean or active (mdraid, Storage Spaces).
export const poolBad = (p) => Boolean(p?.health) && !['online', 'healthy', 'clean', 'active'].includes(String(p.health).toLowerCase());
// The disk a member path is on, read from the path itself: /dev/sda3 is on /dev/sda, /dev/nvme0n1p2 on /dev/nvme0n1.
export const diskOfPath = (p) => /^(\/dev\/(?:sd|vd|hd|xvd)[a-z]+)\d*$/.exec(p || '')?.[1] || /^(\/dev\/nvme\d+n\d+)(?:p\d+)?$/.exec(p || '')?.[1] || null;
// The drive a pool member sits on: by the disk the agent resolved for it (agent 1.0.2 and later), by a
// partition of a whole-disk path, or by the serial number in a /dev/disk/by-id name.
export function memberDrive(m, drives) {
  if (!m) return null;
  const disk = m.disk || diskOfPath(m.path);
  if (disk) { const d = drives.find((x) => x.device === disk); if (d) return d; }
  const id = /\/by-id\/[^/]*$/.test(m.path || '') ? m.path.split('/').pop().replace(/-part\d+$/, '') : '';
  return id ? drives.find((x) => x.serial && x.serial.length >= 6 && id.endsWith(`_${x.serial}`)) || null : null;
}
// "The tank pool", but "TheWarehouse pool" when the name already starts with The.
export const poolTitle = (p) => `${/^[Tt]he(?:[\s_-]|[A-Z])/.test(p.name) ? '' : 'The '}${p.name} ${p.kind === 'zfs' ? 'pool' : 'array'}`;

// A pool or array that is degraded (or worse) is news once, including one that was already degraded
// when BmhDrives first saw it; so is one that's healthy again. What was told is kept per host.
async function poolChanges(host, after, drives = []) {
  const key = `pools_told:${host.id}`;
  const told = await settings.get(key, {});
  const next = {};
  for (const p of [...(after.pools || []), ...(after.arrays || [])]) {
    const health = String(p.health || '').toLowerCase();
    if (poolBad(p)) {
      next[p.name] = health;
      if (told[p.name] === health) continue;
      const bad = (p.members || []).filter((m) => typeof m === 'object' && m.state && !/^(ONLINE|AVAIL|INUSE)$/i.test(m.state));
      const which = bad.map((m) => { const d = memberDrive(m, drives); return `${d ? `${d.label || d.model || d.device} (${d.device})` : m.disk || m.path}: ${String(m.state).toLowerCase()}`; });
      await emit('pool_degraded', { level: /faulted|unavail|removed|failed/i.test(health) ? 'critical' : 'warning', host, title: `${poolTitle(p)} on ${host.name} is ${health}`,
        message: [which.join('\n'), p.scan ? `${/in progress/i.test(p.scan) ? 'Now' : 'Last scrub'}: ${String(p.scan).split('\n')[0]}` : null, 'Check it on the host, and replace the drive that is failing.'].filter(Boolean).join('\n') });
    } else if (told[p.name]) {
      await emit('pool_ok', { level: 'positive', host, title: `${poolTitle(p)} on ${host.name} is healthy again` });
    }
  }
  if (JSON.stringify(next) !== JSON.stringify(told)) await settings.set(key, next);
  // Nearly full (90%): told once, and again only after it has dropped below 85%.
  const fkey = `pools_full:${host.id}`;
  const full = await settings.get(fkey, {});
  const nextFull = {};
  for (const p of after.pools || []) {
    if (!(p.size > 0 && p.used != null)) continue;
    const share = p.used / p.size;
    if (share >= 0.9) {
      nextFull[p.name] = true;
      if (!full[p.name]) await emit('pool_full', { level: share >= 0.95 ? 'critical' : 'warning', host, title: `${poolTitle(p)} on ${host.name} is ${Math.round(share * 100)}% full`, message: 'A pool slows down as it fills and stops writing when it’s full. Free some space or add drives before it fills.' });
    } else if (full[p.name] && share >= 0.85) nextFull[p.name] = true;
  }
  if (JSON.stringify(nextFull) !== JSON.stringify(full)) await settings.set(fkey, nextFull);
}

// A report from an agent or from this server's own collector.
export async function receiveReport(host, report, ip = null, secure = null) {
  if (!report || !Array.isArray(report.drives)) throw new HttpError(400, 'The report couldn’t be read.');
  if (report.drives.length > MAX_DRIVES) throw new HttpError(400, `A host can report up to ${MAX_DRIVES} drives.`);
  const sys = report.system || {};
  const now = Date.now();
  const wasOffline = host.offline;
  // A resilver or rebuild under way gets its progress and estimate; one that has finished is news.
  if (report.storage && typeof report.storage === 'object') await (await import('./rebuild.js')).trackRebuilds(host, report.storage, now, { offsetMin: typeof sys.utc_offset_min === 'number' && Math.abs(sys.utc_offset_min) <= 14 * 60 ? sys.utc_offset_min : null }).catch((e) => log.warn(`${host.name}: rebuild watch: ${e.message}`));
  await db.run(`UPDATE hosts SET hostname = ?, platform = ?, os = ?, arch = ?, agent_version = ?, smartctl = ?, ip = COALESCE(?, ip), system = ?, storage = COALESCE(?, storage),
    error = ?, last_seen = ?, last_report = ?, offline = 0 WHERE id = ?`, [
    String(sys.hostname || '').slice(0, 120) || null, String(sys.platform || '').slice(0, 40) || null, String(sys.os || '').slice(0, 120) || null, String(sys.arch || '').slice(0, 20) || null,
    String(report.agent_version || config.version).slice(0, 20), report.smartctl ? String(report.smartctl).slice(0, 20) : null, ip, JSON.stringify(sys).slice(0, 20000),
    report.storage ? JSON.stringify(report.storage).slice(0, 500000) : null, report.error ? String(report.error).slice(0, 500) : null, now, now, host.id,
  ]);
  const a = report.agent && typeof report.agent === 'object' ? report.agent : null;
  const info = a ? JSON.stringify({
    version: String(a.version || '').slice(0, 20), caps: Array.isArray(a.caps) ? a.caps.slice(0, 20).map((c) => String(c).slice(0, 20)) : [],
    url: String(a.url || '').slice(0, 200), pinned: Boolean(a.pinned), trusted: typeof a.trusted === 'boolean' ? a.trusted : null, node: String(a.node || '').slice(0, 20), started_at: Number(a.started_at) || null,
    rss: Number(a.rss) || null, managed: a.managed ? String(a.managed).slice(0, 20) : null, report_ms: Number(report.took_ms) || null,
    updates_allowed: Boolean(a.updates_allowed), drives: a.drives !== false, checks: a.checks !== false,
    allowed_modes: Array.isArray(a.allowed_modes) ? a.allowed_modes.filter((m) => ['security', 'all'].includes(m)) : null, reboots: a.reboots !== false,
    addon: a.addon && typeof a.addon === 'object' && a.addon.version ? { version: String(a.addon.version).slice(0, 20), latest: a.addon.latest ? String(a.addon.latest).slice(0, 20) : null, update_available: Boolean(a.addon.update_available), auto_update: Boolean(a.addon.auto_update) } : null,
    virt: a.virt && typeof a.virt === 'object' && ['machine', 'vm', 'container'].includes(a.virt.kind) ? { kind: a.virt.kind, type: a.virt.type ? String(a.virt.type).slice(0, 30) : null } : null,
  }) : null;
  await db.run('UPDATE hosts SET secure = COALESCE(?, secure), agent_info = COALESCE(?, agent_info) WHERE id = ?', [secure == null ? null : secure ? 1 : 0, info, host.id]);
  if (report.storage) {
    const drives = await db.all('SELECT id, device, label, model, serial FROM drives WHERE host_id = ? AND archived = 0', [host.id]);
    await poolChanges(host, report.storage, drives).catch((e) => log.warn(`${host.name}: ${e.message}`));
  }
  const fresh = await db.get('SELECT * FROM hosts WHERE id = ?', [host.id]);
  if (wasOffline) await emit('host_back', { level: 'positive', host: fresh, title: `${fresh.name} is reporting again` });
  const { anyRunning } = await ingestReport(fresh, report);
  // Each drive's time awake and asleep, where the host leaves sleeping drives asleep.
  await (await import('./power.js')).notePower(fresh, now).catch((e) => log.warn(`${fresh.name}: power: ${e.message}`));
  // A burn-in's surface scans: their progress, and the end of one moves the burn-in on.
  // A spare from the shelf that this host now uses is In Use.
  await (await import('./spares.js')).linkInUse(fresh.id, now).catch((e) => log.warn(`${fresh.name}: spares: ${e.message}`));
  const B = await import('./burnin.js');
  if (Array.isArray(report.scans)) await B.ingestScans(fresh, report.scans.slice(0, 50)).catch((e) => log.warn(`${fresh.name}: burn-in: ${e.message}`));
  await B.tick().catch(() => {});
  // While a self-test or a surface scan runs, report every minute so progress and the result show up quickly.
  const interval = await intervalFor(fresh);
  const reading = await readingFor(fresh);
  return { next_report_s: anyRunning || (await B.scanning(fresh.id)) ? 60 : interval * 60, options: hostOptions(fresh), reading, standby: reading.standby };
}

export async function touch(host, secure = null) {
  await db.run('UPDATE hosts SET last_seen = ?, secure = COALESCE(?, secure) WHERE id = ?', [Date.now(), secure == null ? null : secure ? 1 : 0, host.id]);
  if (host.offline) {
    await db.run('UPDATE hosts SET offline = 0 WHERE id = ?', [host.id]);
    await emit('host_back', { level: 'positive', host, title: `${host.name} is reporting again` });
  }
}

// ---- commands -----------------------------------------------------------------------------------------
const waiters = new Map(); // host id -> Set of resolve functions (agents waiting in a long poll)

export async function queueCommand(hostId, { action, drive = null, args = {}, testId = null }) {
  const c = { id: newId('c_'), host_id: hostId, drive_id: drive?.id || null, test_id: testId, action, args: JSON.stringify(args), status: 'pending', created_at: Date.now() };
  await db.run('INSERT INTO commands(id, host_id, drive_id, test_id, action, args, status, created_at) VALUES(?,?,?,?,?,?,?,?)',
    [c.id, c.host_id, c.drive_id, c.test_id, c.action, c.args, c.status, c.created_at]);
  const host = await db.get('SELECT * FROM hosts WHERE id = ?', [hostId]);
  if (host?.local) setImmediate(() => runLocalCommands().catch((e) => log.warn(`local command: ${e.message}`)));
  else for (const wake of waiters.get(hostId) || []) wake();
  return c;
}

// Agent long poll: answers at once with waiting work, or after up to `wait` seconds.
export async function poll(host, wait = 25) {
  const take = async () => {
    // An update restarts the agent: hand it out after everything else in the batch.
    const rows = await db.all("SELECT * FROM commands WHERE host_id = ? AND status = 'pending' ORDER BY action = 'update', created_at LIMIT 20", [host.id]);
    if (!rows.length) return [];
    // Only what is still pending is handed out: a command cancelled meanwhile (a stopped burn-in) never goes.
    const mine = [];
    for (const r of rows) if ((await db.run("UPDATE commands SET status = 'sent', sent_at = ? WHERE id = ? AND status = 'pending'", [Date.now(), r.id])).changes) mine.push(r);
    return mine.map((r) => ({ id: r.id, action: r.action, args: parseJson(r.args, {}) }));
  };
  let out = await take();
  if (out.length || wait <= 0) return out;
  await new Promise((resolve) => {
    const set = waiters.get(host.id) || new Set();
    waiters.set(host.id, set);
    const done = () => { clearTimeout(t); set.delete(done); resolve(); };
    const t = setTimeout(done, Math.min(55, wait) * 1000);
    set.add(done);
  });
  out = await take();
  return out;
}

const resultWaiters = new Map(); // command id -> resolve, for a caller waiting on the answer (a power check)

export async function commandResult(host, id, { ok, message }) {
  const c = await db.get('SELECT * FROM commands WHERE id = ? AND host_id = ?', [id, host.id]);
  if (!c) throw new HttpError(404, 'That command wasn’t found.');
  await db.run('UPDATE commands SET status = ?, done_at = ?, result = ? WHERE id = ?', [ok ? 'done' : 'error', Date.now(), String(message || '').slice(0, 1000), id]);
  const waiting = resultWaiters.get(id);
  if (waiting) { resultWaiters.delete(id); waiting({ ok, message: String(message || '') }); }
  if (c.action === 'power') return;
  bus.emit('command_result', { host, command: c, ok, message: String(message || '') });
  if (c.action === 'os_update' || c.action === 'updates_check') return;
  if (c.action === 'surface_scan' || c.action === 'surface_scan_stop') {
    await (await import('./burnin.js')).commandDone(c, ok).catch((e) => log.warn(`burn-in: ${e.message}`));
    bus.emit('changed', { kinds: ['tests'], host: host.id });
    return;
  }
  if (c.test_id) {
    if (ok && c.action === 'test') await db.run("UPDATE tests SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'", [Date.now(), c.test_id]);
    else if (ok && c.action === 'abort') await db.run("UPDATE tests SET status = 'aborted', finished_at = ?, message = 'Stopped from BmhDrives.' WHERE id = ? AND status IN ('queued','running')", [Date.now(), c.test_id]);
    else if (!ok) {
      await db.run("UPDATE tests SET status = 'error', finished_at = ?, message = ? WHERE id = ? AND status = 'queued'", [Date.now(), String(message || 'The drive refused the self-test.').slice(0, 500), c.test_id]);
      const d = await db.get('SELECT * FROM drives WHERE id = ?', [c.drive_id]);
      if (d) await emit('test_failed', { level: 'warning', drive: d, host, title: `Self-test didn’t start: ${driveName(d)} on ${host.name}`, message: [String(message || ''), 'Check that the host is reporting, then try again.'].filter(Boolean).join('\n') });
    }
  }
  if (c.action === 'update') {
    // The agent says "Updated to 1.0.8, now connected over HTTPS; restarting": the title takes the version, the rest is the body.
    const said = String(message || '').replace(/; restarting$/, '');
    const version = ok && said.match(/^Updated to ([^,]+)/i)?.[1];
    const rest = version ? said.replace(/^Updated to [^,]+,?\s*/i, '') : '';
    await emit('agent_update', { level: ok ? 'positive' : 'warning', host, title: !ok ? `Agent update failed on ${host.name}` : version ? `${host.name} agent updated to ${version}` : `${host.name} agent: ${said}`,
      message: !ok ? [String(message || ''), 'Reinstall it with the command on Add Host.'].filter(Boolean).join('\n') : rest ? `${rest[0].toUpperCase()}${rest.slice(1)}.` : '' });
    bus.emit('changed', { kinds: ['drives'], host: host.id });
  }
  bus.emit('changed', { kinds: ['tests'], host: host.id });
}

// The last update asked of each agent, for the Hosts page.
export async function lastUpdates() {
  const rows = await db.all("SELECT host_id, status, result, created_at, done_at FROM commands WHERE action = 'update' AND id IN (SELECT id FROM commands c2 WHERE c2.action = 'update' AND c2.host_id = commands.host_id ORDER BY created_at DESC LIMIT 1)");
  return Object.fromEntries(rows.map((r) => [r.host_id, r]));
}

// Whether a self-test can be asked of this drive now. Checked before the wake prompt too, so nobody is
// asked to wake a drive that would be refused anyway.
export async function checkTestable(drive, kind = 'short', { burnin = false } = {}) {
  if (!['short', 'long', 'conveyance'].includes(kind)) throw new HttpError(400, 'Choose a short or long test.');
  // A burn-in runs its own self-tests in turn: no other one starts on the drive in between.
  if (!burnin && await db.get("SELECT id FROM burnins WHERE drive_id = ? AND status = 'running'", [drive.id])) throw new HttpError(409, 'A burn-in is running on this drive. Its self-tests run as part of it.');
  if (drive.missing) throw new HttpError(409, 'This drive is missing from its host, so it can’t be tested.');
  if (drive.test_running) throw new HttpError(409, 'A self-test is already running on this drive. Wait for it to finish or stop it.');
  if (drive.tests_supported === 0 || drive.tests_supported === false) throw new HttpError(409, 'This drive doesn’t support self-tests. Its health is still read with every report.');
  const busy = await db.get("SELECT id FROM tests WHERE drive_id = ? AND status IN ('queued','running','until_awake')", [drive.id]);
  if (busy) throw new HttpError(409, 'A self-test is already waiting or running on this drive.');
  // A host that isn't reporting can't start it: say so now, not with an error 30 minutes later.
  const host = await db.get('SELECT name, offline, disabled FROM hosts WHERE id = ?', [drive.host_id]);
  if (host?.disabled) throw new HttpError(409, `${host.name} is turned off in BmhDrives, so it can’t start a self-test.`);
  if (host?.offline) throw new HttpError(409, `${host.name} isn’t reporting, so it can’t start a self-test now. Try again when it’s back.`);
}

// Starts a self-test (or queues it for the drive's host). Returns the test row.
export async function requestTest(drive, kind, { by = 'system', scheduleId = null, untilAwake = false, wakeAt = null, burnin = false } = {}) {
  await checkTestable(drive, kind, { burnin });
  const raw = await db.get('SELECT json FROM drive_raw WHERE drive_id = ?', [drive.id]);
  const baseline = raw ? testLogSignature(selfTests(parseJson(raw.json, {})).log) : null;
  const t = { id: newId('t_'), drive_id: drive.id, kind, source: scheduleId ? 'schedule' : 'manual', schedule_id: scheduleId, requested_by: by, requested_at: Date.now(), status: untilAwake ? 'until_awake' : 'queued', hours: drive.power_on_hours ?? null };
  t.wake_at = untilAwake ? wakeAt : null;
  await db.run('INSERT INTO tests(id, drive_id, kind, source, schedule_id, requested_by, requested_at, status, hours, baseline, wake_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
    [t.id, t.drive_id, t.kind, t.source, t.schedule_id, t.requested_by, t.requested_at, t.status, t.hours, baseline, t.wake_at]);
  if (!untilAwake) await queueCommand(drive.host_id, { action: 'test', drive, testId: t.id, args: { device: { name: drive.device, type: drive.dev_type }, kind } });
  bus.emit('changed', { kinds: ['tests'], drive: drive.id });
  return t;
}

// Self-tests that waited for a sleeping drive start once a reading finds it spinning.
export async function startWaitingTests(hostId) {
  const waiting = await db.all("SELECT t.id AS test_id, t.kind, d.* FROM tests t JOIN drives d ON d.id = t.drive_id WHERE t.status = 'until_awake' AND d.host_id = ? AND d.asleep = 0 AND d.missing = 0", [hostId]);
  await startWaiting(waiting, 'is spinning');
  if (waiting.length) bus.emit('changed', { kinds: ['tests'], host: hostId });
}

// "Wait, then wake": self-tests whose wait is over start now, waking their drive.
export async function wakeDueTests(now = Date.now()) {
  // Only on hosts that are reporting: on one that isn't, the test waits (and is skipped 7 days after its wake time).
  const due = await db.all(`SELECT t.id AS test_id, t.kind, d.* FROM tests t JOIN drives d ON d.id = t.drive_id JOIN hosts h ON h.id = d.host_id
    WHERE t.status = 'until_awake' AND t.wake_at IS NOT NULL AND t.wake_at <= ? AND d.missing = 0 AND h.offline = 0 AND h.disabled = 0`, [now]);
  await startWaiting(due, 'waited long enough: waking it for');
  if (due.length) bus.emit('changed', { kinds: ['tests'] });
  return due.length;
}

async function startWaiting(rows, why) {
  for (const w of rows) {
    const hostId = w.host_id;
    const raw = await db.get('SELECT json FROM drive_raw WHERE drive_id = ?', [w.id]);
    const baseline = raw ? testLogSignature(selfTests(parseJson(raw.json, {})).log) : null;
    await db.run("UPDATE tests SET status = 'queued', baseline = ?, hours = COALESCE(?, hours) WHERE id = ? AND status = 'until_awake'", [baseline, w.power_on_hours ?? null, w.test_id]);
    await queueCommand(hostId, { action: 'test', drive: w, testId: w.test_id, args: { device: { name: w.device, type: w.dev_type }, kind: w.kind } });
    log.info(`${driveName(w)} ${why} its waiting ${w.kind} self-test`);
  }
}

export async function abortTest(drive, by = 'system') {
  const t = await db.get("SELECT * FROM tests WHERE drive_id = ? AND status IN ('queued','running','until_awake') ORDER BY requested_at DESC LIMIT 1", [drive.id]);
  if (t?.status === 'until_awake') {
    await db.run("UPDATE tests SET status = 'aborted', finished_at = ?, message = 'Cancelled while waiting for the drive to spin up.' WHERE id = ?", [Date.now(), t.id]);
    bus.emit('changed', { kinds: ['tests'], drive: drive.id });
    return;
  }
  if (t?.status === 'queued') {
    const cancelled = await db.run("UPDATE commands SET status = 'error', result = 'Cancelled' WHERE test_id = ? AND status = 'pending'", [t.id]);
    await db.run("UPDATE tests SET status = 'aborted', finished_at = ?, message = 'Cancelled before it started.' WHERE id = ?", [Date.now(), t.id]);
    // The host already took the start command: stop the test on the drive too.
    if (!cancelled.changes) await queueCommand(drive.host_id, { action: 'abort', drive, testId: t.id, args: { device: { name: drive.device, type: drive.dev_type }, by } });
    bus.emit('changed', { kinds: ['tests'], drive: drive.id });
    return;
  }
  if (!drive.test_running && !t) throw new HttpError(409, 'No self-test is running on this drive.');
  await queueCommand(drive.host_id, { action: 'abort', drive, testId: t?.id || null, args: { device: { name: drive.device, type: drive.dev_type }, by } });
}

// Which of these drives are spun down right now, asked without waking them. Only hard drives spin
// down. A host that can't be asked (offline, or an agent without the 'power' ability) answers from
// its last reading.
export async function sleepingDrives(drives) {
  const asleep = new Set();
  const byHost = new Map();
  for (const d of drives) {
    if (d.type !== 'hdd' || d.missing) continue;
    if (!byHost.has(d.host_id)) byHost.set(d.host_id, []);
    byHost.get(d.host_id).push(d);
  }
  await Promise.all([...byHost].map(async ([hostId, list]) => {
    const host = await db.get('SELECT * FROM hosts WHERE id = ?', [hostId]);
    const devices = list.map((d) => ({ name: d.device, type: d.dev_type }));
    let idx = null;
    try {
      if (host?.local && config.localDrives) {
        idx = [];
        for (const [i, dev] of devices.entries()) if ((await collector.powerState(dev)) === 'standby') idx.push(i); // one at a time
      } else if (host && !host.local && !host.offline && !host.disabled && parseJson(host.agent_info, {})?.caps?.includes('power')) {
        idx = await askAgentPower(host.id, devices);
      }
    } catch (e) { log.warn(`power check on ${host?.name}: ${e.message}`); idx = null; }
    if (idx) for (const i of idx) asleep.add(list[i].id);
    else for (const d of list) if (d.asleep) asleep.add(d.id);
  }));
  return asleep;
}

async function askAgentPower(hostId, devices, waitMs = 15000) {
  const c = await queueCommand(hostId, { action: 'power', args: { devices } });
  const answer = await new Promise((resolve) => {
    const t = setTimeout(() => { resultWaiters.delete(c.id); resolve(null); }, waitMs);
    resultWaiters.set(c.id, (r) => { clearTimeout(t); resolve(r); });
  });
  if (!answer) {
    await db.run("UPDATE commands SET status = 'error', result = 'No answer in time' WHERE id = ? AND status IN ('pending','sent')", [c.id]);
    return null;
  }
  if (!answer.ok) return null;
  return answer.message.split(',').filter(Boolean).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n < devices.length);
}

export async function requestReport(hostId, { fresh = true } = {}) {
  await queueCommand(hostId, { action: 'report', args: { fresh } });
}

// ---- this server's own drives ----------------------------------------------------------------------------
let localRunning = false;
let localTimer = null;
let localNext = 0;

export async function localHost() {
  let h = await db.get('SELECT * FROM hosts WHERE local = 1');
  if (!h) {
    const sys = collector.system();
    const id = newId('h_');
    await db.run('INSERT INTO hosts(id, name, local, created_at, update_policy) VALUES(?,?,1,?,?)', [id, config.isAddon ? 'Home Assistant' : sys.hostname || 'This Server', Date.now(), NEW_HOST_POLICY]);
    h = await db.get('SELECT * FROM hosts WHERE id = ?', [id]);
  }
  return h;
}

export async function collectLocal({ fresh = false } = {}) {
  if (localRunning) return;
  localRunning = true;
  let next = 15 * 60;
  try {
    const h = await localHost();
    if (h.disabled) return;
    const o = hostOptions(h);
    const r = await readingFor(h);
    let report;
    try {
      report = await collector.collect({ extra: [...config.extraDevices, ...o.extra], exclude: o.exclude, standby: r.standby, withStorage: o.storage, fresh, scanHours: r.scan_hours, wakeHours: r.wake_hours });
      report.scan_ok = true;
    } catch (e) {
      report = { drives: [], system: collector.system(), error: e.message };
    }
    report.agent_version = config.version;
    report.scans = collector.scanList();
    // In the Home Assistant app the container's own system (Alpine) says little: name the OS Home Assistant runs.
    const haOs = config.localUpdates ? parseJson(h.updates, null)?.os?.name : null;
    if (haOs && report.system) report.system = { ...report.system, os: haOs };
    const out = await receiveReport(h, report, null);
    next = out.next_report_s;
  } catch (e) {
    log.warn(`reading this server’s drives failed: ${e.message}`);
  } finally {
    localRunning = false;
    scheduleLocal(next);
  }
}

function scheduleLocal(seconds) {
  clearTimeout(localTimer);
  localNext = Date.now() + seconds * 1000;
  localTimer = setTimeout(() => collectLocal(), seconds * 1000);
}

// One runner at a time: a call while it works asks it to look again when it finishes.
let localCommandsBusy = false;
let localCommandsAgain = false;
async function runLocalCommands() {
  if (localCommandsBusy) { localCommandsAgain = true; return; }
  localCommandsBusy = true;
  try {
    do { localCommandsAgain = false; await runLocalBatch(); } while (localCommandsAgain);
  } finally { localCommandsBusy = false; }
}

async function runLocalBatch() {
  const h = await localHost();
  const rows = await db.all("SELECT * FROM commands WHERE host_id = ? AND status = 'pending' ORDER BY created_at", [h.id]);
  let report = false; let fresh = false;
  for (const c of rows) {
    // Claim it: skip a command that was cancelled or taken since the list was read.
    const claimed = await db.run("UPDATE commands SET status = 'sent', sent_at = ? WHERE id = ? AND status = 'pending'", [Date.now(), c.id]);
    if (!claimed.changes) continue;
    const a = parseJson(c.args, {});
    if (c.action === 'report' && a.fresh !== false) fresh = true;
    // Home Assistant's own updates (the app): checked and installed here, the install in the background.
    if (c.action === 'os_update' || c.action === 'updates_check') {
      const U = await import('./updates.js');
      U.runLocalCommand(h, c, (r) => commandResult(h, c.id, r)).catch((e) => { log.warn(`local ${c.action}: ${e.message}`); commandResult(h, c.id, { ok: false, message: e.message }).catch(() => {}); });
      continue;
    }
    try {
      let said = 'Done';
      if (c.action === 'test') await collector.startTest(a.device, a.kind);
      else if (c.action === 'abort') await collector.abortTest(a.device);
      else if (c.action === 'surface_scan') {
        if (!config.localDrives) throw new Error('Reading this server’s own drives is off.');
        if (a.mode === 'write' && !config.localWriteScans) throw new Error('Write scans aren’t allowed on this machine: set WRITE_SCANS=allow for BmhDrives (write_scans in the Home Assistant app) and restart it. Nothing was written.');
        said = (await collector.startScan(a)).message;
      }
      else if (c.action === 'surface_scan_stop') said = collector.stopScan(a.id).message;
      await commandResult(h, c.id, { ok: true, message: said });
    } catch (e) {
      await commandResult(h, c.id, { ok: false, message: e.message });
    }
    report = true;
  }
  if (report) setTimeout(() => collectLocal({ fresh }), 5000);
}

export function startLocal() {
  if (!config.localDrives) { log.info('reading this server’s own drives is off (LOCAL_DRIVES=off)'); return; }
  // A surface scan on this server's own drives that moves on or finishes is read soon, so its burn-in goes on.
  collector.onScanChange(() => setTimeout(() => collectLocal(), 2000));
  setTimeout(() => collectLocal(), 3000);
}

// ---- offline check ---------------------------------------------------------------------------------------
export async function offlineCheck() {
  const p = await prefs();
  for (const h of await db.all('SELECT * FROM hosts WHERE offline = 0 AND disabled = 0 AND last_seen IS NOT NULL')) {
    if (h.local && !config.localDrives) continue;
    if (h.away_until && Date.now() < h.away_until) continue; // restarting after updates
    const interval = await intervalFor(h);
    const limit = (p.offlineAfterMin || interval * 3 + 5) * 60000;
    if (Date.now() - h.last_seen < limit) continue;
    await db.run('UPDATE hosts SET offline = 1 WHERE id = ?', [h.id]);
    await emit('host_offline', { level: 'warning', host: h, title: `${h.name} stopped reporting`, message: `No report since ${new Date(h.last_seen).toLocaleString()}.\nCheck that the host and its agent are running.` });
  }
}

// ---- agent updates ------------------------------------------------------------------------------------
// The agent this server hands out, with a checksum per file: an agent replaces its files only when
// every download matches.
const AGENT_FILES = ['agent.js', 'collector.js', 'package.json'];
export function agentRelease() {
  const files = {};
  for (const f of AGENT_FILES) files[f] = crypto.createHash('sha256').update(fs.readFileSync(path.join(config.agentDir, f))).digest('hex');
  const version = JSON.parse(fs.readFileSync(path.join(config.agentDir, 'package.json'), 'utf8')).version;
  return { version, files };
}

// Where an agent should connect: the same machine name or address it uses now, over HTTPS with
// this server's pinned key. Null when HTTPS is off or the agent is already there.
export function secureAddressFor(agentUrl) {
  if (!tlsState.enabled || !agentUrl) return null;
  let u;
  try { u = new URL(agentUrl); } catch { return null; }
  if (u.protocol === 'https:') return null;
  const host = u.hostname.includes(':') && !u.hostname.startsWith('[') ? `[${u.hostname}]` : u.hostname;
  return { url: `https://${host}:${tlsState.port}${u.pathname.replace(/\/+$/, '')}`, pin: tlsState.own ? '' : tlsState.pin };
}

export async function requestUpdate(hostId, { secure = true } = {}) {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [hostId]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  if (h.local) throw new HttpError(400, 'This server reads its own drives; it updates with BmhDrives itself.');
  const info = parseJson(h.agent_info, null);
  if (!info?.caps?.includes('update')) throw new HttpError(409, `The agent on ${h.name} is too old to update itself. Run the install command from Add Host on that machine once; after that, updates are one click.`);
  const rel = agentRelease();
  const args = { version: rel.version };
  // A Docker agent from 1.0.4 keeps updates in its /state volume and takes them like any other agent.
  const selfUpdating = info.managed === 'docker' && info.caps.includes('self-update');
  const container = !selfUpdating && (info.managed === 'homeassistant' || info.managed === 'docker' || PLATFORM_APP.has(h.platform));
  const behind = newer(rel.version, info.version); // never send an older agent than the one running
  if (!container && behind) args.files = rel.files;
  let move = secure ? secureAddressFor(info.url) : null;
  const reinstall = info.managed === 'homeassistant' ? `In Home Assistant, enter the HTTPS address and pin from Add Host in the BmhDrives Agent app’s configuration.`
    : info.managed === 'docker' ? `Recreate the agent’s container with the HTTPS address and pin from Add Host.`
      : `Run the HTTPS install command from Add Host on ${h.name} once; after that, updates are one click.`;
  // A pin sent over plain HTTP proves nothing (anyone on the network could send their own), so agents
  // refuse it: a plain-HTTP agent moves to HTTPS only with a certificate the system trusts, or by reinstalling.
  if (move?.pin) {
    if (!args.files) throw new HttpError(409, `${h.name} connects over plain HTTP. A pinned key can’t be sent safely over plain HTTP. ${reinstall}`);
    move = null;
  }
  if (move) Object.assign(args, move);
  // Agents take new code only over HTTPS that the install command set up: one on plain HTTP with nowhere
  // to move, or moved to HTTPS by a message over plain HTTP, must be installed again.
  if (args.files && ((!args.url && !String(info.url || '').startsWith('https:')) || info.trusted === false)) {
    throw new HttpError(409, `The agent on ${h.name} wasn’t installed with the HTTPS command, and agents take new code only over HTTPS that the install command set up. ${reinstall}`);
  }
  const howToUpdate = info.managed === 'docker' ? `${h.name} runs the agent in Docker: pull the new bmhdrives-agent image and recreate the container.` : `${h.name} runs the agent as a Home Assistant app: update it in Home Assistant.`;
  if (!args.files && !args.url) throw new HttpError(409, container && behind ? howToUpdate : `${h.name} is already up to date${h.secure ? ' and encrypted' : ''}.`);
  // Asked twice in a row (a double press, Update Agents right after Update): the first one is still on its way.
  if (await db.get("SELECT id FROM commands WHERE host_id = ? AND action = 'update' AND status IN ('pending','sent') AND created_at > ?", [h.id, Date.now() - 10 * 60000])) {
    throw new HttpError(409, `The agent on ${h.name} was just asked to update. It restarts once it has.`);
  }
  await queueCommand(h.id, { action: 'update', args });
  return { queued: true, version: args.files ? rel.version : null, url: args.url || null };
}
const PLATFORM_APP = new Set(['homeassistant']);

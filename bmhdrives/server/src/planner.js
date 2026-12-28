// The replacement plan: when each drive will likely need replacing, and why, beside its warranty.
//
// What it goes by, most certain first: the drive's grade now (Unhealthy or Replace Soon: now), a trend that
// reaches a worse grade (a damage counter rising, life used on an SSD), and for a hard drive its age: past
// 5 years powered on (or Older Than in Settings) failure rates climb, so that's when to plan one. A drive
// with none of these has no estimate yet. The plan reads what BmhDrives already has: nothing is asked of a drive.
import { db, prefs, parseJson } from './db.js';
import { publicDrive } from './drives.js';
import { duration } from './trends.js';
import { shelfSpares, spareFor } from './spares.js';

const DAY = 86400000;
const HOURS_YEAR = 8766;
const HDD_LIFE_YEARS = 5;

// One drive's line: when (ms, or null), how sure (now, trend, age), and why in a few words.
export function planFor(d, { maxAgeYears = 0, now = Date.now(), pool = null } = {}) {
  // Its pool says it's failing (degraded, faulted, removed) though the drive's own SMART reads fine.
  if (pool && d.grade !== 'unhealthy') return { when: now, basis: 'now', why: `${pool.state} in ${pool.name}${d.grade === 'replace_soon' ? '' : ', though its own health reads fine'}` };
  const reason = (d.reasons || []).find((r) => r.level === d.grade)?.text || null;
  if (d.grade === 'unhealthy') return { when: now, basis: 'now', why: reason ? `Unhealthy: ${reason}` : 'Unhealthy' };
  if (d.grade === 'replace_soon') return { when: now, basis: 'now', why: reason ? `Replace Soon: ${reason}` : 'Replace Soon' };
  const t = (d.trends || []).filter((x) => x.eta_days != null).sort((a, b) => a.eta_days - b.eta_days)[0];
  if (t) {
    const to = t.eta_grade === 'unhealthy' ? 'Unhealthy' : 'Replace Soon';
    return { when: now + t.eta_days * DAY, basis: 'trend', why: `${t.title}: ${to} in ${duration(t.eta_days)} at this rate` };
  }
  if (d.type === 'hdd' && d.power_on_hours != null) {
    const years = maxAgeYears > 0 ? maxAgeYears : HDD_LIFE_YEARS;
    const left = years * HOURS_YEAR - d.power_on_hours;
    // Powered on all the time is the usual case for a server's drive; a drive that sleeps ages slower.
    // Already past it: worth planning for, though nothing is wrong with the drive today.
    if (left <= 0) return { when: now, basis: 'aged', why: `${Math.floor(d.power_on_hours / HOURS_YEAR)} years powered on, past the ${years} when failure rates climb` };
    return { when: now + left * 3600000, basis: 'age', why: `${years} years powered on in ${duration(left / 24)}` };
  }
  if (d.wear_pct != null && d.wear_pct > 0) return { when: null, basis: 'none', why: `${Math.round(d.wear_pct)}% of its rated life used, too slowly to estimate yet` };
  return { when: null, basis: 'none', why: null };
}

// Drives that a pool or array marks as failing: ZFS members not ONLINE, RAID members marked faulty.
const diskOf = (path) => /^(\/dev\/(?:sd|vd|hd|xvd)[a-z]+)\d*$/.exec(path || '')?.[1] || /^(\/dev\/nvme\d+n\d+)(?:p\d+)?$/.exec(path || '')?.[1] || null;
const WORD = { degraded: 'Degraded', faulted: 'Faulted', removed: 'Removed', unavail: 'Unavailable', faulty: 'Faulty' };
async function poolProblems(drives) {
  const out = new Map();
  for (const h of await db.all('SELECT id, storage FROM hosts WHERE storage IS NOT NULL AND disabled = 0')) {
    const st = parseJson(h.storage, null) || {};
    const pools = [...(st.pools || []), ...(st.arrays || []).map((a) => ({ ...a, members: (a.members || []).map((m) => (typeof m === 'string' ? { path: m } : m)) }))];
    for (const p of pools) {
      for (const m of p.members || []) {
        const state = String(m.state || '').toLowerCase();
        if (!WORD[state]) continue;
        const disk = m.disk || diskOf(m.path);
        const id = /\/by-id\/[^/]*$/.test(m.path || '') ? m.path.split('/').pop().replace(/-part\d+$/, '') : '';
        const d = drives.find((x) => x.host_id === h.id && ((disk && x.device === disk) || (id && x.serial && x.serial.length >= 6 && id.endsWith(`_${x.serial}`))));
        if (d) out.set(d.id, { name: p.name, state: WORD[state] });
      }
    }
  }
  return out;
}

export async function replacementPlan(now = Date.now()) {
  const p = await prefs();
  const rows = await db.all(`SELECT d.*, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id WHERE d.archived = 0 ORDER BY h.name, d.device`);
  const drives = rows.map((r) => publicDrive(r)).filter((d) => !d.virtual);
  const bad = await poolProblems(drives);
  const list = drives.map((d) => {
    const plan = planFor(d, { maxAgeYears: p.maxAgeYears, now, pool: bad.get(d.id) });
    const end = d.warranty_until ? Date.parse(`${d.warranty_until}T23:59:59`) : null;
    // A drive likely to need replacing while its warranty still runs: worth claiming before it ends.
    const warranty = end == null ? null : { until: d.warranty_until, ended: end < now, covers: plan.when != null && plan.when <= end && end >= now };
    return {
      id: d.id, name: String(d.label || d.model || d.device || 'Drive').replace(/\s+/g, ' ').trim(), model: d.model && d.model.replace(/\s+/g, ' ').trim(), device: d.device, host_id: d.host_id, host_name: d.host_name, type: d.type, capacity: d.capacity, grade: d.grade,
      missing: d.missing, power_on_hours: d.power_on_hours, wear_pct: d.wear_pct, ...plan, warranty, model_rate: d.model_rate,
    };
  });
  const RANK = { now: 0, aged: 1 };
  list.sort((a, b) => (RANK[a.basis] ?? 2) - (RANK[b.basis] ?? 2) || (a.when ?? Infinity) - (b.when ?? Infinity) || a.name.localeCompare(b.name));
  // A spare on the shelf for each drive to replace now, the most urgent first, each spare offered once.
  const shelf = await shelfSpares();
  for (const x of list) {
    if (!['now', 'aged'].includes(x.basis)) continue;
    const s = spareFor(x, shelf);
    if (!s) continue;
    shelf.splice(shelf.indexOf(s), 1);
    x.spare = { id: s.id, model: s.model, serial: s.serial, capacity: s.capacity, location: s.location };
  }
  const year = now + 365 * DAY;
  return {
    drives: list,
    counts: { now: list.filter((x) => x.basis === 'now').length, aged: list.filter((x) => x.basis === 'aged').length, year: list.filter((x) => !['now', 'aged'].includes(x.basis) && x.when != null && x.when <= year).length, later: list.filter((x) => x.when != null && x.when > year).length, unknown: list.filter((x) => x.when == null).length },
    hdd_life_years: p.maxAgeYears > 0 ? p.maxAgeYears : HDD_LIFE_YEARS,
    spares_on_shelf: (await shelfSpares()).length,
  };
}

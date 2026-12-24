// The replacement plan: when each drive will likely need replacing, and why, beside its warranty.
//
// What it goes by, most certain first: the drive's grade now (Unhealthy or Replace Soon: now), a trend that
// reaches a worse grade (a damage counter rising, life used on an SSD), and for a hard drive its age: past
// 5 years powered on (or Older Than in Settings) failure rates climb, so that's when to plan one. A drive
// with none of these has no estimate yet. The plan reads what BmhDrives already has: nothing is asked of a drive.
import { db, prefs } from './db.js';
import { publicDrive } from './drives.js';
import { duration } from './trends.js';

const DAY = 86400000;
const HOURS_YEAR = 8766;
const HDD_LIFE_YEARS = 5;

// One drive's line: when (ms, or null), how sure (now, trend, age), and why in a few words.
export function planFor(d, { maxAgeYears = 0, now = Date.now() } = {}) {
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
    return { when: now + Math.max(0, left) * 3600000, basis: 'age', why: left > 0 ? `${years} years powered on in ${duration(left / 24)}` : `Past ${years} years powered on` };
  }
  if (d.wear_pct != null && d.wear_pct > 0) return { when: null, basis: 'none', why: `${Math.round(d.wear_pct)}% of its rated life used, too slowly to estimate yet` };
  return { when: null, basis: 'none', why: null };
}

export async function replacementPlan(now = Date.now()) {
  const p = await prefs();
  const rows = await db.all(`SELECT d.*, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id WHERE d.archived = 0 ORDER BY h.name, d.device`);
  const drives = rows.map((r) => publicDrive(r)).filter((d) => !d.virtual);
  const list = drives.map((d) => {
    const plan = planFor(d, { maxAgeYears: p.maxAgeYears, now });
    const end = d.warranty_until ? Date.parse(`${d.warranty_until}T23:59:59`) : null;
    // A drive likely to need replacing while its warranty still runs: worth claiming before it ends.
    const warranty = end == null ? null : { until: d.warranty_until, ended: end < now, covers: plan.when != null && plan.when <= end && end >= now };
    return {
      id: d.id, name: d.label || d.model || d.device || 'Drive', model: d.model, host_id: d.host_id, host_name: d.host_name, type: d.type, capacity: d.capacity, grade: d.grade,
      missing: d.missing, power_on_hours: d.power_on_hours, wear_pct: d.wear_pct, ...plan, warranty,
    };
  });
  list.sort((a, b) => (a.when ?? Infinity) - (b.when ?? Infinity) || a.name.localeCompare(b.name));
  const year = now + 365 * DAY;
  return {
    drives: list,
    counts: { now: list.filter((x) => x.basis === 'now').length, year: list.filter((x) => x.basis !== 'now' && x.when != null && x.when <= year).length, later: list.filter((x) => x.when != null && x.when > year).length, unknown: list.filter((x) => x.when == null).length },
    hdd_life_years: p.maxAgeYears > 0 ? p.maxAgeYears : HDD_LIFE_YEARS,
  };
}

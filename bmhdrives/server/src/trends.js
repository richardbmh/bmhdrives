// Trends: where a drive is heading, from its own history.
//
// The grade says how a drive is now. A trend says where it's going: how fast an SSD uses up its
// rated life, whether damaged sectors keep growing, whether it runs warmer than it did, and, at
// that pace, when it will cross the line into Replace Soon or Unhealthy. A trend is a projection
// from the drive's history, never a grade: it can't make a drive Replace Soon by itself.
//
// Each trend: { key, level: 'warning' | 'info', title, text, eta_days, eta_grade }
//   warning  the drive will likely cross into a worse grade within WARN_DAYS, or damage is growing
//   info     worth knowing, nothing to do yet
import { createRequire } from 'node:module';
import { db, prefs, parseJson } from './db.js';
import { emit, driveName } from './events.js';

const require = createRequire(import.meta.url);
const META = require('./data/attributes.json');
const DAY = 86400000;
export const WARN_DAYS = 90;
const MONTH = 30.44;

// Damage counters: any growth is a bad sign, and the failure-rate tables say where Unhealthy starts.
const COUNTERS = {
  ATA: [['5', 'Reallocated sectors'], ['197', 'Pending sectors'], ['198', 'Uncorrectable sectors'], ['187', 'Uncorrectable errors'], ['10', 'Spin retries']],
  NVMe: [['media_errors', 'Media errors']],
  SCSI: [['scsi_grown_defect_list', 'Grown defects']],
};
const SCSI_LIMIT = { scsi_grown_defect_list: 40 }; // matches health.js

function bucketRate(meta, v) {
  for (const [lo, hi, rate] of meta?.thresholds || []) if (lo <= v && v <= hi) return rate;
  return null;
}

// The lowest value above `now` at which the grade becomes Unhealthy, and that value's failure rate.
export function unhealthyAt(protocol, key, now) {
  if (protocol === 'SCSI') return SCSI_LIMIT[key] > now ? { value: SCSI_LIMIT[key], rate: null } : null;
  if (protocol === 'NVMe') return key === 'media_errors' && now < 1 ? { value: 1, rate: null } : null;
  const meta = META.ata[key];
  if (!meta?.critical || meta.display !== 'raw') return null;
  for (const [lo, hi, rate] of meta.thresholds || []) {
    if (rate < 0.10 || hi <= now) continue;
    for (let v = Math.max(lo, now + 1); v <= Math.min(hi, Math.max(lo, now + 1) + 2); v++) {
      const r = bucketRate(meta, v);
      if (r != null && r >= 0.10) return { value: v, rate: r };
    }
  }
  return null;
}

export function duration(days) {
  if (days < 1.5) return 'about a day';
  if (days < 14) return `about ${Math.round(days)} days`;
  if (days < 60) return `about ${Math.round(days / 7)} weeks`;
  if (days < 548) return `about ${Math.round(days / MONTH)} months`;
  const y = days / 365.25;
  return `about ${y < 10 ? Math.round(y * 2) / 2 : Math.round(y)} years`.replace('.5 years', '½ years');
}
const monthYear = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const per = (n) => (n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);

// Rate per day between the oldest and newest points of a series ([ts, value] sorted by ts).
function slope(points) {
  if (points.length < 2) return null;
  const [t0, v0] = points[0]; const [t1, v1] = points[points.length - 1];
  const days = (t1 - t0) / DAY;
  return days > 0 ? { perDay: (v1 - v0) / days, days, from: v0, to: v1 } : null;
}

// Pure: every trend for one drive, from its history. Used by updateTrends and the tests.
//   drive    { protocol, type, grade, temp, power_on_hours }
//   readings [{ ts, power_on_hours, wear_pct, attrs }] oldest first, the last ~180 days
//   temps    { recent: { avg, max, n }, before: { avg, n } } last 7 days and the 30 days before
export function analyze({ drive, readings = [], temps = null, rules = {}, now = Date.now(), unit = 'C' }) {
  const out = [];
  const grade = drive.grade || 'healthy';
  const worseThan = (g) => ['healthy', 'replace_soon', 'unhealthy'].indexOf(grade) < ['healthy', 'replace_soon', 'unhealthy'].indexOf(g);
  const eta = (days) => (Number.isFinite(days) && days > 0 ? days : null);

  // SSD life used.
  const wearLimit = rules.nvmeWearPct ?? 90;
  const wear = readings.filter((r) => r.wear_pct != null && r.ts >= now - 180 * DAY).map((r) => [r.ts, r.wear_pct]);
  const w = slope(wear);
  // Wear moves in whole percents: a week at least, so one rounding step can't pass for a fast pace.
  if (w && w.to > w.from && w.days >= 7 && (w.days >= 30 || w.to - w.from >= 2)) {
    const perMonth = w.perDay * MONTH;
    const target = w.to < wearLimit ? wearLimit : 100;
    const days = w.to < 100 ? eta((target - w.to) / w.perDay) : null;
    const g = target === 100 ? 'unhealthy' : 'replace_soon';
    const tail = days == null ? '' : days > 3650 ? ` At this pace it won’t reach ${target}% for more than 10 years.`
      : ` At this pace it reaches ${target}%${target === 100 ? ', the end of its rated life,' : ' (Replace Soon)'} in ${duration(days)} (${monthYear(now + days * DAY)}).`;
    out.push({ key: 'wear', level: days != null && days <= WARN_DAYS && worseThan(g) ? 'warning' : 'info', title: 'Life used rising',
      text: `${per(perMonth)}% a month (now ${w.to}%).${tail}`, eta_days: days != null && days <= 3650 ? Math.round(days) : null, eta_grade: days != null ? g : null });
  }

  // Damage counters.
  for (const [key, name] of COUNTERS[drive.protocol] || []) {
    const series = readings.filter((r) => r.attrs?.[key] != null && r.ts >= now - 90 * DAY).map((r) => [r.ts, Number(r.attrs[key])]);
    if (series.length < 2) continue;
    const latest = series[series.length - 1][1];
    const month = series.filter(([t]) => t >= now - 31 * DAY);
    const base = month.length >= 2 ? month : series;
    const s = slope(base);
    if (!s || s.to <= s.from) continue;
    const grew = s.to - s.from;
    const span = s.days < 25 ? `in ${duration(s.days).replace('about ', '')}` : s.days <= 35 ? 'in the last 30 days' : `in the last ${Math.round(s.days / MONTH)} months`;
    // Hard-drive failure odds don't apply to SSDs: they get the trend without a projected grade.
    const line = grade !== 'unhealthy' && !(drive.type && drive.type !== 'hdd' && drive.protocol === 'ATA') ? unhealthyAt(drive.protocol, key, latest) : null;
    const days = line && s.perDay > 0 ? eta((line.value - latest) / s.perDay) : null;
    const where = line ? `${line.value}${line.rate != null ? `, where ${Math.round(line.rate * 100)}% of drives fail within a year` : ''}` : '';
    const tail = days != null && days <= 3650 ? ` At this pace it reaches ${where} (Unhealthy) in ${duration(days)}.` : '';
    out.push({ key: `attr:${key}`, level: 'warning', title: `${name} rising`, text: `${grew} more ${span} (now ${latest}).${tail}`,
      eta_days: days != null && days <= 3650 ? Math.round(days) : null, eta_grade: days != null && days <= 3650 ? 'unhealthy' : null });
  }

  // Temperature: this week against the month before.
  if (temps?.recent?.n >= 24 && temps?.before?.n >= 72) {
    const limit = drive.type === 'hdd' ? rules.tempLimitHdd ?? 55 : rules.tempLimitSsd ?? 70;
    const rise = temps.recent.avg - temps.before.avg;
    const close = temps.recent.max >= limit - 3 && temps.recent.max <= limit;
    if (rise >= 3 || close) {
      const t = (c) => (unit === 'F' ? `${Math.round(c * 9 / 5 + 32)} °F` : `${Math.round(c)} °C`);
      const d = unit === 'F' ? `${Math.round(rise * 9 / 5)} °F` : `${Math.round(rise)} °C`;
      const first = rise >= 3 ? `Running ${d} warmer than the month before` : 'Running close to its heat limit';
      out.push({ key: 'temp', level: close ? 'warning' : 'info', title: rise >= 3 ? 'Running warmer' : 'Close to its heat limit',
        text: `${first}: averaging ${t(temps.recent.avg)} this week, peaking at ${t(temps.recent.max)} (limit ${t(limit)}). Check its airflow and fans.`, eta_days: null, eta_grade: close ? 'replace_soon' : null });
    }
  }

  // Age limit, when one is set.
  if (rules.maxAgeYears > 0 && drive.power_on_hours != null) {
    const limitH = rules.maxAgeYears * 8766;
    const hrs = readings.filter((r) => r.power_on_hours != null && r.ts >= now - 90 * DAY).map((r) => [r.ts, r.power_on_hours]);
    const s = slope(hrs);
    const perDay = s && s.days >= 7 && s.perDay > 0 ? Math.min(24, s.perDay) : 24;
    if (drive.power_on_hours < limitH) {
      const days = (limitH - drive.power_on_hours) / perDay;
      if (days <= 365) {
        out.push({ key: 'age', level: days <= WARN_DAYS ? 'warning' : 'info', title: 'Nearing the age limit',
          text: `Reaches ${rules.maxAgeYears} years of power-on time in ${duration(days)} (${monthYear(now + days * DAY)}).`, eta_days: Math.round(days), eta_grade: 'replace_soon' });
      }
    }
  }

  for (const t of out) t.eta_text = t.eta_days != null ? duration(t.eta_days) : null;
  return out.sort((a, b) => (a.level === 'warning' ? 0 : 1) - (b.level === 'warning' ? 0 : 1) || (a.eta_days ?? 1e9) - (b.eta_days ?? 1e9));
}

// Works out a drive's trends from the database, saves them on the drive, and sends a notification
// when a warning trend is new (once per drive and trend in 30 days).
export async function updateTrends(driveId, host, { notify = true } = {}) {
  const d = await db.get('SELECT * FROM drives WHERE id = ?', [driveId]);
  if (!d) return [];
  const p = await prefs();
  const now = Date.now();
  const readings = (await db.all('SELECT ts, power_on_hours, wear_pct, attrs FROM readings WHERE drive_id = ? AND ts >= ? ORDER BY ts', [driveId, now - 180 * DAY]))
    .map((r) => {
      const attrs = parseJson(r.attrs, {});
      return { ...r, attrs, wear_pct: r.wear_pct ?? (attrs.percentage_used != null ? Number(attrs.percentage_used) : null) };
    });
  const recent = await db.get('SELECT AVG(temp) AS avg, MAX(temp) AS max, COUNT(*) AS n FROM temps WHERE drive_id = ? AND ts >= ?', [driveId, now - 7 * DAY]);
  const before = await db.get('SELECT AVG(temp) AS avg, COUNT(*) AS n FROM temps WHERE drive_id = ? AND ts >= ? AND ts < ?', [driveId, now - 37 * DAY, now - 7 * DAY]);
  const list = analyze({ drive: d, readings, temps: { recent, before }, rules: p, now, unit: p.tempUnit });
  await db.run('UPDATE drives SET trends = ? WHERE id = ?', [JSON.stringify(list), driveId]);
  if (notify) {
    const old = new Set(parseJson(d.trends, []).filter((t) => t.level === 'warning').map((t) => t.key));
    for (const t of list.filter((x) => x.level === 'warning' && !old.has(x.key))) {
      const title = `${driveName(d)} on ${host?.name || 'its host'}: ${t.title.toLowerCase()}`;
      const sent = await db.get("SELECT id FROM events WHERE kind = 'trend' AND drive_id = ? AND title = ? AND ts > ?", [driveId, title, now - 30 * DAY]);
      if (sent) continue;
      await emit('trend', { level: 'warning', drive: d, host, title, message: `${t.text}\nKeep backups current and plan a replacement.` });
    }
  }
  return list;
}

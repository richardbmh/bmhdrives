// Power and spin-down: how much of the time each hard drive sleeps, how often it spins up, roughly what
// the drives draw and cost to run, and a notification for a hard drive that never spins down.
//
// Sleep is only known on a host that leaves sleeping drives asleep (Leave Sleeping Drives Asleep): there
// a reading tells awake from asleep without waking the drive. Each report adds the time since the last
// one to the drive's awake or asleep total for the day. Elsewhere a reading would wake the drive, so the
// drive is counted as spinning. Spin-ups come from the drive's own Start/Stop Count (and head loads from
// Load Cycle Count) in its history. The watts are estimates, set in Settings → General → Power.
import { db, prefs, settings } from './db.js';
import { emit, driveName } from './events.js';
import { isVirtual } from './drives.js';

const DAY = 86400000;
const dayKey = (ts) => { const d = new Date(ts); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
// The gap a report stands for: at most three hours, so a host that was off for a day isn't counted as awake all day.
const MAX_GAP = 3 * 3600000;

// After a report is taken in: each drive it read (or found asleep) adds the time since the last report.
export async function notePower(host, startedAt, now = Date.now()) {
  const { readingFor } = await import('./hosts.js');
  const watched = Boolean((await readingFor(host)).standby);
  const drives = await db.all('SELECT id, asleep, power_at, model FROM drives WHERE host_id = ? AND archived = 0 AND missing = 0 AND last_seen >= ?', [host.id, startedAt]);
  for (const d of drives) {
    if (isVirtual(d)) continue;
    if (!watched) { if (d.power_at) await db.run('UPDATE drives SET power_at = NULL WHERE id = ?', [d.id]); continue; }
    const gap = d.power_at ? now - d.power_at : 0;
    if (gap > 0 && gap <= MAX_GAP) {
      const s = Math.round(gap / 1000);
      await db.run(`INSERT INTO power_days(drive_id, day, awake_s, asleep_s) VALUES(?,?,?,?)
        ON CONFLICT(drive_id, day) DO UPDATE SET awake_s = awake_s + excluded.awake_s, asleep_s = asleep_s + excluded.asleep_s`, [d.id, dayKey(now), d.asleep ? 0 : s, d.asleep ? s : 0]);
    }
    await db.run('UPDATE drives SET power_at = ? WHERE id = ?', [now, d.id]);
  }
}

// The watts a drive draws, spinning and asleep. A 2.5-inch hard drive draws about a third of a 3.5-inch one.
export function wattsFor(d, p) {
  if (d.type === 'hdd') {
    const small = /2\.5/.test(d.form_factor || '');
    return { awake: small ? p.wattsHdd / 3 : p.wattsHdd, asleep: small ? p.wattsHddAsleep / 3 : p.wattsHddAsleep };
  }
  const w = d.type === 'nvme' ? p.wattsNvme : p.wattsSsd;
  return { awake: w, asleep: w };
}

// Spin-ups (Start/Stop Count, attribute 4) and head loads (Load Cycle Count, 193) a day, over the last `days`.
// Only the first and last readings that carry the counter are read: the page and the metrics ask for every
// hard drive at once, and a week of readings each would be a lot to read every time.
async function cyclesPerDay(driveId, days, now) {
  const since = now - days * DAY;
  const ends = async (k) => {
    const q = (dir) => db.get(`SELECT ts, json_extract(attrs, '$."${k}"') AS v FROM readings WHERE drive_id = ? AND ts >= ? AND json_valid(attrs) AND json_extract(attrs, '$."${k}"') IS NOT NULL ORDER BY ts ${dir} LIMIT 1`, [driveId, since]);
    const [a, z] = [await q('ASC'), await q('DESC')];
    return [a, z].filter((r) => r && Number.isFinite(Number(r.v))).map((r) => [r.ts, Number(r.v)]);
  };
  const rate = (pts) => {
    if (pts.length < 2) return null;
    const span = (pts[pts.length - 1][0] - pts[0][0]) / DAY;
    if (span < 1) return null; // under a day of history says too little
    return Math.max(0, (pts[pts.length - 1][1] - pts[0][1]) / span);
  };
  return { spin_ups: rate(await ends('4')), head_loads: rate(await ends('193')) };
}

// One drive's power: the share of the time it slept (null where it isn't watched), spin-ups a day, and
// the estimated draw and its cost a month.
export async function powerOf(d, { p = null, days = 7, now = Date.now() } = {}) {
  p = p || (await prefs());
  if (!d || isVirtual(d) || d.missing) return null;
  const since = dayKey(now - (days - 1) * DAY);
  const t = await db.get('SELECT COALESCE(SUM(awake_s), 0) AS awake, COALESCE(SUM(asleep_s), 0) AS asleep, COUNT(*) AS n FROM power_days WHERE drive_id = ? AND day >= ?', [d.id, since]);
  const watchedS = t.awake + t.asleep;
  const hdd = d.type === 'hdd';
  const asleepShare = hdd && watchedS >= 6 * 3600 ? t.asleep / watchedS : null;
  const w = wattsFor(d, p);
  const avg = hdd && asleepShare != null ? w.awake * (1 - asleepShare) + w.asleep * asleepShare : w.awake;
  const kwhMonth = (avg * 24 * 30.44) / 1000;
  const cycles = hdd ? await cyclesPerDay(d.id, days, now) : { spin_ups: null, head_loads: null };
  return {
    watched: watchedS > 0, watched_hours: Math.round(watchedS / 360) / 10, asleep_share: asleepShare == null ? null : Math.round(asleepShare * 1000) / 1000,
    asleep_now: Boolean(d.asleep), spin_ups_per_day: cycles.spin_ups == null ? null : Math.round(cycles.spin_ups * 10) / 10,
    head_loads_per_day: cycles.head_loads == null ? null : Math.round(cycles.head_loads * 10) / 10,
    watts: Math.round(avg * 10) / 10, kwh_month: Math.round(kwhMonth * 10) / 10, cost_month: p.powerPrice > 0 ? Math.round(kwhMonth * p.powerPrice * 100) / 100 : null,
    // A week watched, nearly all of it, and never once asleep.
    never_sleeps: hdd && watchedS >= days * DAY * 0.8 / 1000 && t.asleep === 0,
  };
}

// Every drive's power, and the totals: for the Drives page and the metrics.
export async function powerOverview(now = Date.now()) {
  const p = await prefs();
  const rows = await db.all('SELECT d.*, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id WHERE d.archived = 0 AND d.missing = 0 AND h.disabled = 0');
  const drives = [];
  for (const d of rows) {
    if (isVirtual(d)) continue;
    const x = await powerOf(d, { p, now });
    if (x) drives.push({ id: d.id, name: driveName(d), host_id: d.host_id, host_name: d.host_name, type: d.type, ...x });
  }
  const sum = (k) => Math.round(drives.reduce((a, x) => a + (x[k] || 0), 0) * 100) / 100;
  return {
    price: p.powerPrice, currency: p.powerCurrency, watts: sum('watts'), kwh_month: sum('kwh_month'), cost_month: p.powerPrice > 0 ? sum('cost_month') : null,
    hard_drives: drives.filter((x) => x.type === 'hdd').length, asleep_now: drives.filter((x) => x.type === 'hdd' && x.asleep_now).length,
    watched: drives.some((x) => x.watched), never_sleeps: drives.filter((x) => x.never_sleeps).map((x) => x.id), drives,
  };
}

// Twice a day: a hard drive that hasn't spun down in the days set in Settings is news once, and again only
// after it has slept. Only drives on hosts that leave sleeping drives asleep are watched.
export async function sleepCheck(now = Date.now()) {
  const p = await prefs();
  const told = await settings.get('no_sleep_told', {});
  const next = {};
  if (p.sleepAlertDays > 0) {
    const rows = await db.all("SELECT d.*, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id WHERE d.type = 'hdd' AND d.archived = 0 AND d.missing = 0 AND h.disabled = 0");
    for (const d of rows) {
      if (isVirtual(d)) continue;
      const x = await powerOf(d, { p, days: p.sleepAlertDays, now });
      if (!x?.never_sleeps) continue;
      next[d.id] = true;
      if (told[d.id]) continue;
      const w = wattsFor(d, p);
      await emit('drive_no_sleep', {
        level: 'warning', drive: d, title: `${driveName(d)} on ${d.host_name} hasn’t spun down in ${p.sleepAlertDays} day${p.sleepAlertDays === 1 ? '' : 's'}`,
        message: `It was spinning at every reading. Asleep it would draw about ${Math.round((w.awake - w.asleep) * 10) / 10} W less and run cooler.\nCheck the host’s spin-down setting, or turn this off in Settings → General → Power.`,
      });
    }
  }
  if (JSON.stringify(next) !== JSON.stringify(told)) await settings.set('no_sleep_told', next);
}

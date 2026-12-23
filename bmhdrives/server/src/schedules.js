// Self-test schedules: "a long test on every drive on the first Sunday of the month at 02:00".
// Times are the server's local time (the TZ setting in Docker; Home Assistant sets it for the app).
import { db, newId, parseJson, prefs } from './db.js';
import { HttpError } from './http.js';
import { requestTest, wakeDueTests } from './hosts.js';
import { publicDrive } from './drives.js';
import { bus, emit, driveName } from './events.js';
import { logger } from './log.js';

const log = logger('schedules');

export function publicSchedule(s) {
  return { ...s, enabled: Boolean(s.enabled), wake_drives: Boolean(s.wake_drives), targets: parseJson(s.targets, { all: true }), last_skipped: parseJson(s.last_skipped, []) };
}

export function cleanSchedule(b) {
  const kind = ['short', 'long'].includes(b.kind) ? b.kind : null;
  if (!kind) throw new HttpError(400, 'Choose a short or long test.');
  const frequency = ['daily', 'weekly', 'monthly'].includes(b.frequency) ? b.frequency : null;
  if (!frequency) throw new HttpError(400, 'Choose how often: daily, weekly or monthly.');
  const time = String(b.time || '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(400, 'Enter a time such as 02:00.');
  const weekday = frequency === 'weekly' || (frequency === 'monthly' && b.monthday == null) ? Number(b.weekday ?? 0) : null;
  if (weekday != null && !(weekday >= 0 && weekday <= 6)) throw new HttpError(400, 'Choose a day of the week.');
  // Monthly: a date (1–28) or "the first <weekday>".
  const monthday = frequency === 'monthly' && b.monthday != null ? Number(b.monthday) : null;
  const everyMonths = frequency === 'monthly' ? Number(b.every_months ?? 1) : 1;
  // Sleeping drives: wait (null), wait this many days then wake (1–6), or wake at once (wake_drives).
  const wakeAfter = b.wake_drives === true || b.wake_after_days == null || b.wake_after_days === '' ? null : Number(b.wake_after_days);
  if (wakeAfter != null && !(Number.isInteger(wakeAfter) && wakeAfter >= 1 && wakeAfter <= 6)) throw new HttpError(400, 'Wake drives after 1 to 6 days.');
  if (!(Number.isInteger(everyMonths) && everyMonths >= 1 && everyMonths <= 12)) throw new HttpError(400, 'Choose every 1 to 12 months.');
  if (monthday != null && !(monthday >= 1 && monthday <= 28)) throw new HttpError(400, 'Choose a day of the month from 1 to 28.');
  const t = b.targets || { all: true };
  const targets = t.all ? { all: true } : {
    hosts: (Array.isArray(t.hosts) ? t.hosts : []).map(String).slice(0, 500),
    drives: (Array.isArray(t.drives) ? t.drives : []).map(String).slice(0, 2000),
    types: (Array.isArray(t.types) ? t.types : []).filter((x) => ['hdd', 'ssd', 'nvme'].includes(x)),
  };
  if (!targets.all && !targets.hosts.length && !targets.drives.length && !targets.types.length) throw new HttpError(400, 'Choose which drives to test.');
  return { name: String(b.name || '').trim().slice(0, 80) || `${kind === 'long' ? 'Long' : 'Short'} self-test, ${frequency}`, enabled: b.enabled === false ? 0 : 1, wake_drives: b.wake_drives === true ? 1 : 0, wake_after_days: wakeAfter, kind, frequency, weekday, monthday, every_months: everyMonths, time, targets };
}

// The next run after `from`, in local time.
// Every N months: not before the month N after the last run.
export function nextRun(s, from = Date.now()) {
  const [hh, mm] = s.time.split(':').map(Number);
  const n = s.frequency === 'monthly' ? Math.max(1, Number(s.every_months) || 1) : 1;
  if (n > 1 && s.last_run) { const l = new Date(s.last_run); from = Math.max(from, new Date(l.getFullYear(), l.getMonth() + n, 1).getTime() - 1); }
  const d = new Date(from);
  for (let i = 0; i < 800; i++) {
    const c = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, hh, mm, 0, 0);
    if (c.getTime() <= from) continue;
    if (s.frequency === 'daily') return c.getTime();
    if (s.frequency === 'weekly' && c.getDay() === s.weekday) return c.getTime();
    if (s.frequency === 'monthly') {
      if (s.monthday != null && c.getDate() === s.monthday) return c.getTime();
      if (s.monthday == null && c.getDay() === s.weekday && c.getDate() <= 7) return c.getTime();
    }
  }
  return null;
}

export async function saveSchedule(id, b) {
  const s = cleanSchedule(b);
  const next = s.enabled ? nextRun(s) : null;
  if (id) {
    const old = await db.get('SELECT last_run FROM schedules WHERE id = ?', [id]);
    const nx = s.enabled ? nextRun({ ...s, last_run: old?.last_run }) : null;
    await db.run('UPDATE schedules SET name = ?, enabled = ?, wake_drives = ?, wake_after_days = ?, kind = ?, frequency = ?, weekday = ?, monthday = ?, every_months = ?, time = ?, targets = ?, next_run = ? WHERE id = ?',
      [s.name, s.enabled, s.wake_drives, s.wake_after_days, s.kind, s.frequency, s.weekday, s.monthday, s.every_months, s.time, JSON.stringify(s.targets), nx, id]);
  } else {
    id = newId('s_');
    await db.run('INSERT INTO schedules(id, name, enabled, wake_drives, wake_after_days, kind, frequency, weekday, monthday, every_months, time, targets, next_run, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [id, s.name, s.enabled, s.wake_drives, s.wake_after_days, s.kind, s.frequency, s.weekday, s.monthday, s.every_months, s.time, JSON.stringify(s.targets), next, Date.now()]);
  }
  bus.emit('changed', { kinds: ['schedules'] });
  return publicSchedule(await db.get('SELECT * FROM schedules WHERE id = ?', [id]));
}

export async function setEnabled(id, enabled) {
  const s = await db.get('SELECT * FROM schedules WHERE id = ?', [id]);
  if (!s) throw new HttpError(404, 'That schedule wasn’t found.');
  await db.run('UPDATE schedules SET enabled = ?, next_run = ? WHERE id = ?', [enabled ? 1 : 0, enabled ? nextRun(publicSchedule(s)) : null, id]);
  bus.emit('changed', { kinds: ['schedules'] });
  return publicSchedule(await db.get('SELECT * FROM schedules WHERE id = ?', [id]));
}

export async function targetDrives(targets) {
  const all = (await db.all('SELECT * FROM drives WHERE archived = 0 AND missing = 0')).map((d) => publicDrive(d));
  // A virtual machine's own disks (QEMU and the like) can't run a self-test of their own: a schedule
  // leaves them out unless they're chosen one by one. The drive behind them is tested on its host.
  const real = all.filter((d) => !d.virtual || targets.drives?.includes(d.id));
  if (targets.all) return real;
  return real.filter((d) => targets.drives?.includes(d.id) || targets.hosts?.includes(d.host_id) || targets.types?.includes(d.type));
}

export async function runSchedule(s, by = 'schedule') {
  const drives = await targetDrives(publicSchedule(s).targets);
  let started = 0; let waiting = 0; const skipped = [];
  const p = await prefs();
  // A sleeping hard drive isn't woken for a scheduled self-test (the test waits until it spins up),
  // unless the schedule's owner chose "Wake spun-down drives" for it.
  const waitForSpin = (d) => p.standby && !s.wake_drives && d.type === 'hdd' && d.asleep;
  for (const d of drives) {
    // Spare drives that a test could push further: one already failing gets no scheduled long test
    // (back it up first; a test can still be started by hand), and a hot drive waits for the next run.
    const limit = d.type === 'hdd' ? p.tempLimitHdd : p.tempLimitSsd;
    if (s.kind === 'long' && d.grade === 'unhealthy') { skipped.push(`${d.name}: Unhealthy, so no scheduled long test. Back it up first.`); continue; }
    if (d.temp != null && limit && d.temp > limit) { skipped.push(`${d.name}: running hot (${p.tempUnit === 'F' ? `${Math.round(d.temp * 9 / 5 + 32)} °F` : `${d.temp} °C`}), so it waits for the next run.`); continue; }
    try {
      const wait = by === 'schedule' && waitForSpin(d);
      await requestTest(d, s.kind, { by, scheduleId: s.id, untilAwake: wait, wakeAt: wait && s.wake_after_days ? Date.now() + s.wake_after_days * 86400000 : null });
      if (wait) waiting++; else started++;
    } catch (e) { skipped.push(`${d.name}: ${e.message}`); }
  }
  const ran = Date.now();
  await db.run('UPDATE schedules SET last_run = ?, next_run = ?, last_skipped = ? WHERE id = ?', [ran, s.enabled ? nextRun({ ...publicSchedule(s), last_run: ran }) : null, JSON.stringify(skipped.slice(0, 200)), s.id]);
  log.info(`${s.name}: started ${started} self-test(s)${waiting ? `, ${waiting} waiting for a sleeping drive` : ''}${skipped.length ? `, skipped ${skipped.length}` : ''}`);
  bus.emit('changed', { kinds: ['schedules', 'tests'] });
  return { started, waiting, skipped };
}

// A self-test waiting for a drive that stays asleep is given up after 7 days.
const WAIT_MS = 7 * 86400000;
// A queued self-test whose command no host ran (offline, or the agent restarted first) is given up after 30 minutes.
const START_MS = 30 * 60000;
const MISSED_MS = 2 * 3600000; // a run missed by more than this (BmhDrives was off) waits for its next time

export async function scheduleTick() {
  await wakeDueTests();
  const stale = await db.run("UPDATE tests SET status = 'aborted', finished_at = ?, message = 'Skipped: the drive stayed asleep for 7 days.' WHERE status = 'until_awake' AND wake_at IS NULL AND requested_at < ?", [Date.now(), Date.now() - WAIT_MS]);
  const lost = await db.run("UPDATE tests SET status = 'aborted', finished_at = ?, message = 'Skipped: its host wasn’t reporting when the drive was due to be woken.' WHERE status = 'until_awake' AND wake_at IS NOT NULL AND wake_at < ?", [Date.now(), Date.now() - WAIT_MS]);
  if (stale.changes || lost.changes) bus.emit('changed', { kinds: ['tests'] });
  // d.* brings the drive's own id as `id`; the test's id is test_id.
  const stuck = await db.all(`SELECT d.*, t.id AS test_id, h.name AS host_name FROM tests t JOIN drives d ON d.id = t.drive_id JOIN hosts h ON h.id = d.host_id
    WHERE t.status = 'queued' AND t.started_at IS NULL
    AND COALESCE((SELECT MAX(c.created_at) FROM commands c WHERE c.test_id = t.id AND c.action = 'test'), t.requested_at) < ?`, [Date.now() - START_MS]);
  for (const s of stuck) {
    await db.run("UPDATE commands SET status = 'error', result = 'Not started in time' WHERE test_id = ? AND status IN ('pending','sent')", [s.test_id]);
    await db.run("UPDATE tests SET status = 'error', finished_at = ?, message = 'The host didn’t start this self-test within 30 minutes.' WHERE id = ? AND status = 'queued'", [Date.now(), s.test_id]);
    await emit('test_failed', { level: 'warning', drive: s, title: `Self-test didn’t start: ${driveName(s)} on ${s.host_name}`, message: 'Check that the host is reporting, then try again.' });
  }
  if (stuck.length) bus.emit('changed', { kinds: ['tests'] });
  const due = await db.all('SELECT * FROM schedules WHERE enabled = 1 AND next_run IS NOT NULL AND next_run <= ?', [Date.now()]);
  for (const s of due) {
    // Missed while BmhDrives was off: don't start hours-long tests at a time nobody chose.
    if (Date.now() - s.next_run > MISSED_MS) {
      const next = nextRun(publicSchedule(s));
      await db.run('UPDATE schedules SET next_run = ? WHERE id = ?', [next, s.id]);
      log.info(`${s.name}: missed its run of ${new Date(s.next_run).toLocaleString()} while BmhDrives was off; next run ${new Date(next).toLocaleString()}`);
      continue;
    }
    await runSchedule(s).catch((e) => log.warn(`${s.name}: ${e.message}`));
  }
  // A schedule with no next run (after a restart, or a clock change) gets one.
  for (const s of await db.all('SELECT * FROM schedules WHERE enabled = 1 AND next_run IS NULL')) {
    await db.run('UPDATE schedules SET next_run = ? WHERE id = ?', [nextRun(publicSchedule(s)), s.id]);
  }
}

// Self-test schedules: "a long test on every drive on the first Sunday of the month at 02:00".
// Times are the server's local time (the TZ setting in Docker; Home Assistant sets it for the app).
import { db, newId, parseJson, prefs } from './db.js';
import { HttpError } from './http.js';
import { requestTest } from './hosts.js';
import { publicDrive } from './drives.js';
import { bus } from './events.js';
import { logger } from './log.js';

const log = logger('schedules');

export function publicSchedule(s) {
  return { ...s, enabled: Boolean(s.enabled), targets: parseJson(s.targets, { all: true }) };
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
  if (monthday != null && !(monthday >= 1 && monthday <= 28)) throw new HttpError(400, 'Choose a day of the month from 1 to 28.');
  const t = b.targets || { all: true };
  const targets = t.all ? { all: true } : {
    hosts: (Array.isArray(t.hosts) ? t.hosts : []).map(String).slice(0, 500),
    drives: (Array.isArray(t.drives) ? t.drives : []).map(String).slice(0, 2000),
    types: (Array.isArray(t.types) ? t.types : []).filter((x) => ['hdd', 'ssd', 'nvme'].includes(x)),
  };
  if (!targets.all && !targets.hosts.length && !targets.drives.length && !targets.types.length) throw new HttpError(400, 'Choose which drives to test.');
  return { name: String(b.name || '').trim().slice(0, 80) || `${kind === 'long' ? 'Long' : 'Short'} test, ${frequency}`, enabled: b.enabled === false ? 0 : 1, kind, frequency, weekday, monthday, time, targets };
}

// The next run after `from`, in local time.
export function nextRun(s, from = Date.now()) {
  const [hh, mm] = s.time.split(':').map(Number);
  const d = new Date(from);
  for (let i = 0; i < 400; i++) {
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
    await db.run('UPDATE schedules SET name = ?, enabled = ?, kind = ?, frequency = ?, weekday = ?, monthday = ?, time = ?, targets = ?, next_run = ? WHERE id = ?',
      [s.name, s.enabled, s.kind, s.frequency, s.weekday, s.monthday, s.time, JSON.stringify(s.targets), next, id]);
  } else {
    id = newId('s_');
    await db.run('INSERT INTO schedules(id, name, enabled, kind, frequency, weekday, monthday, time, targets, next_run, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)',
      [id, s.name, s.enabled, s.kind, s.frequency, s.weekday, s.monthday, s.time, JSON.stringify(s.targets), next, Date.now()]);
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
  if (targets.all) return all;
  return all.filter((d) => targets.drives?.includes(d.id) || targets.hosts?.includes(d.host_id) || targets.types?.includes(d.type));
}

export async function runSchedule(s, by = 'schedule') {
  const drives = await targetDrives(publicSchedule(s).targets);
  let started = 0; const skipped = [];
  const p = await prefs();
  for (const d of drives) {
    // Spare drives that a test could push further: one already failing gets no scheduled long test
    // (back it up first; a test can still be started by hand), and a hot drive waits for the next run.
    const limit = d.type === 'hdd' ? p.tempLimitHdd : p.tempLimitSsd;
    if (s.kind === 'long' && d.grade === 'unhealthy') { skipped.push(`${d.name}: Unhealthy, so no scheduled long test. Back it up first.`); continue; }
    if (d.temp != null && limit && d.temp >= limit) { skipped.push(`${d.name}: running hot (${d.temp} °C), so it waits for the next run.`); continue; }
    try { await requestTest(d, s.kind, { by, scheduleId: s.id }); started++; } catch (e) { skipped.push(`${d.name}: ${e.message}`); }
  }
  await db.run('UPDATE schedules SET last_run = ?, next_run = ? WHERE id = ?', [Date.now(), s.enabled ? nextRun(publicSchedule(s)) : null, s.id]);
  log.info(`${s.name}: started ${started} test(s)${skipped.length ? `, skipped ${skipped.length}` : ''}`);
  bus.emit('changed', { kinds: ['schedules', 'tests'] });
  return { started, skipped };
}

export async function scheduleTick() {
  const due = await db.all('SELECT * FROM schedules WHERE enabled = 1 AND next_run IS NOT NULL AND next_run <= ?', [Date.now()]);
  for (const s of due) await runSchedule(s).catch((e) => log.warn(`${s.name}: ${e.message}`));
  // A schedule with no next run (after a restart, or a clock change) gets one.
  for (const s of await db.all('SELECT * FROM schedules WHERE enabled = 1 AND next_run IS NULL')) {
    await db.run('UPDATE schedules SET next_run = ? WHERE id = ?', [nextRun(publicSchedule(s)), s.id]);
  }
}

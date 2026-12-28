// Reports in, drives out: identifies each drive, grades it, keeps its history, follows its
// self-tests and raises events when something changes.
import { db, newId, parseJson, prefs } from './db.js';
import { testLogSignature, assess, identity, driveKey, GRADES } from './health.js';
import { emit, bus, driveName, GRADE_LABEL } from './events.js';
import { logger } from './log.js';
import { updateTrends } from './trends.js';
import { modelRate } from './failure-rates.js';

const log = logger('drives');
const DAY = 86400000;
const MAX_HOST_DRIVES = 1024;
const capWarned = new Set();
// The second line of a notification: what to do.
const NEXT_STEP = { unhealthy: 'Back up its data and replace the drive.', replace_soon: 'Plan a replacement and keep backups current.' };
const KIND_LABEL = { short: 'Short', long: 'Long', conveyance: 'Conveyance', offline: 'Offline', other: '' };

// A virtual machine's own disk (QEMU, VirtualBox, VMware, Hyper-V): it has no SMART data of its own and
// is often the same physical drive another host already reports, so it stays out of the health counts.
export const isVirtual = (d) => /^(QEMU|VBOX|VMware|Virtual|Msft Virtual|Red Hat VirtIO)\b/i.test(String(d?.model || ''));
const VIRTUAL_SQL = "(model LIKE 'QEMU%' OR model LIKE 'VBOX%' OR model LIKE 'VMware%' OR model LIKE 'Virtual%' OR model LIKE 'Msft Virtual%' OR model LIKE 'Red Hat VirtIO%')";

export function publicDrive(d, host) {
  if (!d) return null;
  return {
    ...d,
    // A virtual disk's self-test log is made up by the hypervisor (QEMU's reads Aborted): it isn't shown.
    reasons: parseJson(d.reasons, []), trends: parseJson(d.trends, []), last_test: isVirtual(d) ? null : parseJson(d.last_test, null), ignored: parseJson(d.ignored, []),
    missing: Boolean(d.missing), asleep: Boolean(d.asleep), archived: Boolean(d.archived), test_running: Boolean(d.test_running),
    // A short test that hasn't moved for 30 minutes is stuck; any other (a long one moves a step every
    // hour or two on a big drive) after 6 hours.
    // Stuck: no progress for half an hour on a short test, six hours on a long one, or, where the drive
    // says how long its test takes, for a fifth of that plus half an hour (a test moves 10% at a time).
    test_stuck: Boolean(d.test_running && d.test_moved_at && Date.now() - d.test_moved_at > (d.test_minutes ? Math.min(6 * 60, d.test_minutes / 5 + 30) * 60000 : d.test_kind === 'short' ? 30 * 60000 : 6 * 3600000)),
    test_moved_at: d.test_moved_at ?? null, tests_supported: isVirtual(d) ? false : d.tests_supported == null ? null : Boolean(d.tests_supported),
    smart_passed: d.smart_passed == null ? null : Boolean(d.smart_passed),
    name: driveName(d),
    virtual: isVirtual(d),
    temp: isVirtual(d) && !d.temp ? null : d.temp,
    host_name: host?.name ?? d.host_name ?? null,
    warranty_until: d.warranty_until || warrantyEnd(d),
    // How often this model fails in Backblaze's data centre, for hard drives in their tables.
    model_rate: modelRate(d),
  };
}

export function warrantyEnd(d) {
  if (!d.purchased_on || !d.warranty_months) return null;
  const [y, m, day] = d.purchased_on.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + Number(d.warranty_months), 1));
  const lastDay = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
  t.setUTCDate(Math.min(day, lastDay)); // Jan 31 + 1 month = Feb 28 (or 29), not Mar 3
  return t.toISOString().slice(0, 10);
}

async function baselineFor(driveId) {
  const old = await db.get('SELECT attrs FROM readings WHERE drive_id = ? AND ts <= ? ORDER BY ts DESC LIMIT 1', [driveId, Date.now() - 30 * DAY])
    || await db.get('SELECT attrs FROM readings WHERE drive_id = ? ORDER BY ts ASC LIMIT 1', [driveId]);
  return parseJson(old?.attrs, {});
}

// Attributes that change on every read (temperature, hours, data counters) don't make a history row by themselves.
const NOISY = new Set(['9', '12', '190', '194', '231', '233', '241', '242', '243', '173', '177', '202', 'temperature', 'power_on_hours', 'power_cycles',
  'data_units_read', 'data_units_written', 'host_reads', 'host_writes', 'controller_busy_time', 'unsafe_shutdowns', 'warning_temp_time', 'critical_comp_time',
  'read_errors_corrected_by_eccfast', 'write_errors_corrected_by_eccfast', 'read_total_errors_corrected', 'write_total_errors_corrected',
  'read_correction_algorithm_invocations', 'write_correction_algorithm_invocations', 'read_errors_corrected_by_eccdelayed', 'write_errors_corrected_by_eccdelayed']);
const meaningful = (attrs) => Object.fromEntries(Object.entries(attrs || {}).filter(([k]) => !NOISY.has(k)));

export async function ingestReport(host, report) {
  const now = Date.now();
  const p = await prefs();
  const rules = { tempLimitHdd: p.tempLimitHdd, tempLimitSsd: p.tempLimitSsd, maxAgeYears: p.maxAgeYears, nvmeWearPct: p.nvmeWearPct, tempUnit: p.tempUnit };
  const seen = new Set();
  let anyRunning = false;

  // Drives that were read come first: an asleep entry then can't take a drive that a full reading already identified.
  for (const entry of [...(report.drives || [])].sort((a, b) => Boolean(b.smart) - Boolean(a.smart))) {
    const dev = entry.device || {};
    if (!entry.smart) {
      // Asleep or unreadable: keep the last known data, note why.
      const d = await db.get('SELECT * FROM drives WHERE host_id = ? AND device = ? AND archived = 0', [host.id, dev.name]);
      if (d && !seen.has(d.id)) {
        seen.add(d.id);
        await db.run('UPDATE drives SET asleep = ?, error = ?, missing = 0, last_seen = ? WHERE id = ?', [entry.asleep ? 1 : 0, entry.asleep ? null : String(entry.error || '').slice(0, 500), now, d.id]);
      }
      continue;
    }
    const id = identity(entry.smart);
    const dkey = driveKey(id) || `dev:${dev.name}`;
    let d = await db.get('SELECT * FROM drives WHERE host_id = ? AND dkey = ?', [host.id, dkey]);
    const isNew = !d;
    // At most MAX_HOST_DRIVES kept per host, missing ones included: an agent can't fill the database
    // with made-up drives. Drives it already has still update.
    if (isNew && (await db.get('SELECT COUNT(*) AS n FROM drives WHERE host_id = ?', [host.id])).n >= MAX_HOST_DRIVES) {
      if (!capWarned.has(host.id)) { capWarned.add(host.id); log.warn(`${host.name} has ${MAX_HOST_DRIVES} drives in BmhDrives: new ones are left out until missing ones are deleted`); }
      continue;
    }
    if (isNew) {
      d = { id: newId('d_'), host_id: host.id, dkey, grade: null, first_seen: now };
      await db.run('INSERT INTO drives(id, host_id, dkey, first_seen, last_seen) VALUES(?,?,?,?,?)', [d.id, host.id, dkey, now, now]);
    }
    seen.add(d.id);
    const r = assess(entry.smart, { rules, baseline: isNew ? {} : await baselineFor(d.id), ignored: parseJson(d.ignored, []) });
    const m = r.metrics;
    const gradeChanged = d.grade !== r.grade;
    await db.run(`UPDATE drives SET device = ?, dev_type = ?, protocol = ?, type = ?, model = ?, family = ?, vendor = ?, serial = ?, wwn = ?, firmware = ?,
      capacity = ?, rpm = ?, form_factor = ?, interface = ?, grade = ?, grade_since = ?, reasons = ?, smart_passed = ?, temp = ?,
      temp_max = MAX(COALESCE(temp_max, -999), COALESCE(?, -999)), power_on_hours = ?, power_cycles = ?, bytes_read = ?, bytes_written = ?,
      wear_pct = ?, spare_pct = ?, test_running = ?, test_remaining = ?, test_kind = ?, tests_supported = ?, last_seen = ?, last_read = ?, missing = 0, asleep = 0, error = NULL,
      test_moved_at = ?, test_minutes = ? WHERE id = ?`, [
      dev.name, dev.type, id.protocol, id.type, id.model, id.family, id.vendor, id.serial, id.wwn, id.firmware,
      id.capacity, id.rpm, id.form_factor, id.interface, r.grade, gradeChanged ? now : d.grade_since ?? now, JSON.stringify(r.reasons), r.smart_passed,
      m.temp, m.temp, m.power_on_hours, m.power_cycles, m.bytes_read, m.bytes_written, m.wear_pct, m.spare_pct,
      r.tests.running ? 1 : 0, r.tests.remaining, r.tests.kind, r.tests.supported == null ? null : r.tests.supported ? 1 : 0, now, now,
      // Set when a test starts or its percent changes; kept while it stays the same; cleared when none runs.
      r.tests.running ? (d.test_running && d.test_remaining === r.tests.remaining && d.test_moved_at ? d.test_moved_at : now) : null,
      // The running test's own length: the short one's for a short test, else the long one's (a test of a kind the drive doesn't name is most often long).
      r.tests.running && r.tests.minutes ? (r.tests.kind === 'short' ? r.tests.minutes.short : r.tests.minutes.long) ?? null : null, d.id,
    ]);
    if (r.tests.running) anyRunning = true;
    // The full smartctl output (Raw Output). Real drives send well under 1 MB; more isn't kept.
    const rawJson = JSON.stringify(entry.smart);
    if (rawJson.length <= 2 * 1024 * 1024) await db.run('INSERT INTO drive_raw(drive_id, ts, json) VALUES(?,?,?) ON CONFLICT(drive_id) DO UPDATE SET ts = excluded.ts, json = excluded.json', [d.id, now, rawJson]);
    else log.warn(`${host.name}: smartctl output for ${dev.name} is ${Math.round(rawJson.length / 1048576)} MB; not kept`);
    if (m.temp != null) await db.run('INSERT OR REPLACE INTO temps(drive_id, ts, temp) VALUES(?,?,?)', [d.id, now, m.temp]);

    // History row: when a health-relevant value or the grade changed, otherwise once a day.
    const attrs = Object.fromEntries(r.attributes.map((a) => [a.id, a.raw]));
    const last = await db.get('SELECT ts, grade, wear_pct, attrs FROM readings WHERE drive_id = ? ORDER BY ts DESC LIMIT 1', [d.id]);
    if (!last || last.grade !== r.grade || now - last.ts > DAY - 60000 || (last.wear_pct ?? null) !== (m.wear_pct ?? null) || JSON.stringify(meaningful(parseJson(last.attrs, {}))) !== JSON.stringify(meaningful(attrs))) {
      await db.run('INSERT OR REPLACE INTO readings(drive_id, ts, grade, power_on_hours, wear_pct, attrs) VALUES(?,?,?,?,?,?)', [d.id, now, r.grade, m.power_on_hours, m.wear_pct, JSON.stringify(attrs)]);
    }

    const fresh = { ...d, model: id.model, device: dev.name, host_id: host.id };
    // A spare or a warranty replacement going in is marked as such, and its notification says so.
    const linked = isNew ? await (await import('./spares.js')).linkNewDrive({ id: d.id, serial: id.serial }, now).catch(() => null) : null;
    if (isNew) await emit('drive_new', { drive: fresh, host, title: `New drive on ${host.name}: ${driveName(fresh)}`, message: [[id.model, id.serial && `serial ${id.serial}`, `graded ${GRADE_LABEL[r.grade]}`].filter(Boolean).join(', '), linked].filter(Boolean).join('\n') });
    else if (gradeChanged && d.grade) {
      const worse = GRADES.indexOf(r.grade) > GRADES.indexOf(d.grade);
      const level = r.grade === 'unhealthy' ? 'critical' : r.grade === 'replace_soon' ? 'warning' : 'positive';
      await emit(worse ? 'grade_worse' : 'grade_better', {
        level, drive: fresh, host,
        title: worse ? `${driveName(fresh)} on ${host.name}: ${GRADE_LABEL[r.grade]}` : `${driveName(fresh)} on ${host.name} is ${GRADE_LABEL[r.grade]} again`,
        message: [r.reasons.filter((x) => x.level !== 'healthy').map((x) => x.text).join('; ') || 'No problems found.', worse ? NEXT_STEP[r.grade] : ''].filter(Boolean).join('\n'),
      });
    }
    if (await followTests({ ...fresh, power_on_hours: m.power_on_hours }, host, r.tests, isNew)) anyRunning = true;
    await updateTrends(d.id, host, { notify: !isNew }).catch((e) => log.warn(`trends for ${d.id}: ${e.message}`));
  }

  // Drives that weren't in a full report are gone (pulled, dead or renamed). Not when the scan failed.
  if ((report.drives || []).length || report.scan_ok) {
    const gone = await db.all('SELECT * FROM drives WHERE host_id = ? AND missing = 0 AND archived = 0', [host.id]);
    for (const d of gone) {
      if (seen.has(d.id)) continue;
      // A virtual disk that's gone was removed from the VM (or renamed with it): it's put away, not missing.
      if (isVirtual(d)) { await db.run('UPDATE drives SET missing = 1, archived = 1, test_running = 0 WHERE id = ?', [d.id]); continue; }
      await db.run('UPDATE drives SET missing = 1, test_running = 0 WHERE id = ?', [d.id]);
      await emit('drive_missing', { level: 'warning', drive: d, host, title: `${driveName(d)} is missing from ${host.name}`, message: 'Not in the last report: removed, failed or renamed.\nCheck the drive and its cable.' });
    }
  }
  // Drives found spinning start any self-test that was waiting for them.
  await (await import('./hosts.js')).startWaitingTests(host.id);
  bus.emit('changed', { kinds: ['drives'], host: host.id });
  return { anyRunning };
}

const NO_RESULT = 'The drive stopped the test without logging a result.';
// ATA self-test logs keep power-on hours in 16 bits, so past 65,535 hours they start again from 0.
// Brings a full hour count into the log's range when the log's value has wrapped.
const logHours = (full, logged) => (full >= 65536 && logged < 65536 ? full % 65536 : full);

// A log entry's hours as a full power-on count. Past 65,535 hours the log can hold both entries from
// before the counter started again (65,530) and after it (42): each is read as the most recent time
// it could stand for, so neither lands 7 years off.
export function fullHours(full, logged) {
  if (full == null || logged == null) return logged ?? null;
  const gaps = [full - logged];
  if (full >= 65536) gaps.push((full % 65536) - logged);
  const ok = gaps.filter((g) => g >= 0);
  return ok.length ? full - Math.min(...ok) : logged;
}

// When a test in the drive's log ran, from the power-on hours then and now (about right for a drive
// that's always on; null when the hours don't add up).
function whenAt(d, hours, now) {
  if (d.power_on_hours == null || hours == null) return null;
  const gap = d.power_on_hours - fullHours(d.power_on_hours, hours);
  return gap >= 0 && gap < 24 * 365 * 10 ? now - gap * 3600000 : null;
}

// Matches the drive's own self-test log with the tests BmhDrives started, finishes them, and
// records tests started some other way (another tool, the drive's own schedule).
async function followTests(d, host, tests, isNew) {
  const now = Date.now();
  const open = await db.all("SELECT * FROM tests WHERE drive_id = ? AND status IN ('queued','running') ORDER BY requested_at", [d.id]);
  const sig = testLogSignature(tests.log);
  let stillOpen = false;
  for (const t of open) {
    if (tests.supported === false && !tests.running) {
      await db.run("UPDATE tests SET status = 'aborted', finished_at = ?, message = ? WHERE id = ?", [now, 'This drive doesn’t support self-tests.', t.id]);
      continue;
    }
    if (tests.running) {
      if (t.status === 'queued') await db.run("UPDATE tests SET status = 'running', started_at = COALESCE(started_at, ?) WHERE id = ?", [now, t.id]);
      stillOpen = true;
      continue;
    }
    if (!t.started_at) { stillOpen = true; continue; }
    // The drive's log changed since the test was asked for: its newest entry is this test's result.
    // Otherwise wait a couple of minutes after the start before deciding (some drives take a moment
    // to begin), then take the newest entry from this test's hour on, or call it stopped.
    const fresh = t.baseline && sig !== t.baseline ? tests.log.find((x) => x.result !== 'running') : null;
    if (!fresh && now - t.started_at < 120000) { stillOpen = true; continue; }
    const done = fresh || tests.log.find((x) => x.result !== 'running' && (x.hours == null || t.hours == null || x.hours >= logHours(t.hours, x.hours)));
    const status = done ? (done.result === 'passed' ? 'passed' : done.result === 'failed' ? 'failed' : 'aborted') : 'aborted';
    await db.run('UPDATE tests SET status = ?, finished_at = ?, message = ?, hours = COALESCE(?, hours), lba = ? WHERE id = ?',
      [status, now, done?.text || NO_RESULT, done?.hours ?? null, done?.lba ?? null, t.id]);
    const label = `${KIND_LABEL[t.kind] || ''} self-test`.trim();
    if (status === 'failed') await emit('test_failed', { level: 'critical', drive: d, host, title: `${label} failed: ${driveName(d)} on ${host.name}`, message: [`${done?.text || ''}${done?.lba != null ? `${done?.text && !/[.!?]$/.test(done.text) ? '.' : ''} First error at LBA ${done.lba}.` : ''}`.trim(), NEXT_STEP.unhealthy].filter(Boolean).join('\n') });
    else if (status === 'passed') await emit('test_passed', { level: 'positive', drive: d, host, title: `${label} passed: ${driveName(d)} on ${host.name}` });
    else await emit('test_failed', { level: 'warning', drive: d, host, title: `${label} stopped: ${driveName(d)} on ${host.name}`, message: [done?.text, 'Run it again when the drive is idle.'].filter(Boolean).join('\n') });
  }
  // The drive's own log: record entries we haven't seen (all of them the first time we see the drive).
  const known = await db.all('SELECT id, kind, hours, source, status, message FROM tests WHERE drive_id = ? AND hours IS NOT NULL', [d.id]);
  const has = new Set(known.map((k) => `${k.kind}|${k.hours}`));
  const top = known.reduce((a, k) => Math.max(a, fullHours(d.power_on_hours, k.hours)), -1);
  // The whole log is taken the first time it's read: for a new drive, or after migration 0010 cleared it.
  const whole = isNew || !known.some((k) => k.source === 'drive');
  for (const x of tests.log.slice(0, 50).reverse()) {
    if (x.result === 'running' || x.hours == null) continue;
    const key = `${x.kind}|${x.hours}`;
    // A test once closed as "stopped without a result" (the log wasn't read): the drive's entry for
    // that hour is its real result. Checked before the duplicate check, because the stuck row often
    // has that same hour. A copy of the entry taken from the log already is dropped.
    const guess = known.find((k) => k.status === 'aborted' && k.message === NO_RESULT && k.kind === x.kind && [0, 1].includes(x.hours - logHours(k.hours, x.hours)));
    if (guess) {
      const status = x.result === 'passed' ? 'passed' : x.result === 'failed' ? 'failed' : 'aborted';
      await db.run('UPDATE tests SET status = ?, message = ?, hours = ?, lba = ? WHERE id = ?', [status, x.text, x.hours, x.lba, guess.id]);
      await db.run("DELETE FROM tests WHERE drive_id = ? AND id != ? AND source = 'drive' AND kind = ? AND hours = ?", [d.id, guess.id, x.kind, x.hours]);
      guess.message = null;
      has.add(key);
      continue;
    }
    if (has.has(key)) continue;
    if (!whole && fullHours(d.power_on_hours, x.hours) <= top) continue;
    has.add(key);
    await db.run('INSERT INTO tests(id, drive_id, kind, source, requested_at, finished_at, status, message, hours, lba) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [newId('t_'), d.id, x.kind, 'drive', null, whenAt(d, x.hours, now), x.result === 'passed' ? 'passed' : x.result === 'failed' ? 'failed' : 'aborted', x.text, x.hours, x.lba]);
  }
  // Entries from the drive's log carry only its power-on hours: when they ran is worked out from those.
  for (const t of await db.all("SELECT id, hours FROM tests WHERE drive_id = ? AND source = 'drive' AND finished_at IS NULL AND hours IS NOT NULL", [d.id])) {
    const at = whenAt(d, t.hours, now);
    if (at) await db.run('UPDATE tests SET finished_at = ? WHERE id = ?', [at, t.id]);
  }
  const last = await db.get("SELECT kind, status, finished_at, hours, source FROM tests WHERE drive_id = ? AND status IN ('passed','failed','aborted') ORDER BY COALESCE(hours, -1) DESC, COALESCE(finished_at, 0) DESC LIMIT 1", [d.id]);
  await db.run('UPDATE drives SET last_test = ? WHERE id = ?', [last ? JSON.stringify(last) : null, d.id]);
  return stillOpen;
}

// ---- reading ----------------------------------------------------------------------------------------
export async function listDrives({ includeArchived = false } = {}) {
  const rows = await db.all(`SELECT d.*, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id ${includeArchived ? '' : 'WHERE d.archived = 0'} ORDER BY h.name, d.device`);
  return rows.map((d) => publicDrive(d));
}

export async function getDrive(id) {
  const d = await db.get('SELECT d.*, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id WHERE d.id = ?', [id]);
  return publicDrive(d);
}

// The full graded view of the latest report (attributes with their status and descriptions).
export async function driveDetail(id) {
  const d = await db.get('SELECT * FROM drives WHERE id = ?', [id]);
  if (!d) return null;
  const raw = await db.get('SELECT ts, json FROM drive_raw WHERE drive_id = ?', [id]);
  const info = parseJson(raw?.json, null);
  if (!info) return { attributes: [], tests: { log: [] }, reasons: [] };
  const p = await prefs();
  const r = assess(info, { rules: { tempLimitHdd: p.tempLimitHdd, tempLimitSsd: p.tempLimitSsd, maxAgeYears: p.maxAgeYears, nvmeWearPct: p.nvmeWearPct, tempUnit: p.tempUnit }, baseline: await baselineFor(id), ignored: parseJson(d.ignored, []) });
  return { ts: raw.ts, attributes: r.attributes, reasons: r.reasons, identity: r.identity, metrics: r.metrics };
}

// After BmhDrives is updated its grading may have changed: each drive is graded again from its last
// reading, so the Drives list doesn't show an old grade until the next reading. A grade that changes is
// news, as it would be at a reading.
export async function regradeAll() {
  const p = await prefs();
  const rules = { tempLimitHdd: p.tempLimitHdd, tempLimitSsd: p.tempLimitSsd, maxAgeYears: p.maxAgeYears, nvmeWearPct: p.nvmeWearPct, tempUnit: p.tempUnit };
  const rows = await db.all('SELECT d.*, h.name AS host_name, r.json AS raw FROM drives d JOIN drive_raw r ON r.drive_id = d.id JOIN hosts h ON h.id = d.host_id WHERE d.archived = 0 AND d.missing = 0');
  let changed = 0;
  for (const d of rows) {
    const info = parseJson(d.raw, null);
    if (!info) continue;
    let r;
    try { r = assess(info, { rules, baseline: await baselineFor(d.id), ignored: parseJson(d.ignored, []) }); } catch { continue; }
    const reasons = JSON.stringify(r.reasons);
    if (r.grade === d.grade && reasons === d.reasons) continue;
    changed++;
    await db.run('UPDATE drives SET grade = ?, grade_since = ?, reasons = ? WHERE id = ?', [r.grade, r.grade !== d.grade ? Date.now() : d.grade_since, reasons, d.id]);
    if (r.grade !== d.grade && d.grade) {
      const host = { id: d.host_id, name: d.host_name };
      const worse = GRADES.indexOf(r.grade) > GRADES.indexOf(d.grade);
      await emit(worse ? 'grade_worse' : 'grade_better', {
        level: r.grade === 'unhealthy' ? 'critical' : r.grade === 'replace_soon' ? 'warning' : 'positive', drive: d, host,
        title: worse ? `${driveName(d)} on ${host.name}: ${GRADE_LABEL[r.grade]}` : `${driveName(d)} on ${host.name} is ${GRADE_LABEL[r.grade]} now`,
        message: [r.reasons.filter((x) => x.level !== 'healthy').map((x) => x.text).join('; ') || 'No problems found.', 'Graded again after BmhDrives was updated.'].join('\n'),
      });
    }
  }
  if (changed) { log.info(`graded ${changed} drive${changed === 1 ? '' : 's'} again`); bus.emit('changed', { kinds: ['drives'] }); }
  return changed;
}

export async function counts() {
  const rows = await db.all(`SELECT grade, COUNT(*) AS n FROM drives WHERE archived = 0 AND missing = 0 AND NOT ${VIRTUAL_SQL} GROUP BY grade`);
  const c = { healthy: 0, replace_soon: 0, unhealthy: 0 };
  for (const r of rows) if (r.grade in c) c[r.grade] = r.n;
  const missing = (await db.get(`SELECT COUNT(*) AS n FROM drives WHERE archived = 0 AND missing = 1 AND NOT ${VIRTUAL_SQL}`)).n;
  const running = (await db.get('SELECT COUNT(*) AS n FROM drives WHERE archived = 0 AND test_running = 1')).n;
  const virtual = (await db.get(`SELECT COUNT(*) AS n FROM drives WHERE archived = 0 AND ${VIRTUAL_SQL}`)).n;
  return { ...c, missing, running, virtual, total: c.healthy + c.replace_soon + c.unhealthy + missing };
}

// Daily check: warranties ending within the warning window (one event per drive and end date).
export async function warrantyCheck() {
  const p = await prefs();
  if (!p.warrantyWarnDays) return;
  const drives = await db.all('SELECT d.*, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id WHERE d.archived = 0');
  const today = new Date().toISOString().slice(0, 10);
  const until = new Date(Date.now() + p.warrantyWarnDays * DAY).toISOString().slice(0, 10);
  for (const d of drives) {
    const end = d.warranty_until || warrantyEnd(d);
    if (!end || end < today || end > until) continue;
    const already = await db.get("SELECT id FROM events WHERE kind = 'warranty' AND drive_id = ? AND message LIKE ?", [d.id, `%${end}%`]);
    if (already) continue;
    await emit('warranty', { level: 'warning', drive: d, title: `Warranty ends soon: ${driveName(d)} on ${d.host_name}`, message: `Ends on ${new Date(`${end}T12:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}.${d.serial ? ` Serial ${d.serial}.` : ''}${d.seller ? ` Bought from ${d.seller}.` : ''}\nFile any claim before then.` });
  }
}

export async function prune() {
  const p = await prefs();
  if (p.readingsDays > 0) await db.run('DELETE FROM readings WHERE ts < ?', [Date.now() - p.readingsDays * DAY]);
  if (p.tempsDays > 0) await db.run('DELETE FROM temps WHERE ts < ?', [Date.now() - p.tempsDays * DAY]);
  if (p.auditDays > 0) await db.run('DELETE FROM audit WHERE ts < ?', [Date.now() - p.auditDays * DAY]);
  await db.run('DELETE FROM events WHERE ts < ?', [Date.now() - 365 * DAY]);
  await db.run("DELETE FROM commands WHERE status IN ('done','error','sent') AND created_at < ?", [Date.now() - 30 * DAY]);
  log.debug('pruned old history');
}

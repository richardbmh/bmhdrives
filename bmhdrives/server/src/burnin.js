// Burn-in: a new drive's checks before it holds data, in turn. A short self-test, a surface scan (optional:
// read-only, or a write test that erases the drive), then a long self-test. At the end, what changed on the
// drive (new bad sectors, media errors, a hotter run than its limit) gives a pass or fail, with the reasons.
//
// The surface scan runs badblocks on the drive's host (Linux, agent 1.0.12 or this server itself). A write scan
// is refused on a drive that's in a pool or array or mounted, here from the host's last report and again on
// the host just before it starts, where the drive's serial number is checked too.
import { db, newId, parseJson, prefs } from './db.js';
import { HttpError } from './http.js';
import { emit, bus, driveName } from './events.js';
import { logger } from './log.js';
import { isVirtual } from './drives.js';
import * as hosts from './hosts.js';
import { scanSupported } from './collector.js';
import { config } from './config.js';

const log = logger('burnin');
// A surface scan its host hasn't taken (or answered) within this long is called off: it never starts later, on a
// drive that may hold data by then.
export const PICKUP_MS = () => Number(process.env.SCAN_PICKUP_MS) || 15 * 60000;
const STEP_NAME = { short: 'Short Self-Test', scan: 'Surface Scan', long: 'Long Self-Test' };

// Attributes whose growth during a burn-in fails it (bad sectors and errors), and those only worth a note.
const FAIL_ATTRS = {
  ATA: { 5: 'Reallocated sectors', 196: 'Reallocation events', 197: 'Pending sectors', 198: 'Offline uncorrectable sectors', 187: 'Reported uncorrectable errors' },
  NVMe: { media_errors: 'Media and data integrity errors' },
  SCSI: { scsi_grown_defect_list: 'Grown defects', read_total_uncorrected_errors: 'Uncorrected read errors', write_total_uncorrected_errors: 'Uncorrected write errors' },
};
const NOTE_ATTRS = { ATA: { 199: 'Interface CRC errors' }, NVMe: {}, SCSI: {} };

export function publicBurnin(b) {
  if (!b) return null;
  return { ...b, steps: parseJson(b.steps, []), before: undefined, report: parseJson(b.report, null) };
}

// Whether this drive's host can run a surface scan: this server itself on Linux, or an agent that says so.
async function hostCanScan(host) {
  if (host.local) return config.localDrives && scanSupported().catch(() => false);
  return Boolean(parseJson(host.agent_info, {})?.caps?.includes('surface-scan'));
}
const wholeDisk = (dev) => /^\/dev\/(?:sd[a-z]{1,3}|vd[a-z]{1,3}|hd[a-z]{1,3}|xvd[a-z]{1,3}|nvme\d+n\d+)$/.test(dev || '');

// Whether the drive's machine allows write scans. It has to allow them itself, so that a BmhDrives server
// someone took over can't wipe its drives: an agent's machine with BMHDRIVES_WRITE_SCANS=allow, this
// server's own with WRITE_SCANS=allow (write_scans in the Home Assistant app).
export function writeAllowed(host, localAllowed = config.localWriteScans) {
  if (!host) return false;
  return host.local ? Boolean(localAllowed) : Boolean(parseJson(host.agent_info, {})?.caps?.includes('write-scan'));
}

// The pools, arrays and mounted volumes the host's last report puts this drive in.
export function storageUse(drive, storage, drives) {
  const s = storage || {};
  const why = [];
  for (const p of s.pools || []) if ((p.members || []).some((m) => hosts.memberDrive(m, drives)?.id === drive.id)) why.push(`it’s in ${hosts.poolTitle(p)}`);
  for (const a of s.arrays || []) if ((a.members || []).some((m) => hosts.memberDrive({ path: m }, drives)?.id === drive.id)) why.push(`it’s in the ${a.name} array`);
  for (const v of s.volumes || []) if (v.disk && v.disk === drive.device) why.push(`${v.name} is mounted from it`);
  return [...new Set(why)];
}

// What a burn-in can do on this drive now: which steps, and why a step (or the whole burn-in) can't.
export async function options(drive) {
  const host = await db.get('SELECT * FROM hosts WHERE id = ?', [drive.host_id]);
  const drives = await db.all('SELECT id, device, serial FROM drives WHERE host_id = ? AND archived = 0', [drive.host_id]);
  const canScan = host ? await hostCanScan(host) : false;
  const tests = !(drive.tests_supported === 0 || drive.tests_supported === false) && !isVirtual(drive);
  const scanWhy = !canScan ? (host?.local ? 'This server can’t scan drives: it needs badblocks on Linux.' : 'Its host can’t scan drives: it needs agent 1.0.12 or newer on Linux, with badblocks.')
    : !wholeDisk(drive.device) ? 'BmhDrives can only scan a drive it reads directly, not one behind a RAID card.' : null;
  const inUse = storageUse(drive, parseJson(host?.storage, null), drives);
  const writeWhy = inUse.length ? `No write scan: ${inUse.join(', and ')}, and a write scan erases the drive.`
    : !writeAllowed(host) ? `No write scan: ${host?.name || 'its host'} doesn’t allow them. ${host?.local ? 'To allow them, set WRITE_SCANS=allow for BmhDrives (write_scans in the Home Assistant app) and restart it.' : 'To allow them, set BMHDRIVES_WRITE_SCANS=allow for its agent (write_scans in the Home Assistant agent app) and restart it.'}` : null;
  return { tests, scan: !scanWhy, scan_why: scanWhy, write_why: writeWhy };
}

export async function running(driveId) {
  return db.get("SELECT * FROM burnins WHERE drive_id = ? AND status = 'running' ORDER BY created_at DESC LIMIT 1", [driveId]);
}
// Whether a surface scan is under way on this host (its reports then come every minute).
export async function scanning(hostId) {
  return Boolean(await db.get("SELECT id FROM burnins WHERE host_id = ? AND status = 'running' AND json_extract(steps, '$[' || step || '].kind') = 'scan'", [hostId]));
}

const latestAttrs = async (driveId) => parseJson((await db.get('SELECT attrs FROM readings WHERE drive_id = ? ORDER BY ts DESC LIMIT 1', [driveId]))?.attrs, {});

export async function start(drive, { scan = 'off', passes = 1, by = 'system' } = {}) {
  if (drive.missing) throw new HttpError(409, 'This drive is missing from its host, so it can’t be burned in.');
  if (drive.archived) throw new HttpError(409, 'This drive is put away. Bring it back first.');
  if (isVirtual(drive)) throw new HttpError(409, 'A virtual disk has no surface or self-tests of its own to burn in.');
  if (await running(drive.id)) throw new HttpError(409, 'A burn-in is already running on this drive.');
  if (!['off', 'read', 'write'].includes(scan)) throw new HttpError(400, 'Choose no surface scan, a read-only one, or a write scan.');
  const host = await db.get('SELECT * FROM hosts WHERE id = ?', [drive.host_id]);
  if (!host || host.disabled) throw new HttpError(409, `${host?.name || 'Its host'} is turned off in BmhDrives.`);
  if (host.offline) throw new HttpError(409, `${host.name} isn’t reporting, so it can’t start a burn-in now. Try again when it’s back.`);
  const o = await options(drive);
  if (scan !== 'off' && !o.scan) throw new HttpError(409, o.scan_why);
  if (scan === 'write' && o.write_why) throw new HttpError(409, `${o.write_why} Nothing was started.`);
  if (!o.tests && scan === 'off') throw new HttpError(409, 'This drive doesn’t run self-tests, and its host can’t scan it, so there’s nothing to burn in.');
  if (o.tests) await hosts.checkTestable(drive, 'short', { burnin: true });
  const steps = [...(o.tests ? [{ kind: 'short' }] : []), ...(scan !== 'off' ? [{ kind: 'scan', mode: scan, passes: scan === 'write' && Number(passes) === 4 ? 4 : 1 }] : []), ...(o.tests ? [{ kind: 'long' }] : [])]
    .map((s) => ({ ...s, status: 'waiting' }));
  const b = {
    id: newId('b_'), drive_id: drive.id, host_id: drive.host_id, status: 'running', scan, passes: steps.find((s) => s.kind === 'scan')?.passes || null, step: 0,
    steps: JSON.stringify(steps), before: JSON.stringify({ attrs: await latestAttrs(drive.id), grade: drive.grade, protocol: drive.protocol, hours: drive.power_on_hours }), requested_by: by, created_at: Date.now(),
  };
  await db.run('INSERT INTO burnins(id, drive_id, host_id, status, scan, passes, step, steps, before, requested_by, created_at, started_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [b.id, b.drive_id, b.host_id, b.status, b.scan, b.passes, 0, b.steps, b.before, by, b.created_at, b.created_at]);
  log.info(`${driveName(drive)}: burn-in started by ${by} (${steps.map((s) => s.kind).join(', ')})`);
  await advance(b.id);
  bus.emit('changed', { kinds: ['tests', 'drives'], drive: drive.id });
  return publicBurnin(await db.get('SELECT * FROM burnins WHERE id = ?', [b.id]));
}

const saveSteps = (b, steps, extra = {}) => db.run(`UPDATE burnins SET steps = ?, step = ?${Object.keys(extra).map((k) => `, ${k} = ?`).join('')} WHERE id = ?`, [JSON.stringify(steps), b.step, ...Object.values(extra), b.id]);

// Moves a burn-in on: starts its next step, or reads how the current one went. Safe to call any time.
const busy = new Set();
export async function advance(id) {
  if (busy.has(id)) return;
  busy.add(id);
  try { await advanceOnce(id); } finally { busy.delete(id); }
}
async function advanceOnce(id) {
  for (let guard = 0; guard < 5; guard++) {
    const b = await db.get('SELECT * FROM burnins WHERE id = ?', [id]);
    if (!b || b.status !== 'running') return;
    const steps = parseJson(b.steps, []);
    const s = steps[b.step];
    if (!s) return finish(b, steps);
    const drive = await db.get('SELECT * FROM drives WHERE id = ?', [b.drive_id]);
    if (!drive) return;
    if (drive.missing) { s.status = 'stopped'; s.message = 'The drive went missing from its host.'; return finish(b, steps, 'stopped'); }
    if (s.status === 'waiting') {
      s.started_at = Date.now();
      try {
        if (s.kind === 'scan') {
          const c = await hosts.queueCommand(b.host_id, { action: 'surface_scan', drive, args: { id: b.id, device: { name: drive.device, type: drive.dev_type }, mode: s.mode, passes: s.passes, serial: drive.serial } });
          s.command_id = c.id;
        } else {
          const t = await hosts.requestTest(drive, s.kind, { by: 'burn-in', burnin: true });
          s.test_id = t.id;
        }
        s.status = 'running';
      } catch (e) {
        s.status = 'stopped'; s.message = e.message;
        return finish(b, steps, 'stopped');
      }
      await saveSteps(b, steps);
      return;
    }
    if (s.status === 'running' && s.kind !== 'scan') {
      const t = await db.get('SELECT * FROM tests WHERE id = ?', [s.test_id]);
      if (!t || ['queued', 'running', 'until_awake'].includes(t.status)) {
        if (drive.test_running && drive.test_remaining != null) { const p = 100 - drive.test_remaining; if (p !== s.percent) { s.percent = p; await saveSteps(b, steps); } }
        return;
      }
      s.finished_at = t.finished_at || Date.now();
      s.message = t.message || null;
      if (t.status === 'passed') s.status = 'passed';
      else if (t.status === 'failed') { s.status = 'failed'; await saveSteps(b, steps); return finish(b, steps); }
      else { s.status = 'stopped'; s.message = t.message || 'The self-test was stopped.'; return finish(b, steps, 'stopped'); }
      b.step += 1;
      await saveSteps(b, steps);
      continue;
    }
    if (s.status === 'running' && s.kind === 'scan') {
      const c = s.command_id ? await db.get('SELECT * FROM commands WHERE id = ?', [s.command_id]) : null;
      if (c?.status === 'error') { s.status = 'stopped'; s.message = c.result || 'The host couldn’t start the surface scan.'; return finish(b, steps, 'stopped'); }
      // Not taken by its host in time (it stopped reporting), or taken and never answered: called off.
      const late = c && Date.now() - (c.status === 'sent' ? c.sent_at || c.created_at : c.created_at) > PICKUP_MS();
      if (c?.status === 'pending' && late) {
        const off = await db.run("UPDATE commands SET status = 'error', result = 'Cancelled: not picked up in time' WHERE id = ? AND status = 'pending'", [c.id]);
        if (off.changes) { s.status = 'stopped'; s.message = `${s.mode === 'write' ? 'The write scan' : 'The surface scan'} was called off: its host didn’t pick it up within ${Math.round(PICKUP_MS() / 60000)} minutes, so it won’t start later.${s.mode === 'write' ? ' Nothing was written.' : ''}`; return finish(b, steps, 'stopped'); }
        continue;
      }
      if (c?.status === 'sent' && late) {
        await db.run("UPDATE commands SET status = 'error', result = 'No answer from the host' WHERE id = ? AND status = 'sent'", [c.id]);
        await hosts.queueCommand(b.host_id, { action: 'surface_scan_stop', drive, args: { id: b.id } }).catch(() => {});
        s.status = 'stopped'; s.message = 'Its host took the surface scan but never said whether it started. Look on the host, then start the burn-in again.';
        return finish(b, steps, 'stopped');
      }
      return; // the host's reports move it on (ingestScans)
    }
    if (['passed'].includes(s.status)) { b.step += 1; await saveSteps(b, steps); continue; }
    return finish(b, steps, s.status === 'failed' ? null : 'stopped');
  }
}

// The host's surface scans, from its report: progress, and the end of the scan.
export async function ingestScans(host, list) {
  if (!Array.isArray(list)) return;
  const live = await db.all("SELECT * FROM burnins WHERE host_id = ? AND status = 'running'", [host.id]);
  for (const b of live) {
    const steps = parseJson(b.steps, []);
    const s = steps[b.step];
    if (s?.kind !== 'scan' || s.status !== 'running') continue;
    const r = list.find((x) => x && x.id === b.id);
    if (!r) {
      // Taken by the host a while ago and no longer in its reports: the agent (or the machine) restarted.
      const c = s.command_id ? await db.get('SELECT * FROM commands WHERE id = ?', [s.command_id]) : null;
      if (c?.status === 'done' && Date.now() - (c.done_at || 0) > 3 * 60000) {
        s.status = 'stopped'; s.message = 'The surface scan ended early: its host’s agent or the machine restarted.';
        await finish(b, steps, 'stopped');
      }
      continue;
    }
    const n = (v) => Math.max(0, Math.round(Number(v) || 0));
    s.percent = Math.max(0, Math.min(100, Number(r.percent) || 0));
    s.phase = r.phase ? String(r.phase).slice(0, 40) : null;
    s.bad = n(r.bad);
    s.errors = { read: n(r.errors?.read), write: n(r.errors?.write), corrupt: n(r.errors?.corrupt) };
    if (r.state === 'running') { await saveSteps(b, steps); bus.emit('changed', { kinds: ['tests'], drive: b.drive_id }); continue; }
    s.finished_at = Number(r.finished_at) || Date.now();
    s.message = r.message ? String(r.message).slice(0, 300) : null;
    const errs = s.bad + s.errors.read + s.errors.write + s.errors.corrupt;
    if (errs > 0) { s.status = 'failed'; await saveSteps(b, steps); await finish(b, steps); continue; }
    if (r.state === 'done') { s.status = 'passed'; b.step += 1; await saveSteps(b, steps); await advance(b.id); continue; }
    s.status = 'stopped';
    await finish(b, steps, 'stopped');
  }
}

// A step command's answer from the host: a scan the host refused (in use, another drive at that name).
export async function commandDone(command, ok) {
  if (ok || command.action !== 'surface_scan') return;
  const id = parseJson(command.args, {})?.id;
  if (id) await advance(id);
}

export async function stop(b, by = 'system') {
  if (b.status !== 'running') throw new HttpError(409, 'This burn-in has already finished.');
  const steps = parseJson(b.steps, []);
  const s = steps[b.step];
  const drive = await db.get('SELECT * FROM drives WHERE id = ?', [b.drive_id]);
  if (s?.status === 'running') {
    if (s.kind === 'scan') {
      // Not yet taken by the host: it never starts. Taken: the host stops it.
      const cancelled = s.command_id ? await db.run("UPDATE commands SET status = 'error', result = 'Cancelled' WHERE id = ? AND status = 'pending'", [s.command_id]) : { changes: 0 };
      if (!cancelled.changes) await hosts.queueCommand(b.host_id, { action: 'surface_scan_stop', drive, args: { id: b.id } });
    } else if (drive) await hosts.abortTest(drive, by).catch(() => {});
    s.status = 'stopped';
  }
  for (const x of steps) if (x.status === 'waiting') x.status = 'skipped';
  await finish(b, steps, 'stopped', `Stopped by ${by}.`);
}

// What came of it: each step, and what changed on the drive since the start.
export function verdict({ protocol, before = {}, after = {}, steps = [], grade = null, tempMax = null, tempLimit = null, unit = 'C' }) {
  const lines = [];
  const t = (c) => (unit === 'F' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`);
  for (const s of steps) {
    const what = s.kind === 'scan' ? `Surface scan (${s.mode === 'write' ? `write, ${s.passes === 4 ? 'four patterns' : 'one pass'}` : 'read-only'})` : STEP_NAME[s.kind];
    if (s.status === 'passed') lines.push({ level: 'ok', text: s.kind === 'scan' ? `${what}: no bad blocks.` : `${what} passed.` });
    else if (s.status === 'failed') {
      const e = s.errors || {};
      lines.push({ level: 'fail', text: s.kind === 'scan' ? `${what}: ${[s.bad && `${s.bad} bad block${s.bad === 1 ? '' : 's'}`, e.read && `${e.read} read error${e.read === 1 ? '' : 's'}`, e.write && `${e.write} write error${e.write === 1 ? '' : 's'}`, e.corrupt && `${e.corrupt} block${e.corrupt === 1 ? '' : 's'} read back wrong`].filter(Boolean).join(', ') || 'errors'}.` : `${what} failed${s.message ? `: ${s.message.replace(/\.$/, '')}` : ''}.` });
    } else if (s.status === 'stopped') lines.push({ level: 'warn', text: `${what} didn’t finish${s.message ? `: ${s.message.replace(/\.$/, '')}` : ''}.` });
  }
  const val = (o, k) => (o?.[k] == null ? null : Number(o[k]));
  for (const [k, name] of Object.entries(FAIL_ATTRS[protocol] || {})) {
    const a = val(before, k); const z = val(after, k);
    if (z == null) continue;
    if (a != null && z > a) lines.push({ level: 'fail', text: `${name} went from ${a} to ${z}.` });
    else if (a == null && z > 0) lines.push({ level: 'fail', text: `${name}: ${z}.` });
    else if (z > 0) lines.push({ level: 'warn', text: `${name}: ${z}, the same as before the burn-in. A new drive should have none.` });
  }
  for (const [k, name] of Object.entries(NOTE_ATTRS[protocol] || {})) {
    const a = val(before, k); const z = val(after, k);
    if (a != null && z != null && z > a) lines.push({ level: 'warn', text: `${name} went from ${a} to ${z}: check the cable and connector.` });
  }
  if (protocol === 'NVMe') {
    if (val(after, 'critical_warning')) lines.push({ level: 'fail', text: 'The drive raised a critical warning.' });
    const a = val(before, 'available_spare'); const z = val(after, 'available_spare');
    if (a != null && z != null && z < a) lines.push({ level: 'warn', text: `Spare space went from ${a}% to ${z}%.` });
  }
  if (grade === 'unhealthy') lines.push({ level: 'fail', text: 'BmhDrives grades it Unhealthy.' });
  else if (grade === 'replace_soon') lines.push({ level: 'warn', text: 'BmhDrives grades it Replace Soon.' });
  if (tempMax != null && tempLimit != null && tempMax > tempLimit) lines.push({ level: 'warn', text: `It reached ${t(tempMax)}, past its ${t(tempLimit)} limit: give it more airflow.` });
  else if (tempMax != null) lines.push({ level: 'ok', text: `Hottest: ${t(tempMax)}.` });
  const failed = lines.some((l) => l.level === 'fail');
  return { status: failed ? 'failed' : 'passed', lines };
}

async function finish(b, steps, forced = null, why = null) {
  const drive = await db.get('SELECT * FROM drives WHERE id = ?', [b.drive_id]);
  const host = await db.get('SELECT * FROM hosts WHERE id = ?', [b.host_id]);
  const now = Date.now();
  for (const x of steps) if (x.status === 'waiting') x.status = 'skipped';
  const p = await prefs();
  const hot = await db.get('SELECT MAX(temp) AS t FROM temps WHERE drive_id = ? AND ts >= ?', [b.drive_id, b.started_at || b.created_at]);
  const v = verdict({
    protocol: drive?.protocol, before: parseJson(b.before, {}).attrs, after: drive ? await latestAttrs(drive.id) : {}, steps, grade: drive?.grade,
    tempMax: hot?.t ?? null, tempLimit: drive?.type === 'hdd' ? p.tempLimitHdd : p.tempLimitSsd, unit: p.tempUnit,
  });
  const status = v.status === 'failed' ? 'failed' : forced || 'passed';
  const message = why || (status === 'stopped' ? steps.find((x) => x.status === 'stopped')?.message || null : null);
  const done = await db.run("UPDATE burnins SET status = ?, steps = ?, step = ?, report = ?, finished_at = ?, message = ? WHERE id = ? AND status = 'running'", [status, JSON.stringify(steps), b.step, JSON.stringify(v.lines), now, message, b.id]);
  if (!done.changes || !drive) return;
  log.info(`${driveName(drive)}: burn-in ${status}`);
  const name = `${driveName(drive)} on ${host?.name || 'its host'}`;
  const fails = v.lines.filter((l) => l.level === 'fail').map((l) => l.text);
  const notes = v.lines.filter((l) => l.level === 'warn').map((l) => l.text);
  if (status === 'passed') await emit('burnin_done', { level: 'positive', drive, host, title: `Burn-in passed: ${name}`, message: [notes.length ? notes.join(' ') : 'Every step passed and nothing changed for the worse.', 'It’s ready to hold data.'].join('\n') });
  else if (status === 'failed') await emit('burnin_done', { level: 'critical', drive, host, title: `Burn-in failed: ${name}`, message: [fails.join(' '), 'Return or exchange the drive while you still can.'].join('\n') });
  else await emit('burnin_done', { level: 'warning', drive, host, title: `Burn-in stopped: ${name}`, message: [message || 'It stopped before every step was done.', 'Look at the burn-in on the drive’s Self-Tests tab, then start it again.'].join('\n') });
  bus.emit('changed', { kinds: ['tests', 'drives'], drive: drive.id });
}

// Every running burn-in, looked at again: started from the server's clock and after each report.
export async function tick() {
  for (const b of await db.all("SELECT id FROM burnins WHERE status = 'running'")) await advance(b.id).catch((e) => log.warn(`burn-in ${b.id}: ${e.message}`));
}

// After a restart of this server: the scans that were running on its own drives died with it.
export async function resumeLocal() {
  const h = await db.get('SELECT id FROM hosts WHERE local = 1');
  if (!h) return;
  for (const b of await db.all("SELECT * FROM burnins WHERE host_id = ? AND status = 'running'", [h.id])) {
    const steps = parseJson(b.steps, []);
    const s = steps[b.step];
    if (s?.kind === 'scan' && s.status === 'running') { s.status = 'stopped'; s.message = 'The surface scan ended early: BmhDrives restarted.'; await finish(b, steps, 'stopped'); }
  }
}

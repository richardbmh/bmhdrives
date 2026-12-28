// Prometheus metrics, spares and warranty returns, the pool rebuild watch, Backblaze failure rates by model,
// and power and spin-down. Its own server, with this server's drives played by fake smartctl, and agents
// played by reports sent straight to the API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findModel, modelRate } from '../bmhdrives/server/src/failure-rates.js';
import { parseProgress, zpoolDate } from '../bmhdrives/server/src/rebuild.js';
import { mdProgress } from '../bmhdrives/server/src/collector.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-fleet-'));
const port = 27600 + Math.floor(Math.random() * 1500);
const base = `http://127.0.0.1:${port}`;
const PW = 'fleet-secret-pw-4';
let server; let admin; let serverLog = '';

async function call(p, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + p, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, type: res.headers.get('content-type') };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out\n${serverLog.slice(-3000)}`); await sleep(300); } };
const fixture = (f) => JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures', f), 'utf8'));
// A hard drive's smartctl output with another model and serial number.
const hdd = (model, serial, name = '/dev/sdb') => { const j = fixture('smart-ata.json'); j.model_name = model; j.serial_number = serial; delete j.wwn; j.device = { ...j.device, name }; return { device: { name, type: 'sat' }, smart: j }; };

before(async () => {
  server = spawn(process.execPath, ['--no-warnings', 'src/index.js'], {
    cwd: path.join(root, 'bmhdrives/server'),
    env: {
      ...process.env, BMHDRIVES_IMPORT_ONLY: '', HTTP_PORT: String(port), HTTPS_PORT: String(port + 1600), DATA_DIR: path.join(tmp, 'data'),
      SMARTCTL: path.join(root, 'tools/fake-smartctl.mjs'), FAKE_STATE: path.join(tmp, 'fake.json'), FAKE_DRIVES: '/dev/sda,/dev/sdb', LSBLK: path.join(root, 'tools/fake-lsblk.mjs'), METRICS_CACHE_MS: '0',
      LOG_LEVEL: 'warn', ADMIN_PASSWORD: 'start-secret-pw', SUPERVISOR_TOKEN: '', HOST_AGENT_INSTALL: 'off', RELEASES_URL: 'http://127.0.0.1:9/none',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (b) => { serverLog += b; }); server.stderr.on('data', (b) => { serverLog += b; });
  await until(async () => (await fetch(`${base}/health`).catch(() => null))?.ok);
  admin = (await call('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'start-secret-pw' } })).data.token;
  assert.equal((await call('/api/me/password', { method: 'POST', token: admin, body: { current: 'start-secret-pw', next: PW } })).status, 200);
  await until(async () => (await call('/api/drives', { token: admin })).data.drives?.length === 2);
});
after(() => { server?.kill(); fs.rmSync(tmp, { recursive: true, force: true }); });

const newAgent = async (name) => (await call('/api/hosts', { method: 'POST', token: admin, body: { name } })).data;
const report = (key, body) => call('/api/agent/report', { method: 'POST', token: key, body: { drives: [], agent_version: 'test', ...body } });
const events = async (kind) => (await call('/api/events?limit=300', { token: admin })).data.events.filter((e) => e.kind === kind);

// ---- pure parts --------------------------------------------------------------------------------------
test('Backblaze models are found under smartctl’s names, and a risky one stands out', () => {
  assert.equal(findModel('HGST HUH721212ALN604')?.model, 'HUH721212ALN604');
  assert.equal(findModel('WDC  WUH721414ALE6L4')?.model, 'WUH721414ALE6L4');
  assert.equal(findModel('ST16000NM001G-2KK103')?.model, 'ST16000NM001G');
  assert.equal(findModel('TOSHIBA MG07ACA14TA')?.model, 'MG07ACA14TA');
  assert.equal(findModel('ST16000NM001GX'), null, 'a longer model number is another model');
  assert.equal(findModel('WDC WD140EDFZ-11A0VA0'), null);
  const risky = modelRate({ type: 'hdd', model: 'ST14000NM0138-2H3101' });
  assert.equal(risky.level, 'high');
  assert.equal(risky.afr, 5.83);
  assert.equal(modelRate({ type: 'hdd', model: 'TOSHIBA MG09ACA16TE' }).level, 'few', 'too few drive-days to judge');
  assert.equal(modelRate({ type: 'hdd', model: 'TOSHIBA MG11ACA24TE' }).level, 'low');
  assert.equal(modelRate({ type: 'ssd', model: 'ST14000NM0138' }), null, 'only hard drives');
});

test('rebuild progress is read from zpool and mdstat, with the host’s own estimate', () => {
  const z = parseProgress({ kind: 'zfs', scan: 'resilver in progress since Sun Dec 28 10:00:01 2026\n1.20T / 3.60T scanned at 300M/s, 800G / 3.60T issued at 200M/s\n400G resilvered, 22.10% done, 03:21:10 to go' });
  assert.deepEqual([z.kind, z.percent, z.eta_s], ['resilver', 22.1, 3 * 3600 + 21 * 60 + 10]);
  assert.equal(parseProgress({ kind: 'zfs', scan: 'scrub repaired 0B in 05:31:51 with 0 errors on Wed Dec 16 22:44:51 2026' }), null, 'a finished scrub');
  assert.equal(parseProgress({ kind: 'zfs', scan: 'scrub in progress since Mon Dec 28 01:00:00 2026\n0B repaired, 1 days 02:00:00 to go' }).eta_s, 26 * 3600);
  assert.deepEqual(mdProgress(' [==>....]  recovery = 12.6% (1/9) finish=85.3min speed=155000K/sec\nmd1 : active raid1'), { progress: '12.6', sync: 'recovery', finish_min: 85.3 });
  assert.deepEqual(mdProgress('\nmd1 : active raid1 sdc1[0]\n resync = 50%'), { progress: null }, 'the next array’s resync isn’t this one’s');
  assert.equal(parseProgress({ name: 'md0', health: 'healthy', progress: '40' }).kind, 'check', 'an older agent on a healthy array: the monthly check');
  assert.equal(parseProgress({ name: 'md0', health: 'degraded', progress: '40' }).kind, 'rebuild');
  // zpool writes the host's local time: with the host's offset from UTC (agent 1.0.14), read as the host's.
  assert.equal(zpoolDate('Sun Dec 28 10:00:01 2026', -360), Date.UTC(2026, 11, 28, 16, 0, 1), 'a host six hours behind UTC');
  assert.equal(zpoolDate('Sun Dec 28 10:00:01 2026', 60), Date.UTC(2026, 11, 28, 9, 0, 1));
  assert.equal(parseProgress({ kind: 'zfs', scan: 'resilver in progress since Sun Dec 28 10:00:01 2026\n22.10% done' }, 0).since, Date.UTC(2026, 11, 28, 10, 0, 1));
});

// ---- Prometheus --------------------------------------------------------------------------------------
test('metrics: a read API key gets them; no key and an agent key don’t', async () => {
  const key = (await call('/api/keys', { method: 'POST', token: admin, body: { name: 'prometheus', scope: 'read', confirm_password: PW } })).data.key;
  assert.match(key, /^bdk_/);
  assert.equal((await call('/api/metrics')).status, 401);
  const ag = await newAgent('Metrics Agent');
  assert.equal((await call('/api/metrics', { token: ag.key })).status, 403);
  const m = await call('/api/metrics', { token: key });
  assert.equal(m.status, 200);
  assert.match(m.type, /^text\/plain; version=0\.0\.4/);
  assert.match(m.data, /^# TYPE bmhdrives_drive_health gauge$/m);
  assert.match(m.data, /^bmhdrives_drive_health\{drive="d_[^"]+",name="[^"]+",host="[^"]+",model="WDC WD140EDFZ-11A0VA0",serial="[^"]+",type="hdd",device="\/dev\/sda"\} 0$/m);
  assert.match(m.data, /^bmhdrives_drive_temperature_celsius\{.*\} \d+$/m);
  assert.match(m.data, /^bmhdrives_drives\{health="healthy"\} \d+$/m);
  assert.match(m.data, /^bmhdrives_spares_on_shelf 0$/m);
  // Every line is a comment or "name{labels} number".
  for (const line of m.data.trim().split('\n')) assert.match(line, /^(# (HELP|TYPE) .+|[a-z_]+(\{.*\})? -?[\d.e+-]+)$/, line);
});

test('metrics: a label with quotes and a backslash is escaped', async () => {
  const d = (await call('/api/drives', { token: admin })).data.drives.find((x) => x.device === '/dev/sda');
  await call(`/api/drives/${d.id}`, { method: 'PUT', token: admin, body: { label: 'Bay "1" \\ left' } });
  const key = (await call('/api/keys', { method: 'POST', token: admin, body: { name: 'p2', scope: 'read', confirm_password: PW } })).data.key;
  const m = await call('/api/metrics', { token: key });
  assert.ok(m.data.includes('name="Bay \\"1\\" \\\\ left"'), 'quotes and backslash escaped');
  await call(`/api/drives/${d.id}`, { method: 'PUT', token: admin, body: { label: '' } });
});

// ---- spares and warranty returns ---------------------------------------------------------------------
test('spares: added, checked, offered for a failing drive, and marked In Use once a host uses it, not while it’s only plugged in', async () => {
  assert.equal((await call('/api/spares', { method: 'POST', token: admin, body: { notes: 'nothing' } })).status, 400, 'needs a model or a serial');
  assert.equal((await call('/api/spares', { method: 'POST', token: admin, body: { model: 'x', purchased_on: '28/12/2026' } })).status, 400, 'dates as YYYY-MM-DD');
  const sp = await call('/api/spares', { method: 'POST', token: admin, body: { model: 'WDC WD140EDFZ', serial: 'SPARE-0001', type: 'hdd', capacity: 14e12 + 1e9, location: 'Office shelf', purchased_on: '2026-11-02', warranty_months: 24 } });
  assert.equal(sp.status, 200, JSON.stringify(sp.data));
  assert.equal(sp.data.spare.status, 'shelf');
  assert.equal((await call('/api/spares', { method: 'POST', token: admin, body: { model: 'Again', serial: 'spare-0001 ' } })).status, 409, 'the same serial twice on the shelf, whatever its case and spaces');
  // The failing drive on this server (sdb) is Replace Now, and the spare fits it.
  const plan = (await call('/api/plan', { token: admin })).data;
  const now = plan.drives.find((d) => d.basis === 'now');
  assert.ok(now, 'a drive to replace now');
  assert.equal(now.spare?.serial, 'SPARE-0001');
  // A viewer can see the shelf, not change it.
  const made = await call('/api/users', { method: 'POST', token: admin, body: { username: 'watcher', password: 'shelf-looker-pw-26', role: 'viewer', must_change: false } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const signIn = await call('/api/auth/login', { method: 'POST', body: { username: 'watcher', password: 'shelf-looker-pw-26' } });
  assert.equal(signIn.status, 200, JSON.stringify(signIn.data));
  const viewer = signIn.data.token;
  assert.equal((await call('/api/spares', { token: viewer })).status, 200);
  assert.equal((await call(`/api/spares/${sp.data.spare.id}`, { method: 'PUT', token: viewer, body: { location: 'x' } })).status, 403);
  // The spare is plugged into a host for a burn-in (its serial number in lower case there): still on the shelf.
  const ag = await newAgent('Shelf Host');
  assert.equal((await report(ag.key, { drives: [hdd('WDC WD140EDFZ-11A0VA0', 'spare-0001')], scan_ok: true })).status, 200);
  const plugged = (await call('/api/spares', { token: admin })).data.spares.find((s) => s.id === sp.data.spare.id);
  assert.equal(plugged.status, 'shelf', 'only plugged in: not In Use yet');
  const told = (await events('drive_new')).find((e) => /Shelf Host/.test(e.title));
  assert.match(told.message, /spare from the shelf \(Office shelf\): it’s marked In Use once it’s in a pool or array, or mounted/);
  // It joins an array: In Use.
  assert.equal((await report(ag.key, { drives: [hdd('WDC WD140EDFZ-11A0VA0', 'spare-0001')], scan_ok: true, storage: { pools: [], volumes: [], arrays: [{ name: 'md0', state: 'active', level: 'raid1', members: ['/dev/sdb'], devices: 2, active: 2, health: 'healthy' }] } })).status, 200);
  const after = (await call('/api/spares', { token: admin })).data.spares.find((s) => s.id === sp.data.spare.id);
  assert.equal(after.status, 'used');
  assert.ok(after.drive_id);
  // Back on the shelf by hand.
  const back = await call(`/api/spares/${sp.data.spare.id}`, { method: 'PUT', token: admin, body: { status: 'shelf' } });
  assert.equal(back.data.spare.status, 'shelf');
  assert.equal(back.data.spare.drive_id, null);
  assert.equal((await call(`/api/spares/${sp.data.spare.id}`, { method: 'DELETE', token: admin })).status, 200);
  assert.equal((await call('/api/spares', { token: admin })).data.spares.filter((s) => s.id === sp.data.spare.id).length, 0);
});

test('a warranty return from a drive: each step keeps its date, and the replacement goes on the shelf', async () => {
  const d = (await call('/api/drives', { token: admin })).data.drives.find((x) => x.device === '/dev/sdb' && x.host_name !== 'Shelf Host');
  const r = await call('/api/rmas', { method: 'POST', token: admin, body: { drive_id: d.id, maker: 'WD', rma_number: 'RMA-778', reason: 'Pending sectors' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.rma.model, d.model, 'the drive’s model and serial come with it');
  assert.equal(r.data.rma.serial, d.serial);
  assert.equal(r.data.rma.status_label, 'To Send');
  assert.equal((await call(`/api/rmas/${r.data.rma.id}`, { method: 'PUT', token: admin, body: { status: 'lost' } })).status, 400);
  const sent = await call(`/api/rmas/${r.data.rma.id}`, { method: 'PUT', token: admin, body: { status: 'sent', tracking_out: '1Z999' } });
  assert.match(sent.data.rma.sent_on, /^\d{4}-\d{2}-\d{2}$/, 'sent today');
  const shipped = await call(`/api/rmas/${r.data.rma.id}`, { method: 'PUT', token: admin, body: { status: 'shipped', replacement_serial: 'new-serial-9' } });
  assert.equal(shipped.data.rma.open, true);
  const page = (await call(`/api/drives/${d.id}`, { token: admin })).data;
  assert.equal(page.rmas.length, 1, 'the drive’s page lists its return');
  // The replacement shows up in a host: the return is Replaced.
  const ag = await newAgent('Replacement Host');
  await report(ag.key, { drives: [hdd('WDC WD140EDFZ-11A0VA0', 'NEW-SERIAL-9')], scan_ok: true });
  const done = (await call('/api/spares', { token: admin })).data.rmas.find((x) => x.id === r.data.rma.id);
  assert.equal(done.status, 'replaced');
  assert.equal(done.open, false);
  // Another return, replaced by hand, puts its replacement on the shelf once.
  const r2 = (await call('/api/rmas', { method: 'POST', token: admin, body: { model: 'ST16000NM001G', serial: 'OLD-1', capacity: 16e12, type: 'hdd' } })).data.rma;
  await call(`/api/rmas/${r2.id}`, { method: 'PUT', token: admin, body: { status: 'replaced', replacement_serial: 'BOX-2', add_spare: true, spare_location: 'Cupboard' } });
  await call(`/api/rmas/${r2.id}`, { method: 'PUT', token: admin, body: { notes: 'again', add_spare: true } });
  const shelf = (await call('/api/spares', { token: admin })).data.spares.filter((s) => s.serial === 'BOX-2');
  assert.equal(shelf.length, 1);
  assert.equal(shelf[0].location, 'Cupboard');
  assert.equal(shelf[0].capacity, 16e12);
  const audit = (await call('/api/audit?limit=50', { token: admin })).data.items.map((a) => a.action);
  for (const a of ['rma.create', 'rma.update', 'spare.create', 'spare.delete']) assert.ok(audit.includes(a), `${a} is in the activity log`);
});

// ---- rebuild watch -----------------------------------------------------------------------------------
test('a resilver shows its progress and estimate, and its end is news once', async () => {
  const ag = await newAgent('Resilver Box');
  const pool = (scan, health = 'degraded') => ({ storage: { volumes: [], arrays: [], pools: [{ name: 'tank', kind: 'zfs', size: 100, used: 10, free: 90, health, scan, members: [{ path: '/dev/sdb1', state: health === 'online' ? 'ONLINE' : 'DEGRADED' }] }] } });
  await report(ag.key, pool('resilver in progress since Sun Dec 28 10:00:01 2026\n400G resilvered, 22.10% done, 03:21:10 to go'));
  let h = (await call(`/api/hosts/${ag.host.id}`, { token: admin })).data;
  const rb = h.host.storage.pools[0].rebuild;
  assert.equal(rb.kind, 'resilver');
  assert.equal(rb.rebuild, true);
  assert.equal(rb.percent, 22.1);
  assert.equal(rb.estimate, 'host');
  assert.ok(Math.abs(rb.eta_at - (Date.now() + 12070 * 1000)) < 60000, 'ends in about 3 hr 21 min');
  await report(ag.key, pool('resilver in progress since Sun Dec 28 10:00:01 2026\n800G resilvered, 51.00% done, 01:40:00 to go'));
  assert.equal((await events('rebuild_done')).length, 0);
  const key = (await call('/api/keys', { method: 'POST', token: admin, body: { name: 'p3', scope: 'read', confirm_password: PW } })).data.key;
  const m = (await call('/api/metrics', { token: key })).data;
  assert.match(m, /^bmhdrives_pool_rebuilding\{host="Resilver Box",pool="tank",kind="zfs"\} 1$/m);
  assert.match(m, /^bmhdrives_pool_progress_percent\{host="Resilver Box",pool="tank",kind="zfs",operation="resilver"\} 51$/m);
  await report(ag.key, pool('resilvered 1.6T in 05:31:51 with 0 errors on Sun Dec 28 15:31:52 2026', 'online'));
  await report(ag.key, pool('resilvered 1.6T in 05:31:51 with 0 errors on Sun Dec 28 15:31:52 2026', 'online'));
  const done = (await events('rebuild_done')).filter((e) => /Resilver Box/.test(e.title));
  assert.equal(done.length, 1, 'told once');
  assert.equal(done[0].title, 'The tank pool on Resilver Box finished resilvering');
  assert.match(done[0].message, /with no errors\.\nIt’s healthy again\./);
  h = (await call(`/api/hosts/${ag.host.id}`, { token: admin })).data;
  assert.equal(h.host.storage.pools[0].rebuild, undefined, 'nothing under way now');
});

test('a RAID rebuild without the host’s estimate gets one from its pace; a scrub’s end isn’t news', async () => {
  const ag = await newAgent('Raid Box');
  const arr = (progress, health) => ({ storage: { volumes: [], pools: [], arrays: [{ name: 'md0', state: 'active', level: 'raid1', health, members: ['/dev/sda1', '/dev/sdb1'], progress }] } });
  await report(ag.key, arr('10.0', 'degraded'));
  const first = (await call(`/api/hosts/${ag.host.id}`, { token: admin })).data.host.storage.arrays[0].rebuild;
  assert.equal(first.kind, 'rebuild');
  assert.equal(first.eta_at, null, 'no pace yet');
  await report(ag.key, arr(null, 'healthy'));
  assert.equal((await events('rebuild_done')).filter((e) => /Raid Box/.test(e.title)).length, 1);
  // A scrub runs and ends quietly.
  const zb = await newAgent('Scrub Box');
  await report(zb.key, { storage: { volumes: [], arrays: [], pools: [{ name: 'vault', kind: 'zfs', health: 'online', scan: 'scrub in progress since Mon Dec 28 01:00:00 2026\n0B repaired, 40.00% done, 02:00:00 to go', members: [] }] } });
  assert.equal((await call(`/api/hosts/${zb.host.id}`, { token: admin })).data.host.storage.pools[0].rebuild.rebuild, false);
  await report(zb.key, { storage: { volumes: [], arrays: [], pools: [{ name: 'vault', kind: 'zfs', health: 'online', scan: 'scrub repaired 0B in 03:00:00 with 0 errors on Mon Dec 28 04:00:00 2026', members: [] }] } });
  assert.equal((await events('rebuild_done')).filter((e) => /Scrub Box/.test(e.title)).length, 0);
});

// ---- failure rates and power -------------------------------------------------------------------------
test('a drive of a model Backblaze sees failing often says so; its power is estimated', async () => {
  const ag = await newAgent('Risky Box');
  await report(ag.key, { drives: [hdd('ST14000NM0138-2H3101', 'ZHZ0RISK')], scan_ok: true });
  const d = (await call('/api/drives', { token: admin })).data.drives.find((x) => x.serial === 'ZHZ0RISK');
  assert.equal(d.model_rate.level, 'high');
  assert.equal(d.model_rate.ratio, 4.1);
  assert.equal(d.grade, 'healthy', 'the grade is the drive’s own');
  // Asleep at the next report: it's counted, on a host that leaves sleeping drives asleep.
  await sleep(1100);
  await report(ag.key, { drives: [{ device: { name: '/dev/sdb', type: 'sat' }, asleep: true }], scan_ok: true });
  const page = (await call(`/api/drives/${d.id}`, { token: admin })).data;
  assert.equal(page.drive.asleep, true);
  assert.equal(page.power.watched, true);
  assert.equal(page.power.watts, 6, 'too little watched yet: counted as spinning');
  assert.equal(page.power.cost_month, null, 'no price set');
  assert.equal((await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { powerCurrency: 'dollars' } })).status, 400);
  assert.equal((await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { powerPrice: 0.3, powerCurrency: 'EUR' } })).status, 200);
  const all = (await call('/api/power', { token: admin })).data;
  assert.equal(all.currency, 'EUR');
  const mine = all.drives.find((x) => x.id === d.id);
  assert.ok(mine.cost_month > 1.2 && mine.cost_month < 1.4, `6 W for a month at 0.30 is about 1.31 (${mine.cost_month})`);
  assert.ok(all.watts >= 6);
});

// ---- the condition report ----------------------------------------------------------------------------
test('a condition report has the drive’s own facts only, with the serial number shortened unless asked for', async () => {
  const ag = await newAgent('Private Box Name');
  await report(ag.key, { drives: [hdd('WDC WD140EDFZ-11A0VA0', 'SELLME1234', '/dev/sdq')], scan_ok: true, storage: { volumes: [], arrays: [], pools: [{ name: 'secret-pool', kind: 'zfs', health: 'online', members: [{ path: '/dev/sdq1', state: 'ONLINE', disk: '/dev/sdq' }] }] } });
  const d = (await call('/api/drives', { token: admin })).data.drives.find((x) => x.serial === 'SELLME1234');
  await call(`/api/drives/${d.id}`, { method: 'PUT', token: admin, body: { label: 'Bay 3 in the attic', location: 'Attic rack', notes: 'My home server', purchased_on: '2025-01-10', warranty_months: 36 } });
  const made = await call('/api/drives/' + d.id + '/report', { token: admin });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const r = made.data.report;
  assert.equal(r.drive.model, 'WDC WD140EDFZ-11A0VA0');
  assert.equal(r.drive.serial, '••••••1234', 'shortened by default');
  assert.equal(r.drive.serial_full, false);
  assert.equal(r.drive.grade, d.grade);
  assert.ok(r.drive.power_on_hours > 0);
  assert.ok(r.counters.some((c) => c.name === 'Reallocated sectors' && c.value === 0));
  assert.deepEqual(r.warranty, { until: '2028-01-10', active: true });
  const text = JSON.stringify(r);
  for (const leak of ['Private Box Name', 'secret-pool', '/dev/sdq', 'attic', 'Attic rack', 'My home server', ag.host.id]) assert.ok(!text.includes(leak), `leaves out ${leak}`);
  const whole = (await call(`/api/drives/${d.id}/report?serial=full`, { token: admin })).data.report;
  assert.deepEqual([whole.drive.serial, whole.drive.serial_full], ['SELLME1234', true]);
  // A viewer can make one too: it only reads.
  const v = (await call('/api/auth/login', { method: 'POST', body: { username: 'watcher', password: 'shelf-looker-pw-26' } })).data.token;
  assert.equal((await call(`/api/drives/${d.id}/report`, { token: v })).status, 200);
  assert.equal((await call(`/api/drives/${d.id}/report`)).status, 401);
});

test('the condition report’s PDF: one page holding the picture, with a cross-reference table that adds up', async () => {
  const { jpegToPdf, pageFor } = await import(path.join(root, 'bmhdrives/web/src/report-pdf.js'));
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);
  const pdf = jpegToPdf(jpeg, 2400, 3200, { title: 'WD (14 TB): report', page: 'a4' });
  const s = Buffer.from(pdf).toString('latin1');
  assert.match(s, /^%PDF-1\.4\n/);
  assert.match(s, /\/Width 2400 \/Height 3200 .*\/Filter \/DCTDecode \/Length 10 >>/);
  assert.match(s, /\/Title \(WD \\\(14 TB\\\): report\)/);
  assert.match(s, /\/MediaBox \[0 0 595.28 841.89\]/);
  assert.ok(Buffer.from(pdf).includes(Buffer.from(jpeg)), 'the picture’s bytes as they are');
  const start = Number(/startxref\n(\d+)\n%%EOF\n$/.exec(s)[1]);
  assert.equal(s.slice(start, start + 4), 'xref');
  const offs = [...s.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  assert.equal(offs.length, 6);
  offs.forEach((o, i) => assert.equal(s.slice(o, o + `${i + 1} 0 obj`.length), `${i + 1} 0 obj`, `object ${i + 1} is where the table says`));
  assert.throws(() => jpegToPdf(new Uint8Array([1, 2, 3]), 1, 1), /Not a JPEG/);
  assert.equal(pageFor('en-US'), 'letter');
  assert.equal(pageFor('en-GB'), 'a4');
});

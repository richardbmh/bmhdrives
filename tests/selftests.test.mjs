// Self-test results read from the drive's own log, against the server's database.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-selftests-'));
process.env.DATA_DIR = tmp;
process.env.LOG_LEVEL = 'error';
const NO_RESULT = 'The drive stopped the test without logging a result.';
const smart = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/smart-ata-full.json'), 'utf8'));
const report = { drives: [{ device: { name: '/dev/sda', type: 'sat' }, smart }] };
const host = { id: 'h_test', name: 'test-host' };
let db, ingestReport, drive;

before(async () => {
  const m = await import('../bmhdrives/server/src/db.js');
  await m.openDb(path.join(tmp, 'test.db'));
  db = m.db;
  ({ ingestReport } = await import('../bmhdrives/server/src/drives.js'));
  await db.run('INSERT INTO hosts(id, name, local, created_at) VALUES(?,?,0,?)', [host.id, host.name, Date.now()]);
  await ingestReport(host, report);
  drive = await db.get('SELECT * FROM drives WHERE host_id = ?', [host.id]);
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const stuck = async (hours) => {
  await db.run("INSERT INTO tests(id, drive_id, kind, source, requested_at, finished_at, status, message, hours) VALUES(?,?,'short','manual',?,?,'aborted',?,?)",
    ['t_stuck', drive.id, Date.now() - 3600000, Date.now() - 3500000, NO_RESULT, hours]);
};

test('the whole self-test log is taken the first time a drive is read', async () => {
  const rows = await db.all("SELECT * FROM tests WHERE drive_id = ? AND source = 'drive'", [drive.id]);
  assert.ok(rows.length > 10, String(rows.length));
  assert.ok(rows.some((r) => r.hours === 14417 && r.status === 'passed'));
});

test('a test closed as stopped takes the result the drive logged in the same hour', async () => {
  // As 0.6.0 left it: the log wasn't read, so the test was closed without a result.
  await db.run('DELETE FROM tests WHERE drive_id = ?', [drive.id]);
  await stuck(14417);
  await ingestReport(host, report);
  const t = await db.get("SELECT * FROM tests WHERE id = 't_stuck'");
  assert.equal(t.status, 'passed');
  assert.notEqual(t.message, NO_RESULT);
  assert.equal((await db.all('SELECT id FROM tests WHERE drive_id = ? AND hours = 14417', [drive.id])).length, 1, 'no second copy of the result');
  assert.equal(JSON.parse((await db.get('SELECT last_test FROM drives WHERE id = ?', [drive.id])).last_test).status, 'passed');
});

test('a stopped test is corrected even when the log entry for its hour is already recorded', async () => {
  await db.run("DELETE FROM tests WHERE id = 't_stuck'");
  await ingestReport(host, report);
  assert.equal((await db.all("SELECT id FROM tests WHERE drive_id = ? AND hours = 14417 AND source = 'drive'", [drive.id])).length, 1);
  await stuck(14417);
  await ingestReport(host, report);
  const rows = await db.all('SELECT id, status FROM tests WHERE drive_id = ? AND hours = 14417', [drive.id]);
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ id: 't_stuck', status: 'passed' }]);
});

test('log hours past 65,535 are read as the most recent time they could stand for', async () => {
  const { fullHours } = await import('../bmhdrives/server/src/drives.js');
  assert.equal(fullHours(65592, 65530), 65530, 'before the counter started again: 62 hours ago');
  assert.equal(fullHours(65592, 42), 65578, 'after it: 14 hours ago, not 7 years');
  assert.equal(fullHours(8750, 352), 352, 'a drive under 65,536 hours is left alone');
  assert.equal(fullHours(null, 42), 42);
});

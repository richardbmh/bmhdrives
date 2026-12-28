// ntfy and Gotify channels, and a guided burn-in with a surface scan. Its own server, with this server's own
// drives played by fake smartctl, badblocks and lsblk, and a fake ntfy and Gotify.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-burnin-'));
const port = 25500 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
const PW = 'fresh-secret-pw-3';
let server; let admin; let serverLog = ''; let fake; let fakeUrl;
const got = []; // what the fake ntfy and Gotify received

async function call(p, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + p, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 30000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out\n${serverLog.slice(-3000)}`); await sleep(300); } };

before(async () => {
  fake = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/' || req.url === '/message') { got.push({ url: req.url, headers: req.headers, body: JSON.parse(body || '{}') }); res.end('{}'); return; }
      if (req.url === '/refuse/') { res.statusCode = 403; res.end('{"error":"forbidden"}'); return; }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  fakeUrl = `http://127.0.0.1:${fake.address().port}`;
  server = spawn(process.execPath, ['--no-warnings', 'src/index.js'], {
    cwd: path.join(root, 'bmhdrives/server'),
    env: {
      ...process.env, BMHDRIVES_IMPORT_ONLY: '', HTTP_PORT: String(port), HTTPS_PORT: String(port + 2500), DATA_DIR: path.join(tmp, 'data'),
      SMARTCTL: path.join(root, 'tools/fake-smartctl.mjs'), FAKE_STATE: path.join(tmp, 'fake.json'), FAKE_DRIVES: '/dev/sda', FAKE_TEST_SECONDS: '2',
      BADBLOCKS: path.join(root, 'tools/fake-badblocks.mjs'), LSBLK: path.join(root, 'tools/fake-lsblk.mjs'), SCAN_PROBE: 'off', FAKE_SCAN_SECONDS: '3', FAKE_MOUNTED_FILE: path.join(tmp, 'mounted'),
      BURNIN_TICK_MS: '500', WRITE_SCANS: 'allow', SCAN_PICKUP_MS: '4000', LOG_LEVEL: 'warn', ADMIN_PASSWORD: 'start-secret-pw', SUPERVISOR_TOKEN: '', HOST_AGENT_INSTALL: 'off', RELEASES_URL: `${fakeUrl}/none`,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (b) => { serverLog += b; }); server.stderr.on('data', (b) => { serverLog += b; });
  await until(async () => (await fetch(`${base}/health`).catch(() => null))?.ok);
  admin = (await call('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'start-secret-pw' } })).data.token;
  assert.equal((await call('/api/me/password', { method: 'POST', token: admin, body: { current: 'start-secret-pw', next: PW } })).status, 200);
  await until(async () => (await call('/api/drives', { token: admin })).data.drives?.length === 1);
});
after(() => { server?.kill(); fake?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const driveBy = async (device) => (await call('/api/drives', { token: admin })).data.drives.find((d) => d.device === device);

// ---- ntfy and Gotify ---------------------------------------------------------------------------------
test('ntfy: a topic on your server, with a priority, tags and a tap that opens BmhDrives; the token stays hidden', async () => {
  assert.equal((await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'ntfy', config: { server: fakeUrl, topic: 'bad topic!' } } })).status, 400, 'a topic with spaces');
  const c = await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'ntfy', name: 'Phone', config: { server: `${fakeUrl}/`, topic: 'bmh-drives_7f3k', token: 'tk_secret-access-token' } } });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.channel.config.server, fakeUrl, 'no trailing slash');
  // A topic's own address pasted as the server: the topic comes off it.
  const pasted = await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'ntfy', name: 'Pasted', enabled: false, config: { server: `${fakeUrl}/bmh-pasted_1`, topic: '' } } });
  assert.equal(pasted.status, 200, JSON.stringify(pasted.data));
  assert.deepEqual([pasted.data.channel.config.server, pasted.data.channel.config.topic], [fakeUrl, 'bmh-pasted_1']);
  await call(`/api/channels/${pasted.data.channel.id}`, { method: 'DELETE', token: admin });
  assert.notEqual(c.data.channel.config.token, 'tk_secret-access-token', 'the token is masked');
  got.length = 0;
  assert.equal((await call(`/api/channels/${c.data.channel.id}/test`, { method: 'POST', token: admin })).status, 200);
  const m = got.find((x) => x.url === '/');
  assert.ok(m, 'ntfy was posted to');
  assert.equal(m.body.topic, 'bmh-drives_7f3k');
  assert.equal(m.headers.authorization, 'Bearer tk_secret-access-token', 'an access token goes as a bearer token');
  assert.match(m.body.title, /^Info: BmhDrives can reach you here$/);
  assert.equal(m.body.priority, 3);
  assert.ok(m.body.tags.includes('information_source'));
  // A username makes it a password, sent as basic auth.
  const u = await call(`/api/channels/${c.data.channel.id}`, { method: 'PUT', token: admin, body: { ...c.data.channel, config: { ...c.data.channel.config, username: 'richard' } } });
  assert.equal(u.status, 400, 'a new username needs the password again');
  assert.match(u.data.error || u.data.message || JSON.stringify(u.data), /again/);
  const u2 = await call(`/api/channels/${c.data.channel.id}`, { method: 'PUT', token: admin, body: { ...c.data.channel, config: { ...c.data.channel.config, username: 'richard', token: 'pw-123' } } });
  assert.equal(u2.status, 200);
  got.length = 0;
  await call(`/api/channels/${c.data.channel.id}/test`, { method: 'POST', token: admin });
  assert.equal(got[0].headers.authorization, `Basic ${Buffer.from('richard:pw-123').toString('base64')}`);
  // A refusal says what it usually means, without echoing the server's answer.
  const r = await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'ntfy', name: 'Refused', config: { server: `${fakeUrl}/refuse`, topic: 'x' } } });
  const t = await call(`/api/channels/${r.data.channel.id}/test`, { method: 'POST', token: admin });
  assert.equal(t.status, 502);
  assert.match(JSON.stringify(t.data), /answered 403: this account or token can’t publish to that topic/);
  assert.doesNotMatch(JSON.stringify(t.data), /forbidden/);
  await call(`/api/channels/${r.data.channel.id}`, { method: 'DELETE', token: admin });
});

test('Gotify: the app token in its header, a priority and a click that opens BmhDrives', async () => {
  assert.equal((await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'gotify', config: { server: fakeUrl } } })).status, 400, 'no app token');
  assert.equal((await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'gotify', config: { server: 'http://169.254.169.254', token: 'AbCdEf123456' } } })).status, 400, 'not a metadata address');
  const c = await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'gotify', config: { server: fakeUrl, token: 'AbCdEf123456' } } });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.equal(c.data.channel.name, 'Gotify');
  got.length = 0;
  assert.equal((await call(`/api/channels/${c.data.channel.id}/test`, { method: 'POST', token: admin })).status, 200);
  const m = got.find((x) => x.url === '/message');
  assert.equal(m.headers['x-gotify-key'], 'AbCdEf123456');
  assert.equal(m.body.priority, 4);
  assert.equal(m.body.extras['client::display'].contentType, 'text/plain');
  // The saved token goes only to the server it was saved with.
  const moved = await call(`/api/channels/${c.data.channel.id}`, { method: 'PUT', token: admin, body: { ...c.data.channel, config: { ...c.data.channel.config, server: 'https://elsewhere.example.com' } } });
  assert.equal(moved.status, 400);
});

// ---- burn-in -----------------------------------------------------------------------------------------
// Reads the drives until the burn-in ends (this server reads its own drives every minute while a self-test runs).
async function waitBurnin(driveId) {
  return until(async () => {
    await call(`/api/drives/${driveId}/refresh`, { method: 'POST', token: admin });
    const b = (await call(`/api/drives/${driveId}/burnins`, { token: admin })).data.burnins[0];
    return b && b.status !== 'running' ? b : null;
  }, 90000);
}

test('burn-in: short self-test, read-only scan, long self-test, then a pass with what it found; no other self-test meanwhile', async () => {
  const sda = await driveBy('/dev/sda');
  const o = (await call(`/api/drives/${sda.id}/burnins`, { token: admin })).data.options;
  assert.equal(o.tests, true); assert.equal(o.scan, true, JSON.stringify(o));
  const s = await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'read', wake: true } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.deepEqual(s.data.burnin.steps.map((x) => x.kind), ['short', 'scan', 'long']);
  assert.equal((await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'read', wake: true } })).status, 409, 'one at a time');
  assert.equal((await call(`/api/drives/${sda.id}/test`, { method: 'POST', token: admin, body: { kind: 'short', wake: true } })).status, 409, 'its own self-tests only');
  const d = (await call(`/api/drives/${sda.id}`, { token: admin })).data.drive;
  assert.equal(d.burnin.status, 'running');
  const b = await waitBurnin(sda.id);
  assert.equal(b.status, 'passed', JSON.stringify(b));
  assert.deepEqual(b.steps.map((x) => x.status), ['passed', 'passed', 'passed']);
  assert.ok(b.report.some((l) => l.text === 'Surface scan (read-only): no bad blocks.'));
  const ev = (await call('/api/events?limit=50', { token: admin })).data.events.find((e) => e.kind === 'burnin_done');
  assert.match(ev.title, /^Burn-in passed: /);
  assert.match(ev.message, /It’s ready to hold data\./);
  // And it reaches the channels: the ntfy channel made earlier sends it, as every channel does by default.
  const sent = await until(() => got.find((x) => x.url === '/' && /^Done: Burn-in passed: /.test(x.body.title)), 30000);
  assert.equal(sent.body.priority, 2);
  assert.match(sent.body.message, /It’s ready to hold data\./);
});

test('burn-in: a write scan takes an administrator, the serial typed in and the password, and the host refuses it on a mounted drive', async () => {
  const sda = await driveBy('/dev/sda');
  const viewer = await call('/api/users', { method: 'POST', token: admin, body: { username: 'op1', password: 'operator-password-1', role: 'operator' } });
  assert.equal(viewer.status, 200, JSON.stringify(viewer.data));
  const op = (await call('/api/auth/login', { method: 'POST', body: { username: 'op1', password: 'operator-password-1' } })).data.token;
  assert.equal((await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: op, body: { scan: 'write', wake: true, confirm_serial: sda.serial } })).status, 403);
  assert.equal((await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'write', wake: true, confirm_serial: 'WRONG', confirm_password: PW } })).status, 400, 'the wrong serial');
  assert.equal((await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'write', wake: true, confirm_serial: sda.serial, confirm_password: 'nope' } })).status, 400, 'the wrong password');
  // BmhDrives refuses it when the host's last report shows a volume mounted from the drive.
  fs.writeFileSync(path.join(tmp, 'mounted'), 'listed:/dev/sda');
  await until(async () => {
    await call(`/api/drives/${sda.id}/refresh`, { method: 'POST', token: admin });
    return (await call(`/api/drives/${sda.id}/burnins`, { token: admin })).data.options.write_why;
  });
  const listed = await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'write', wake: true, confirm_serial: sda.serial, confirm_password: PW } });
  assert.equal(listed.status, 409);
  assert.match(JSON.stringify(listed.data), /\/srv\/data is mounted from it/);
  // The host checks again just before writing, and sees a mount the report doesn't show (as in a container).
  fs.writeFileSync(path.join(tmp, 'mounted'), '/dev/sda');
  await until(async () => {
    await call(`/api/drives/${sda.id}/refresh`, { method: 'POST', token: admin });
    return !(await call(`/api/drives/${sda.id}/burnins`, { token: admin })).data.options.write_why;
  });
  const s = await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'write', passes: 4, wake: true, confirm_serial: sda.serial, confirm_password: PW } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const b = await waitBurnin(sda.id);
  assert.equal(b.status, 'stopped', JSON.stringify(b));
  const scan = b.steps.find((x) => x.kind === 'scan');
  assert.match(scan.message, /mounted at \/srv\/data.*Nothing was written/);
  assert.equal(b.steps.find((x) => x.kind === 'long').status, 'skipped');
  const audit = (await call('/api/audit?limit=50', { token: admin })).data.items.map((e) => e.summary);
  assert.ok(audit.some((x) => /^Started a burn-in of .* with a write scan \(four patterns\) that erases it$/.test(x)), audit.join('\n'));
  // Free again: the four-pattern write scan runs every pattern and passes.
  fs.writeFileSync(path.join(tmp, 'mounted'), '');
  const s2 = await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'write', passes: 4, wake: true, confirm_serial: sda.serial, confirm_password: PW } });
  assert.equal(s2.status, 200, JSON.stringify(s2.data));
  const b2 = await waitBurnin(sda.id);
  assert.equal(b2.status, 'passed', JSON.stringify(b2));
  assert.ok(b2.report.some((l) => l.text === 'Surface scan (write, four patterns): no bad blocks.'));
});

test('burn-in: it can be stopped, and stops the step that is running', async () => {
  const sda = await driveBy('/dev/sda');
  const s = await call(`/api/drives/${sda.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'read', wake: true } });
  assert.equal(s.status, 200);
  const stop = await call(`/api/burnins/${s.data.burnin.id}/stop`, { method: 'POST', token: admin });
  assert.equal(stop.status, 200, JSON.stringify(stop.data));
  const b = (await call(`/api/drives/${sda.id}/burnins`, { token: admin })).data.burnins[0];
  assert.equal(b.status, 'stopped');
  assert.match(b.message, /^Stopped by admin\.$/);
  await until(async () => {
    await call(`/api/drives/${sda.id}/refresh`, { method: 'POST', token: admin });
    const t = (await call(`/api/drives/${sda.id}/tests`, { token: admin })).data.tests;
    return !t.some((x) => ['queued', 'running'].includes(x.status));
  });
});

test('a write scan needs its machine to allow it, this server’s own machine too', async () => {
  const { writeAllowed } = await import(path.join(root, 'bmhdrives/server/src/burnin.js'));
  assert.equal(writeAllowed({ local: 1 }, false), false, 'this server without WRITE_SCANS=allow');
  assert.equal(writeAllowed({ local: 1 }, true), true);
  assert.equal(writeAllowed({ local: 0, agent_info: JSON.stringify({ caps: ['surface-scan'] }) }), false, 'an agent that doesn’t allow them');
  assert.equal(writeAllowed({ local: 0, agent_info: JSON.stringify({ caps: ['surface-scan', 'write-scan'] }) }), true);
  assert.equal(writeAllowed(null), false);
});

test('a surface scan its host never picks up is called off, so it can’t start later', async () => {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'quiet-host' } });
  const smart = JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures/smart-ata.json'), 'utf8'));
  smart.serial_number = 'QUIET-0001'; delete smart.wwn; smart.ata_smart_data.capabilities.self_tests_supported = false;
  const r = await call('/api/agent/report', { method: 'POST', token: made.data.key, body: { drives: [{ device: { name: '/dev/sdb', type: 'sat' }, smart }], scan_ok: true, system: { hostname: 'quiet-host', platform: 'linux' }, agent_version: '1.0.14', agent: { version: '1.0.14', caps: ['surface-scan'] } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const d = await until(async () => (await call('/api/drives', { token: admin })).data.drives.find((x) => x.serial === 'QUIET-0001'));
  const o = (await call(`/api/drives/${d.id}/burnins`, { token: admin })).data.options;
  assert.match(o.write_why, /doesn’t allow them\. To allow them, set BMHDRIVES_WRITE_SCANS=allow/);
  const s = await call(`/api/drives/${d.id}/burnin`, { method: 'POST', token: admin, body: { scan: 'read', wake: true } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.deepEqual(s.data.burnin.steps.map((x) => x.kind), ['scan']);
  // The host never asks for its work: after the pickup time the scan is called off, and the command won't go.
  const b = await waitBurnin(d.id);
  assert.equal(b.status, 'stopped', JSON.stringify(b));
  assert.match(b.steps[0].message, /didn’t pick it up within/);
  const polled = await call('/api/agent/poll?wait=0', { token: made.data.key });
  assert.equal((polled.data.commands || []).filter((c) => c.action === 'surface_scan').length, 0, 'never handed out later');
});

test('the verdict: new bad sectors fail it, steady ones and a hot run are notes, a cable error is a note', async () => {
  process.env.BMHDRIVES_IMPORT_ONLY = '1';
  const { verdict } = await import(path.join(root, 'bmhdrives/server/src/burnin.js'));
  const steps = [{ kind: 'short', status: 'passed' }, { kind: 'scan', mode: 'write', passes: 1, status: 'passed' }, { kind: 'long', status: 'passed' }];
  const ok = verdict({ protocol: 'ATA', before: { 5: 0, 197: 0, 199: 0 }, after: { 5: 0, 197: 0, 199: 0 }, steps, tempMax: 41, tempLimit: 55 });
  assert.equal(ok.status, 'passed');
  assert.deepEqual(ok.lines.map((l) => l.text), ['Short Self-Test passed.', 'Surface scan (write, one pass): no bad blocks.', 'Long Self-Test passed.', 'Hottest: 41°C.']);
  const bad = verdict({ protocol: 'ATA', before: { 5: 0, 197: 0, 199: 1 }, after: { 5: 8, 197: 0, 199: 3 }, steps, tempMax: 58, tempLimit: 55 });
  assert.equal(bad.status, 'failed');
  assert.ok(bad.lines.some((l) => l.level === 'fail' && l.text === 'Reallocated sectors went from 0 to 8.'));
  assert.ok(bad.lines.some((l) => l.level === 'warn' && /^Interface CRC errors went from 1 to 3/.test(l.text)));
  assert.ok(bad.lines.some((l) => l.level === 'warn' && /^It reached 58°C, past its 55°C limit/.test(l.text)));
  const steady = verdict({ protocol: 'ATA', before: { 5: 4 }, after: { 5: 4 }, steps });
  assert.equal(steady.status, 'passed');
  assert.match(steady.lines.find((l) => l.level === 'warn').text, /the same as before the burn-in/);
  const scanBad = verdict({ protocol: 'NVMe', before: { media_errors: 0 }, after: { media_errors: 0 }, steps: [{ kind: 'scan', mode: 'read', status: 'failed', bad: 3, errors: { read: 3, write: 0, corrupt: 0 } }] });
  assert.equal(scanBad.status, 'failed');
  assert.equal(scanBad.lines[0].text, 'Surface scan (read-only): 3 bad blocks, 3 read errors.');
});

test('badblocks progress: the pass it is on and how far, across every pattern', async () => {
  const { badblocksProgress } = await import(path.join(root, 'bmhdrives/server/src/collector.js'));
  const read = badblocksProgress('Checking blocks 0 to 9\nChecking for bad blocks (read-only test):  42.50% done, 1:02 elapsed. (1/0/0 errors)', { mode: 'read' });
  assert.deepEqual(read, { percent: 42.5, phase: 'Reading', errors: { read: 1, write: 0, corrupt: 0 } });
  const w = badblocksProgress('Testing with pattern 0xaa: done\nReading and comparing: done\nTesting with pattern 0x55:  50.00% done, 2:00 elapsed. (0/0/0 errors)', { mode: 'write', passes: 4 });
  assert.equal(w.percent, 31.3); assert.equal(w.phase, 'Writing pattern 0x55');
});

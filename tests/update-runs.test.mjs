// Update runs that must end, start once, and hold back only for what matters: Update All several hosts at a
// time when one is held, a run the agent took and never answered, a Windows run that's silent for a long
// time, a late result, the check done again before an old one is trusted, a vulnerability Debian rates
// unimportant, and the updates agent on BmhDrives' own machine with your own certificate. Its own server,
// with short timeouts, so the other tests aren't hurried.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-runs-'));
const port = 23000 + Math.floor(Math.random() * 2000);
const httpsPort = port + 2500;
const base = `http://127.0.0.1:${port}`;
const QUIET_MS = 6000; const FRESH_MS = 8000;
let server; let admin; let serverLog = ''; let osv;

process.env.BMHDRIVES_IMPORT_ONLY = '1';
process.env.BMHDRIVES_URL = 'http://10.0.0.2:8097';
process.env.BMHDRIVES_ENROLL = 'bde_test';
process.env.BMHDRIVES_STATE = path.join(tmp, 'import-state');
const agent = await import(path.join(root, 'bmhdrives/agent/agent.js'));
const upd = await import(path.join(root, 'bmhdrives/server/src/updates.js'));

async function call(p, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + p, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out\n${serverLog.slice(-2000)}`); await sleep(200); } };

const VULNS = {
  // badpkg's new version 1.1 brings in a known exploited hole.
  'DEBIAN-CVE-2024-9999': { id: 'DEBIAN-CVE-2024-9999', modified: '2024-06-01T00:00:00Z', upstream: ['CVE-2024-9999'], summary: 'badpkg: a hole in the new version', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }], affected: [{ package: { name: 'badpkg', ecosystem: 'Debian:12' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '1.1' }] }] }] },
  // Critical by its score, but Debian rates it unimportant for bookworm.
  'DEBIAN-CVE-2019-0001': { id: 'DEBIAN-CVE-2019-0001', modified: '2024-01-01T00:00:00Z', upstream: ['CVE-2019-0001'], summary: 'bash: only on another libc', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }], affected: [{ package: { name: 'bash', ecosystem: 'Debian:12' }, ecosystem_specific: { urgency: 'unimportant' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }] }] },
};

before(async () => {
  osv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/kev.json') { res.end(JSON.stringify({ vulnerabilities: [{ cveID: 'CVE-2024-9999' }] })); return; }
      if (req.url === '/v1/querybatch') {
        const q = JSON.parse(body).queries;
        res.end(JSON.stringify({ results: q.map((x) => ({ vulns: x.package.name === 'badpkg' && x.version === '1.1' ? [{ id: 'DEBIAN-CVE-2024-9999', modified: VULNS['DEBIAN-CVE-2024-9999'].modified }] : x.package.name === 'bash' ? [{ id: 'DEBIAN-CVE-2019-0001', modified: VULNS['DEBIAN-CVE-2019-0001'].modified }] : [] })) }));
        return;
      }
      const m = /^\/v1\/vulns\/(.+)$/.exec(req.url);
      if (m && VULNS[decodeURIComponent(m[1])]) { res.end(JSON.stringify(VULNS[decodeURIComponent(m[1])])); return; }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => osv.listen(0, '127.0.0.1', r));
  const osvPort = osv.address().port;
  // Your own certificate (TLS_CERT and TLS_KEY), as from a reverse proxy's CA.
  const cert = path.join(tmp, 'cert.pem'); const key = path.join(tmp, 'key.pem');
  const made = spawnSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-keyout', key, '-out', cert, '-days', '30', '-subj', '/CN=bmhdrives.lan'], { stdio: 'ignore' });
  const own = made.status === 0 ? { TLS_CERT: cert, TLS_KEY: key } : {};
  server = spawn(process.execPath, ['--no-warnings', 'src/index.js'], {
    cwd: path.join(root, 'bmhdrives/server'),
    env: { ...process.env, ...own, BMHDRIVES_IMPORT_ONLY: '', HTTP_PORT: String(port), HTTPS_PORT: String(httpsPort), DATA_DIR: path.join(tmp, 'data'), SMARTCTL: path.join(root, 'tools/fake-smartctl.mjs'), FAKE_STATE: path.join(tmp, 'fake.json'), FAKE_DRIVES: '/dev/sda', LOG_LEVEL: 'warn', ADMIN_PASSWORD: 'start-secret-pw', SUPERVISOR_TOKEN: '', UPDATES_TICK_MS: '500', UPDATE_QUIET_MS: String(QUIET_MS), UPDATE_FRESH_MS: String(FRESH_MS), HOST_AGENT_INSTALL: 'off', OSV_URL: `http://127.0.0.1:${osvPort}`, KEV_URL: `http://127.0.0.1:${osvPort}/kev.json` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (b) => { serverLog += b; }); server.stderr.on('data', (b) => { serverLog += b; });
  await until(async () => (await fetch(`${base}/health`).catch(() => null))?.ok);
  admin = (await call('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'start-secret-pw' } })).data.token;
  assert.equal((await call('/api/me/password', { method: 'POST', token: admin, body: { current: 'start-secret-pw', next: PW } })).status, 200);
});
after(() => { server?.kill(); osv?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const PW = 'fresh-secret-pw-2';
const INFO = { version: '1.0.11', caps: ['update', 'tls', 'reading', 'power', 'packages'], url: `https://127.0.0.1:${httpsPort}`, pinned: true, trusted: true, managed: 'systemd', updates_allowed: true, drives: false };
const INSTALLED = [{ name: 'libssl3', version: '3.0.11-1~deb12u1', source: 'openssl', source_version: '3.0.11-1~deb12u1' }, { name: 'bash', version: '5.2.15-2+b2', source: 'bash', source_version: '5.2.15-2' }, { name: 'badpkg', version: '1.0', source: 'badpkg', source_version: '1.0' }];
const SSL = { name: 'libssl3', from: '3.0.11-1~deb12u1', to: '3.0.11-1~deb12u2', repo: 'Debian-Security:12/stable-security', security: true };
const BAD = { name: 'badpkg', from: '1.0', to: '1.1', repo: 'Debian-Security:12/stable-security', security: true };
const BASH = { name: 'bash', from: '5.2.15-2+b2', to: '5.2.15-2+b3', repo: 'Debian-Security:12/stable-security', security: true };
let hashes = 0;
const check = (pending) => ({ manager: 'apt', supported: true, installs: true, modes: ['security', 'all'], allowed: true, ecosystem: 'Debian:12', virt: { kind: 'vm', type: 'kvm' }, os: { id: 'debian', version: '12', name: 'Debian GNU/Linux 12 (bookworm)' }, reboot: { required: false }, pending, installed_hash: String(++hashes).padStart(16, 'a'), installed: INSTALLED });

async function host(name, pending = [SSL]) {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name } });
  const h = { id: made.data.host.id, key: made.data.key, name };
  await call('/api/agent/report', { method: 'POST', token: h.key, body: { drives: [], system: { hostname: name, platform: 'linux', os: 'Debian GNU/Linux 12 (bookworm)' }, agent_version: '1.0.11', agent: INFO } });
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: check(pending) });
  assert.equal((await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } })).status, 200);
  return h;
}
const updateCommands = async (h) => (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.filter((x) => x.action === 'os_update');
const runsOf = async (h) => (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data.runs;
const scan = (h) => until(async () => (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data.summary.vulns_at);

for (const stop of [true, false]) {
  test(`Update All two at a time: a held host doesn’t start the others twice${stop ? ', or the next one after Stop At The First Failure' : ''}`, async () => {
    const tag = stop ? 'stop' : 'go';
    const held = await host(`${tag}-a-held`, [SSL, BAD]); const b = await host(`${tag}-b`); const c = await host(`${tag}-c`);
    await scan(held);
    const out = await call('/api/updates/run', { method: 'POST', token: admin, body: { mode: 'security', hosts: [held.id, b.id, c.id], parallel: 2, stop_on_failure: stop, confirm: '3' } });
    assert.equal(out.status, 200, JSON.stringify(out.data));
    const hr = (await runsOf(held))[0];
    assert.match(String(hr.message), /^Held back/, JSON.stringify(hr) + JSON.stringify((await call(`/api/hosts/${held.id}/updates`, { token: admin })).data.summary.vulns));
    if (stop) {
      // Two at a time: the held host's partner starts with it, once; the next one doesn't start.
      assert.equal((await updateCommands(b)).length, 1, `${b.name} is sent the update once`);
      assert.equal((await updateCommands(c)).length, 0, `${c.name} isn’t sent the update`);
      const r = (await runsOf(c))[0];
      assert.deepEqual([r.status, r.message], ['cancelled', 'Not started: an earlier host in this batch failed.']);
    } else {
      for (const h of [b, c]) assert.equal((await updateCommands(h)).length, 1, `${h.name} is sent the update once`);
    }
  });
}

test('a run the agent took and never answered ends after a quiet time, so the host can be updated again', async () => {
  const h = await host('silent-take');
  const r = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'security', confirm: h.name } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await updateCommands(h)).length, 1); // taken, and then nothing: the agent restarted
  assert.equal((await call(`/api/update-runs/${r.data.run.id}/cancel`, { method: 'POST', token: admin })).status, 409, 'too late to cancel');
  const run = await until(async () => { const x = (await call(`/api/update-runs/${r.data.run.id}`, { token: admin })).data.run; return x.status !== 'queued' && x; }, 60000);
  assert.deepEqual([run.status, run.message], ['failed', 'The host took the update but never said it started. Check that its agent is running, then try again.']);
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: check([SSL]) });
  assert.equal((await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'security', confirm: h.name } })).status, 200, 'the host can be updated again');
});

test('a run that is silent but still installing stays running, and a late result still counts', async () => {
  const h = await host('quiet-win');
  const r = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'security', confirm: h.name } });
  const [c] = await updateCommands(h);
  await call('/api/agent/result', { method: 'POST', token: h.key, body: { id: c.id, ok: true, message: 'Started' } });
  // Agent 1.0.11 says it's still going while Windows Update downloads and installs in silence.
  const end = Date.now() + QUIET_MS * 2;
  while (Date.now() < end) { await call('/api/agent/os-update', { method: 'POST', token: h.key, body: { run: r.data.run.id, offset: 0, log: '' } }); await sleep(QUIET_MS / 4); }
  assert.equal((await call(`/api/update-runs/${r.data.run.id}`, { token: admin })).data.run.status, 'running', 'still running past the quiet time');
  // An older agent says nothing: the run is failed for going quiet, and its result is taken when it comes.
  const failed = await until(async () => { const x = (await call(`/api/update-runs/${r.data.run.id}`, { token: admin })).data.run; return x.status === 'failed' && x; }, 60000);
  assert.match(failed.message, /^No word from the host/);
  await call('/api/agent/os-update', { method: 'POST', token: h.key, body: { run: r.data.run.id, offset: 0, log: 'KB5050000: Installed\n', done: true, exit: 0, ok: true, pending: 0, security: 0 } });
  const done = (await call(`/api/update-runs/${r.data.run.id}`, { token: admin })).data.run;
  assert.deepEqual([done.status, done.message], ['done', 'Installed.']);
});

test('a check over the set age is done again before the new versions are checked', async () => {
  const h = await host('stale-check');
  await sleep(FRESH_MS + 500);
  // While the host was last checked, only openssl waited; since then badpkg 1.1 came out.
  const start = call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'security', confirm: h.name } });
  const asked = await until(async () => (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'updates_check'));
  await call('/api/agent/result', { method: 'POST', token: h.key, body: { id: asked.id, ok: true, message: 'Checking for updates' } });
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: check([SSL, BAD]) });
  const r = await start;
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.match(r.data.error, /^Held back: the new versions bring in a known exploited vulnerability .*CVE-2024-9999 in badpkg/);
});

test('Hold Updates leaves out what Debian rates unimportant for the release, and its message reads right', async () => {
  assert.equal((await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { updatesHold: 'critical' } })).status, 200);
  try {
    const h = await host('bash-vm', [BASH]);
    await scan(h);
    const pre = (await call(`/api/hosts/${h.id}/updates/precheck?mode=security`, { token: admin })).data.precheck;
    assert.deepEqual([pre.scanned, pre.remaining.length, pre.introduced.length], [true, 0, 0]);
    const r = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'security', confirm: h.name } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  } finally { await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { updatesHold: 'exploited' } }); }
  const v = { id: 'X', aliases: ['CVE-2024-1'], package: 'p', kev: true };
  assert.match(upd.heldMessage([v], { updatesHold: 'critical' }, 'h'), /bring in an exploited or critical vulnerability/);
  assert.match(upd.heldMessage([v], { updatesHold: 'exploited' }, 'h'), /bring in a known exploited vulnerability/);
});

test('the updates agent for this server’s machine connects over HTTPS with the key pinned, your own certificate too', async () => {
  const r = (await call('/api/this-server/updates-setup', { method: 'POST', token: admin, body: { password: PW } })).data;
  assert.match(r.command, /install\.sh \| BMHDRIVES_URL=https:\/\/127\.0\.0\.1:\d+ BMHDRIVES_PIN=sha256\/\/\S+ /);
  const own = (await call('/api/enroll', { token: admin })).data.tls;
  if (own?.own !== undefined) assert.equal(own.own, true, 'served with TLS_CERT');
});

test('an agent run that never wrote its exit code and went quiet for hours no longer blocks updates', () => {
  const h = 3600000; const now = Date.UTC(2026, 11, 27, 12);
  const stat = (files) => (f) => files[f] || undefined;
  const run = { id: 'ur_1', log: '/u/ur_1.log', exit: '/u/ur_1.exit', started_at: now - 8 * h, sent_done: false };
  assert.equal(agent.staleRun(run, now, stat({ '/u/ur_1.log': { mtimeMs: now - 7 * h } })), true, 'power lost mid-install');
  assert.equal(agent.staleRun(run, now, stat({ '/u/ur_1.log': { mtimeMs: now - 1 * h } })), false, 'its output grew an hour ago');
  assert.equal(agent.staleRun(run, now, stat({ '/u/ur_1.log': { mtimeMs: now - 7 * h }, '/u/ur_1.exit': {} })), false, 'it finished: the result is still to send');
  assert.equal(agent.staleRun({ ...run, started_at: now - h }, now, stat({})), false, 'just started');
  assert.equal(agent.staleRun({ ...run, sent_done: true }, now, stat({})), false);
});

test('Snapshot Before Updating takes none when nothing waits to install, so the useful ones stay', async () => {
  const logFile = path.join(tmp, 'snap.log'); fs.writeFileSync(logFile, '');
  const run = {};
  await agent.snapshotFirst({ snapshot: true }, run, logFile, false);
  assert.equal(run.snapshot, undefined);
  assert.match(fs.readFileSync(logFile, 'utf8'), /^No snapshot: nothing is waiting to install\.$/m);
  await agent.snapshotFirst({ snapshot: true, restart_only: true }, run, logFile, true);
  await agent.snapshotFirst({}, run, logFile, true);
  assert.equal(run.snapshot, undefined, 'not asked for, or only a restart: none');
});

test('Update All answers at once when hosts check again first, sends them side by side, and goes on when a host can’t check', async () => {
  const a = await host('slow-a'); const b = await host('slow-b');
  await sleep(FRESH_MS + 500);
  const t0 = Date.now();
  const out = await call('/api/updates/run', { method: 'POST', token: admin, body: { mode: 'security', hosts: [a.id, b.id], parallel: 2, stop_on_failure: false, confirm: '2' } });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.ok(Date.now() - t0 < 15000, `answered in ${Date.now() - t0} ms`);
  // Both were asked to check at the same time, not one after the other.
  for (const h of [a, b]) {
    const c = await until(async () => (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'updates_check'), 5000);
    // This agent has checks turned off: it says so, and the update goes on without waiting for a check.
    await call('/api/agent/result', { method: 'POST', token: h.key, body: { id: c.id, ok: false, message: 'Update checks are turned off on this machine.' } });
  }
  for (const h of [a, b]) assert.ok(await until(async () => (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'os_update'), 10000), `${h.name} is sent the update`);
});

test('a scheduled update starts once, even while it waits for a check longer than a tick', async () => {
  const h = await host('sched-slow');
  let at = new Date(Date.now() + 60000);
  if (at.getSeconds() > 45) at = new Date(at.getTime() + 20000);
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  assert.equal((await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true, auto: { enabled: true, mode: 'security', reboot: 'never', frequency: 'daily', time } } })).status, 200);
  // By the time it's due, its last check is over the set age: it checks again first, and doesn't answer yet.
  const c = await until(async () => (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'updates_check'), 90000);
  await sleep(4000); // many ticks while the check is still out
  const ev = (await call('/api/events?limit=50', { token: admin })).data.events.map((e) => e.title);
  assert.ok(!ev.includes('Scheduled updates skipped on sched-slow'), ev.join('\n'));
  await call('/api/agent/result', { method: 'POST', token: h.key, body: { id: c.id, ok: true, message: 'Checking for updates' } });
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: check([SSL]) });
  assert.ok(await until(async () => (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'os_update'), 10000));
  const d = (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data;
  assert.equal(d.runs.length, 1, 'one run');
  assert.equal(d.policy.last_auto_result, 'Started');
});

test('a late result in a stopped Update All says the rest weren’t updated', async () => {
  const a = await host('late-a'); const b = await host('late-b');
  const out = await call('/api/updates/run', { method: 'POST', token: admin, body: { mode: 'security', hosts: [a.id, b.id], parallel: 1, stop_on_failure: true, confirm: '2' } });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  const [c] = await updateCommands(a);
  await call('/api/agent/result', { method: 'POST', token: a.key, body: { id: c.id, ok: true, message: 'Started' } });
  await until(async () => (await runsOf(b))[0]?.status === 'cancelled', 60000);
  await call('/api/agent/os-update', { method: 'POST', token: a.key, body: { run: c.args.run, offset: 0, log: 'done\n', done: true, exit: 0, ok: true, pending: 0, security: 0 } });
  const r = (await runsOf(a))[0];
  assert.equal(r.status, 'done');
  assert.match(r.message, /^Installed\. The rest of this Update All stopped while late-a was quiet, so 1 host wasn’t updated: start it again from Update All\.$/);
});

test('a scheduled update that comes due while BmhDrives is off runs only if it isn’t hours late', () => {
  const h = 3600000; const due = Date.UTC(2026, 11, 28, 3);
  assert.equal(upd.tooLate(due, due + 10 * 60000, []), false, '10 minutes late runs');
  assert.equal(upd.tooLate(due, due + 4 * h, []), true, '4 hours late is skipped');
  // Held by a quiet time until 07:00 that day: late is counted from then.
  const d = new Date(due); const quiet = [{ days: [d.getDay()], from: `${String(d.getHours()).padStart(2, '0')}:00`, to: `${String((d.getHours() + 4) % 24).padStart(2, '0')}:00` }];
  assert.equal(upd.tooLate(due, due + 5 * h, quiet), false, 'an hour after the quiet time ended');
  assert.equal(upd.tooLate(due, due + 8 * h, quiet), true);
});

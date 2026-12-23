// End to end: a real BmhDrives server with a fake smartctl, its own drives, an agent, roles and keys.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-test-'));
const port = 18000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
const httpsPort = port + 2500;
let server;
let admin;
let serverLog = ''; // the server's output: the setup code is printed there

async function call(p, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + p, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 250)); } };

// A stand-in for GitHub's latest release, for Check For Updates.
let latestTag = 'v0.0.1';
let releases;
before(async () => {
  releases = (await import('node:http')).createServer((req, res) => res.end(JSON.stringify({ tag_name: latestTag, published_at: '2026-12-20T10:00:00Z', draft: false, prerelease: false })));
  await new Promise((r) => releases.listen(0, '127.0.0.1', r));
  server = spawn(process.execPath, ['--no-warnings', 'src/index.js'], {
    cwd: path.join(root, 'bmhdrives/server'),
    env: { ...process.env, HTTP_PORT: String(port), HTTPS_PORT: String(httpsPort), DATA_DIR: path.join(tmp, 'data'), SMARTCTL: path.join(root, 'tools/fake-smartctl.mjs'), FAKE_STATE: path.join(tmp, 'fake.json'), FAKE_TEST_SECONDS: '2', SCHEDULE_TICK_MS: '500', FAKE_DRIVES: '/dev/sda,/dev/sdb', LOG_LEVEL: 'warn', ADMIN_PASSWORD: '', SUPERVISOR_TOKEN: '', RELEASES_URL: `http://127.0.0.1:${releases.address().port}/latest` },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  server.stdout.on('data', (b) => { serverLog += b; });
  await until(async () => (await fetch(`${base}/health`).catch(() => null))?.ok);
});
after(() => { server?.kill(); releases?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('first run: the administrator needs the setup code from the log, even on this machine', async () => {
  const st = await call('/api/auth/status');
  assert.equal(st.data.setup_needed, true);
  assert.equal(st.data.setup_code, true);
  const setup = { username: 'admin', name: 'Admin', password: 'a-good-password' };
  assert.equal((await call('/api/auth/setup', { method: 'POST', body: setup })).status, 403, 'no shortcut for localhost');
  const code = await until(() => /setup code: (\d{8})/.exec(serverLog)?.[1]);
  const out = await call('/api/auth/setup', { method: 'POST', body: { ...setup, setup_code: code } });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  admin = out.data.token;
  const again = await call('/api/auth/setup', { method: 'POST', body: { username: 'x', name: 'x', password: 'another-password' } });
  assert.notEqual(again.status, 200);
});

test('Home Assistant app: the first administrator only through Home Assistant’s panel', () => {
  const auth = path.join(root, 'bmhdrives/server/src/auth.js');
  const out = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e',
    `const a = await import(${JSON.stringify(auth)}); const r = (ip) => ({ socket: { remoteAddress: ip }, headers: {} }); console.log(JSON.stringify([a.setupAllowed(r('192.168.1.20')), a.setupAllowed(r('::ffff:172.30.32.2'))]));`],
  { env: { ...process.env, SUPERVISOR_TOKEN: 'test', DATA_DIR: path.join(tmp, 'addon'), LOG_LEVEL: 'error' }, encoding: 'utf8' });
  assert.deepEqual(JSON.parse(out.trim().split('\n').pop()), [false, true], 'the open port is refused; ingress is allowed');
});

test('HTTPS: a browser on plain HTTP from another machine moves to HTTPS; scripts with an API key don’t', async () => {
  const remote = { 'X-Forwarded-For': '192.168.1.50' }; // without TRUST_PROXY this marks a request as not from this machine
  const page = await fetch(`${base}/drives?x=1`, { headers: remote, redirect: 'manual' });
  assert.equal(page.status, 308);
  assert.equal(page.headers.get('location'), `https://127.0.0.1:${httpsPort}/drives?x=1`);
  const login = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { ...remote, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'a-good-password' }) });
  assert.equal(login.status, 403);
  assert.equal((await login.json()).https, `https://127.0.0.1:${httpsPort}`);
  assert.equal((await fetch(`${base}/api/me`, { headers: { ...remote, Authorization: `Bearer ${admin}` } })).status, 403, 'no session over plain HTTP');
  assert.equal((await fetch(`${base}/health`, { headers: remote })).status, 200);
  const key = (await call('/api/keys', { method: 'POST', token: admin, body: { name: 'script', scope: 'read', confirm_password: 'a-good-password' } })).data.key;
  assert.equal((await fetch(`${base}/api/integration/state`, { headers: { ...remote, Authorization: `Bearer ${key}` } })).status, 200, 'API keys still work over HTTP');
  assert.equal((await fetch(`${base}/api/tls/certificate`, { headers: remote })).status, 403, 'the certificate only over HTTPS');
  const cert = await fetch(`${base}/api/tls/certificate`);
  assert.match(await cert.text(), /BEGIN CERTIFICATE/);
  // Behind a reverse proxy that serves HTTPS (it says so), nothing moves, even without TRUST_PROXY.
  const proxied = { ...remote, 'X-Forwarded-Proto': 'https' };
  assert.notEqual((await fetch(`${base}/drives`, { headers: proxied, redirect: 'manual' })).status, 308);
  const viaProxy = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { ...proxied, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: 'wrong-password' }) });
  assert.equal(viaProxy.status, 401, 'sign-in reaches the password check');
  // No Strict-Transport-Security: browsers apply it to every port of the host name.
  const nodeHttps = await import('node:https');
  const hsts = await new Promise((resolve, reject) => nodeHttps.get({ host: '127.0.0.1', port: httpsPort, path: '/health', rejectUnauthorized: false }, (r) => { r.resume(); resolve(r.headers['strict-transport-security']); }).on('error', reject));
  assert.equal(hsts, undefined);
  // Turned off in Settings: plain HTTP works again.
  await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { webHttpsOnly: false } });
  assert.notEqual((await fetch(`${base}/drives`, { headers: remote, redirect: 'manual' })).status, 308);
  await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { webHttpsOnly: true } });
});

test('themes: every one in the web app can be saved, an unknown one falls back, and first paint knows them all', async () => {
  const { THEMES, DEFAULT_THEME } = await import('../bmhdrives/web/src/themes.js');
  const save = async (theme) => (await call('/api/me', { method: 'PUT', token: admin, body: { theme } })).data.user.theme;
  for (const t of THEMES) assert.equal(await save(t.id), t.id);
  assert.equal(await save('system'), 'system');
  assert.equal(await save('no-such-theme'), null);
  const init = fs.readFileSync(new URL('../bmhdrives/web/public/theme-init.js', import.meta.url), 'utf8');
  const css = fs.readFileSync(new URL('../bmhdrives/web/src/themes.css', import.meta.url), 'utf8');
  for (const t of THEMES) {
    const root = { dataset: {} };
    new Function('document', 'localStorage', 'matchMedia', init)({ documentElement: root }, { getItem: () => t.id }, () => ({ matches: true }));
    assert.deepEqual(root.dataset, { theme: t.id, mode: t.mode });
    assert.ok(css.includes(`[data-theme='${t.id}']`) && css.includes(`--ground: ${t.ground};`));
  }
  const root = { dataset: {} };
  new Function('document', 'localStorage', 'matchMedia', init)({ documentElement: root }, { getItem: () => 'gone' }, () => ({ matches: false }));
  assert.equal(root.dataset.theme, DEFAULT_THEME);
});

test('new versions: Check For Updates reads GitHub, tells administrators only, notifies once, and can be turned off', async () => {
  const R = await import('../bmhdrives/server/src/release.js');
  assert.ok(R.newer('1.0.10', '1.0.9') && R.newer('v2.0.0', '1.9.9') && !R.newer('1.0.0', '1.0.0') && !R.newer('0.9.9', '1.0.0'));
  const version = JSON.parse(fs.readFileSync(new URL('../bmhdrives/server/package.json', import.meta.url), 'utf8')).version;
  let r = (await call('/api/release/check', { method: 'POST', token: admin })).data;
  assert.equal(r.latest, '0.0.1'); assert.equal(r.available, false, 'an older release is no update');
  latestTag = 'v9.9.9';
  r = (await call('/api/release/check', { method: 'POST', token: admin })).data;
  assert.deepEqual([r.current, r.latest, r.available, r.url], [version, '9.9.9', true, 'https://github.com/richardbmh/bmhdrives/releases/tag/v9.9.9']);
  assert.equal((await call('/api/meta', { token: admin })).data.release.available, true, 'the notice after signing in');
  await call('/api/release/check', { method: 'POST', token: admin });
  const told = (await call('/api/events?limit=50', { token: admin })).data.events?.filter((e) => e.kind === 'app_update') ?? [];
  assert.equal(told.length, 1, 'one notification for one new version');
  const viewer = await call('/api/users', { method: 'POST', token: admin, body: { username: 'release-viewer', name: 'V', role: 'viewer', password: 'viewer-pass-123', must_change: false } });
  assert.equal(viewer.status, 200);
  const vt = (await call('/api/auth/login', { method: 'POST', body: { username: 'release-viewer', password: 'viewer-pass-123' } })).data.token;
  assert.equal((await call('/api/meta', { token: vt })).data.release, undefined, 'viewers aren’t told');
  assert.equal((await call('/api/release/check', { method: 'POST', token: vt })).status, 403);
  latestTag = 'not-a-version';
  r = (await call('/api/release/check', { method: 'POST', token: admin })).data;
  assert.ok(r.error); assert.equal(r.latest, '9.9.9', 'a bad answer keeps what was known');
  await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { releaseCheck: false } });
  assert.equal((await call('/api/meta', { token: admin })).data.release.available, false, 'off: no notice');
  await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { releaseCheck: true } });
});

test('two-factor sign-in: an app code after the password, recovery codes once each, and an administrator can turn it off', async () => {
  const T = await import('../bmhdrives/server/src/totp.js');
  const made = await call('/api/users', { method: 'POST', token: admin, body: { username: 'tfa-user', name: 'Tee', role: 'viewer', password: 'first-pass-123', must_change: false } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const login = (password = 'first-pass-123') => call('/api/auth/login', { method: 'POST', body: { username: 'tfa-user', password } });
  const me = (await login()).data.token;
  assert.ok(me);
  assert.equal((await call('/api/me/two-factor/start', { method: 'POST', token: me, body: { password: 'wrong' } })).status, 400, 'the password again first');
  const start = await call('/api/me/two-factor/start', { method: 'POST', token: me, body: { password: 'first-pass-123' } });
  assert.equal(start.status, 200);
  assert.match(start.data.uri, /^otpauth:\/\/totp\/BmhDrives:tfa-user\?secret=[A-Z2-7]{32}&issuer=BmhDrives/);
  const step = Math.floor(Date.now() / T.STEP_MS);
  assert.equal((await call('/api/me/two-factor/confirm', { method: 'POST', token: me, body: { code: '000000' === T.codeAt(start.data.secret, step) ? '111111' : '000000' } })).status, 400);
  assert.equal((await call('/api/me', { token: me })).data.user.two_factor, false, 'still off until a right code');
  const on = await call('/api/me/two-factor/confirm', { method: 'POST', token: me, body: { code: T.codeAt(start.data.secret, step) } });
  assert.equal(on.status, 200, JSON.stringify(on.data));
  assert.equal(on.data.user.two_factor, true);
  const codes = on.data.recovery_codes;
  assert.equal(codes.length, 10);
  assert.ok(codes.every((c) => /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/.test(c)));
  // The password alone no longer signs in.
  const first = await login();
  assert.deepEqual(Object.keys(first.data).sort(), ['ticket', 'two_factor']);
  const second = (code, ticket = first.data.ticket) => call('/api/auth/two-factor', { method: 'POST', body: { ticket, code } });
  assert.equal((await second(T.codeAt(start.data.secret, step))).status, 401, 'a code already used doesn’t work twice');
  const ok = await second(T.codeAt(start.data.secret, step + 1));
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  assert.ok(ok.data.token && ok.data.user.two_factor);
  assert.equal((await second(T.codeAt(start.data.secret, step + 1))).status, 401, 'the ticket is used up');
  // A recovery code, typed in lower case and without dashes, works once.
  const viaRecovery = await second(codes[0].toLowerCase().replace(/-/g, ''), (await login()).data.ticket);
  assert.equal(viaRecovery.status, 200, JSON.stringify(viaRecovery.data));
  assert.equal((await second(codes[0], (await login()).data.ticket)).status, 401, 'used up');
  // Five wrong codes end the ticket.
  const t = (await login()).data.ticket;
  for (let i = 0; i < 4; i++) assert.equal((await second('999999', t)).status, 401);
  const fifth = await second('999999', t);
  assert.match(fifth.data.error, /password again/);
  assert.equal((await second(codes[1], t)).status, 401, 'even a right code after the ticket ended');
  // Turning it off takes the password and a code.
  const s2 = ok.data.token;
  assert.equal((await call('/api/me/two-factor/off', { method: 'POST', token: s2, body: { password: 'first-pass-123', code: 'NOPE-NOPE-NOPE' } })).status, 400);
  const fresh = await call('/api/me/two-factor/recovery-codes', { method: 'POST', token: s2, body: { password: 'first-pass-123', code: codes[2] } });
  assert.equal(fresh.status, 200);
  assert.equal((await second(codes[3], (await login()).data.ticket)).status, 401, 'old recovery codes stop working');
  // An administrator turns it off for someone who lost their phone, with their own password again.
  const id = made.data.user.id;
  assert.equal((await call(`/api/users/${id}`, { method: 'PUT', token: admin, body: { two_factor: false } })).status, 400, 'needs the administrator’s password');
  const reset = await call(`/api/users/${id}`, { method: 'PUT', token: admin, body: { two_factor: false, confirm_password: 'a-good-password' } });
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  assert.equal(reset.data.user.two_factor, false);
  assert.equal((await call('/api/me', { token: s2 })).status, 401, 'their sessions end');
  assert.ok((await login()).data.token, 'the password alone signs in again');
  const log = (await call('/api/audit?limit=50', { token: admin })).data;
  const actions = JSON.stringify(log);
  for (const a of ['auth.two_factor_on', 'auth.two_factor_codes', 'user.two_factor_reset']) assert.ok(actions.includes(a), a);
  assert.ok(!actions.includes(start.data.secret), 'the secret never goes in the log');
});

test('backups without a password leave out the HTTPS key and saved tokens', async () => {
  const enroll = (await call('/api/enroll', { token: admin })).data.token;
  await call('/api/settings/ha', { method: 'PUT', token: admin, body: { url: 'http://ha.local:8123', token: 'ha-secret-token-for-test' } });
  // A backup holds every account, so a session alone can't take one: the password again.
  assert.equal((await call('/api/backups/download', { method: 'POST', token: admin, body: { password: '' } })).status, 400);
  assert.equal((await call('/api/settings/backup-password', { method: 'PUT', token: admin, body: { password: 'some-backup-pw' } })).status, 400);
  const res = await fetch(`${base}/api/backups/download`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: '', confirm_password: 'a-good-password' }) });
  assert.equal(res.status, 200);
  const buf = Buffer.from(await res.arrayBuffer());
  const hl = buf.readUInt32BE(8);
  const head = JSON.parse(buf.subarray(12, 12 + hl).toString());
  assert.equal(head.secrets, false);
  const all = (await import('node:zlib')).gunzipSync(buf.subarray(12 + hl));
  const n = all.readUInt32BE(0);
  assert.equal(JSON.parse(all.subarray(4, 4 + n).toString()).tls, null, 'no HTTPS private key');
  const sqlite = all.subarray(4 + n);
  assert.ok(sqlite.length > 1000);
  assert.ok(!sqlite.includes(Buffer.from(enroll)), 'no setup token, not even in free pages');
  assert.ok(!sqlite.includes(Buffer.from('ha-secret-token-for-test')), 'no Home Assistant token');
  await call('/api/settings/ha', { method: 'PUT', token: admin, body: { url: '', clear_token: true } });
});

test('saved secrets go only where they were saved for: a new Home Assistant or mail server address needs them typed again', async () => {
  const ha = (body) => call('/api/settings/ha', { method: 'PUT', token: admin, body });
  assert.equal((await ha({ url: 'http://ha.local:8123', token: 'ha-token-one' })).status, 200);
  assert.equal((await ha({ url: 'http://ha.local:8123' })).status, 200, 'same address, saved token kept');
  const moved = await ha({ url: 'http://elsewhere.example:8123' });
  assert.equal(moved.status, 400); assert.match(moved.data.error, /token again/);
  assert.equal((await ha({ url: 'http://elsewhere.example:8123', token: 'ha-token-two' })).status, 200);
  await ha({ url: '', clear_token: true });
  const made = await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'email', name: 'Mail', config: { host: 'smtp.example.com', port: 587, username: 'me', password: 'smtp-pass-1', from: 'a@example.com', to: 'b@example.com' } } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const id = made.data.channel?.id || made.data.id || (await call('/api/channels', { token: admin })).data.channels.find((c) => c.name === 'Mail').id;
  const masked = (await call('/api/channels', { token: admin })).data.channels.find((c) => c.id === id).config;
  const put = (cfg) => call(`/api/channels/${id}`, { method: 'PUT', token: admin, body: { name: 'Mail', config: { ...masked, ...cfg } } });
  assert.equal((await put({ to: 'c@example.com' })).status, 200, 'other changes keep the password');
  const r = await put({ host: 'smtp.attacker.example' });
  assert.equal(r.status, 400); assert.match(r.data.error, /password again/);
  assert.equal((await put({ host: 'smtp.other.example', password: 'smtp-pass-2' })).status, 200);
  await call(`/api/channels/${id}`, { method: 'DELETE', token: admin });
});

test('an agent can report at most 256 drives', async () => {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'Too many' } });
  const drives = Array.from({ length: 257 }, (_, i) => ({ device: { name: `/dev/sd${i}` }, asleep: true }));
  assert.equal((await call('/api/agent/report', { method: 'POST', token: made.data.key, body: { drives } })).status, 400);
  await call(`/api/hosts/${made.data.host.id}`, { method: 'DELETE', token: admin });
});

test('the server reads its own drives without an agent', async () => {
  const drives = await until(async () => { const r = await call('/api/drives', { token: admin }); return r.data.drives?.length === 2 && r.data.drives; });
  const grades = Object.fromEntries(drives.map((d) => [d.device, d.grade]));
  assert.deepEqual(grades, { '/dev/sda': 'healthy', '/dev/sdb': 'unhealthy' });
});

test('roles: a viewer can look but not start a self-test', async () => {
  const u = await call('/api/users', { method: 'POST', token: admin, body: { username: 'viewer1', name: 'Viewer', password: 'viewer-password', role: 'viewer', must_change: false } });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  const login = await call('/api/auth/login', { method: 'POST', body: { username: 'viewer1', password: 'viewer-password' } });
  const v = login.data.token;
  const drives = (await call('/api/drives', { token: v })).data.drives;
  assert.equal(drives.length, 2);
  const r = await call(`/api/drives/${drives[0].id}/test`, { method: 'POST', token: v, body: { kind: 'short' } });
  assert.equal(r.status, 403);
  assert.equal((await call('/api/settings', { token: v })).status, 403);
});

test('a self-test on this server runs and passes', async () => {
  const sda = (await call('/api/drives', { token: admin })).data.drives.find((d) => d.device === '/dev/sda');
  const r = await call(`/api/drives/${sda.id}/test`, { method: 'POST', token: admin, body: { kind: 'short' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await call(`/api/drives/${sda.id}/test`, { method: 'POST', token: admin, body: { kind: 'short' } })).status, 409);
  const t = await until(async () => { const x = (await call(`/api/drives/${sda.id}/tests`, { token: admin })).data.tests.find((y) => y.id === r.data.test.id); return x?.status === 'running' && x; });
  assert.equal(t.kind, 'short');
});

test('agent: report, pick up a command by long poll, send the result', async () => {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'NAS' } });
  const key = made.data.key;
  assert.match(key, /^bda_/);
  // The agent key opens only the agent endpoints.
  assert.equal((await call('/api/drives', { token: key })).status, 403);
  const report = JSON.parse(execFileSync(process.execPath, ['-e', `
    process.env.SMARTCTL=${JSON.stringify(path.join(root, 'tools/fake-smartctl.mjs'))};
    process.env.FAKE_DRIVES='/dev/nvme0'; process.env.FAKE_STATE=${JSON.stringify(path.join(tmp, 'agent.json'))};
    const c = await import(${JSON.stringify(path.join(root, 'bmhdrives/agent/collector.js'))});
    console.log(JSON.stringify(await c.collect({ withStorage: false })));`, '--input-type=module'], { encoding: 'utf8' }));
  const rep = await call('/api/agent/report', { method: 'POST', token: key, body: { ...report, agent_version: 'test' } });
  assert.equal(rep.status, 200, JSON.stringify(rep.data));
  assert.ok(rep.data.next_report_s > 0);
  const host = (await call(`/api/hosts/${made.data.host.id}`, { token: admin })).data;
  assert.equal(host.drives.length, 1);
  const nvme = host.drives[0];
  assert.equal(nvme.type, 'nvme');

  const polling = call('/api/agent/poll?wait=10', { token: key });
  await new Promise((r) => setTimeout(r, 300));
  const started = await call(`/api/drives/${nvme.id}/test`, { method: 'POST', token: admin, body: { kind: 'long' } });
  assert.equal(started.status, 200);
  const got = await polling;
  assert.equal(got.data.commands.length, 1);
  assert.equal(got.data.commands[0].action, 'test');
  assert.deepEqual(got.data.commands[0].args, { device: { name: '/dev/nvme0', type: nvme.dev_type }, kind: 'long' });
  await call('/api/agent/result', { method: 'POST', token: key, body: { id: got.data.commands[0].id, ok: false, message: 'Drive refused' } });
  const t = (await call(`/api/drives/${nvme.id}/tests`, { token: admin })).data.tests[0];
  assert.equal(t.status, 'error');
  // Another host's agent can't answer for this one.
  const other = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'Other' } });
  assert.equal((await call('/api/agent/result', { method: 'POST', token: other.data.key, body: { id: got.data.commands[0].id, ok: true } })).status, 404);
});

test('API keys: read keys cannot run tests; control keys can, through the integration API', async () => {
  const readKey = (await call('/api/keys', { method: 'POST', token: admin, body: { name: 'r', scope: 'read', confirm_password: 'a-good-password' } })).data.key;
  const ctlKey = (await call('/api/keys', { method: 'POST', token: admin, body: { name: 'c', scope: 'control', confirm_password: 'a-good-password' } })).data.key;
  const state = await call('/api/integration/state', { token: readKey });
  assert.equal(state.status, 200);
  const sdb = state.data.drives.find((d) => d.device === '/dev/sdb');
  assert.equal((await call('/api/integration/test', { method: 'POST', token: readKey, body: { drive_id: sdb.id, kind: 'short' } })).status, 403);
  assert.equal((await call('/api/integration/test', { method: 'POST', token: ctlKey, body: { drive_id: sdb.id, kind: 'short' } })).status, 200);
  assert.equal((await call('/api/users', { token: ctlKey })).status, 403);
});

test('schedules: create, appear in the integration state, turn off', async () => {
  const s = await call('/api/schedules', { method: 'POST', token: admin, body: { name: 'Monthly Long', kind: 'long', frequency: 'monthly', weekday: 6, time: '01:00', targets: { all: true } } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  assert.ok(s.data.schedule.next_run > Date.now());
  const st = (await call('/api/integration/state', { token: admin })).data;
  assert.ok(st.schedules.some((x) => x.id === s.data.schedule.id && x.enabled));
  await call('/api/integration/schedule', { method: 'POST', token: admin, body: { id: s.data.schedule.id, enabled: false } });
  assert.equal((await call('/api/schedules', { token: admin })).data.schedules.find((x) => x.id === s.data.schedule.id).enabled, false);
});

test('agent files are served, and nothing else from that folder', async () => {
  const ok = await fetch(`${base}/agent/install.sh`);
  assert.equal(ok.status, 200);
  assert.match(await ok.text(), /BmhDrives agent/);
  for (const p of ['/agent/Dockerfile', '/agent/..%2fserver%2fpackage.json', '/agent/../server/src/db.js']) {
    const r = await fetch(base + p);
    const text = await r.text();
    assert.ok(!/node:sqlite|"dependencies"|FROM node/.test(text), `${p} leaked`);
  }
});

test('setup token: one command adds a machine, the same machine comes back as the same host', async () => {
  const tok = (await call('/api/enroll', { token: admin })).data.token;
  assert.match(tok, /^bde_/);
  const body = { token: tok, machine_id: 'a'.repeat(40), name: 'Garage NAS.local', platform: 'truenas', approval: true, request: 'r'.repeat(32), drives: 6, os: 'TrueNAS SCALE' };
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: { ...body, token: 'bde_wrong' } })).status, 401);
  // An agent too old to ask for approval is refused; a new machine waits for an admin.
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: { ...body, approval: undefined } })).status, 403);
  const asked = await call('/api/agent/enroll', { method: 'POST', body });
  assert.equal(asked.status, 202, JSON.stringify(asked.data));
  assert.equal(asked.data.pending, true);
  assert.equal(asked.data.key, undefined);
  const viewer0 = (await call('/api/auth/login', { method: 'POST', body: { username: 'viewer1', password: 'viewer-password' } })).data.token;
  assert.equal((await call('/api/joins', { token: viewer0 })).status, 403);
  const [req] = (await call('/api/joins', { token: admin })).data.requests;
  assert.equal(req.name, 'Garage NAS');
  assert.equal(req.drives, 6);
  assert.equal(req.status, 'pending');
  assert.ok((await call('/api/events', { token: admin })).data.events.some((e) => e.kind === 'host_join' && /Garage NAS wants to join BmhDrives with 6 drives/.test(e.title)));
  assert.equal((await call(`/api/joins/${req.id}/approve`, { method: 'POST', token: viewer0 })).status, 403);
  // Someone else with the machine's id can't take over the request while its agent is asking.
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: { ...body, request: 'z'.repeat(32) } })).status, 202);
  assert.equal((await call(`/api/joins/${req.id}/approve`, { method: 'POST', token: admin })).status, 200);
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: { ...body, request: 'z'.repeat(32) } })).status, 202);
  const first = await call('/api/agent/enroll', { method: 'POST', body });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.created, true);
  assert.equal(first.data.host.name, 'Garage NAS');
  assert.deepEqual((await call('/api/joins', { token: admin })).data.requests, []);
  // A machine that is already a host asks again (the setup token and its machine id aren't enough to
  // take a host's key), and approving it gives that host a new key, not a second host.
  const renamed = { ...body, name: 'Renamed', request: 'n'.repeat(32) };
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: renamed })).status, 202, 'a known machine waits for approval too');
  const known = (await call('/api/joins', { token: admin })).data.requests.find((r) => r.name === 'Renamed');
  assert.equal(known.same_as, 'Garage NAS');
  assert.equal((await call(`/api/joins/${known.id}/approve`, { method: 'POST', token: admin })).status, 200);
  const again = await call('/api/agent/enroll', { method: 'POST', body: renamed });
  assert.equal(again.data.created, false);
  assert.equal(again.data.host.id, first.data.host.id);
  // The first key was replaced; the new one works.
  assert.equal((await call('/api/agent/poll?wait=0', { token: first.data.key })).status, 401);
  assert.equal((await call('/api/agent/poll?wait=0', { token: again.data.key })).status, 200);
  // A new token stops the old one; agents already set up keep working.
  const fresh = (await call('/api/enroll/new', { method: 'POST', token: admin })).data.token;
  assert.notEqual(fresh, tok);
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: { ...body, machine_id: 'b'.repeat(40) } })).status, 401);
  assert.equal((await call('/api/agent/poll?wait=0', { token: again.data.key })).status, 200);
  await call('/api/enroll', { method: 'PUT', token: admin, body: { enabled: false } });
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: { ...body, token: fresh } })).status, 401);
  await call('/api/enroll', { method: 'PUT', token: admin, body: { enabled: true } });
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: { ...body, token: fresh, machine_id: 'x' } })).status, 400);
  // A declined machine is refused until an admin allows it again.
  const other = { ...body, token: fresh, machine_id: 'c'.repeat(40), name: 'Stranger', request: 's'.repeat(32) };
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: other })).status, 202);
  const stranger = (await call('/api/joins', { token: admin })).data.requests.find((r) => r.name === 'Stranger');
  assert.equal((await call(`/api/joins/${stranger.id}/decline`, { method: 'POST', token: admin })).status, 200);
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: other })).status, 403);
  assert.equal((await call(`/api/joins/${stranger.id}`, { method: 'DELETE', token: admin })).status, 200);
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: other })).status, 202);
  // After an admin replaces the host's key, its machine can't just reconnect with the setup token, even once
  // the host is quiet. The request names the host it matches, and approving it re-keys that host.
  const hostId = first.data.host.id;
  const quietHost = async () => { const q = new (await import('node:sqlite')).DatabaseSync(path.join(tmp, 'data', 'bmhdrives.db')); q.prepare('UPDATE hosts SET last_seen = ? WHERE id = ?').run(Date.now() - 3600000, hostId); q.close(); };
  assert.equal((await call(`/api/hosts/${hostId}/key`, { method: 'POST', token: admin })).status, 200);
  await quietHost();
  const rq = { ...body, token: fresh, request: 'q'.repeat(32) };
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: rq })).status, 202, 'a replaced key needs approval');
  const match = (await call('/api/joins', { token: admin })).data.requests.find((r) => r.same_as);
  assert.equal(match.same_as, 'Garage NAS');
  assert.equal((await call(`/api/joins/${match.id}/approve`, { method: 'POST', token: admin })).status, 200);
  const back = await call('/api/agent/enroll', { method: 'POST', body: rq });
  assert.equal(back.status, 200);
  assert.equal(back.data.host.id, hostId, 'the same host, not a second one');
  assert.equal((await call('/api/agent/poll?wait=0', { token: back.data.key })).status, 200);
  // A quiet host whose key wasn't replaced doesn't reconnect by itself either: it waits for approval.
  await quietHost();
  assert.equal((await call('/api/agent/enroll', { method: 'POST', body: { ...rq, request: 'w'.repeat(32) } })).status, 202, 'a quiet host still needs approval');
  assert.equal((await call('/api/agent/poll?wait=0', { token: back.data.key })).status, 200, 'its current key keeps working');
  // Only admins see the token.
  const viewer = (await call('/api/auth/login', { method: 'POST', body: { username: 'viewer1', password: 'viewer-password' } })).data.token;
  assert.equal((await call('/api/enroll', { token: viewer })).status, 403);
});

test('bays: drives are placed, bad slots are dropped, and alerts say which bay', async () => {
  const local = (await call('/api/hosts', { token: admin })).data.hosts.find((h) => h.local);
  const drives = (await call(`/api/hosts/${local.id}`, { token: admin })).data.drives;
  const [a, b] = drives;
  const other = (await call('/api/drives', { token: admin })).data.drives.find((d) => d.host_id !== local.id);
  const layout = { preset: 'nas4', model: 'Test NAS', bays: { count: 4, cols: 4, orientation: 'vertical', form: '3.5', start: 0 }, m2: { count: 1 },
    slots: { b1: a.id, b3: b.id, b4: a.id, b9: b.id, m1: other.id, x1: a.id } };
  const r = await call(`/api/hosts/${local.id}/layout`, { method: 'PUT', token: admin, body: { layout } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.host.layout.slots, { b1: a.id, b3: b.id });
  const st = (await call('/api/integration/state', { token: admin })).data;
  assert.equal(st.drives.find((d) => d.id === a.id).bay, 'Bay 0');
  assert.equal(st.drives.find((d) => d.id === b.id).bay, 'Bay 2');
  // A viewer can't change bays.
  const viewer = (await call('/api/auth/login', { method: 'POST', body: { username: 'viewer1', password: 'viewer-password' } })).data.token;
  assert.equal((await call(`/api/hosts/${local.id}/layout`, { method: 'PUT', token: viewer, body: { layout } })).status, 403);
  // An alert about a placed drive says where it is.
  // Read now (an earlier test may still show as running), start a test, and read again after it ends.
  await call(`/api/drives/${a.id}/refresh`, { method: 'POST', token: admin });
  await until(async () => !(await call(`/api/drives/${a.id}`, { token: admin })).data.drive.test_running);
  // The earlier test's result is in the drive's log, so it closes at this reading and the drive is free.
  const started = await until(async () => (await call(`/api/drives/${a.id}/test`, { method: 'POST', token: admin, body: { kind: 'short' } })).status === 200);
  assert.ok(started);
  await new Promise((res) => setTimeout(res, 3000));
  await call(`/api/drives/${a.id}/refresh`, { method: 'POST', token: admin });
  const ev = await until(async () => (await call(`/api/events?drive=${a.id}&limit=20`, { token: admin })).data.events.find((e) => /test_(passed|failed)/.test(e.kind) && /Location/.test(e.message)), 30000);
  assert.match(ev.message, /Location: Bay 0 of /);
});

test('drive care: scheduled long tests skip unhealthy drives; sleeping drives are left asleep by default', async () => {
  assert.equal((await call('/api/settings', { token: admin })).data.prefs?.standby ?? true, true);
  const drives = (await call('/api/drives', { token: admin })).data.drives;
  const sick = drives.find((d) => d.grade === 'unhealthy' && d.tests_supported !== false);
  assert.ok(sick, 'the sample data has an unhealthy drive');
  const s = (await call('/api/schedules', { method: 'POST', token: admin, body: { name: 'Care check', kind: 'long', frequency: 'monthly', weekday: 0, time: '01:00', targets: { drives: [sick.id] }, enabled: false } })).data.schedule;
  const r = await call(`/api/schedules/${s.id}/run`, { method: 'POST', token: admin });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.started, 0);
  assert.match(r.data.skipped.join(' '), /Unhealthy, so no scheduled long test/);
});

test('HTTPS: an agent with the pin connects encrypted; a wrong pin is refused; HTTPS-only blocks plain agents', async () => {
  const en = (await call('/api/enroll', { token: admin })).data;
  assert.equal(en.tls.enabled, true);
  assert.match(en.tls.pin, /^sha256\/\/[A-Za-z0-9+/]{43}=$/);
  const agentEnv = (dir, pin) => ({ ...process.env, BMHDRIVES_URL: `https://127.0.0.1:${httpsPort}`, BMHDRIVES_PIN: pin, BMHDRIVES_ENROLL: en.token, BMHDRIVES_NAME: path.basename(dir),
    BMHDRIVES_STATE: dir, SMARTCTL: path.join(root, 'tools/fake-smartctl.mjs'), FAKE_STATE: path.join(dir, 'fake.json'), FAKE_DRIVES: '/dev/sda', LOG_LEVEL: 'info', INVOCATION_ID: '', BMHDRIVES_UPDATES_CHECK: 'off' });
  const good = path.join(tmp, 'secure-box'); const bad = path.join(tmp, 'impostor-box');
  fs.mkdirSync(good); fs.mkdirSync(bad);
  const a = spawn(process.execPath, ['--no-warnings', path.join(root, 'bmhdrives/agent/agent.js')], { env: agentEnv(good, en.tls.pin), stdio: 'ignore' });
  let badLog = '';
  const b = spawn(process.execPath, ['--no-warnings', path.join(root, 'bmhdrives/agent/agent.js')], { env: agentEnv(bad, 'sha256//AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=') });
  b.stdout.on('data', (d) => { badLog += d; }); b.stderr.on('data', (d) => { badLog += d; });
  try {
    // The real agent asks to join and waits; once approved, it joins on its own.
    const req = await until(async () => (await call('/api/joins', { token: admin })).data.requests.find((r) => r.name === 'secure-box' && r.status === 'pending'), 20000);
    assert.equal(req.drives, 1);
    assert.equal((await call('/api/hosts', { token: admin })).data.hosts.some((x) => x.name === 'secure-box'), false);
    assert.equal((await call(`/api/joins/${req.id}/approve`, { method: 'POST', token: admin })).status, 200);
    const h = await until(async () => (await call('/api/hosts', { token: admin })).data.hosts.find((x) => x.name === 'secure-box' && x.secure === true && x.agent?.caps?.includes('update')), 30000);
    assert.equal(h.agent.pinned, true);
    await until(async () => /doesn’t hold the expected key/.test(badLog), 15000);
    assert.equal((await call('/api/hosts', { token: admin })).data.hosts.some((x) => x.name === 'impostor-box'), false);
    // Already current and encrypted: nothing to update.
    assert.equal((await call(`/api/hosts/${h.id}/update`, { method: 'POST', token: admin, body: {} })).status, 409);
    // HTTPS only: a plain-HTTP agent request is refused before its key is read, and agent files too.
    assert.equal((await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { agentsHttpsOnly: true } })).status, 200);
    assert.equal((await call('/api/agent/poll?wait=0', { token: 'bda_anything' })).status, 403);
    assert.equal((await call('/agent/agent.js')).status, 403);
    const before = h.last_seen;
    await call(`/api/hosts/${h.id}/refresh`, { method: 'POST', token: admin });
    await until(async () => (await call(`/api/hosts/${h.id}`, { token: admin })).data.host.last_seen > before, 20000);
  } finally {
    await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { agentsHttpsOnly: false } });
    a.kill(); b.kill();
  }
});

test('the agent copies of the collector are identical', () => {
  execFileSync(process.execPath, [path.join(root, 'tools/sync-collector.mjs'), '--check']);
});

test('backup and restore: a password-protected backup brings the data back; bad files are refused', async () => {
  const raw = async (p, { method = 'POST', body, headers = {} } = {}) => {
    const res = await fetch(base + p, { method, headers: { Authorization: `Bearer ${admin}`, ...headers }, body });
    return { status: res.status, buf: Buffer.from(await res.arrayBuffer()) };
  };
  const dl = await raw('/api/backups/download', { body: JSON.stringify({ password: 'backup-pass-1', confirm_password: 'a-good-password' }), headers: { 'Content-Type': 'application/json' } });
  assert.equal(dl.status, 200);
  assert.equal(dl.buf.subarray(0, 8).toString(), 'BMHDBAK1');
  assert.ok(!dl.buf.includes(Buffer.from('BEGIN PRIVATE KEY')), 'the HTTPS key is encrypted inside the file');
  const hostsBefore = (await call('/api/hosts', { token: admin })).data.hosts.length;
  assert.equal((await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'Made After Backup' } })).status, 200);

  const up = (buf, pw) => raw('/api/restore', { body: buf, headers: { 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': 'a-good-password', ...(pw ? { 'X-Backup-Password': pw } : {}) } });
  assert.equal((await up(dl.buf, 'wrong-password')).status, 400);
  assert.equal((await up(dl.buf)).status, 400);
  assert.equal((await up(Buffer.from('not a backup'))).status, 400);
  const cut = Buffer.from(dl.buf); cut[cut.length - 40] ^= 1;
  assert.equal((await up(cut, 'backup-pass-1')).status, 400);

  const ok = await up(dl.buf, 'backup-pass-1');
  assert.equal(ok.status, 200, ok.buf.toString());
  const hosts = (await call('/api/hosts', { token: admin })).data.hosts;
  assert.equal(hosts.length, hostsBefore);
  assert.ok(!hosts.some((h) => h.name === 'Made After Backup'));
  assert.equal((await call('/api/drives', { token: admin })).status, 200);
  assert.ok((await fetch(`${base}/health`)).ok);
  const saved = (await call('/api/backups', { token: admin })).data.backups;
  assert.ok(saved.some((b) => b.reason === 'before-restore'), 'the data before the restore was saved');
  assert.equal(saved.find((b) => b.reason === 'before-restore').secrets, true, 'the safety copy keeps the HTTPS key and tokens');
  // The safety copy restores the host made after the backup.
  const back = await call(`/api/backups/${saved.find((b) => b.reason === 'before-restore').name}/restore`, { method: 'POST', token: admin, body: { confirm_password: 'a-good-password' } });
  assert.equal(back.status, 200, JSON.stringify(back.data));
  assert.ok((await call('/api/hosts', { token: admin })).data.hosts.some((h) => h.name === 'Made After Backup'));
  assert.equal((await call('/api/backups/..%2Fbmhdrives.db', { token: admin })).status, 404);
});

test('schedules: every 3 months; a scheduled self-test on a sleeping hard drive waits until it spins up', async () => {
  // Every 3 months: after a run, the next one is 3 months on.
  const q = (await call('/api/schedules', { method: 'POST', token: admin, body: { name: 'Quarterly', kind: 'long', frequency: 'monthly', every_months: 3, weekday: 6, time: '01:00', targets: { types: ['ssd'] } } })).data.schedule;
  assert.equal(q.every_months, 3);
  await call(`/api/schedules/${q.id}/run`, { method: 'POST', token: admin });
  const after = (await call('/api/schedules', { token: admin })).data.schedules.find((x) => x.id === q.id);
  const now = new Date();
  assert.equal(new Date(after.next_run).getMonth(), (now.getMonth() + 3) % 12);
  await call(`/api/schedules/${q.id}`, { method: 'DELETE', token: admin });

  // A hard drive on an agent host: awake, then asleep.
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'Sleepy' } });
  const key = made.data.key;
  const report = JSON.parse(execFileSync(process.execPath, ['-e', `
    process.env.SMARTCTL=${JSON.stringify(path.join(root, 'tools/fake-smartctl.mjs'))};
    process.env.FAKE_DRIVES='/dev/sda'; process.env.FAKE_STATE=${JSON.stringify(path.join(tmp, 'sleepy.json'))};
    const c = await import(${JSON.stringify(path.join(root, 'bmhdrives/agent/collector.js'))});
    console.log(JSON.stringify(await c.collect({ withStorage: false })));`, '--input-type=module'], { encoding: 'utf8' }));
  const send = (r) => call('/api/agent/report', { method: 'POST', token: key, body: { ...r, agent_version: 'test' } });
  assert.equal((await send(report)).status, 200);
  const hdd = (await call(`/api/hosts/${made.data.host.id}`, { token: admin })).data.drives[0];
  assert.equal(hdd.type, 'hdd');
  await send({ ...report, drives: [{ device: report.drives[0].device, asleep: true }] });
  assert.equal((await call(`/api/drives/${hdd.id}`, { token: admin })).data.drive.asleep, true);
  // A host that isn't reporting is refused at once, before any wake prompt.
  const dOff = new (await import('node:sqlite')).DatabaseSync(path.join(tmp, 'data', 'bmhdrives.db'));
  dOff.prepare('UPDATE hosts SET offline = 1 WHERE id = ?').run(made.data.host.id);
  const off = await call(`/api/drives/${hdd.id}/test`, { method: 'POST', token: admin, body: { kind: 'short' } });
  assert.equal(off.status, 409);
  assert.match(off.data.error, /isn’t reporting/);
  assert.equal(off.data.confirm, undefined, 'no wake prompt for a test that would be refused');
  dOff.prepare('UPDATE hosts SET offline = 0 WHERE id = ?').run(made.data.host.id); dOff.close();
  // Started by hand on a spun-down drive: the server asks first and queues nothing.
  const asked = await call(`/api/drives/${hdd.id}/test`, { method: 'POST', token: admin, body: { kind: 'short' } });
  assert.equal(asked.status, 409);
  assert.equal(asked.data.confirm, 'wake');
  assert.equal((await call(`/api/drives/${hdd.id}/tests`, { token: admin })).data.tests.filter((t) => ['queued', 'until_awake'].includes(t.status)).length, 0);

  const s = (await call('/api/schedules', { method: 'POST', token: admin, body: { name: 'Spin check', kind: 'short', frequency: 'weekly', weekday: 0, time: '03:00', targets: { drives: [hdd.id] } } })).data.schedule;
  const { DatabaseSync } = await import('node:sqlite');
  const d = new DatabaseSync(path.join(tmp, 'data', 'bmhdrives.db'));
  d.prepare('UPDATE schedules SET next_run = ? WHERE id = ?').run(Date.now() - 60000, s.id); d.close();
  const waiting = await until(async () => (await call(`/api/drives/${hdd.id}/tests`, { token: admin })).data.tests.find((t) => t.status === 'until_awake'));
  assert.equal(waiting.kind, 'short');
  assert.equal((await call('/api/agent/poll?wait=1', { token: key })).data.commands.length, 0, 'the sleeping drive isn’t woken');

  // The drive spins up: the next reading starts the waiting self-test.
  const polling = call('/api/agent/poll?wait=10', { token: key });
  await send(report);
  const got = await polling;
  assert.equal(got.data.commands[0]?.action, 'test');
  assert.equal(got.data.commands[0].args.kind, 'short');
  assert.equal((await call(`/api/drives/${hdd.id}/tests`, { token: admin })).data.tests.find((t) => t.id === waiting.id).status, 'queued');
  await call(`/api/schedules/${s.id}`, { method: 'DELETE', token: admin });

  // A schedule set to wake spun-down drives starts the self-test on a sleeping drive at once.
  await call(`/api/drives/${hdd.id}/abort`, { method: 'POST', token: admin });
  await send({ ...report, drives: [{ device: report.drives[0].device, asleep: true }] });
  const w = (await call('/api/schedules', { method: 'POST', token: admin, body: { name: 'Wake check', kind: 'short', frequency: 'weekly', weekday: 0, time: '03:00', wake_drives: true, targets: { drives: [hdd.id] } } })).data.schedule;
  assert.equal(w.wake_drives, true);
  const d2 = new DatabaseSync(path.join(tmp, 'data', 'bmhdrives.db'));
  d2.prepare('UPDATE schedules SET next_run = ? WHERE id = ?').run(Date.now() - 60000, w.id); d2.close();
  const woke = await until(async () => (await call(`/api/drives/${hdd.id}/tests`, { token: admin })).data.tests.find((t) => t.schedule_id === w.id));
  assert.equal(woke.status, 'queued', 'queued at once, not waiting for spin-up');
  const sent = await call('/api/agent/poll?wait=5', { token: key });
  assert.equal(sent.data.commands.find((c) => c.action === 'test')?.args.kind, 'short');
  await call(`/api/schedules/${w.id}`, { method: 'DELETE', token: admin });

  // "Wait, then wake": the test waits for the drive, then wakes it once its days are up.
  await call(`/api/drives/${hdd.id}/abort`, { method: 'POST', token: admin });
  await send({ ...report, drives: [{ device: report.drives[0].device, asleep: true }] });
  const bad = await call('/api/schedules', { method: 'POST', token: admin, body: { name: 'Bad', kind: 'short', frequency: 'weekly', weekday: 0, time: '03:00', wake_after_days: 9, targets: { drives: [hdd.id] } } });
  assert.equal(bad.status, 400);
  const l = (await call('/api/schedules', { method: 'POST', token: admin, body: { name: 'Later check', kind: 'short', frequency: 'weekly', weekday: 0, time: '03:00', wake_after_days: 3, targets: { drives: [hdd.id] } } })).data.schedule;
  assert.equal(l.wake_after_days, 3);
  const d3 = new DatabaseSync(path.join(tmp, 'data', 'bmhdrives.db'));
  d3.prepare('UPDATE schedules SET next_run = ? WHERE id = ?').run(Date.now() - 60000, l.id); d3.close();
  const later = await until(async () => (await call(`/api/drives/${hdd.id}/tests`, { token: admin })).data.tests.find((t) => t.schedule_id === l.id));
  assert.equal(later.status, 'until_awake');
  assert.ok(Math.abs(later.wake_at - (Date.now() + 3 * 86400000)) < 120000, 'wakes in 3 days');
  // Three days pass (moved forward in the database): the next tick wakes the drive.
  const d4 = new DatabaseSync(path.join(tmp, 'data', 'bmhdrives.db'));
  d4.prepare('UPDATE tests SET wake_at = ? WHERE id = ?').run(Date.now() - 1000, later.id); d4.close();
  await until(async () => (await call(`/api/drives/${hdd.id}/tests`, { token: admin })).data.tests.find((t) => t.id === later.id && t.status === 'queued'));
  const woken = await call('/api/agent/poll?wait=5', { token: key });
  assert.equal(woken.data.commands.find((c) => c.action === 'test')?.args.kind, 'short');
  await call(`/api/schedules/${l.id}`, { method: 'DELETE', token: admin });
});

test('API keys stop working when the administrator who made them is no longer an administrator', async () => {
  const u = await call('/api/users', { method: 'POST', token: admin, body: { username: 'admin2', name: 'Second Admin', password: 'second-admin-pw', confirm_password: 'a-good-password', role: 'admin', must_change: false } });
  assert.equal(u.status, 200, JSON.stringify(u.data));
  const t2 = (await call('/api/auth/login', { method: 'POST', body: { username: 'admin2', password: 'second-admin-pw' } })).data.token;
  const k = (await call('/api/keys', { method: 'POST', token: t2, body: { name: 'admin2 key', scope: 'read', confirm_password: 'second-admin-pw' } })).data.key;
  assert.equal((await call('/api/integration/state', { token: k })).status, 200);
  assert.equal((await call(`/api/users/${u.data.user.id}`, { method: 'PUT', token: admin, body: { role: 'viewer' } })).status, 200);
  assert.equal((await call('/api/integration/state', { token: k })).status, 401, 'demoted: the key stops');
  assert.equal((await call(`/api/users/${u.data.user.id}`, { method: 'PUT', token: admin, body: { role: 'admin', confirm_password: 'a-good-password' } })).status, 200);
  assert.equal((await call('/api/integration/state', { token: k })).status, 200, 'an administrator again: the key works again');
  await call(`/api/users/${u.data.user.id}`, { method: 'DELETE', token: admin });
  assert.equal((await call('/api/integration/state', { token: k })).status, 401, 'deleted: the key stops');
});

test('live updates: one account can hold 10 open pages, not all 100', async () => {
  const open = [];
  try {
    for (let i = 0; i < 10; i++) {
      const c = new AbortController();
      const r = await fetch(`${base}/api/live`, { headers: { Authorization: `Bearer ${admin}` }, signal: c.signal });
      assert.equal(r.status, 200);
      open.push(c);
    }
    assert.equal((await fetch(`${base}/api/live`, { headers: { Authorization: `Bearer ${admin}` } })).status, 429);
  } finally { for (const c of open) c.abort(); }
  await until(async () => {
    const c = new AbortController();
    const r = await fetch(`${base}/api/live`, { headers: { Authorization: `Bearer ${admin}` }, signal: c.signal }).catch(() => null);
    c.abort();
    return r?.status === 200;
  }, 5000);
});

test('join requests: one address can have 5 waiting, so a setup token can’t flood the Hosts page', async () => {
  const tok = (await call('/api/enroll', { token: admin })).data.token;
  const ask = (i) => call('/api/agent/enroll', { method: 'POST', body: { token: tok, machine_id: `flood${String(i).padStart(10, '0')}`, name: `Flood ${i}`, approval: true, request: 'f'.repeat(32) } });
  const before = (await call('/api/joins', { token: admin })).data.requests.filter((r) => r.status === 'pending').length;
  const codes = [];
  for (let i = 0; i < 6 - before; i++) codes.push((await ask(i)).status);
  assert.ok(codes.slice(0, -1).every((c) => c === 202), codes.join(','));
  assert.equal(codes.at(-1), 429);
  for (const r of (await call('/api/joins', { token: admin })).data.requests.filter((x) => x.name.startsWith('Flood'))) await call(`/api/joins/${r.id}`, { method: 'DELETE', token: admin });
});

// Last: a restore without a password ends every session.
test('backups without a password hold no password hashes, sessions or channel secrets, and you can still sign in after restoring one', async () => {
  const ch = await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'telegram', name: 'TG', config: { bot_token: '123456:telegram-secret-token-abc', chat_id: '42' } } });
  assert.equal(ch.status, 200, JSON.stringify(ch.data));
  const wh = await call('/api/channels', { method: 'POST', token: admin, body: { kind: 'webhook', name: 'WH', config: { url: 'https://hooks.example.com/services/webhook-url-token-xyz', secret: 'webhook-signing-secret' } } });
  assert.equal(wh.status, 200, JSON.stringify(wh.data));
  const { DatabaseSync } = await import('node:sqlite');
  const live = new DatabaseSync(path.join(tmp, 'data', 'bmhdrives.db'));
  const hash = live.prepare("SELECT pw_hash FROM users WHERE username = 'admin'").get().pw_hash;
  live.close();
  const res = await fetch(`${base}/api/backups/download`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: '', confirm_password: 'a-good-password' }) });
  const buf = Buffer.from(await res.arrayBuffer());
  const hl = buf.readUInt32BE(8);
  const all = (await import('node:zlib')).gunzipSync(buf.subarray(12 + hl));
  const sqlite = all.subarray(4 + all.readUInt32BE(0));
  assert.ok(!sqlite.includes(Buffer.from(hash)), 'no password hash');
  assert.ok(!sqlite.includes(Buffer.from('telegram-secret-token-abc')), 'no channel secret');
  assert.ok(!sqlite.includes(Buffer.from('webhook-url-token-xyz')), 'no webhook address, which can hold a token');
  assert.ok(!sqlite.includes(Buffer.from('webhook-signing-secret')), 'no webhook secret');
  const r = await fetch(`${base}/api/restore`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/octet-stream', 'X-Confirm-Password': 'a-good-password' }, body: buf });
  assert.equal(r.status, 200, await r.text());
  assert.equal((await call('/api/me', { token: admin })).status, 401, 'sessions weren’t in the backup');
  const back = await call('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'a-good-password' } });
  assert.equal(back.status, 200, 'the administrator who restored it keeps their password');
  admin = back.data.token;
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { username: 'viewer1', password: 'viewer-password' } })).status, 200, 'accounts on this server keep their password');
  const tg = (await call('/api/channels', { token: admin })).data.channels.find((c) => c.name === 'TG');
  assert.ok(!tg.config.bot_token, 'the bot token is entered again');
});

test('a pool that turns degraded is news once, says which drive, and its recovery is noted', async () => {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'Pools' } });
  const key = made.data.key;
  const pool = (health, state) => ({ volumes: [], arrays: [], pools: [{ name: 'Tank', kind: 'zfs', size: 100, used: 10, free: 90, health, scan: 'scrub repaired 0B in 01:00:00 with 2 errors on Wed Dec 16 22:44:51 2026',
    members: [{ path: '/dev/disk/by-partuuid/aaa', state, disk: '/dev/sdb' }, { path: '/dev/disk/by-partuuid/bbb', state: 'ONLINE', disk: '/dev/sdc' }] }] });
  const send = (storage) => call('/api/agent/report', { method: 'POST', token: key, body: { drives: [], storage, agent_version: 'test' } });
  const told = async (kind) => (await call('/api/events?limit=200', { token: admin })).data.events.filter((e) => e.kind === kind && /Pools/.test(e.title));
  assert.equal((await send(pool('online', 'ONLINE'))).status, 200);
  assert.equal((await told('pool_degraded')).length, 0);
  await send(pool('degraded', 'DEGRADED'));
  await send(pool('degraded', 'DEGRADED'));
  const bad = await told('pool_degraded');
  assert.equal(bad.length, 1, 'told once, not at every report');
  assert.match(bad[0].title, /The Tank pool on Pools is degraded/);
  assert.match(bad[0].message, /\/dev\/sdb.*: degraded/);
  await send(pool('online', 'ONLINE'));
  assert.equal((await told('pool_ok')).length, 1);
});

test('a scheduled run keeps what it skipped and why', async () => {
  const s = await call('/api/schedules', { method: 'POST', token: admin, body: { name: 'Skips', kind: 'short', frequency: 'weekly', weekday: 0, time: '03:00', targets: { all: true } } });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const id = (s.data.schedule || s.data).id;
  const run = await call(`/api/schedules/${id}/run`, { method: 'POST', token: admin, body: { wake: true } });
  assert.equal(run.status, 200, JSON.stringify(run.data));
  const got = (await call('/api/schedules', { token: admin })).data.schedules.find((x) => x.id === id);
  assert.ok(Array.isArray(got.last_skipped));
  assert.equal(got.last_skipped.length, run.data.skipped.length);
  await call(`/api/schedules/${id}`, { method: 'DELETE', token: admin });
});

test('a pool already degraded when first seen is news once; a name with The reads once', async () => {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'Warehouse' } });
  const send = (health) => call('/api/agent/report', { method: 'POST', token: made.data.key, body: { drives: [], agent_version: 'test', storage: { volumes: [], arrays: [{ name: 'md0', health: 'clean', members: ['/dev/sda1'] }], pools: [{ name: 'TheWarehouse', kind: 'zfs', health, members: [{ path: '/dev/sdb1', state: health === 'online' ? 'ONLINE' : 'DEGRADED' }] }] } } });
  await send('degraded');
  await send('degraded');
  const told = (await call('/api/events?limit=200', { token: admin })).data.events.filter((e) => /Warehouse/.test(e.title));
  assert.equal(told.filter((e) => e.kind === 'pool_degraded').length, 1);
  assert.match(told[0].title, /^TheWarehouse pool on Warehouse is degraded$/);
  assert.ok(!told.some((e) => /md0/.test(e.title)), 'a clean RAID array is healthy');
});

test('What’s New: someone added starts from this version; a version they saw is kept', async () => {
  const made = await call('/api/users', { method: 'POST', token: admin, body: { username: 'newcomer', password: 'fresh-start-2026', role: 'viewer' } });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const version = (await call('/api/meta', { token: admin })).data.version;
  assert.equal((made.data.user || made.data).seen_version, version);
  const me = await call('/api/me', { method: 'PUT', token: admin, body: { seen_version: version } });
  assert.equal(me.data.user.seen_version, version);
  assert.equal((await call('/api/me', { method: 'PUT', token: admin, body: { seen_version: '<b>' } })).data.user.seen_version, null);
});


test('a nearly full pool is news once, and again only after it has had room', async () => {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'Fullbox' } });
  const send = (used) => call('/api/agent/report', { method: 'POST', token: made.data.key, body: { drives: [], agent_version: 'test', storage: { volumes: [], arrays: [], pools: [{ name: 'BigPool', kind: 'zfs', size: 100, used, free: 100 - used, health: 'online', members: [] }] } } });
  const told = async () => (await call('/api/events?limit=300', { token: admin })).data.events.filter((e) => e.kind === 'pool_full' && /Fullbox/.test(e.title));
  await send(50); assert.equal((await told()).length, 0);
  await send(97); await send(96);
  const t = await told();
  assert.equal(t.length, 1); assert.match(t[0].title, /^The BigPool pool on Fullbox is 97% full$/); assert.equal(t[0].level, 'critical');
  await send(88); await send(93);
  assert.equal((await told()).length, 1, 'not again while it hovers near the line');
  await send(70); await send(92);
  assert.equal((await told()).length, 2, 'again once it had room and filled up');
});

test('a virtual disk that leaves its VM is put away, not reported missing', async () => {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'vm-disks' } });
  const disk = (dev, serial, model) => ({ device: { name: dev, type: 'sat' }, smart: { model_name: model, serial_number: serial, user_capacity: { bytes: 42.9e9 }, smart_status: { passed: true } } });
  const send = (drives) => call('/api/agent/report', { method: 'POST', token: made.data.key, body: { drives, agent_version: 'test', scan_ok: true } });
  assert.equal((await send([disk('/dev/sda', 'QM00001', 'QEMU HARDDISK'), disk('/dev/sdb', 'REAL1', 'WDC WD40EFRX')])).status, 200);
  await send([]);
  const all = (await call('/api/drives?archived=1', { token: admin })).data.drives.filter((d) => d.host_name === 'vm-disks');
  assert.equal(all.find((d) => d.serial === 'QM00001')?.archived, true, 'the virtual disk is archived');
  assert.equal(all.find((d) => d.serial === 'REAL1')?.archived, false, 'a real disk is missing, not archived');
  const missing = (await call('/api/events?limit=300', { token: admin })).data.events.filter((e) => e.kind === 'drive_missing' && /vm-disks/.test(e.title));
  assert.equal(missing.length, 1, 'only the real disk is news');
});

// The machine BmhDrives runs on, on the Updates page. In the Home Assistant app its updates are Home
// Assistant's own (Core, OS, Supervisor, apps), read and installed through Home Assistant's API; here a
// stand-in for Home Assistant plays that part.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-local-'));
const port = 22000 + Math.floor(Math.random() * 2000);
const base = `http://127.0.0.1:${port}`;
let server; let ha; let admin; let serverLog = '';
const PW = 'fresh-secret-pw-2';

// Home Assistant's update entities, as its API shows them.
const entities = {
  'update.home_assistant_core_update': { title: 'Home Assistant Core', installed_version: '2026.12.1', latest_version: '2026.12.3', supported_features: 11 },
  'update.home_assistant_operating_system_update': { title: 'Home Assistant Operating System', installed_version: '16.3', latest_version: '16.3', supported_features: 3 },
  'update.adguard_home_update': { title: 'AdGuard Home', installed_version: '5.4.0', latest_version: '5.5.1', supported_features: 11 },
  'update.bmhdrives_update': { title: 'BmhDrives', installed_version: '1.0.1', latest_version: '1.0.1', supported_features: 11 },
};
const installed = [];
const state = (id) => ({ entity_id: id, state: entities[id].installed_version === entities[id].latest_version ? 'off' : 'on', attributes: entities[id] });

async function call(p, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + p, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error(`timed out\n${serverLog}`); await new Promise((r) => setTimeout(r, 250)); } };

before(async () => {
  ha = http.createServer((req, res) => {
    let body = ''; req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.headers.authorization !== 'Bearer ha-test-token') { res.statusCode = 401; return res.end('{}'); }
      res.setHeader('Content-Type', 'application/json');
      if (req.method === 'POST' && req.url === '/api/template') { res.setHeader('Content-Type', 'text/plain'); return res.end(JSON.stringify(Object.keys(entities))); }
      const m = /^\/api\/states\/(update\.[a-z0-9_]+)$/.exec(req.url);
      if (m && entities[m[1]]) return res.end(JSON.stringify(state(m[1])));
      if (req.method === 'POST' && req.url === '/api/services/update/install') {
        const b = JSON.parse(body);
        installed.push(b);
        entities[b.entity_id].installed_version = entities[b.entity_id].latest_version;
        return res.end('[]');
      }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => ha.listen(0, '127.0.0.1', r));
  server = spawn(process.execPath, ['--no-warnings', 'src/index.js'], {
    cwd: path.join(root, 'bmhdrives/server'),
    env: { ...process.env, HTTP_PORT: String(port), HTTPS_PORT: '0', DATA_DIR: path.join(tmp, 'data'), SMARTCTL: path.join(root, 'tools/fake-smartctl.mjs'), FAKE_STATE: path.join(tmp, 'fake.json'), FAKE_DRIVES: '/dev/sda', LOG_LEVEL: 'warn', ADMIN_PASSWORD: 'start-secret-pw', SUPERVISOR_TOKEN: '', UPDATES_TICK_MS: '500', OSV_URL: 'http://127.0.0.1:9/', KEV_URL: 'http://127.0.0.1:9/kev.json', RELEASES_URL: 'http://127.0.0.1:9/', HA_URL: `http://127.0.0.1:${ha.address().port}`, HA_TOKEN: 'ha-test-token', LOCAL_UPDATES_HA: 'test', LOCAL_UPDATES_ALLOW: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (b) => { serverLog += b; }); server.stderr.on('data', (b) => { serverLog += b; });
  await until(async () => (await fetch(`${base}/health`).catch(() => null))?.ok);
  admin = (await call('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'start-secret-pw' } })).data.token;
  assert.equal((await call('/api/me/password', { method: 'POST', token: admin, body: { current: 'start-secret-pw', next: PW } })).status, 200);
});
after(() => { server?.kill(); ha?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test('this server on Updates: Home Assistant’s own updates are listed, need both yeses, and install apps before Core', async () => {
  const me = await until(async () => (await call('/api/updates', { token: admin })).data.hosts?.find((h) => h.local));
  // Checked on its own soon after the start; Check Now asks again.
  assert.equal((await call(`/api/hosts/${me.id}/updates/check`, { method: 'POST', token: admin })).status, 200);
  const s = await until(async () => { const h = (await call('/api/updates', { token: admin })).data.hosts.find((x) => x.local); return h.checked_at && h.pending === 2 ? h : null; });
  assert.equal(s.manager, 'homeassistant');
  assert.equal(s.can_update, true, 'a new host starts with Install From BmhDrives on');
  const d = (await call(`/api/hosts/${me.id}/updates`, { token: admin })).data;
  assert.deepEqual(d.pending.map((p) => [p.name, p.from, p.to]), [['AdGuard Home', '5.4.0', '5.5.1'], ['Home Assistant Core', '2026.12.1', '2026.12.3']]);
  assert.equal(d.os.name, 'Home Assistant OS 16.3');

  assert.equal((await call(`/api/hosts/${me.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: true, auto: { enabled: true }, password: PW } })).status, 400, 'no schedule for it');
  assert.equal((await call(`/api/hosts/${me.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: true, password: PW } })).status, 200);
  assert.equal((await call(`/api/hosts/${me.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'security', confirm: me.name, password: PW } })).status, 409, 'no security-only updates in Home Assistant');
  const run = await call(`/api/hosts/${me.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'all', confirm: me.name, password: PW } });
  assert.equal(run.status, 200, JSON.stringify(run.data));
  const r = await until(async () => { const x = (await call(`/api/update-runs/${run.data.run.id}`, { token: admin })).data.run; return x.status === 'done' ? x : null; });
  assert.deepEqual(installed.map((i) => i.entity_id), ['update.adguard_home_update', 'update.home_assistant_core_update'], 'apps first, then Core');
  assert.ok(installed.every((i) => i.backup === true), 'with a backup where Home Assistant offers one');
  assert.match(r.log, /AdGuard Home 5\.4\.0 → 5\.5\.1/);
  assert.equal(r.after_pending, 0);
  assert.equal((await call('/api/updates', { token: admin })).data.hosts.find((x) => x.local).state, 'current');
});

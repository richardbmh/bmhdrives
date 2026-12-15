// Checks from the security review that run on a module alone, without a whole server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const run = (code, env = {}) => {
  const out = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', code], { env: { ...process.env, LOG_LEVEL: 'error', ...env }, encoding: 'utf8' });
  return JSON.parse(out.trim().split('\n').pop());
};
const PIN = `sha256//${'A'.repeat(43)}=`;

test('agent: a pin or new code sent over plain HTTP is refused; HTTPS the install command set up is trusted', () => {
  const state = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-agent-'));
  try {
    const agent = path.join(root, 'bmhdrives/agent/agent.js');
    const out = run(`
      const { checkMove } = await import(${JSON.stringify(agent)});
      const t = (from, next) => { try { return checkMove(from, next); } catch (e) { return { error: e.message }; } };
      const plain = { url: 'http://10.0.0.2:8097', pin: '', trusted: false };
      const pinned = { url: 'https://10.0.0.2:8443', pin: ${JSON.stringify(PIN)}, trusted: true };
      console.log(JSON.stringify({
        plainToPin: t(plain, { url: 'https://10.0.0.2:8443', pin: ${JSON.stringify(PIN)} }),
        plainToCa: t(plain, { url: 'https://10.0.0.2:8443', pin: '' }),
        otherHost: t(plain, { url: 'https://10.0.0.9:8443', pin: '' }),
        downgrade: t(pinned, { url: 'http://10.0.0.2:8097', pin: '' }),
        newPin: t(pinned, { url: 'https://10.0.0.2:9443', pin: ${JSON.stringify(PIN)} }),
      }));`, { BMHDRIVES_IMPORT_ONLY: '1', BMHDRIVES_URL: 'http://10.0.0.2:8097', BMHDRIVES_ENROLL: 'bde_test', BMHDRIVES_STATE: state });
    assert.match(out.plainToPin.error, /plain HTTP can’t be trusted/);
    assert.equal(out.plainToCa.trusted, true, 'an HTTPS address the system trusts is checked on every connection');
    assert.match(out.otherHost.error, /same machine/);
    assert.match(out.downgrade.error, /back to plain HTTP/);
    assert.equal(out.newPin.trusted, true, 'a new pin over the pinned connection is fine');
    // A move kept by an older agent while its address was plain HTTP isn't trusted for new code.
    fs.writeFileSync(path.join(state, 'connection.json'), JSON.stringify({ from: 'http://10.0.0.2:8097', url: 'https://10.0.0.2:8443', pin: PIN }));
    const kept = run(`
      const { checkMove } = await import(${JSON.stringify(agent)});
      try { checkMove({ url: 'https://10.0.0.2:8443', pin: ${JSON.stringify(PIN)}, trusted: false }, { url: 'https://10.0.0.2:8443', pin: ${JSON.stringify(PIN)} }); console.log('"taken"'); } catch (e) { console.log(JSON.stringify(e.message)); }`,
    { BMHDRIVES_IMPORT_ONLY: '1', BMHDRIVES_URL: 'http://10.0.0.2:8097', BMHDRIVES_ENROLL: 'bde_test', BMHDRIVES_STATE: state });
    assert.match(kept, /plain HTTP can’t be trusted/);
    const src = fs.readFileSync(agent, 'utf8');
    assert.match(src, /saved\.trusted === 'boolean' \? saved\.trusted : cfg\.url\.startsWith\('https:'\)/, 'old moves from plain HTTP load as untrusted');
    assert.match(src, /!via\.trusted/, 'code only over a trusted connection');
  } finally { fs.rmSync(state, { recursive: true, force: true }); }
});

const withDb = (body, env = {}) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-unit-'));
  try {
    const src = path.join(root, 'bmhdrives/server/src');
    return run(`
      const { openDb } = await import(${JSON.stringify(path.join(src, 'db.js'))});
      await openDb();
      const a = await import(${JSON.stringify(path.join(src, 'auth.js'))});
      ${body}`, { DATA_DIR: dir, SUPERVISOR_TOKEN: '', ADMIN_PASSWORD: '', ...env });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};

test('sign-in: guesses at one account from many addresses are slowed too', () => {
  const out = withDb(`
    await a.createUser({ username: 'target', role: 'admin', password: 'right-password-1' });
    const codes = [];
    for (let i = 0; i < 31; i++) {
      const req = { socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': '10.1.' + Math.floor(i / 4) + '.' + i } };
      try { await a.login('target', 'wrong-' + i, req); codes.push(200); } catch (e) { codes.push(e.status); }
    }
    console.log(JSON.stringify(codes));`, { TRUST_PROXY: '1' });
  assert.ok(out.slice(0, 30).every((c) => c === 401), out.join(','));
  assert.equal(out[30], 429, 'the 31st guess is refused, though it comes from a new address');
});

test('sign-in: the account pause doesn’t lock the owner out at an address they used before', () => {
  const out = withDb(`
    await a.createUser({ username: 'target', role: 'admin', password: 'right-password-1' });
    const req = (ip) => ({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': ip } });
    const tryAs = async (pw, ip) => { try { await a.login('target', pw, req(ip)); return 200; } catch (e) { return e.status; } };
    const codes = [];
    codes.push(await tryAs('right-password-1', '10.9.9.9')); // the owner, before the guessing
    const { db } = await import(${JSON.stringify(path.join(root, 'bmhdrives/server/src/db.js'))});
    const u = await db.get("SELECT * FROM users WHERE username = 'target'");
    await a.startSession(u, req('10.8.8.8')); // a session from another address (as after a restart)
    for (let i = 0; i < 30; i++) await tryAs('wrong-' + i, '10.2.' + Math.floor(i / 4) + '.' + i);
    codes.push(await tryAs('right-password-1', '10.7.7.7')); // right password, new address: still paused
    codes.push(await tryAs('wrong-again', '10.9.9.9'));      // wrong password, known address: paused
    codes.push(await tryAs('right-password-1', '10.9.9.9')); // the owner gets in
    codes.push(await tryAs('right-password-1', '10.8.8.8')); // and from an address with a session
    console.log(JSON.stringify(codes));`, { TRUST_PROXY: '1' });
  assert.deepEqual(out, [200, 429, 429, 200, 200]);
});

test('Home Assistant panel: only a Home Assistant administrator becomes the first administrator', () => {
  const out = withDb(`
    a.setHaAdminCheck(async (id) => id === 'ha-owner');
    const req = (id, name) => ({ socket: { remoteAddress: '172.30.32.2' }, headers: { 'x-remote-user-id': id, 'x-remote-user-name': name } });
    const roles = [];
    for (const [id, name] of [['ha-kid', 'kid'], ['ha-owner', 'owner'], ['ha-guest', 'guest']]) roles.push((await a.ingressLogin(req(id, name))).user.role);
    console.log(JSON.stringify(roles));`, { SUPERVISOR_TOKEN: 'test' });
  assert.deepEqual(out, ['viewer', 'admin', 'viewer'], 'the first one in is not enough; the owner is; later users are viewers');
});

test('Home Assistant panel: only a Home Assistant administrator may use the first-run setup form', () => {
  const out = withDb(`
    a.setHaAdminCheck(async (id) => id === 'ha-owner');
    const req = (ip, id) => ({ socket: { remoteAddress: ip }, headers: id ? { 'x-remote-user-id': id } : {} });
    console.log(JSON.stringify([
      await a.haCanSetUp(req('172.30.32.2', 'ha-kid')),   // any Home Assistant user: no
      await a.haCanSetUp(req('172.30.32.2', null)),       // no Home Assistant user named: no
      await a.haCanSetUp(req('192.168.1.20', 'ha-owner')), // not through the panel: no
      await a.haCanSetUp(req('172.30.32.2', 'ha-owner')),  // a Home Assistant administrator: yes
    ]));`, { SUPERVISOR_TOKEN: 'test' });
  assert.deepEqual(out, [false, false, false, true]);
  const api = fs.readFileSync(path.join(root, 'bmhdrives/server/src/api.js'), 'utf8');
  assert.match(api, /router\.post\('\/api\/auth\/setup'[\s\S]*?haCanSetUp\(req\)[\s\S]*?createUser/, 'the setup route asks before it creates the administrator');
});

test('installers: an agent name with a space survives the settings file and an update', () => {
  for (const [file, prefix] of [['install.sh', 'BMHDRIVES_NAME='], ['install-macos.sh', 'export BMHDRIVES_NAME=']]) {
    const src = fs.readFileSync(path.join(root, 'bmhdrives/agent', file), 'utf8');
    const write = src.split('\n').find((l) => l.includes(`printf "${prefix}'%s'`));
    assert.ok(write, `${file} writes the name quoted`);
    const readBack = src.split('\n').find((l) => l.includes('NAME=$(') && l.includes(`s/^${prefix}//p`));
    assert.ok(readBack, `${file} reads the name back`);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-env-'));
    const envFile = path.join(dir, 'agent.env');
    try {
      const script = [
        'NAME="Media Server"', `{ ${write.trim().replace(/ #.*$/, '')}; } > "$1"`,
        'set -a; . "$1"; set +a; printf "%s|" "$BMHDRIVES_NAME"',
        file === 'install.sh' ? 'ENV_FILE="$1"' : 'old=$(cat "$1")', 'NAME=', readBack.trim(), 'printf "%s" "$NAME"',
      ].join('\n');
      const got = execFileSync('sh', ['-c', script, 'sh', envFile], { encoding: 'utf8' });
      assert.equal(got, 'Media Server|Media Server', file);
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

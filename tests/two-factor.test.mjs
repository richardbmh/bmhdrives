// Two-factor sign-in's parts on their own: the codes (RFC 6238), recovery codes, and the QR code.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const T = await import(path.join(root, 'bmhdrives/server/src/totp.js'));
const { qr } = await import(path.join(root, 'bmhdrives/web/src/qr.js'));

test('two-factor: the codes match RFC 6238 (SHA-1), with one step of leeway and no second use', () => {
  const secret = T.base32(Buffer.from('12345678901234567890'));
  assert.equal(secret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.equal(T.unbase32(secret).toString(), '12345678901234567890');
  for (const [t, code] of [[59, '287082'], [1111111109, '081804'], [1111111111, '050471'], [1234567890, '005924'], [2000000000, '279037']]) {
    assert.equal(T.codeAt(secret, Math.floor(t / 30)), code, `at ${t}`);
  }
  const now = 1234567890 * 1000; const step = Math.floor(now / T.STEP_MS);
  assert.equal(T.matchStep(secret, '005924', { now }), step);
  assert.equal(T.matchStep(secret, '005 924', { now }), step, 'spaces are fine');
  assert.equal(T.matchStep(secret, T.codeAt(secret, step - 1), { now }), step - 1, 'a step late');
  assert.equal(T.matchStep(secret, T.codeAt(secret, step + 1), { now }), step + 1, 'a step early');
  assert.equal(T.matchStep(secret, T.codeAt(secret, step - 2), { now }), null, 'too old');
  assert.equal(T.matchStep(secret, '005924', { now, after: step }), null, 'already used');
  for (const bad of ['', '12345', '1234567', 'abcdef', null]) assert.equal(T.matchStep(secret, bad, { now }), null, String(bad));
  assert.match(T.newSecret(), /^[A-Z2-7]{32}$/);
});

test('two-factor: recovery codes are ten, easy to read, and match however they are typed', () => {
  const codes = T.newRecoveryCodes();
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const c of codes) assert.match(c, /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/);
  assert.equal(T.hashRecovery('ab2c-dE3f-GH4J'), T.hashRecovery('AB2CDE3FGH4J'));
  assert.notEqual(T.hashRecovery(codes[0]), T.hashRecovery(codes[1]));
  assert.equal(T.otpauthUri('ABC', 'pat lee'), 'otpauth://totp/BmhDrives:pat%20lee?secret=ABC&issuer=BmhDrives');
});

test('two-factor: the QR code grows with the address, and has its three corner squares', () => {
  const size = (t) => qr(t).length;
  assert.equal(size('A'), 21);
  const uri = T.otpauthUri(T.newSecret(), 'admin');
  assert.equal(size(uri), 41, 'a usual setup address fits version 6');
  assert.equal(size(T.otpauthUri(T.newSecret(), 'u'.repeat(64))), 49);
  assert.throws(() => qr('x'.repeat(300)));
  const m = qr(uri); const n = m.length;
  const square = (r, c) => [0, 6].every((i) => [0, 1, 2, 3, 4, 5, 6].every((j) => m[r + i][c + j] && m[r + j][c + i])) && m[r + 3][c + 3] && !m[r + 1][c + 1];
  assert.ok(square(0, 0) && square(0, n - 7) && square(n - 7, 0));
  assert.equal(m[n - 8][8], true, 'the dark module');
});

test('two-factor: RESET_TWO_FACTOR turns it off at start for that user only, and ends their sessions', async () => {
  const { execFileSync } = await import('node:child_process');
  const fs = await import('node:fs');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-reset-'));
  const src = path.join(root, 'bmhdrives/server/src');
  const script = `
    const D = await import(${JSON.stringify(path.join(src, 'db.js'))});
    const a = await import(${JSON.stringify(path.join(src, 'auth.js'))});
    await D.openDb(); const db = D.db;
    for (const name of ['lost-phone', 'keeps-it']) {
      const u = await a.createUser({ username: name, password: 'a-long-password', role: 'admin' });
      await db.run('UPDATE users SET totp_secret = ?, totp_on_at = ?, totp_recovery = ? WHERE id = ?', ['JBSWY3DPEHPK3PXP', 1, '[]', u.id]);
      await db.run('INSERT INTO sessions(token_hash, user_id, created_at, expires_at) VALUES(?,?,?,?)', ['h-' + name, u.id, 1, Date.now() + 1e9]);
    }
    await a.resetTwoFactorAtStart();
    const rows = await db.all('SELECT username, totp_secret, totp_on_at FROM users ORDER BY username');
    const sessions = await db.all('SELECT token_hash FROM sessions ORDER BY token_hash');
    console.log(JSON.stringify({ rows: rows.map((r) => [r.username, a.hasTwoFactor(r)]), sessions: sessions.map((s) => s.token_hash) }));
    await db.close();`;
  try {
    const out = execFileSync(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { env: { ...process.env, DATA_DIR: dir, RESET_TWO_FACTOR: 'Lost-Phone', LOG_LEVEL: 'error', SUPERVISOR_TOKEN: '' }, encoding: 'utf8' });
    const r = JSON.parse(out.trim().split('\n').pop());
    assert.deepEqual(r.rows, [['keeps-it', true], ['lost-phone', false]]);
    assert.deepEqual(r.sessions, ['h-keeps-it']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

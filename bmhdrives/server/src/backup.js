// Backups: one file with the whole database and this server's own HTTPS key (so agents keep
// trusting it after a restore), optionally encrypted with a password. Daily copies are kept in
// DATA_DIR/backups. A restore checks the file, saves the current data first, then swaps it in.
//
// File: "BMHDBAK1" · uint32 header length · header JSON · payload.
// Payload: gzip(uint32 n · {tls} JSON of n bytes · SQLite file); with a password, AES-256-GCM
// over that (key from scrypt), the 16-byte tag at the end.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { config } from './config.js';
import { db, prefs, replaceDb, settings } from './db.js';
import { MIGRATIONS } from './schema.js';
import { tlsState } from './tls.js';
import { HttpError } from './http.js';
import { logger } from './log.js';

const log = logger('backup');
const MAGIC = Buffer.from('BMHDBAK1');
const KDF = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const NAME_RE = /^bmhdrives-\d{4}-\d{2}-\d{2}-\d{6}-(daily|manual|before-restore)\.bmhbak$/;
export const backupDir = () => path.join(config.dataDir, 'backups');
const tlsDir = () => path.join(config.dataDir, 'tls');

const stamp = (t = new Date()) => {
  const p = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())}-${p(t.getHours())}${p(t.getMinutes())}${p(t.getSeconds())}`;
};
const tmpFile = (tag) => path.join(config.dataDir, `.${tag}-${crypto.randomBytes(6).toString('hex')}.db`);

// A consistent copy of the live database, without stopping it.
// Without a password, no credential leaves the server: saved tokens are dropped from the copy (the
// integration key and setup token are made again after a restore; the Home Assistant token is entered again),
// and so are password hashes, two-factor secrets and recovery codes, sessions and the secrets of notification channels (mail password, Telegram
// bot token, Discord webhook, ntfy and Gotify tokens, an ntfy topic (anyone who knows it on a public server can
// read it), and a webhook's address and secret, since the address can hold a token),
// which are entered again after a restore.
async function snapshot({ secrets }) {
  const tmp = tmpFile('snapshot');
  try {
    await db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    if (!secrets) {
      const { DatabaseSync } = await import('node:sqlite');
      const c = new DatabaseSync(tmp);
      try {
        // secure_delete zeroes what's removed, and VACUUM rebuilds the file, so no old copy stays in free pages.
        c.exec(`PRAGMA secure_delete = ON;
          DELETE FROM settings WHERE key IN ('ha_integration_key', 'enroll', 'backup_password');
          UPDATE settings SET value = json_set(value, '$.token', '') WHERE key = 'ha' AND json_valid(value);
          UPDATE users SET pw_hash = NULL, pw_salt = NULL, totp_secret = NULL, totp_pending = NULL, totp_on_at = NULL, totp_last_step = NULL, totp_recovery = NULL;
          DELETE FROM sessions;
          UPDATE channels SET config = json_remove(config, '$.password', '$.bot_token', '$.webhook_url', '$.secret', '$.token') WHERE json_valid(config);
          UPDATE channels SET config = json_remove(config, '$.url') WHERE kind = 'webhook' AND json_valid(config);
          UPDATE channels SET config = json_remove(config, '$.topic') WHERE kind = 'ntfy' AND json_valid(config);
          VACUUM;`);
      } finally { c.close(); }
    }
    return fs.readFileSync(tmp);
  } finally { fs.rmSync(tmp, { force: true }); }
}

function ownTls() {
  if (tlsState.own) return null; // the owner's certificate files are theirs to back up
  try { return { cert: fs.readFileSync(path.join(tlsDir(), 'cert.pem'), 'utf8'), key: fs.readFileSync(path.join(tlsDir(), 'key.pem'), 'utf8') }; } catch { return null; }
}

async function counts() {
  const n = async (t) => (await db.get(`SELECT COUNT(*) AS n FROM ${t}`)).n;
  return { hosts: await n('hosts'), drives: await n('drives'), users: await n('users') };
}

// full: keep the HTTPS key and saved tokens without a password. Only for the safety copy made before a
// restore, which never leaves this server and sits beside a database that holds the same secrets.
export async function makeBackup({ password = '', reason = 'manual', full = false } = {}) {
  const secrets = Boolean(password) || full;
  const tls = secrets ? ownTls() : null; // the HTTPS private key only in a password-protected (or safety) backup
  const inner = Buffer.from(JSON.stringify({ tls }));
  const n = Buffer.alloc(4); n.writeUInt32BE(inner.length);
  let payload = zlib.gzipSync(Buffer.concat([n, inner, await snapshot({ secrets })]));
  const head = { format: 1, app_version: config.version, created_at: Date.now(), reason, encrypted: Boolean(password), secrets, counts: await counts() };
  if (password) {
    const salt = crypto.randomBytes(16); const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(String(password), salt, 32, KDF);
    const c = crypto.createCipheriv('aes-256-gcm', key, iv); c.setAAD(MAGIC);
    payload = Buffer.concat([c.update(payload), c.final(), c.getAuthTag()]);
    head.kdf = { salt: salt.toString('base64'), iv: iv.toString('base64') };
  }
  const h = Buffer.from(JSON.stringify(head));
  const hl = Buffer.alloc(4); hl.writeUInt32BE(h.length);
  return { head, file: Buffer.concat([MAGIC, hl, h, payload]), name: `bmhdrives-${stamp(new Date(head.created_at))}-${reason}.bmhbak` };
}

function readHead(buf) {
  if (buf.length < 12 || !buf.subarray(0, 8).equals(MAGIC)) throw new HttpError(400, 'This isn’t a BmhDrives backup file. Choose a .bmhbak file.');
  const hl = buf.readUInt32BE(8);
  if (hl > 64 * 1024 || 12 + hl > buf.length) throw new HttpError(400, 'This backup file is damaged.');
  let head;
  try { head = JSON.parse(buf.subarray(12, 12 + hl).toString('utf8')); } catch { throw new HttpError(400, 'This backup file is damaged.'); }
  if (head.format !== 1) throw new HttpError(400, 'This backup is from a newer BmhDrives. Update BmhDrives, then restore it.');
  return { head, payload: buf.subarray(12 + hl) };
}

function open(buf, password) {
  const { head, payload } = readHead(buf);
  let gz = payload;
  if (head.encrypted) {
    if (!password) throw new HttpError(400, 'This backup has a password. Enter it to restore.');
    try {
      const key = crypto.scryptSync(String(password), Buffer.from(head.kdf.salt, 'base64'), 32, KDF);
      const d = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(head.kdf.iv, 'base64')); d.setAAD(MAGIC);
      d.setAuthTag(payload.subarray(payload.length - 16));
      gz = Buffer.concat([d.update(payload.subarray(0, payload.length - 16)), d.final()]);
    } catch { throw new HttpError(400, 'Wrong password, or the backup file is damaged.'); }
  }
  let all;
  try { all = zlib.gunzipSync(gz, { maxOutputLength: 4 * 1024 ** 3 }); } catch { throw new HttpError(400, 'This backup file is damaged.'); }
  const n = all.readUInt32BE(0);
  let inner;
  try { inner = JSON.parse(all.subarray(4, 4 + n).toString('utf8')); } catch { throw new HttpError(400, 'This backup file is damaged.'); }
  return { head, tls: inner.tls, sqlite: all.subarray(4 + n) };
}

// Write the database to a temporary file and prove it's a whole BmhDrives database this version can run.
async function stage(sqlite) {
  const tmp = tmpFile('restore');
  fs.writeFileSync(tmp, sqlite, { mode: 0o600 });
  const { DatabaseSync } = await import('node:sqlite');
  let d;
  try {
    d = new DatabaseSync(tmp);
    if (d.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new HttpError(400, 'The database in this backup is damaged.');
    const tables = new Set(d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    for (const t of ['users', 'hosts', 'drives', 'settings', 'schema_migrations']) if (!tables.has(t)) throw new HttpError(400, 'This file isn’t a BmhDrives database.');
    const known = new Set(MIGRATIONS.map(([id]) => id));
    if (d.prepare('SELECT id FROM schema_migrations').all().some((r) => !known.has(r.id))) throw new HttpError(400, 'This backup is from a newer BmhDrives. Update BmhDrives, then restore it.');
    if (!d.prepare('SELECT COUNT(*) AS n FROM users').get().n) throw new HttpError(400, 'This backup has no user accounts, so nobody could sign in after restoring it.');
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e instanceof HttpError ? e : new HttpError(400, 'This file isn’t a BmhDrives database.');
  } finally { try { d?.close(); } catch { /* already closed */ } }
  return tmp;
}

let busy = false;

// An uploaded backup to restore, written to a file as it arrives rather than kept in memory twice (the
// parts and then the whole), and one at a time: a second upload, or one during a restore, is refused
// before it's read. Returns the file's bytes; the file is removed.
let uploading = false;
export async function readUpload(req, limit = 1024 ** 3) {
  if (busy || uploading) throw new HttpError(409, 'A backup or restore is already running. Try again in a minute.');
  uploading = true;
  const file = tmpFile('upload');
  try {
    await new Promise((resolve, reject) => {
      const out = fs.createWriteStream(file, { mode: 0o600 });
      let size = 0; let failed = false;
      const fail = (e) => { if (failed) return; failed = true; out.destroy(); reject(e); };
      req.on('data', (c) => {
        size += c.length;
        if (size > limit) { fail(new HttpError(413, 'This file is too large to upload.')); req.destroy(); return; }
        if (!out.write(c)) { req.pause(); out.once('drain', () => req.resume()); }
      });
      req.on('end', () => { if (!failed) out.end(); });
      req.on('error', fail);
      req.on('close', () => { if (!req.complete) fail(new HttpError(400, 'The upload didn’t finish. Try again.')); });
      out.on('error', fail);
      out.on('finish', () => { if (!failed) resolve(); });
    });
    return fs.readFileSync(file);
  } finally {
    uploading = false;
    fs.rmSync(file, { force: true });
  }
}
// A backup without a password has no password hashes or two-factor secrets. Accounts with the same username
// on this server keep their current password and two-factor sign-in, and the administrator restoring it keeps theirs (and their admin role), so
// someone can always sign in afterwards.
async function keepPasswords(tmp, restorer) {
  const live = await db.all('SELECT * FROM users WHERE pw_hash IS NOT NULL');
  const { DatabaseSync } = await import('node:sqlite');
  const d = new DatabaseSync(tmp);
  try {
    const set = d.prepare('UPDATE users SET pw_hash = ?, pw_salt = ? WHERE username = ? AND pw_hash IS NULL');
    for (const u of live) set.run(u.pw_hash, u.pw_salt, u.username);
    // A backup from before two-factor sign-in has no place for it yet; it gets one when it's opened.
    if (d.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'totp_secret')) {
      const two = d.prepare('UPDATE users SET totp_secret = ?, totp_on_at = ?, totp_last_step = ?, totp_recovery = ? WHERE username = ? AND totp_secret IS NULL');
      for (const u of live) if (u.totp_secret && u.totp_on_at) two.run(u.totp_secret, u.totp_on_at, u.totp_last_step ?? null, u.totp_recovery ?? null, u.username);
    }
    const me = restorer?.id && !restorer.isKey ? await db.get('SELECT * FROM users WHERE id = ?', [restorer.id]) : null;
    if (me) {
      const there = d.prepare('SELECT id FROM users WHERE username = ?').get(me.username);
      if (there) d.prepare("UPDATE users SET role = 'admin', disabled = 0, pw_hash = COALESCE(?, pw_hash), pw_salt = COALESCE(?, pw_salt) WHERE id = ?").run(me.pw_hash, me.pw_salt, there.id);
      else {
        const taken = (sql, v) => v != null && d.prepare(sql).get(v);
        const id = taken('SELECT id FROM users WHERE id = ?', me.id) ? `u_${crypto.randomBytes(8).toString('hex')}` : me.id;
        const ha = taken('SELECT id FROM users WHERE ha_user_id = ?', me.ha_user_id) ? null : me.ha_user_id;
        d.prepare("INSERT INTO users(id, username, name, email, role, pw_salt, pw_hash, ha_user_id, must_change, disabled, created_at) VALUES(?,?,?,?, 'admin', ?,?,?,0,0,?)")
          .run(id, me.username, me.name, me.email, me.pw_salt, me.pw_hash, ha, me.created_at);
      }
    }
  } finally { d.close(); }
}

export async function restoreBackup(buf, password, restorer = null) {
  if (busy) throw new HttpError(409, 'A backup or restore is already running. Try again in a minute.');
  busy = true;
  try {
    const { head, tls, sqlite } = open(buf, password);
    const tmp = await stage(sqlite);
    if (head.secrets === false) {
      try { await keepPasswords(tmp, restorer); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    }
    try {
      await save(await makeBackup({ reason: 'before-restore', full: true })); // the way back, complete
    } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    await replaceDb(tmp);
    // Updates that were waiting when the backup was made don't start now, perhaps weeks later.
    await db.run("DELETE FROM commands WHERE action IN ('os_update', 'surface_scan') AND status = 'pending'");
    // A burn-in that was running when the backup was made isn't now: no surface scan starts from an old backup.
    await db.run("UPDATE burnins SET status = 'stopped', message = 'Stopped: BmhDrives was restored from a backup made while it ran.', finished_at = ? WHERE status = 'running'", [Date.now()]);
    await db.run("UPDATE update_runs SET status = 'cancelled', message = 'Cancelled: BmhDrives was restored from a backup made before it started.', finished_at = ? WHERE status IN ('waiting', 'queued')", [Date.now()]);
    let keyRestored = false;
    if (tls?.cert && tls?.key && !tlsState.own) {
      fs.mkdirSync(tlsDir(), { recursive: true, mode: 0o700 });
      fs.writeFileSync(path.join(tlsDir(), 'key.pem'), tls.key, { mode: 0o600 });
      fs.writeFileSync(path.join(tlsDir(), 'cert.pem'), tls.cert);
      keyRestored = Boolean(tlsState.reload?.());
    }
    log.info(`restored a backup from ${new Date(head.created_at).toISOString()} (BmhDrives ${head.app_version})`);
    return { head, keyRestored };
  } finally { busy = false; }
}

export function save({ file, name }) {
  fs.mkdirSync(backupDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(backupDir(), name), file, { mode: 0o600 });
  return name;
}

export function listBackups() {
  let names = [];
  try { names = fs.readdirSync(backupDir()).filter((n) => NAME_RE.test(n)); } catch { return []; }
  return names.map((name) => {
    const full = path.join(backupDir(), name);
    const st = fs.statSync(full);
    let head = {};
    try { const fd = fs.openSync(full, 'r'); const b = Buffer.alloc(Math.min(st.size, 70000)); fs.readSync(fd, b, 0, b.length, 0); fs.closeSync(fd); head = readHead(b).head; } catch { /* listed without details */ }
    return { name, size: st.size, created_at: head.created_at || st.mtimeMs, reason: NAME_RE.exec(name)[1], encrypted: Boolean(head.encrypted), secrets: head.secrets !== false, app_version: head.app_version || null, counts: head.counts || null };
  }).sort((a, b) => b.created_at - a.created_at);
}

export function backupPath(name) {
  if (!NAME_RE.test(String(name))) throw new HttpError(404, 'That backup doesn’t exist.');
  const full = path.join(backupDir(), name);
  if (!fs.existsSync(full)) throw new HttpError(404, 'That backup doesn’t exist.');
  return full;
}

// Once a night, at the same time: the first check after 1 AM on this server's clock (or at start, when
// the last one is older than that). Keeps the newest backupKeep daily copies; 0 turns them off.
export const BACKUP_HOUR = 1;
let failedAt = 0;
export function lastSlot(now = Date.now()) {
  const at = new Date(now); at.setHours(BACKUP_HOUR, 0, 0, 0);
  if (at.getTime() > now) at.setDate(at.getDate() - 1);
  return at.getTime();
}
export async function dailyBackup() {
  const keep = (await prefs()).backupKeep;
  if (!keep) return null;
  const daily = listBackups().filter((b) => b.reason === 'daily');
  if (daily[0] && daily[0].created_at >= lastSlot()) return null;
  if (busy || Date.now() - failedAt < 3600000) return null; // after a failure, try again in an hour
  busy = true;
  try {
    const name = save(await makeBackup({ reason: 'daily', password: (await settings.get('backup_password', '')) || '' }));
    for (const old of listBackups().filter((b) => b.reason === 'daily').slice(keep)) fs.rmSync(path.join(backupDir(), old.name), { force: true });
    // Safety copies from restores: keep the newest three.
    for (const old of listBackups().filter((b) => b.reason === 'before-restore').slice(3)) fs.rmSync(path.join(backupDir(), old.name), { force: true });
    log.info(`daily backup ${name}`);
    return name;
  } catch (e) { failedAt = Date.now(); throw e; } finally { busy = false; }
}

export async function manualBackup(password) {
  if (busy) throw new HttpError(409, 'A backup or restore is already running. Try again in a minute.');
  busy = true;
  try { return await makeBackup({ password, reason: 'manual' }); } finally { busy = false; }
}

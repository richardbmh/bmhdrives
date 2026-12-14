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
// integration key and setup token are made again after a restore; the Home Assistant token is entered again).
async function snapshot({ secrets }) {
  const tmp = tmpFile('snapshot');
  try {
    await db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
    if (!secrets) {
      const { DatabaseSync } = await import('node:sqlite');
      const c = new DatabaseSync(tmp);
      try {
        // secure_delete zeroes what's removed, and VACUUM rebuilds the file, so no old copy stays in free pages.
        c.exec("PRAGMA secure_delete = ON; DELETE FROM settings WHERE key IN ('ha_integration_key', 'enroll', 'backup_password'); UPDATE settings SET value = json_set(value, '$.token', '') WHERE key = 'ha' AND json_valid(value); VACUUM;");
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
export async function restoreBackup(buf, password) {
  if (busy) throw new HttpError(409, 'A backup or restore is already running. Try again in a minute.');
  busy = true;
  try {
    const { head, tls, sqlite } = open(buf, password);
    const tmp = await stage(sqlite);
    try {
      await save(await makeBackup({ reason: 'before-restore', full: true })); // the way back, complete
    } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
    await replaceDb(tmp);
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

// Once a day. Keeps the newest backupKeep daily copies; 0 turns daily backups off.
export async function dailyBackup() {
  const keep = (await prefs()).backupKeep;
  if (!keep) return null;
  const daily = listBackups().filter((b) => b.reason === 'daily');
  if (daily[0] && Date.now() - daily[0].created_at < 20 * 3600000) return null;
  if (busy) return null;
  busy = true;
  try {
    const name = save(await makeBackup({ reason: 'daily', password: (await settings.get('backup_password', '')) || '' }));
    for (const old of listBackups().filter((b) => b.reason === 'daily').slice(keep)) fs.rmSync(path.join(backupDir(), old.name), { force: true });
    // Safety copies from restores: keep the newest three.
    for (const old of listBackups().filter((b) => b.reason === 'before-restore').slice(3)) fs.rmSync(path.join(backupDir(), old.name), { force: true });
    log.info(`daily backup ${name}`);
    return name;
  } finally { busy = false; }
}

export async function manualBackup(password) {
  if (busy) throw new HttpError(409, 'A backup or restore is already running. Try again in a minute.');
  busy = true;
  try { return await makeBackup({ password, reason: 'manual' }); } finally { busy = false; }
}

// SQLite through Node's built-in driver: no setup, one file in the data folder.
// One connection; a transaction holds every other query until it finishes.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';
import { SCHEMA, MIGRATIONS } from './schema.js';
import { logger } from './log.js';

const log = logger('db');
export let db = null;
let DatabaseSync = null;

export async function openDb(file = path.join(config.dataDir, 'bmhdrives.db')) {
  // Loaded once; afterwards a reopen replaces db without yielding, so no query sees it closed.
  if (!DatabaseSync) ({ DatabaseSync } = await import('node:sqlite'));
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  const norm = (p) => p.map((v) => (v === undefined ? null : typeof v === 'boolean' ? Number(v) : v));
  const q = {
    async all(sql, p = []) { return raw.prepare(sql).all(...norm(p)); },
    async get(sql, p = []) { return raw.prepare(sql).get(...norm(p)) || null; },
    async run(sql, p = []) { const r = raw.prepare(sql).run(...norm(p)); return { changes: Number(r.changes) }; },
    async exec(sql) { raw.exec(sql); },
  };
  let open = null;
  const idle = async () => { while (open) await open; };
  db = {
    file,
    async all(sql, p) { if (open) await idle(); return q.all(sql, p); },
    async get(sql, p) { if (open) await idle(); return q.get(sql, p); },
    async run(sql, p) { if (open) await idle(); return q.run(sql, p); },
    async exec(sql) { if (open) await idle(); return q.exec(sql); },
    async tx(fn) {
      await idle();
      let done; open = new Promise((r) => { done = r; });
      try {
        raw.exec('BEGIN');
        try { const out = await fn(q); raw.exec('COMMIT'); return out; } catch (e) { raw.exec('ROLLBACK'); throw e; }
      } finally { open = null; done(); }
    },
    async close() { raw.close(); },
    // Close, run fn (sync), and start openDb before anything else can query the closed handle.
    async swap(fn) { await idle(); raw.close(); fn(); return openDb(file); },
  };
  await db.tx(async (t) => {
    for (const s of SCHEMA) await t.exec(s);
    await t.exec('CREATE TABLE IF NOT EXISTS schema_migrations (id TEXT PRIMARY KEY, applied_at INTEGER)');
    const done = new Set((await t.all('SELECT id FROM schema_migrations')).map((r) => r.id));
    for (const [id, stmts] of MIGRATIONS) {
      if (done.has(id)) continue;
      for (const s of stmts) await t.exec(s);
      await t.run('INSERT INTO schema_migrations(id, applied_at) VALUES(?, ?)', [id, Date.now()]);
      log.info(`migration ${id} applied`);
    }
  });
  log.info(`database ${file}`);
  return db;
}

export const newId = (prefix = '') => prefix + crypto.randomBytes(9).toString('base64url');
export const sha256 = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
export const parseJson = (s, fallback = null) => { if (s == null) return fallback; try { return JSON.parse(s); } catch { return fallback; } };

// Swap the live database for a checked copy (a restore). Waits for any transaction, then closes,
// replaces and reopens without yielding in between; migrations bring an older backup up to date.
export async function replaceDb(fromFile) {
  const file = db.file;
  await db.swap(() => {
    for (const x of ['-wal', '-shm']) fs.rmSync(file + x, { force: true });
    fs.renameSync(fromFile, file);
    cache.clear();
  });
}

// ---- settings (key/value JSON) ----------------------------------------------------------------
const cache = new Map();
export const settings = {
  async get(key, fallback = null) {
    if (cache.has(key)) return cache.get(key) ?? fallback;
    const row = await db.get('SELECT value FROM settings WHERE key = ?', [key]);
    const v = parseJson(row?.value, null);
    cache.set(key, v);
    return v ?? fallback;
  },
  async set(key, value) {
    await db.run('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', [key, JSON.stringify(value)]);
    cache.set(key, value);
  },
};

export const DEFAULT_PREFS = {
  tempUnit: 'C',
  tempLimitHdd: 55,
  tempLimitSsd: 70,
  maxAgeYears: 0,
  nvmeWearPct: 90,
  intervalMin: 60,        // how often hosts report (agents follow the server's value)
  standby: true,          // leave sleeping drives asleep (read them when awake, and every wakeHours)
  scanHours: 6,           // with standby: look for new or removed drives this often (listing can wake drives)
  wakeHours: 0,           // with standby: read a drive that slept through every reading this often (0: never, only while spinning)
  agentsHttpsOnly: false, // refuse agents (and agent downloads) over plain HTTP
  webHttpsOnly: true,     // browsers on plain HTTP from another machine move to HTTPS (sign-in and sessions never in the clear)
  readingsDays: 730,      // attribute history kept
  tempsDays: 365,         // temperature history kept
  auditDays: 0,           // 0 keeps everything
  offlineAfterMin: 0,     // 0 = three missed reports
  warrantyWarnDays: 30,
  backupKeep: 7,          // daily backups kept in DATA_DIR/backups (0: no daily backups)
  osvLookups: true,       // look up the vulnerabilities of installed packages on osv.dev (package names and versions only)
  kevLookups: true,       // mark vulnerabilities on CISA's known exploited list (fetched once a day)
  updatesCheckHours: 6,   // agents check for OS updates this often
  updatesCheckTimes: [],  // or at these times of day, on every host (server time, "HH:MM"); empty: every updatesCheckHours
  updatesHold: 'exploited', // hold an install when the new versions bring a vulnerability: off, exploited, critical or high (and up)
  updatesHoldAll: false,  // hold for any such vulnerability in the new versions, not only ones the host doesn't have now
  updatesStaleDays: 2,    // a check older than this shows as out of date
  securityWarnDays: 7,    // remind when security updates have waited this long (0: never)
  releaseCheck: true,     // ask GitHub twice a day whether a newer BmhDrives is out (read-only)
  quietTimes: [],         // when no host installs or restarts on its own: [{ days: [0-6], from: 'HH:MM', to: 'HH:MM' }] (server time)
  updatesSnapshot: false, // whether installs take a ZFS snapshot of the system disk first; the install dialog can choose each time
  weeklySummary: false,   // one notification a week: drive health, vulnerabilities, updates and the replacement plan
  weeklyDay: 1,           // 0 Sunday to 6 Saturday
  powerPrice: 0,          // electricity price per kWh (0: costs aren't shown)
  powerCurrency: 'USD',   // ISO code the price is in
  wattsHdd: 6,            // estimated draw of a 3.5-inch hard drive spinning (a 2.5-inch one: a third)
  wattsHddAsleep: 0.8,    // and asleep
  wattsSsd: 1.5,          // a SATA SSD
  wattsNvme: 3,           // an NVMe drive
  sleepAlertDays: 0,      // tell when a watched hard drive hasn't spun down in this many days (0: off)
  weeklyTime: '09:00',    // server time
};

export async function prefs() {
  return { ...DEFAULT_PREFS, ...(await settings.get('prefs', {})) };
}

// New hosts start with Install From BmhDrives on. The machine's own side (BMHDRIVES_UPDATES) still decides,
// and installs still ask for the password. Automatic Updates stay off until turned on.
export const NEW_HOST_POLICY = JSON.stringify({ allow: true });

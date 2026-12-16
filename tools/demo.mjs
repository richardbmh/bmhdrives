// A demo BmhDrives with made-up hosts and drives, for screenshots and trying the app.
//   node tools/demo.mjs            start it and keep it running (Ctrl-C stops it and deletes its data)
//   node tools/demo.mjs --seed-only   seed, print the address and session token, and exit
// It runs its own server on HTTP 8197 and HTTPS 8543 with a temporary data folder, reads no real
// drives (LOCAL_DRIVES=off), and builds every agent report from the SMART samples in tests/fixtures.
// Every name, serial number and address in it is invented.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const HTTP = Number(process.env.DEMO_HTTP_PORT || 8197);
const HTTPS = Number(process.env.DEMO_HTTPS_PORT || 8543);
const base = `http://127.0.0.1:${HTTP}`;
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-demo-'));
const DAY = 86400000; const HOUR = 3600000;
const now = Date.now();

const server = spawn(process.execPath, ['--no-warnings', 'src/index.js'], {
  cwd: path.join(root, 'bmhdrives/server'),
  env: { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data, LOCAL_DRIVES: 'off', LOG_LEVEL: 'warn', ADMIN_PASSWORD: '', SUPERVISOR_TOKEN: '', TLS_NAMES: 'bmhdrives.home.lan' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
// The server's log goes on to ours; the setup code in it is read to create the admin, as a person would.
let setupCode = null;
for (const out of [server.stdout, server.stderr]) out.on('data', (b) => {
  (out === server.stdout ? process.stdout : process.stderr).write(b);
  setupCode ||= /setup code: (\d{8})/.exec(String(b))?.[1] || null;
});
const stop = () => { server.kill(); fs.rmSync(data, { recursive: true, force: true }); };
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stop(); process.exit(0); });
// A failed setup mustn't leave the server running on the demo's ports.
process.on('uncaughtException', (e) => { console.error(e); stop(); process.exit(1); });
process.on('unhandledRejection', (e) => { console.error(e); stop(); process.exit(1); });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
for (let i = 0; ; i++) { try { if ((await fetch(`${base}/health`)).ok) break; } catch { /* starting */ } if (i > 100) throw new Error('the demo server didn’t start'); await sleep(200); }

let token = null;
async function call(p, { method = 'GET', body, key } = {}) {
  const res = await fetch(base + p, { method, headers: { ...(key || token ? { Authorization: `Bearer ${key || token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`${method} ${p}: ${res.status} ${JSON.stringify(out)}`);
  return out;
}
// Agents report over HTTPS like real ones (the demo's own certificate, so no check here).
function secureReport(key, body) {
  return new Promise((resolve, reject) => {
    const req = https.request({ host: '127.0.0.1', port: HTTPS, path: '/api/agent/report', method: 'POST', rejectUnauthorized: false, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' } }, (res) => {
      let t = ''; res.on('data', (c) => { t += c; }); res.on('end', () => (res.statusCode === 200 ? resolve(JSON.parse(t)) : reject(new Error(t))));
    });
    req.on('error', reject); req.end(JSON.stringify(body));
  });
}

// ---- people --------------------------------------------------------------------------------------
for (let i = 0; !setupCode && i < 50; i++) await sleep(100);
token = (await call('/api/auth/setup', { method: 'POST', body: { username: 'admin', name: 'Alex Rivera', password: 'demo-password-1', setup_code: setupCode } })).token;

// ---- drives ---------------------------------------------------------------------------------------
const fixture = (f) => JSON.parse(fs.readFileSync(path.join(root, 'tests/fixtures', f), 'utf8'));
let serialN = 0;
function drive(file, dev, o) {
  const j = fixture(file);
  j.device = { ...(j.device || {}), name: dev, info_name: dev };
  if (o.model) { j.model_name = o.model; delete j.model_family; if (j.scsi_model_name) j.scsi_model_name = o.model; }
  if (o.family) j.model_family = o.family;
  j.serial_number = o.serial || `DMO${String(++serialN).padStart(5, '0')}X${(serialN * 7919).toString(36).toUpperCase()}`;
  if (j.wwn) j.wwn = { ...j.wwn, id: 1000000 + serialN * 37 };
  if (o.bytes) { j.user_capacity = { ...(j.user_capacity || {}), bytes: o.bytes }; if (j.nvme_total_capacity) j.nvme_total_capacity = o.bytes; }
  if (o.temp != null) {
    j.temperature = { ...(j.temperature || {}), current: o.temp };
    const t = j.ata_smart_attributes?.table?.find((a) => a.id === 194 || a.id === 190);
    if (t) t.raw = { value: o.temp, string: String(o.temp) };
    if (j.nvme_smart_health_information_log) j.nvme_smart_health_information_log.temperature = o.temp;
  }
  if (o.hours != null) {
    j.power_on_time = { hours: o.hours };
    const h = j.ata_smart_attributes?.table?.find((a) => a.id === 9);
    if (h) h.raw = { value: o.hours, string: String(o.hours) };
    if (j.nvme_smart_health_information_log) j.nvme_smart_health_information_log.power_on_hours = o.hours;
  }
  if (o.wear != null && j.nvme_smart_health_information_log) j.nvme_smart_health_information_log.percentage_used = o.wear;
  if (o.realloc != null) { const a = j.ata_smart_attributes.table.find((x) => x.id === 5); a.raw = { value: o.realloc, string: String(o.realloc) }; }
  if (o.grown != null) j.scsi_grown_defect_list = o.grown;
  // The sample has a self-test in progress; the demo's drives are idle.
  if (j.ata_smart_data?.self_test) j.ata_smart_data.self_test.status = { value: 0, string: 'completed without error', passed: true };
  return { device: { name: dev, type: j.device.type, protocol: j.device.protocol }, smart: j, exit_code: 0 };
}
const TB = 1e12;
// Agents run the current version, except media-server, which waits for an update.
const AGENT_VERSION = JSON.parse(fs.readFileSync(path.join(root, 'bmhdrives/agent/package.json'), 'utf8')).version;
const agentInfo = (managed, version = AGENT_VERSION) => ({ version, caps: ['update', 'tls', 'reading'], url: `https://10.0.0.20:${HTTPS}`, pinned: true, node: '22.12.0', started_at: now - 9 * DAY, rss: 46e6, managed });

const HOSTS = [
  {
    name: 'garage-nas', system: { hostname: 'garage-nas', platform: 'truenas', os: 'TrueNAS SCALE 24.10.1', arch: 'x64', cpu: 'Intel(R) Core(TM) i3-N305', memory_bytes: 32e9 }, agent: agentInfo('docker'),
    drives: [
      drive('smart-ata.json', '/dev/sda', { model: 'WDC WD140EDGZ-11B2DA2', family: 'Western Digital Ultrastar DC HC530', bytes: 14 * TB, temp: 34, hours: 21410 }),
      drive('smart-ata.json', '/dev/sdb', { model: 'WDC WD140EDGZ-11B2DA2', family: 'Western Digital Ultrastar DC HC530', bytes: 14 * TB, temp: 35, hours: 21406 }),
      drive('smart-ata.json', '/dev/sdc', { model: 'ST8000VN004-2M2101', family: 'Seagate IronWolf', bytes: 8 * TB, temp: 37, hours: 33120, realloc: 8 }),
      drive('smart-fail2.json', '/dev/sdd', { model: 'HGST HUS724040ALE640', family: 'HGST Ultrastar 7K4000', bytes: 4 * TB, temp: 39, hours: 65592 }),
      drive('smart-ata.json', '/dev/sde', { model: 'WDC WD140EDGZ-11B2DA2', family: 'Western Digital Ultrastar DC HC530', bytes: 14 * TB, temp: 33, hours: 8840 }),
      drive('smart-nvme.json', '/dev/nvme0', { model: 'Samsung SSD 980 PRO 1TB', bytes: 1e12, temp: 41, hours: 9120, wear: 4 }),
    ],
    storage: { pools: [
      { name: 'tank', kind: 'zfs', size: 50e12, used: 31.4e12, free: 18.6e12, health: 'online', members: ['ata-WDC_WD140EDGZ-11B2DA2_9LG5K2RA', 'ata-WDC_WD140EDGZ-11B2DA2_9LG5M8TP', 'ata-WDC_WD140EDGZ-11B2DA2_Y5H3ZB1C', 'ata-ST8000VN004-2M2101_WSD4Q7RX'].map((m) => ({ path: `/dev/disk/by-id/${m}`, state: 'ONLINE' })), scan: 'scrub repaired 0B in 05:12:41 with 0 errors on Sun Dec 13 05:36:02 2026' },
      { name: 'apps', kind: 'zfs', size: 0.96e12, used: 0.21e12, free: 0.75e12, health: 'online', members: [], scan: null },
    ], arrays: [], volumes: [] },
    bays: { model: 'Garage NAS', preset: 'nas6', bays: { count: 6, cols: 6, orientation: 'vertical', form: '3.5' }, m2: { count: 2 }, place: ['b1', 'b2', 'b3', 'b4', 'b6', 'm1'] },
  },
  {
    name: 'pve-01', system: { hostname: 'pve-01', platform: 'proxmox', os: 'Debian GNU/Linux 12 (bookworm)', arch: 'x64', cpu: 'AMD Ryzen 7 5700G', memory_bytes: 64e9 }, agent: agentInfo('systemd'),
    drives: [
      drive('smart-nvme.json', '/dev/nvme0', { model: 'WD_BLACK SN850X 2000GB', bytes: 2e12, temp: 44, hours: 11250, wear: 7 }),
      drive('smart-ata-full.json', '/dev/sda', { model: 'Samsung SSD 870 EVO 1TB', bytes: 1e12, temp: 31, hours: 14551 }),
      drive('smart-scsi.json', '/dev/sdb', { model: 'SEAGATE ST4000NM0043', bytes: 4 * TB, temp: 36, hours: 43549, grown: 0 }),
    ],
  },
  {
    name: 'media-server', system: { hostname: 'media-server', platform: 'linux', os: 'Ubuntu 24.04.1 LTS', arch: 'x64', cpu: 'Intel(R) Core(TM) i5-12400', memory_bytes: 16e9 }, agent: { ...agentInfo('systemd', '0.4.2'), url: `http://10.0.0.20:${HTTP}`, pinned: false }, plain: true,
    drives: [
      drive('smart-ata.json', '/dev/sda', { model: 'WDC WD180EDGZ-11B2DA0', family: 'Western Digital Ultrastar DC HC550', bytes: 18 * TB, temp: 36, hours: 15800 }),
      drive('smart-ata.json', '/dev/sdb', { model: 'WDC WD180EDGZ-11B2DA0', family: 'Western Digital Ultrastar DC HC550', bytes: 18 * TB, temp: 37, hours: 15796 }),
    ],
  },
  {
    name: 'studio-mac', system: { hostname: 'studio-mac', platform: 'macos', os: 'macOS 15.2', arch: 'arm64', cpu: 'Apple M2 Pro', memory_bytes: 32e9 }, agent: agentInfo('launchd'),
    drives: [drive('smart-nvme.json', '/dev/disk0', { model: 'APPLE SSD AP1024Z', bytes: 1e12, temp: 29, hours: 6400, wear: 2 })],
  },
  {
    name: 'office-pc', system: { hostname: 'office-pc', platform: 'windows', os: 'Windows 11 Pro 24H2', arch: 'x64', cpu: 'Intel(R) Core(TM) i7-13700', memory_bytes: 32e9 }, agent: agentInfo('task'),
    drives: [
      drive('smart-nvme.json', '/dev/sda', { model: 'Samsung SSD 990 PRO 2TB', bytes: 2e12, temp: 38, hours: 3900, wear: 1 }),
      drive('smart-ata.json', '/dev/sdb', { model: 'ST2000DM008-2FR102', family: 'Seagate BarraCuda 3.5', bytes: 2 * TB, temp: 35, hours: 27400 }),
    ],
  },
];

const made = [];
for (const h of HOSTS) {
  const out = await call('/api/hosts', { method: 'POST', body: { name: h.name } });
  const report = { collected_at: now, took_ms: 1800, smartctl: '7.4', agent_version: h.agent.version, agent: h.agent, system: { ...h.system, docker: h.agent.managed === 'docker', uptime_s: 23 * 86400 }, storage: h.storage || null, drives: h.drives, scan_ok: true };
  if (h.plain) await call('/api/agent/report', { method: 'POST', key: out.key, body: report });
  else await secureReport(out.key, report);
  made.push({ ...h, id: out.host.id, key: out.key, report });
}

const allDrives = (await call('/api/drives')).drives;
const byHost = (name) => allDrives.filter((d) => d.host_name === name).sort((a, b) => a.device.localeCompare(b.device));

// Bays on the NAS.
const nas = made[0];
const nasDrives = byHost('garage-nas');
const slots = Object.fromEntries(nas.bays.place.map((slot, i) => [slot, nasDrives.find((d) => d.device === nas.drives[i].device.name)?.id]).filter(([, id]) => id));
await call(`/api/hosts/${nas.id}/layout`, { method: 'PUT', body: { layout: { ...nas.bays, slots } } });

// Names, locations and warranties.
const date = (t) => new Date(t).toISOString().slice(0, 10);
const details = [
  ['garage-nas', '/dev/sda', { label: 'Tank A', location: 'Garage NAS, bay 1', purchased_on: '2022-09-14', warranty_months: 60, seller: 'B&H Photo', purchase_price: 239.99 }],
  ['garage-nas', '/dev/sdb', { label: 'Tank B', location: 'Garage NAS, bay 2', purchased_on: '2022-09-14', warranty_months: 60, seller: 'B&H Photo', purchase_price: 239.99 }],
  ['garage-nas', '/dev/sdc', { label: 'Backup Disk', location: 'Garage NAS, bay 3', purchased_on: date(now - 36 * 30.44 * DAY + 21 * DAY), warranty_months: 36, seller: 'Newegg' }],
  ['garage-nas', '/dev/sdd', { label: 'Old Archive', location: 'Garage NAS, bay 4', purchased_on: '2016-02-03', warranty_months: 36 }],
  ['garage-nas', '/dev/sde', { label: 'Tank C', location: 'Garage NAS, bay 6', purchased_on: '2025-06-02', warranty_months: 60, seller: 'Amazon' }],
  ['pve-01', '/dev/nvme0', { label: 'VM Storage', purchased_on: '2024-01-20', warranty_months: 60 }],
  ['media-server', '/dev/sda', { label: 'Media 1', purchased_on: '2024-11-29', warranty_months: 60 }],
  ['media-server', '/dev/sdb', { label: 'Media 2', purchased_on: '2024-11-29', warranty_months: 60 }],
];
for (const [host, dev, body] of details) {
  const d = byHost(host).find((x) => x.device === dev);
  if (d) await call(`/api/drives/${d.id}`, { method: 'PUT', body });
}

// Schedules, users.
await call('/api/schedules', { method: 'POST', body: { name: 'Weekly Short Self-Test', kind: 'short', frequency: 'weekly', weekday: 0, time: '03:00', targets: { all: true } } });
await call('/api/schedules', { method: 'POST', body: { name: 'Quarterly Long Self-Test', kind: 'long', frequency: 'monthly', every_months: 3, weekday: 6, time: '01:00', targets: { all: true } } });
await call('/api/schedules', { method: 'POST', body: { name: 'NAS Short Self-Test', kind: 'short', frequency: 'daily', time: '04:30', targets: { hosts: [nas.id] }, enabled: false } });
await call('/api/users', { method: 'POST', body: { username: 'jordan', name: 'Jordan Lee', password: 'demo-password-2', role: 'operator', must_change: false } });
await call('/api/users', { method: 'POST', body: { username: 'sam', name: 'Sam Patel', password: 'demo-password-3', role: 'viewer', must_change: false } });

// ---- history, straight into the database (the server only knows today) ----------------------------
const db = new DatabaseSync(path.join(data, 'bmhdrives.db'));
db.exec('PRAGMA busy_timeout = 5000');
const ins = db.prepare('INSERT OR REPLACE INTO temps(drive_id, ts, temp) VALUES(?,?,?)');
const warmer = byHost('media-server').find((d) => d.device === '/dev/sdb'); // a fan that's failing: warmer this week
for (const d of allDrives) {
  const t0 = d.temp ?? 35;
  for (let ts = now - 40 * DAY; ts < now - HOUR; ts += HOUR) {
    const hour = new Date(ts).getHours();
    const noise = Math.sin(ts / 3.7e6) * 0.6 + Math.sin(ts / 1.1e7 + t0) * 0.9;
    const fan = d.id === warmer.id ? (ts > now - 7 * DAY ? 6 : 0) : 0;
    ins.run(d.id, ts, Math.round((t0 - 2 + fan + 2.5 * Math.sin(((hour - 9) / 24) * 2 * Math.PI) + Math.sin(ts / 7e8) + noise) * 10) / 10);
  }
}
// The failing drive's damage grew over the month.
const sick = byHost('garage-nas').find((d) => d.device === '/dev/sdd');
const insR = db.prepare('INSERT OR REPLACE INTO readings(drive_id, ts, grade, power_on_hours, attrs) VALUES(?,?,?,?,?)');
// An SSD that has used 5% of its rated life in six months.
const vm = byHost('pve-01').find((d) => d.device === '/dev/nvme0');
const insW = db.prepare('INSERT OR REPLACE INTO readings(drive_id, ts, grade, power_on_hours, wear_pct, attrs) VALUES(?,?,?,?,?,?)');
for (let i = 180; i >= 1; i--) insW.run(vm.id, now - i * DAY, 'healthy', 11250 - i * 24, 7 - Math.ceil((i * 5) / 180), JSON.stringify({ percentage_used: 7 - Math.ceil((i * 5) / 180), media_errors: 0 }));
for (let i = 30; i >= 1; i--) {
  const f = (30 - i) / 30;
  insR.run(sick.id, now - i * DAY, f < 0.4 ? 'replace_soon' : 'unhealthy', 65592 - i * 24, JSON.stringify({ 5: Math.round(1200 + f * 775), 197: Math.round(f * 8), 198: 0, 199: 0 }));
}
const worn = byHost('garage-nas').find((d) => d.device === '/dev/sdc');
for (let i = 30; i >= 1; i--) insR.run(worn.id, now - i * DAY, i > 6 ? 'healthy' : 'replace_soon', 33120 - i * 24, JSON.stringify({ 5: i > 6 ? 0 : 8, 197: 0, 198: 0, 199: 0 }));

// Self-test history.
const insT = db.prepare('INSERT INTO tests(id, drive_id, kind, source, requested_by, requested_at, started_at, finished_at, status, message, hours) VALUES(?,?,?,?,?,?,?,?,?,?,?)');
let tn = 0;
for (const d of allDrives) {
  for (let w = 1; w <= 6; w++) {
    const at = now - w * 7 * DAY - 3 * HOUR;
    const failed = d.id === sick.id && w <= 2;
    insT.run(`t_demo${++tn}`, d.id, 'short', 'schedule', 'schedule', at, at, at + 2 * 60000, failed ? 'failed' : 'passed', failed ? 'Completed: read failure' : 'Completed without error', (d.power_on_hours || 0) - w * 168);
  }
  const at = now - 45 * DAY;
  insT.run(`t_demo${++tn}`, d.id, 'long', 'schedule', 'schedule', at, at, at + 9 * HOUR, 'passed', 'Completed without error', (d.power_on_hours || 0) - 1080);
}

// Notifications: push the set-up noise back, then a month of real-looking ones.
db.prepare("UPDATE events SET ts = ? WHERE kind IN ('host_new','drive_new')").run(now - 40 * DAY);
db.prepare('UPDATE drives SET first_seen = ?').run(now - 200 * DAY);
const insE = db.prepare('INSERT INTO events(id, ts, kind, level, drive_id, host_id, title, message, sent) VALUES(?,?,?,?,?,?,?,?,?)');
const ev = [
  [3 * HOUR, 'grade_worse', 'critical', sick, 'Old Archive on garage-nas: Unhealthy', 'SMART health check failed; Reallocated Sectors Count: below the maker’s failure limit\nBack up its data and replace the drive.\nLocation: Bay 4 of garage-nas.'],
  [7 * DAY, 'test_failed', 'critical', sick, 'Short self-test failed on Old Archive (garage-nas)', 'Completed: read failure. First error at LBA 1953525160.\nBack up its data and replace the drive.\nLocation: Bay 4 of garage-nas.'],
  [2 * DAY, 'warranty', 'warning', worn, 'Warranty for Backup Disk (garage-nas) ends soon', `Ends on ${date(now + 21 * DAY)}. Bought from Newegg.\nFile any claim before then.`],
  [26 * HOUR, 'host_offline', 'warning', null, 'office-pc stopped reporting', 'No report since yesterday, 6:12 PM.\nCheck that the host and its agent are running.', made[4].id],
  [25 * HOUR, 'host_back', 'positive', null, 'office-pc is reporting again', '', made[4].id],
  [8 * DAY, 'agent_update', 'positive', null, `Agent on pve-01: updated to ${AGENT_VERSION}`, '', made[1].id],
  // Self-tests that finished in the last hour: shown at the bottom left (docs/screenshot-test-results.png).
  [12 * 60000, 'test_passed', 'positive', vm, 'Short self-test passed on VM Storage (pve-01)', ''],
  [30 * 60000, 'test_failed', 'critical', sick, 'Short self-test failed on Old Archive (garage-nas)', 'Completed: read failure. First error at LBA 1953525160.\nBack up its data and replace the drive.\nLocation: Bay 4 of garage-nas.'],
  [48 * 60000, 'test_failed', 'warning', worn, 'Short self-test stopped on Backup Disk (garage-nas)', 'Aborted by host.\nRun it again when the drive is idle.\nLocation: Bay 3 of garage-nas.'],
];
for (const [ago, kind, level, d, title, message, hostId] of ev) insE.run(`e_demo${kind}${ago}`, now - ago, kind, level, d?.id || null, hostId || d?.host_id || null, title, message, '{}');
db.close();

// Fresh reports now see a month of history: the NAS's reallocated sectors that grew (Replace Soon),
// and the trends of every drive.
for (const h of made) {
  const body = { ...h.report, collected_at: Date.now() };
  if (h.plain) await call('/api/agent/report', { method: 'POST', key: h.key, body }); else await secureReport(h.key, body);
}

// Channels last, so nothing above is sent anywhere.
await call('/api/channels', { method: 'POST', body: { kind: 'homeassistant', name: 'Phone', enabled: true, config: { service: 'notify.mobile_app_pixel_9' }, events: ['grade_worse', 'test_failed', 'host_offline', 'drive_missing', 'warranty', 'backup_failed'] } });
await call('/api/channels', { method: 'POST', body: { kind: 'discord', name: '#homelab', enabled: true, config: { webhook_url: 'https://discord.com/api/webhooks/000000000000000000/demo' }, events: ['grade_worse', 'test_failed', 'host_offline'] } });
const db2 = new DatabaseSync(path.join(data, 'bmhdrives.db'));
db2.exec('PRAGMA busy_timeout = 5000');
db2.prepare('UPDATE channels SET last_sent = ?, last_error = NULL').run(now - 3 * HOUR);
db2.close();
await call('/api/backups', { method: 'POST' });

console.log(`\nBmhDrives demo: ${base}  (HTTPS ${HTTPS})\nSign in as admin / demo-password-1\nSESSION ${token}\n`);
if (process.argv.includes('--seed-only')) { stop(); process.exit(0); }

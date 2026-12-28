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

// A stand-in for osv.dev and CISA's list, so the demo's vulnerabilities come through the real code.
// Every vulnerability id in it is made up.
const DEMO_VULNS = {
  'DEBIAN-CVE-2026-31337': { summary: 'openssl: a crafted certificate crashes TLS servers', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H', pkg: 'openssl', fixed: '3.0.15-1~deb12u2', cve: 'CVE-2026-31337' },
  'DEBIAN-CVE-2026-22101': { summary: 'openssh: a race in the server lets a remote attacker run code', score: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H', pkg: 'openssh', fixed: '1:9.2p1-2+deb12u5', cve: 'CVE-2026-22101' },
  'DEBIAN-CVE-2025-40912': { summary: 'zlib: an integer overflow in inflate', pkg: 'zlib', fixed: null, cve: 'CVE-2025-40912' },
  'DEBIAN-CVE-2026-10077': { summary: 'curl: a cookie can leak to another host', score: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N', pkg: 'curl', fixed: '7.88.1-10+deb12u9', cve: 'CVE-2026-10077' },
  'UBUNTU-CVE-2026-31337': { summary: 'openssl: a crafted certificate crashes TLS servers', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H', pkg: 'openssl', fixed: '3.0.13-0ubuntu3.5', cve: 'CVE-2026-31337' },
  'UBUNTU-CVE-2026-22101': { summary: 'openssh: a race in the server lets a remote attacker run code', score: 'CVSS:3.1/AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H', pkg: 'openssh', fixed: '1:9.6p1-3ubuntu13.9', cve: 'CVE-2026-22101' },
  'UBUNTU-CVE-2026-18840': { summary: 'sudo: a local user can read files they shouldn’t', score: 'CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N', pkg: 'sudo', fixed: '1.9.15p5-3ubuntu5.3', cve: 'CVE-2026-18840' },
  'UBUNTU-CVE-2025-40912': { summary: 'zlib: an integer overflow in inflate', pkg: 'zlib', fixed: null, cve: 'CVE-2025-40912' },
};
const osvFake = (await import('node:http')).createServer((req, res) => {
  let body = ''; req.on('data', (c) => { body += c; });
  req.on('end', () => {
    // GitHub's latest release: this version, or DEMO_LATEST to show the new-version notice.
    if (req.url === '/releases/latest') return res.end(JSON.stringify({ tag_name: `v${process.env.DEMO_LATEST || JSON.parse(fs.readFileSync(path.join(root, 'bmhdrives/server/package.json'), 'utf8')).version}`, published_at: new Date(now - 2 * DAY).toISOString(), draft: false, prerelease: false }));
    if (req.url === '/kev.json') return res.end(JSON.stringify({ vulnerabilities: [{ cveID: 'CVE-2026-22101' }] }));
    if (req.url === '/v1/querybatch') {
      const q = JSON.parse(body).queries;
      return res.end(JSON.stringify({ results: q.map((x) => ({ vulns: Object.entries(DEMO_VULNS).filter(([id, v]) => v.pkg === x.package.name && id.startsWith(x.package.ecosystem.startsWith('Ubuntu') ? 'UBUNTU' : 'DEBIAN') && !(v.fixed && String(x.version).localeCompare(v.fixed, 'en', { numeric: true }) >= 0)).map(([id]) => ({ id, modified: '2026-12-01T00:00:00Z' })) })) }));
    }
    const id = decodeURIComponent((/^\/v1\/vulns\/(.+)$/.exec(req.url) || [])[1] || '');
    const v = DEMO_VULNS[id];
    if (!v) { res.statusCode = 404; return res.end('{}'); }
    res.end(JSON.stringify({ id, modified: '2026-12-01T00:00:00Z', upstream: [v.cve], summary: v.summary, severity: v.score ? [{ type: 'CVSS_V3', score: v.score }] : [], affected: [{ package: { name: v.pkg, ecosystem: id.startsWith('UBUNTU') ? 'Ubuntu:24.04:LTS' : 'Debian:12' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, ...(v.fixed ? [{ fixed: v.fixed }] : [])] }] }] }));
  });
});
await new Promise((r) => osvFake.listen(0, '127.0.0.1', r));
const OSV = `http://127.0.0.1:${osvFake.address().port}`;

const server = spawn(process.execPath, ['--no-warnings', 'src/index.js'], {
  cwd: path.join(root, 'bmhdrives/server'),
  env: { ...process.env, HTTP_PORT: String(HTTP), HTTPS_PORT: String(HTTPS), DATA_DIR: data, LOCAL_DRIVES: 'off', HOST_AGENT_INSTALL: 'off', LOG_LEVEL: 'warn', ADMIN_PASSWORD: '', SUPERVISOR_TOKEN: '', TLS_NAMES: 'bmhdrives.home.lan', OSV_URL: OSV, KEV_URL: `${OSV}/kev.json`, RELEASES_URL: `${OSV}/releases/latest` },
  stdio: ['ignore', 'pipe', 'pipe'],
});
// The server's log goes on to ours; the setup code in it is read to create the admin, as a person would.
let setupCode = null;
for (const out of [server.stdout, server.stderr]) out.on('data', (b) => {
  (out === server.stdout ? process.stdout : process.stderr).write(b);
  setupCode ||= /setup code: (\d{8})/.exec(String(b))?.[1] || null;
});
const stop = () => { server.kill(); osvFake.close(); fs.rmSync(data, { recursive: true, force: true }); };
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
const agentInfo = (managed, version = AGENT_VERSION, extra = {}) => ({ version, caps: ['update', 'tls', 'reading', 'power', ...(version === AGENT_VERSION ? ['packages'] : [])], url: `https://10.0.0.20:${HTTPS}`, pinned: true, trusted: true, node: '22.12.0', started_at: now - 9 * DAY, rss: 46e6, managed, updates_allowed: true, drives: true, virt: { kind: 'machine', type: null }, ...extra });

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
      { name: 'tank', kind: 'zfs', size: 42e12, used: 24.6e12, free: 17.4e12, health: 'online', members: ['ata-WDC_WD140EDGZ-11B2DA2_9LG5K2RA', 'ata-WDC_WD140EDGZ-11B2DA2_9LG5M8TP', 'ata-WDC_WD140EDGZ-11B2DA2_Y5H3ZB1C'].map((m) => ({ path: `/dev/disk/by-id/${m}`, state: 'ONLINE' })), scan: 'scrub repaired 0B in 05:12:41 with 0 errors on Sun Dec 13 05:36:02 2026' },
      { name: 'backup', kind: 'zfs', size: 8e12, used: 7.4e12, free: 0.6e12, health: 'online', members: [{ path: '/dev/disk/by-id/ata-ST8000VN004-2M2101_WSD4Q7RX', state: 'ONLINE' }], scan: 'scrub repaired 0B in 03:48:10 with 0 errors on Sun Dec 13 04:12:55 2026' },
      { name: 'apps', kind: 'zfs', size: 0.96e12, used: 0.21e12, free: 0.75e12, health: 'online', members: [{ path: '/dev/disk/by-id/nvme-Samsung_SSD_980_PRO_1TB_S5GXNF0R412873', state: 'ONLINE' }], scan: 'scrub repaired 0B in 00:04:12 with 0 errors on Sun Dec 13 00:28:30 2026' },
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
    name: 'media-server', system: { hostname: 'media-server', platform: 'linux', os: 'Ubuntu 24.04.1 LTS', arch: 'x64', cpu: 'Intel(R) Core(TM) i5-12400', memory_bytes: 16e9 }, agent: { ...agentInfo('systemd', '0.5.0'), url: `http://10.0.0.20:${HTTP}`, pinned: false }, plain: true,
    drives: [
      drive('smart-ata.json', '/dev/sda', { model: 'WDC WD180EDGZ-11B2DA0', family: 'Western Digital Ultrastar DC HC550', bytes: 18 * TB, temp: 36, hours: 15800 }),
      // A model Backblaze sees failing often, for the failure rates by model.
      drive('smart-ata.json', '/dev/sdb', { model: 'ST14000NM0138-2H3101', family: 'Seagate Exos X14', bytes: 14 * TB, temp: 37, hours: 15796 }),
    ],
    // Its mirror resyncs after a power cut, for the rebuild watch.
    storage: { pools: [], volumes: [], arrays: [{ name: 'md0', state: 'active', level: 'raid1', size: 14e12, devices: 2, active: 2, health: 'healthy', members: ['/dev/sda1', '/dev/sdb1'], progress: '63.2', sync: 'resync', finish_min: 142.5 }] },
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
  // Machines with no drives to watch (a Proxmox CT, a VPS and a VM): their agents report updates only.
  { name: 'web-ct', system: { hostname: 'web-ct', platform: 'linux', os: 'Debian GNU/Linux 12 (bookworm)', arch: 'x64', cpu: 'AMD Ryzen 7 5700G', memory_bytes: 4e9 }, agent: agentInfo('systemd', AGENT_VERSION, { drives: false, virt: { kind: 'container', type: 'lxc' } }), drives: [] },
  { name: 'vps-edge', system: { hostname: 'vps-edge', platform: 'linux', os: 'Ubuntu 24.04.1 LTS', arch: 'x64', cpu: 'AMD EPYC-Rome Processor', memory_bytes: 2e9 }, agent: agentInfo('systemd', AGENT_VERSION, { allowed_modes: ['security'], reboots: false,  drives: false, virt: { kind: 'vm', type: 'kvm' } }), drives: [] },
  { name: 'docs-vm', system: { hostname: 'docs-vm', platform: 'linux', os: 'Rocky Linux 9.5 (Blue Onyx)', arch: 'x64', cpu: 'QEMU Virtual CPU', memory_bytes: 8e9 }, agent: agentInfo('systemd', AGENT_VERSION, { drives: false, updates_allowed: false, virt: { kind: 'vm', type: 'kvm' } }), drives: [] },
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
// Jordan has two-factor sign-in on.
{
  const { codeAt, STEP_MS } = await import('../bmhdrives/server/src/totp.js');
  const jordan = (await call('/api/auth/login', { method: 'POST', body: { username: 'jordan', password: 'demo-password-2' } })).token;
  const { secret } = await call('/api/me/two-factor/start', { method: 'POST', key: jordan, body: { password: 'demo-password-2' } });
  await call('/api/me/two-factor/confirm', { method: 'POST', key: jordan, body: { code: codeAt(secret, Math.floor(Date.now() / STEP_MS)) } });
}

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
// The weekly short test ran on Sundays at 03:00 and the quarterly long one on the first Saturday of
// October; this afternoon Jordan ran three short tests by hand (the notices at the bottom left).
let tn = 0;
const sun = new Date(now - ((new Date(now).getDay() || 7) * DAY)); sun.setHours(3, 0, 0, 0);
const firstSat = (y, m) => { const d = new Date(y, m, 1, 1, 0, 0, 0); d.setDate(1 + ((6 - d.getDay() + 7) % 7)); return d; };
const lastLong = (() => { const t = new Date(now); let m = t.getMonth() - ((t.getMonth() - 9 + 12) % 3); let y = t.getFullYear(); if (m < 0) { m += 12; y--; } let d = firstSat(y, m); if (d.getTime() > now) { m -= 3; if (m < 0) { m += 12; y--; } d = firstSat(y, m); } return d; })();
const ago = (t) => Math.round((now - t) / HOUR);
const manual = new Map([[vm.id, [12, 'passed', 'Completed without error']], [sick.id, [30, 'failed', 'Completed: read failure']], [worn.id, [48, 'aborted', 'Aborted by host']]]);
for (const d of allDrives) {
  const poh = d.power_on_hours || 0;
  for (let w = 0; w < 6; w++) {
    const at = sun.getTime() - w * 7 * DAY;
    const failed = d.id === sick.id && w <= 1;
    insT.run(`t_demo${++tn}`, d.id, 'short', 'schedule', 'schedule', at, at, at + 2 * 60000, failed ? 'failed' : 'passed', failed ? 'Completed: read failure' : 'Completed without error', poh - ago(at));
  }
  const at = lastLong.getTime();
  insT.run(`t_demo${++tn}`, d.id, 'long', 'schedule', 'schedule', at, at, at + 9 * HOUR, 'passed', 'Completed without error', poh - ago(at));
  const m = manual.get(d.id);
  if (m) { const done = now - m[0] * 60000; insT.run(`t_demo${++tn}`, d.id, 'short', 'manual', 'jordan', done - 2 * 60000, done - 2 * 60000, done, m[1], m[2], poh); }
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
  [8 * DAY, 'agent_update', 'positive', null, `pve-01 agent updated to ${AGENT_VERSION}`, '', made[1].id],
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

// ---- updates: what each agent's check found -------------------------------------------------------------
const deb = (name, from, to, security, repo) => ({ name, from, to, security, repo: repo || (security ? 'Debian-Security:12/stable-security' : 'Debian:12.8/stable') });
const ubu = (name, from, to, security) => ({ name, from, to, security, repo: security ? 'Ubuntu:24.04/noble-security' : 'Ubuntu:24.04/noble-updates' });
const pkgs = (list) => list.map(([name, version, source, sv]) => ({ name, version, source: source || name, source_version: sv || version }));
const debInstalled = pkgs([['libssl3', '3.0.15-1~deb12u1', 'openssl'], ['openssl', '3.0.15-1~deb12u1'], ['openssh-server', '1:9.2p1-2+deb12u4', 'openssh'], ['zlib1g', '1:1.2.13.dfsg-1', 'zlib'], ['curl', '7.88.1-10+deb12u8'], ['bash', '5.2.15-2+b7', 'bash', '5.2.15-2']]);
const ubuInstalled = pkgs([['libssl3t64', '3.0.13-0ubuntu3.4', 'openssl'], ['openssh-server', '1:9.6p1-3ubuntu13.8', 'openssh'], ['sudo', '1.9.15p5-3ubuntu5.2'], ['zlib1g', '1:1.3.dfsg-3.1ubuntu2.1', 'zlib']]);
// The agent's security checks: id, status, detail.
const ck = (...l) => l.map(([id, status, detail = null]) => ({ id, status, detail }));
const SEC = {
  'pve-01': ck(['ssh_root', 'fail', 'PermitRootLogin yes'], ['ssh_password', 'warn', 'PasswordAuthentication yes'], ['ssh_empty', 'pass'], ['empty_passwords', 'pass'], ['extra_root', 'pass'], ['auto_updates', 'warn'], ['firewall', 'pass', 'Proxmox firewall'], ['time_sync', 'pass'], ['mac_framework', 'pass', 'AppArmor'], ['aslr', 'pass', 'randomize_va_space 2']),
  'vps-edge': ck(['ssh_root', 'pass', 'PermitRootLogin prohibit-password'], ['ssh_password', 'pass', 'PasswordAuthentication no'], ['ssh_empty', 'pass'], ['empty_passwords', 'pass'], ['extra_root', 'pass'], ['auto_updates', 'pass'], ['firewall', 'warn'], ['time_sync', 'pass'], ['mac_framework', 'pass', 'AppArmor'], ['aslr', 'pass', 'randomize_va_space 2']),
  'web-ct': ck(['ssh_root', 'pass', 'PermitRootLogin prohibit-password'], ['ssh_password', 'pass', 'PasswordAuthentication no'], ['empty_passwords', 'pass'], ['extra_root', 'pass'], ['auto_updates', 'warn']),
  'docs-vm': ck(['ssh_root', 'pass', 'PermitRootLogin no'], ['ssh_password', 'warn', 'PasswordAuthentication yes'], ['empty_passwords', 'pass'], ['extra_root', 'pass'], ['auto_updates', 'warn'], ['firewall', 'pass', 'firewalld'], ['time_sync', 'pass'], ['mac_framework', 'warn', 'SELinux permissive'], ['aslr', 'pass', 'randomize_va_space 2']),
  'office-pc': ck(['win_defender', 'pass'], ['firewall', 'pass'], ['disk_encryption', 'warn'], ['win_uac', 'pass'], ['win_smb1', 'fail'], ['auto_updates', 'pass']),
  'studio-mac': ck(['disk_encryption', 'pass'], ['firewall', 'warn'], ['mac_gatekeeper', 'pass'], ['mac_sip', 'pass'], ['auto_updates', 'pass']),
  'garage-nas': ck(['ssh_root', 'pass', 'PermitRootLogin no'], ['ssh_password', 'warn', 'PasswordAuthentication yes'], ['empty_passwords', 'pass'], ['extra_root', 'pass'], ['aslr', 'pass', 'randomize_va_space 2']),
};
const CHECKS = {
  'garage-nas': { manager: 'truenas', supported: true, installs: false, modes: [], reason: 'appliance', pending: [{ name: 'TrueNAS', from: '24.10.1', to: '24.10.2', repo: 'TrueNAS', security: false }], reboot: { required: false } },
  'pve-01': { manager: 'apt', proxmox: true, supported: true, installs: true, modes: ['security', 'all'], ecosystem: 'Debian:12', guests: 6, reboot: { required: true, reason: 'Kernel 6.8.12-5-pve is installed; 6.8.12-4-pve is running' },
    pending: [deb('libssl3', '3.0.15-1~deb12u1', '3.0.15-1~deb12u2', true), deb('openssl', '3.0.15-1~deb12u1', '3.0.15-1~deb12u2', true), deb('openssh-server', '1:9.2p1-2+deb12u4', '1:9.2p1-2+deb12u5', true), deb('proxmox-ve', '8.3.0', '8.3.1', false, 'Proxmox:bookworm/pve-no-subscription'), deb('pve-manager', '8.3.0', '8.3.2', false, 'Proxmox:bookworm/pve-no-subscription'), deb('pve-qemu-kvm', '9.0.2-4', '9.0.2-5', false, 'Proxmox:bookworm/pve-no-subscription'), deb('curl', '7.88.1-10+deb12u8', '7.88.1-10+deb12u9', false), deb('tzdata', '2024a-0+deb12u1', '2024b-0+deb12u1', false)],
    installed: debInstalled, os: { id: 'debian', version: '12', name: 'Debian GNU/Linux 12 (bookworm)' } },
  'studio-mac': { manager: 'softwareupdate', supported: true, installs: true, modes: ['all'], reboot: { required: false },
    pending: [{ name: 'macOS Sequoia 15.2.1', label: 'macOS Sequoia 15.2.1-24C2101', to: '15.2.1', repo: 'Apple', security: true, restart: true }, { name: 'Safari', label: 'Safari18.2.1SequoiaAuto-18.2.1', to: '18.2.1', repo: 'Apple', security: false }] },
  'office-pc': { manager: 'windows', supported: true, installs: true, modes: ['security', 'all'], reboot: { required: false },
    pending: [{ name: '2026-12 Cumulative Update for Windows 11 Version 24H2 for x64-based Systems (KB5098812)', kb: ['KB5098812'], to: 'KB5098812', repo: 'Windows Update', security: true, severity: 'critical', cves: ['CVE-2026-49101', 'CVE-2026-49233', 'CVE-2026-49870'], restart: true },
      { name: 'Security Intelligence Update for Microsoft Defender Antivirus (KB2267602)', kb: ['KB2267602'], to: 'KB2267602', repo: 'Windows Update', security: false }] },
  'web-ct': { manager: 'apt', supported: true, installs: true, modes: ['security', 'all'], ecosystem: 'Debian:12', virt: { kind: 'container', type: 'lxc' }, pending: [], reboot: { required: false }, installed: pkgs([['bash', '5.2.15-2+b7', 'bash', '5.2.15-2'], ['nginx', '1.22.1-9+deb12u1']]), os: { id: 'debian', version: '12', name: 'Debian GNU/Linux 12 (bookworm)' } },
  'vps-edge': { manager: 'apt', supported: true, installs: true, modes: ['security', 'all'], ecosystem: 'Ubuntu:24.04:LTS', virt: { kind: 'vm', type: 'kvm' }, reboot: { required: false },
    pending: [ubu('libssl3t64', '3.0.13-0ubuntu3.4', '3.0.13-0ubuntu3.5', true), ubu('openssh-server', '1:9.6p1-3ubuntu13.8', '1:9.6p1-3ubuntu13.9', true), ubu('sudo', '1.9.15p5-3ubuntu5.2', '1.9.15p5-3ubuntu5.3', true), ubu('snapd', '2.66.1', '2.67', false), ubu('cloud-init', '24.4-0ubuntu1~24.04.1', '24.4-0ubuntu1~24.04.2', false)],
    installed: ubuInstalled, os: { id: 'ubuntu', version: '24.04', name: 'Ubuntu 24.04.1 LTS' } },
  'docs-vm': { manager: 'dnf', supported: true, installs: true, modes: ['security', 'all'], allowed: false, virt: { kind: 'vm', type: 'kvm' }, reboot: { required: false },
    pending: [{ name: 'glibc', from: '2.34-125.el9_5.1', to: '2.34-125.el9_5.3', repo: 'baseos', security: true }, { name: 'kernel', from: null, to: '5.14.0-503.19.1.el9_5', repo: 'baseos', security: true }, { name: 'python3', from: '3.9.21-1.el9_5', to: '3.9.21-2.el9_5', repo: 'baseos', security: false }],
    advisories: [{ id: 'CVE-2026-30115', severity: 'moderate', package: 'glibc', security: true, cve: 'CVE-2026-30115' }, { id: 'CVE-2026-41007', severity: 'important', package: 'kernel', security: true, cve: 'CVE-2026-41007' }], os: { id: 'rocky', version: '9.5', name: 'Rocky Linux 9.5 (Blue Onyx)' } },
};
for (const h of made) {
  const c = CHECKS[h.name];
  if (!c) continue;
  const { installed, ...check } = c;
  await call('/api/agent/updates', { method: 'POST', key: h.key, body: { allowed: h.agent.updates_allowed, installed_hash: installed ? `demo${h.name.replace(/\W/g, '')}` : null, installed, checks: SEC[h.name] || [], ...check } });
}
const id = (n) => made.find((h) => h.name === n).id;
await call(`/api/hosts/${id('pve-01')}/update-policy`, { method: 'PUT', body: { password: 'demo-password-1', allow: true, auto: { enabled: true, mode: 'security', frequency: 'weekly', weekday: 0, time: '03:00', reboot: 'never' } } });
await call(`/api/hosts/${id('web-ct')}/update-policy`, { method: 'PUT', body: { password: 'demo-password-1', allow: true, auto: { enabled: true, mode: 'all', frequency: 'daily', time: '04:00', reboot: 'if-needed' } } });
for (const n of ['vps-edge', 'office-pc', 'studio-mac', 'docs-vm']) await call(`/api/hosts/${id(n)}/update-policy`, { method: 'PUT', body: { password: 'demo-password-1', allow: true } });
for (let i = 0; i < 40; i++) { const u = await call('/api/updates'); if (u.hosts.find((h) => h.name === 'vps-edge')?.vulns.total && u.hosts.find((h) => h.name === 'pve-01')?.vulns.total) break; await sleep(200); }
// A week of update runs, with their output.
const db3 = new DatabaseSync(path.join(data, 'bmhdrives.db'));
db3.exec('PRAGMA busy_timeout = 5000');
const insU = db3.prepare('INSERT INTO update_runs(id, host_id, source, requested_by, mode, reboot, status, created_at, started_at, finished_at, last_activity, message, exit_code, before_pending, before_security, after_pending, after_security, reboot_required, log) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
// Versions as apt prints them, so the run window can list what changed.
const DEMO_VERSIONS = { 'libc-bin': ['2.36-9+deb12u8', '2.36-9+deb12u9'], libc6: ['2.36-9+deb12u8', '2.36-9+deb12u9'], nginx: ['1.22.1-9', '1.22.1-9+deb12u1'], openssl: ['3.0.14-1~deb12u2', '3.0.15-1~deb12u1'], libssl3: ['3.0.14-1~deb12u2', '3.0.15-1~deb12u1'] };
const verOf = (p) => DEMO_VERSIONS[p] || ['1.0-1', '1.0-1+deb12u1'];
const aptLog = (pkgsList, at = Date.now() - 3600000) => [`== ${new Date(at).toISOString().replace(/\.\d+Z$/, 'Z')} sh -c apt-get update -q -o DPkg::Lock::Timeout=300 && apt-get -y -q -o Dpkg::Options::=--force-confold upgrade --with-new-pkgs`, 'Hit:1 http://deb.debian.org/debian bookworm InRelease', 'Get:2 http://security.debian.org/debian-security bookworm-security InRelease [48.0 kB]', 'Fetched 48.0 kB in 1s (52.1 kB/s)', 'Reading package lists...', 'Reading package lists...', 'Building dependency tree...', 'Reading state information...', 'Calculating upgrade...', `The following packages will be upgraded:\n  ${pkgsList.join(' ')}`, `${pkgsList.length} upgraded, 0 newly installed, 0 to remove and 0 not upgraded.`, `Need to get ${pkgsList.length * 1.4} MB of archives.`, ...pkgsList.map((p, i) => `Get:${i + 3} http://security.debian.org/debian-security bookworm-security/main amd64 ${p} amd64 ${verOf(p)[1]} [1,402 kB]`), ...pkgsList.flatMap((p) => [`Preparing to unpack .../${p}_${verOf(p)[1]}_amd64.deb ...`, `Unpacking ${p} (${verOf(p)[1]}) over (${verOf(p)[0]}) ...`]), ...pkgsList.map((p) => `Setting up ${p} (${verOf(p)[1]}) ...`), 'Processing triggers for libc-bin (2.36-9+deb12u9) ...'].join('\n') + '\n';
for (let d = 6; d >= 0; d--) {
  const at = new Date(now - d * DAY); at.setHours(4, 0, 0, 0);
  if (at.getTime() > now) continue;
  insU.run(`ur_demo_ct${d}`, id('web-ct'), 'auto', 'schedule', 'all', 'if-needed', 'done', at.getTime(), at.getTime() + 2000, at.getTime() + 74000, at.getTime() + 74000, 'Finished.', 0, d % 3 === 0 ? 3 : 1, d % 3 === 0 ? 1 : 0, 0, 0, 0, aptLog(d % 3 === 0 ? ['libc-bin', 'libc6', 'nginx'] : ['tzdata'], at.getTime() + 2000));
}
// A month of the security score, climbing as updates went in, for the trend.
const insP = db3.prepare('INSERT OR REPLACE INTO posture_history(day, score, hosts, fully_patched, ts) VALUES(?,?,?,?,?)');
for (let d = 29; d >= 1; d--) insP.run(new Date(now - d * DAY).toISOString().slice(0, 10), Math.round(52 + (29 - d) * 0.75 + (d % 4 === 0 ? -3 : 0)), 7, d < 5 ? 2 : 1, now - d * DAY);
insU.run('ur_demo_pve', id('pve-01'), 'auto', 'schedule', 'security', 'never', 'done', sun.getTime(), sun.getTime() + 3000, sun.getTime() + 96000, sun.getTime() + 96000, 'Finished. A restart is needed to finish.', 0, 5, 2, 3, 0, 1, aptLog(['libexpat1', 'libgnutls30'], sun.getTime() + 3000));
insU.run('ur_demo_win', id('office-pc'), 'manual', 'admin', 'security', 'if-needed', 'failed', now - 3 * DAY, now - 3 * DAY + 4000, now - 3 * DAY + 610000, now - 3 * DAY + 610000, 'Failed (exit code 1). The end of the output shows why.', 1, 2, 1, 2, 1, 0,
  'Searching Windows Update\nWill install: 2026-12 Cumulative Update for Windows 11 Version 24H2 for x64-based Systems (KB5098812)\nDownloading 1 update(s)\nInstalling\n2026-12 Cumulative Update for Windows 11 Version 24H2 for x64-based Systems (KB5098812): Failed\n');
// The check that ran before the scheduled run on pve-01, as the run's output shows it.
db3.prepare('UPDATE update_runs SET precheck = ? WHERE id = ?').run(JSON.stringify({ mode: 'security', at: sun.getTime(), packages: 2, scanned: true, reason: null, ecosystem: 'Debian:12',
  fixes: { total: 2, kev: 0, critical: 0, high: 1 }, fixed: [{ id: 'DEBIAN-CVE-2026-24515', package: 'expat', severity: 'high', kev: false }, { id: 'DEBIAN-CVE-2026-0567', package: 'gnutls28', severity: 'medium', kev: false }],
  checked: [{ name: 'libexpat1', from: '2.5.0-1+deb12u1', to: '2.5.0-1+deb12u2', security: true }, { name: 'libgnutls30', from: '3.7.9-2+deb12u3', to: '3.7.9-2+deb12u4', security: true }], remaining: [], introduced: [] }), 'ur_demo_pve');
db3.close();

// Spares on the shelf and a warranty return under way, and an electricity price.
await call('/api/spares', { method: 'POST', body: { model: 'WDC WD140EDGZ-11B2DA2', serial: '9LG7Q1XA', type: 'hdd', capacity: 14 * TB, location: 'Office shelf', purchased_on: '2026-10-02', seller: 'B&H Photo', purchase_price: 219.99, warranty_months: 60 } });
await call('/api/spares', { method: 'POST', body: { model: 'Samsung SSD 870 EVO 1TB', serial: 'S6PUNX0W118204', type: 'ssd', capacity: 1e12, location: 'Office shelf' } });
{
  const old = byHost('garage-nas').find((d) => d.device === '/dev/sdd');
  const r = await call('/api/rmas', { method: 'POST', body: { drive_id: old.id, maker: 'HGST', rma_number: 'RMA 4471-2209', reason: 'Pending sectors and a failed self-test' } });
  await call(`/api/rmas/${r.rma.id}`, { method: 'PUT', body: { status: 'sent', sent_on: date(now - 6 * DAY), tracking_out: '1Z84W7E20391845521' } });
}
await call('/api/settings/prefs', { method: 'PUT', body: { powerPrice: 0.16 } });
// A week of sleep: the NAS's hard drives sleep most nights, the media server's never.
{
  const dbp = new DatabaseSync(path.join(data, 'bmhdrives.db'));
  dbp.exec('PRAGMA busy_timeout = 5000');
  const insW = dbp.prepare('INSERT OR REPLACE INTO power_days(drive_id, day, awake_s, asleep_s) VALUES(?,?,?,?)');
  const dayOf = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  for (const d of [...byHost('garage-nas'), ...byHost('media-server')].filter((x) => x.type === 'hdd')) {
    for (let i = 0; i < 7; i++) {
      const asleep = d.host_name === 'garage-nas' ? (8 + (i % 3)) * 3600 : 0;
      insW.run(d.id, dayOf(now - i * DAY), 86400 - asleep, asleep);
    }
  }
  dbp.close();
}

// Channels last, so nothing above is sent anywhere.
await call('/api/channels', { method: 'POST', body: { kind: 'homeassistant', name: 'Phone', enabled: true, config: { service: 'notify.mobile_app_pixel_9' }, events: ['grade_worse', 'test_failed', 'host_offline', 'drive_missing', 'warranty', 'backup_failed'] } });
await call('/api/channels', { method: 'POST', body: { kind: 'discord', name: '#homelab', enabled: true, config: { webhook_url: 'https://discord.com/api/webhooks/000000000000000000/demo' }, events: ['grade_worse', 'test_failed', 'host_offline'] } });
const db2 = new DatabaseSync(path.join(data, 'bmhdrives.db'));
db2.exec('PRAGMA busy_timeout = 5000');
db2.prepare('UPDATE channels SET last_sent = ?, last_error = NULL').run(now - 3 * HOUR);
db2.close();
await call('/api/release/check', { method: 'POST' });
// The admin's email, and the API key Home Assistant reads with.
await call('/api/me', { method: 'PUT', body: { email: 'alex@example.com' } });
const haKey = await call('/api/keys', { method: 'POST', body: { name: 'Home Assistant', scope: 'read', confirm_password: 'demo-password-1' } });
// A week of nightly backups (1 AM, as the app makes them), made from one real backup with its date changed.
await call('/api/backups', { method: 'POST' });
{
  const { backups, folder } = await call('/api/backups');
  const src = path.join(folder, backups[0].name);
  const buf = fs.readFileSync(src);
  const hl = buf.readUInt32BE(8); const head = JSON.parse(buf.subarray(12, 12 + hl).toString('utf8'));
  const p2 = (n) => String(n).padStart(2, '0');
  for (let d = 0; d < 7; d++) {
    const t = new Date(now - d * DAY); t.setHours(1, 0, 0, 0);
    if (t.getTime() > now) continue;
    const h = Buffer.from(JSON.stringify({ ...head, reason: 'daily', created_at: t.getTime() + 4000 }));
    const n = Buffer.alloc(4); n.writeUInt32BE(h.length);
    fs.writeFileSync(path.join(folder, `bmhdrives-${t.getFullYear()}-${p2(t.getMonth() + 1)}-${p2(t.getDate())}-023004-daily.bmhbak`), Buffer.concat([buf.subarray(0, 8), n, h, buf.subarray(12 + hl)]), { mode: 0o600 });
  }
  fs.rmSync(src);
}

// What a lived-in week looks like: notifications and sign-ins spread over it, from the home network,
// in place of the set-up above (all made in the last minute, from this computer).
{
  const dbx = new DatabaseSync(path.join(data, 'bmhdrives.db'));
  dbx.exec('PRAGMA busy_timeout = 5000');
  const fresh = dbx.prepare("SELECT id FROM events WHERE id NOT LIKE 'e_demo%' AND ts > ? ORDER BY ts DESC").all(now - 15 * 60000);
  fresh.forEach((e, i) => dbx.prepare('UPDATE events SET ts = ? WHERE id = ?').run(now - (95 + i * 23) * 60000, e.id));
  const uid = (u) => dbx.prepare('SELECT id FROM users WHERE username = ?').get(u)?.id || null;
  const M = 60000;
  const rows = [
    [14 * M, 'jordan', '192.168.1.31', 'test.start', 'drive', 'Started a short self-test on VM Storage'],
    [32 * M, 'jordan', '192.168.1.31', 'test.start', 'drive', 'Started a short self-test on Old Archive'],
    [50 * M, 'jordan', '192.168.1.31', 'test.start', 'drive', 'Started a short self-test on Backup Disk'],
    [55 * M, 'jordan', '192.168.1.31', 'auth.login', null, 'Signed in'],
    [26 * HOUR, 'admin', '192.168.1.24', 'schedule.update', 'schedule', 'Turned off schedule “NAS Short Self-Test”'],
    [26 * HOUR + 4 * M, 'admin', '192.168.1.24', 'auth.login', null, 'Signed in'],
    [2 * DAY, 'admin', '192.168.1.57', 'drive.update', 'drive', 'Updated Backup Disk', { seller: [null, 'Newegg'], warranty_months: [null, 36] }],
    [2 * DAY + 3 * M, 'admin', '192.168.1.57', 'auth.login', null, 'Signed in'],
    [3 * DAY, 'admin', '192.168.1.24', 'host.os_update', 'host', 'Started security updates on office-pc, restarting if needed'],
    [4 * DAY, 'sam', '192.168.1.42', 'auth.login', null, 'Signed in'],
    [6 * DAY, 'jordan', '192.168.1.31', 'auth.two_factor_on', 'user', 'Turned on two-factor sign-in; other sessions signed out'],
    [6 * DAY + 20 * M, 'admin', '192.168.1.24', 'host.update_policy', 'host', 'web-ct: allowed updates from BmhDrives; scheduled all updates daily at 04:00, restarting if needed'],
    [6 * DAY + 22 * M, 'admin', '192.168.1.24', 'host.update_policy', 'host', 'pve-01: allowed updates from BmhDrives; scheduled security updates weekly at 03:00'],
    [7 * DAY, 'admin', '192.168.1.24', 'apikey.create', 'api_key', `Created read API key “Home Assistant” (${haKey.key.slice(0, 10)}…)`],
    [7 * DAY + 6 * M, 'admin', '192.168.1.24', 'channel.create', 'channel', 'Added alert channel “#homelab” (discord)'],
    [8 * DAY, 'admin', '192.168.1.24', 'host.update', 'host', `Asked the agent on pve-01 to update to ${AGENT_VERSION}`],
    [8 * DAY + 2 * M, 'admin', '192.168.1.57', 'auth.login_failed', null, 'Wrong username or password'],
    [9 * DAY, 'admin', '192.168.1.24', 'user.create', 'user', 'Created user sam (viewer)'],
    [9 * DAY + 3 * M, 'admin', '192.168.1.24', 'user.create', 'user', 'Created user jordan (operator)'],
    [10 * DAY, 'agent', '10.0.0.31', 'host.enroll', 'host', 'Added host docs-vm with the setup token'],
  ];
  dbx.exec('DELETE FROM audit');
  const insA = dbx.prepare('INSERT INTO audit(id, ts, user_id, username, ip, action, entity_type, entity_id, summary, changes) VALUES(?,?,?,?,?,?,?,?,?,?)');
  rows.forEach(([a, user, ip, action, type, summary, changes], i) => insA.run(`a_demo${i}`, now - a, uid(user), user, ip, action, type, null, summary, changes ? JSON.stringify(changes) : null));
  dbx.prepare('UPDATE users SET last_login_at = ? WHERE username = ?').run(now - 26 * HOUR - 4 * M, 'admin');
  dbx.prepare('UPDATE users SET last_login_at = ? WHERE username = ?').run(now - 55 * M, 'jordan');
  dbx.prepare('UPDATE users SET last_login_at = ? WHERE username = ?').run(now - 4 * DAY, 'sam');
  dbx.prepare('UPDATE users SET created_at = ?').run(now - 40 * DAY);
  dbx.prepare('UPDATE api_keys SET created_at = ?, last_used_at = ?').run(now - 7 * DAY, now - 4 * M);
  // Highest Seen matches the temperature chart.
  dbx.exec('UPDATE drives SET temp_max = MAX(COALESCE(temp, 0), COALESCE((SELECT MAX(temp) FROM temps WHERE temps.drive_id = drives.id), 0))');
  // The schedules ran when they were due.
  dbx.prepare("UPDATE schedules SET last_run = ? WHERE name = 'Weekly Short Self-Test'").run(sun.getTime());
  dbx.prepare("UPDATE schedules SET last_run = ? WHERE name = 'Quarterly Long Self-Test'").run(lastLong.getTime());
  dbx.prepare("UPDATE schedules SET last_run = ? WHERE name = 'NAS Short Self-Test'").run((() => { const t = new Date(now - DAY); t.setHours(4, 30, 0, 0); return t.getTime(); })());
  dbx.close();
}

console.log(`\nBmhDrives demo: ${base}  (HTTPS ${HTTPS})\nSign in as admin / demo-password-1\nSESSION ${token}\n`);
if (process.argv.includes('--seed-only')) { stop(); process.exit(0); }

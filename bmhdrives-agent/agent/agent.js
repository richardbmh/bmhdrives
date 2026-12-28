#!/usr/bin/env node
// BmhDrives agent: reads this machine's drives with smartctl and reports them to a BmhDrives server.
// It only makes outgoing connections: commands (run or stop a self-test or a burn-in's surface scan, read now) are picked up by
// long-polling the server, so no port needs to be opened on this machine.
//
// Settings come from the environment (or, as a Home Assistant app, from /data/options.json):
//   BMHDRIVES_URL     the server's address, such as https://192.168.1.10:8443
//   BMHDRIVES_PIN     the server certificate's key pin (sha256//…), from the install command: the
//                     agent then talks only to the server holding that key, fully encrypted
//   BMHDRIVES_ENROLL  the setup token (bde_…) from Add Host in BmhDrives: the agent sets itself up
//   BMHDRIVES_KEY     or this host's own agent key (bda_…), from the host's page in BmhDrives
//   BMHDRIVES_NAME    the name to show (default: this machine's name)
//   BMHDRIVES_STATE   folder where the agent keeps its key after setting itself up
//   SMARTCTL          path to smartctl, if it isn't on the PATH
//   BADBLOCKS         path to badblocks (e2fsprogs), for burn-in surface scans on Linux
//   BMHDRIVES_WRITE_SCANS  allow: a burn-in may run a write scan here, which erases the drive (off unless set)
//   BMHDRIVES_UPDATES allow: BmhDrives may install this machine's OS updates (off unless set here);
//                     security: security updates only
//   BMHDRIVES_REBOOT  never: BmhDrives never restarts this machine, even after updates that need it
//   BMHDRIVES_DRIVES  off: no drives to read (a VM, container or VPS): updates only, no smartctl
//   BMHDRIVES_TRUENAS_SOCKET  TrueNAS's middleware socket, for the Docker agent on TrueNAS to read its
//                     updates (default /var/run/middleware/middlewared.sock, when mounted into the container)
//   BMHDRIVES_TRUENAS_URL, BMHDRIVES_TRUENAS_API_KEY  or TrueNAS's address (wss://… or https://…) and an
//                     API key: read-only use, for update.status. BMHDRIVES_TRUENAS_PIN (sha256//…) pins its
//                     certificate when it is TrueNAS's own self-signed one
//   LOG_LEVEL         debug, info (default), warn or error
// or from settings.json next to this file (Windows: url, pin, key, enroll, name, state, smartctl,
// updates, drives, log_level, log_file), for anything the environment doesn't set.
//
// A new machine asks to join with the setup token and waits until an admin approves it in BmhDrives.
// No dependencies: Node 22 or newer and smartmontools 7 or newer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import http from 'node:http';
import https from 'node:https';
import tls from 'node:tls';
import net from 'node:net';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, startTest, abortTest, smartctlVersion, system, scan, powerState, storage, scanSupported, startScan, stopScan, scanList, onScanChange } from './collector.js';

export const VERSION = '1.0.12';
// In Docker the agent's own folder is part of the image: updates go to BMHDRIVES_UPDATE_DIR (in the /state
// volume), which start.js runs from. 'self-update' tells BmhDrives that Update To works here too.
const UPDATE_DIR = process.env.BMHDRIVES_UPDATE_DIR || null;
const CAPS = ['update', 'tls', 'reading', 'power', 'packages', ...(UPDATE_DIR ? ['self-update'] : [])];
// 'surface-scan': badblocks is here (Linux), so a burn-in can scan this machine's drives.
let scanCap = false;
const HA_OPTIONS = '/data/options.json';

function settings() {
  const env = {
    url: process.env.BMHDRIVES_URL, pin: process.env.BMHDRIVES_PIN, key: process.env.BMHDRIVES_KEY, enroll: process.env.BMHDRIVES_ENROLL,
    name: process.env.BMHDRIVES_NAME, state: process.env.BMHDRIVES_STATE, level: process.env.LOG_LEVEL, logFile: null,
    updates: process.env.BMHDRIVES_UPDATES, drives: process.env.BMHDRIVES_DRIVES, reboot: process.env.BMHDRIVES_REBOOT, writeScans: process.env.BMHDRIVES_WRITE_SCANS,
  };
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = path.join(here, 'settings.json');
  if (fs.existsSync(file)) {
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      env.url ||= o.url; env.pin ||= o.pin; env.key ||= o.key; env.enroll ||= o.enroll; env.name ||= o.name; env.state ||= o.state;
      env.level ||= o.log_level; env.logFile = o.log_file || null; env.updates ||= o.updates; env.drives ||= o.drives; env.reboot ||= o.reboot; env.writeScans ||= o.write_scans;
      if (o.smartctl && !process.env.SMARTCTL) process.env.SMARTCTL = o.smartctl;
    } catch (e) { console.error(`${file} couldn’t be read: ${e.message}`); }
  }
  if (fs.existsSync(HA_OPTIONS)) {
    try {
      const o = JSON.parse(fs.readFileSync(HA_OPTIONS, 'utf8'));
      env.url = env.url || o.server_url; env.pin = env.pin || o.server_pin; env.key = env.key || o.agent_key; env.enroll = env.enroll || o.setup_token;
      env.name = env.name || o.name; env.level = env.level || o.log_level; env.state = env.state || '/data';
      if (o.write_scans === true && !env.writeScans) env.writeScans = 'allow';
      if (o.smartctl && !process.env.SMARTCTL) process.env.SMARTCTL = o.smartctl;
    } catch { /* not a Home Assistant app */ }
  }
  return {
    url: String(env.url || '').trim().replace(/\/+$/, ''), pin: String(env.pin || '').trim(), key: String(env.key || '').trim(), enroll: String(env.enroll || '').trim(),
    name: String(env.name || '').trim(), state: env.state || here, level: env.level || 'info', logFile: env.logFile,
    updates: String(env.updates || '').trim().toLowerCase(), drives: String(env.drives || '').trim().toLowerCase(), reboot: String(env.reboot || '').trim().toLowerCase(),
    writeScans: String(env.writeScans || '').trim().toLowerCase(),
  };
}

const cfg = settings();
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
// With log_file (Windows, where nothing collects the console), lines go to that file, kept under 5 MB.
function toFile(line) {
  try {
    if (fs.statSync(cfg.logFile, { throwIfNoEntry: false })?.size > 5 * 1024 * 1024) fs.renameSync(cfg.logFile, `${cfg.logFile}.1`);
    fs.appendFileSync(cfg.logFile, line + '\n');
  } catch { /* no log, but keep running */ }
}
const log = Object.fromEntries(Object.keys(LEVELS).map((l) => [l, (msg) => {
  if (LEVELS[l] < (LEVELS[cfg.level] || 20)) return;
  const line = `${new Date().toISOString()} ${l.toUpperCase().padEnd(5)} ${msg}`;
  if (cfg.logFile) toFile(line); else console[l === 'debug' ? 'log' : l](line);
}]));
process.on('uncaughtException', (e) => { log.error(e.stack || e.message); process.exit(1); });

if (!/^https?:\/\/[^\s]+$/.test(cfg.url) || !(cfg.key.startsWith('bda_') || cfg.enroll.startsWith('bde_'))) {
  log.error('Set BMHDRIVES_URL (such as https://192.168.1.10:8443) and BMHDRIVES_ENROLL (the setup token from Add Host in BmhDrives).');
  process.exit(2);
}
const PIN_RE = /^sha256\/\/[A-Za-z0-9+/]{43}=$/;
if (cfg.pin && !PIN_RE.test(cfg.pin)) { log.error('BMHDRIVES_PIN isn’t a valid pin (sha256//…). Copy the install command again from Add Host in BmhDrives.'); process.exit(2); }

// ---- the connection: plain, HTTPS checked against the system's authorities, or HTTPS pinned ----
// The server can move an agent to a new address (to HTTPS, say) with the update command. That is
// kept in the state folder and used while the configured address is still the one it replaced.
// `trusted`: the server's identity on this connection comes from the install command (a pin or an
// HTTPS address checked against the system's authorities), not from a message that crossed plain
// HTTP. Only a trusted connection may send new code or a new pin.
const HERE = path.dirname(fileURLToPath(import.meta.url));
const connFile = () => path.join(cfg.state, 'connection.json');
let conn = { url: cfg.url, pin: cfg.pin, trusted: cfg.url.startsWith('https:') };
try {
  const saved = JSON.parse(fs.readFileSync(connFile(), 'utf8'));
  if (saved.from === cfg.url && /^https?:\/\/\S+$/.test(saved.url) && (!saved.pin || PIN_RE.test(saved.pin))) {
    // Kept by 0.5.2 and older, which didn't record it: a move made while the configured address was plain
    // HTTP can't be trusted, whatever pin it brought.
    conn = { url: saved.url, pin: saved.pin || '', trusted: typeof saved.trusted === 'boolean' ? saved.trusted : cfg.url.startsWith('https:') };
  }
} catch { /* none kept */ }

const sha256 = (b) => crypto.createHash('sha256').update(b).digest();
const pinOf = (raw) => 'sha256//' + sha256(new crypto.X509Certificate(raw).publicKey.export({ type: 'spki', format: 'der' })).toString('base64');
const caCache = new Map();
// Learn the server's certificate, without sending anything, and keep it only if its key matches the pin.
function pinnedCa(base) {
  const k = `${base.url}|${base.pin}`;
  if (caCache.has(k)) return caCache.get(k);
  const u = new URL(base.url);
  const p = new Promise((resolve, reject) => {
    const s = tls.connect({ host: u.hostname.replace(/^\[|\]$/g, ''), port: Number(u.port) || 443, servername: /^[\d.]+$|:/.test(u.hostname) ? undefined : u.hostname, rejectUnauthorized: false, timeout: 15000 }, () => {
      const c = s.getPeerCertificate(); s.end(); // close politely: the server would log a reset
      if (!c?.raw) return reject(new Error(`${u.host} sent no certificate`));
      const got = pinOf(c.raw);
      if (got !== base.pin) return reject(Object.assign(new Error(`the server at ${u.host} doesn’t hold the expected key (pin ${got}). If BmhDrives was reinstalled, copy the install command again from Add Host.`), { pinMismatch: true }));
      resolve(`-----BEGIN CERTIFICATE-----\n${c.raw.toString('base64').match(/.{1,64}/g).join('\n')}\n-----END CERTIFICATE-----\n`);
    });
    s.on('timeout', () => s.destroy(new Error(`connecting to ${u.host} timed out`)));
    s.on('error', reject);
  });
  caCache.set(k, p);
  p.catch(() => caCache.delete(k));
  return p;
}

// Replies are small (commands, a few hundred kB of agent code): a bigger one is cut off, not buffered.
const MAX_REPLY = 16 * 1024 * 1024;
async function request(method, p, { headers = {}, body, timeout = 60000, base = conn, max = MAX_REPLY } = {}) {
  const u = new URL(base.url + p);
  const secure = u.protocol === 'https:';
  const opts = { method, headers: { 'User-Agent': `BmhDrives-Agent/${VERSION}`, ...headers } };
  if (secure && base.pin) {
    opts.ca = await pinnedCa(base);
    // The pin replaces the name check: only the server holding this exact key is accepted.
    opts.checkServerIdentity = (_h, cert) => (pinOf(cert.raw) === base.pin ? undefined : new Error('the server’s key doesn’t match the pin'));
  }
  if (body) { opts.headers['Content-Type'] = 'application/json'; opts.headers['Content-Length'] = Buffer.byteLength(body); }
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request(u, opts, (res) => {
      const chunks = []; let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > max) { req.destroy(new Error(`the server’s reply is larger than ${Math.round(max / 1048576)} MB`)); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status: res.statusCode, statusText: res.statusMessage, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    const t = setTimeout(() => req.destroy(new Error('timed out')), timeout);
    req.on('close', () => clearTimeout(t));
    req.on('error', reject);
    req.end(body);
  });
}
const parseBody = (r) => { try { return r.body.length ? JSON.parse(r.body.toString('utf8')) : null; } catch { return null; } };

// ---- who this machine is ----
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const keyFile = () => path.join(cfg.state, 'agent-key');

// A stable id for this machine, so setting it up again finds the same host. In Docker, mount the
// host's /etc/machine-id; with no id from the system, one is made once and kept in the state folder.
function machineId() {
  // In a container, /etc/machine-id belongs to the image (and could be the same in every copy):
  // use the id kept in the state volume instead.
  const container = fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv');
  let id = container ? '' : read('/etc/machine-id') || read('/var/lib/dbus/machine-id');
  // A Proxmox CT cloned from a template keeps the template's machine-id: its name tells the copies apart.
  if (id && /container=lxc/.test(read('/proc/1/environ').replace(/\0/g, ' '))) id += `|${os.hostname()}`;
  if (!id && process.platform === 'darwin') {
    try { id = /"IOPlatformUUID" = "([^"]+)"/.exec(execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'], { encoding: 'utf8' }))?.[1] || ''; } catch { /* no ioreg */ }
  }
  if (!id && process.platform === 'win32') {
    try { id = /MachineGuid\s+REG_SZ\s+(\S+)/.exec(execFileSync('reg', ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid'], { encoding: 'utf8' }))?.[1] || ''; } catch { /* no reg */ }
  }
  if (!id) {
    const f = path.join(cfg.state, 'machine-id');
    id = read(f);
    if (!id) { id = crypto.randomUUID(); try { fs.mkdirSync(cfg.state, { recursive: true }); fs.writeFileSync(f, id); } catch { /* not kept */ } }
  }
  // Sent as a hash: the raw id is a little private.
  return crypto.createHash('sha256').update(`bmhdrives:${id}`).digest('hex').slice(0, 40);
}

function machineName() {
  // In Docker, the host's name comes from its /etc/hostname mounted at /etc/host-hostname.
  return cfg.name || read('/etc/host-hostname') || os.hostname().replace(/\.local$/i, '');
}

// The secret of this machine's join request, kept so a restart goes on waiting for the same approval.
const joinFile = () => path.join(cfg.state, 'join-request');
function joinSecret() {
  let s = read(joinFile());
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(s)) {
    s = crypto.randomBytes(24).toString('base64url');
    try { fs.mkdirSync(cfg.state, { recursive: true, mode: 0o700 }); fs.writeFileSync(joinFile(), s, { mode: 0o600 }); } catch { /* asked again with a new one after a restart */ }
  }
  return s;
}
// How many drives this machine has, for "wants to join with 4 drives". Listed once every 10 minutes.
let counted = { at: 0, n: null };
async function driveCount() {
  if (Date.now() - counted.at > 600000) {
    let n = DRIVES_OFF ? 0 : null;
    if (!DRIVES_OFF) try { n = (await scan(options.extra || [])).length; } catch { /* no smartctl yet */ }
    counted = { at: Date.now(), n };
  }
  return counted.n;
}

// One request: { pending: true, retry } while an admin hasn't approved it yet; the key once joined.
async function enroll() {
  const sys = system();
  const res = await request('POST', '/api/agent/enroll', {
    body: JSON.stringify({ token: cfg.enroll, machine_id: machineId(), name: machineName(), platform: sys.platform, os: sys.os, version: VERSION, approval: true, request: joinSecret(), drives: await driveCount() }), timeout: 30000,
  });
  const data = parseBody(res) || {};
  if (res.status === 202) return { pending: true, retry: Math.min(60, Math.max(5, Number(data.retry_s) || 10)) * 1000 };
  if (res.status >= 300) { const e = new Error(data.error || `${res.status} ${res.statusText}`); e.status = res.status; throw e; }
  cfg.key = data.key;
  try {
    fs.mkdirSync(cfg.state, { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile(), data.key, { mode: 0o600 });
    fs.rmSync(joinFile(), { force: true });
  } catch (e) { log.warn(`couldn’t keep the agent key in ${cfg.state} (${e.message}); it is asked for again at the next start`); }
  log.info(`${data.created ? 'set up as a new host' : 'reconnected to host'} “${data.host.name}”`);
  return { pending: false };
}

// Asks until BmhDrives lets this machine in: approved by an admin, or already one of its hosts.
async function join() {
  let told = false;
  for (;;) {
    try {
      const r = await enroll();
      if (!r.pending) return true;
      if (!told) log.info(`waiting for approval: approve “${machineName()}” on the Drives page in BmhDrives`);
      told = true;
      await sleep(r.retry);
    } catch (e) {
      log.warn(`joining BmhDrives at ${conn.url} failed: ${e.message}`);
      told = false;
      // Declined or a wrong token doesn't fix itself quickly: ask again every 5 minutes.
      await sleep(e.status === 401 || e.status === 403 ? 300000 : 20000);
    }
  }
}

// The key to use: the one given, or the one kept from setting up, or join now.
async function ensureKey() {
  if (cfg.key) return;
  const kept = read(keyFile());
  if (kept.startsWith('bda_')) { cfg.key = kept; return; }
  await join();
}
let fromEnroll = false;
let reenrolling = null;
// A kept key that was revoked (or a host deleted in BmhDrives): set up again with the token.
async function keyRefused() {
  if (!fromEnroll || !cfg.enroll) return false;
  reenrolling ||= join().finally(() => { reenrolling = null; });
  return reenrolling;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let options = { extra: [], exclude: [], storage: true, standby: true };
let reading = { standby: true, scan_hours: 6, wake_hours: 0 }; // until the server says otherwise: read only drives already spinning
let nextReport = 0;
let reportNow = null; // resolves the report loop's wait early
let stopping = false;

async function call(p, { method = 'GET', body, timeout = 60000, base } = {}) {
  const res = await request(method, p, { headers: { Authorization: `Bearer ${cfg.key}` }, body: body ? JSON.stringify(body) : undefined, timeout, base });
  const data = parseBody(res);
  if (res.status >= 300) { const e = new Error(data?.error || `${res.status} ${res.statusText}`); e.status = res.status; throw e; }
  return data;
}

// A key that is wrong or revoked won't fix itself: wait longer before trying again.
const pause = async (e) => {
  if (e.status === 401 && (await keyRefused())) return 1000;
  return e.status === 401 || e.status === 403 ? 300000 : 30000;
};

let freshScan = false; // Read Now: list the drives again
async function report() {
  const started = Date.now();
  let r;
  const fresh = freshScan; freshScan = false;
  if (DRIVES_OFF) r = { drives: [], system: system(), storage: await storage().catch(() => null), drives_off: true };
  else try {
    r = await collect({ extra: options.extra || [], exclude: options.exclude || [], standby: Boolean(reading.standby), withStorage: options.storage !== false, fresh, scanHours: reading.scan_hours, wakeHours: reading.wake_hours });
  } catch (e) {
    r = { drives: [], error: e.message, system: system() }; // keep the host's details on a failed scan
    log.warn(`reading drives failed: ${e.message}`);
  }
  // In Docker, TrueNAS's version comes from its middleware (the container can't read it): "TrueNAS 25.10.9".
  if (r.system && trueNasVersion && /^TrueNAS(?: SCALE)?$/i.test(String(r.system.os || '').trim())) r.system.os = `TrueNAS ${trueNasVersion}`;
  r.agent_version = VERSION;
  if (scanCap) r.scans = scanList();
  await addonInfo();
  r.agent = agentInfo();
  const out = await call('/api/agent/report', { method: 'POST', body: r, timeout: 120000 });
  if (out?.options) options = out.options;
  if (out?.reading) reading = out.reading;
  else if (out?.standby != null) reading = { ...reading, standby: out.standby };
  log.info(`reported ${r.drives.length} drive${r.drives.length === 1 ? '' : 's'} in ${Date.now() - started} ms; next in ${out?.next_report_s ?? 900} s`);
  return (out?.next_report_s ?? 900) * 1000;
}

async function reportLoop() {
  while (!stopping) {
    let wait;
    try { wait = await report(); } catch (e) { log.warn(`report failed: ${e.message}`); wait = await pause(e); }
    nextReport = Date.now() + wait;
    await new Promise((resolve) => { const t = setTimeout(resolve, wait); reportNow = () => { clearTimeout(t); resolve(); }; });
    reportNow = null;
  }
}
const soon = (ms) => setTimeout(() => reportNow?.(), ms);

// As a Home Assistant app: whether Home Assistant has a newer version of the app waiting, so the Hosts
// page can say so. Supervisor lets an app read its own info without any extra permission. Asked at
// most once an hour; installing stays in Home Assistant.
let addon = null; let addonAt = 0;
async function addonInfo() {
  if (supervisor() !== 'homeassistant' || !process.env.SUPERVISOR_TOKEN || Date.now() - addonAt < 3600000) return addon;
  addonAt = Date.now();
  try {
    const r = await fetch('http://supervisor/addons/self/info', { headers: { Authorization: `Bearer ${process.env.SUPERVISOR_TOKEN}` }, signal: AbortSignal.timeout(10000) });
    const d = (await r.json())?.data;
    if (r.ok && d?.version) addon = { version: String(d.version), latest: d.version_latest ? String(d.version_latest) : null, update_available: Boolean(d.update_available), auto_update: Boolean(d.auto_update) };
  } catch (e) { log.debug(`couldn’t read this app’s info from Home Assistant: ${e.message}`); }
  return addon;
}

// How this agent is doing, for the Hosts page.
const started = Date.now();
function agentInfo() {
  return {
    version: VERSION, caps: scanCap ? [...CAPS, 'surface-scan', ...(WRITE_SCANS ? ['write-scan'] : [])] : CAPS, url: conn.url, pinned: Boolean(conn.pin), trusted: conn.trusted, node: process.versions.node,
    started_at: started, rss: process.memoryUsage().rss, managed: supervisor(), dir: HERE,
    updates_allowed: UPDATES_ALLOWED, allowed_modes: ALLOWED_MODES, reboots: REBOOTS_ALLOWED, drives: !DRIVES_OFF, checks: !CHECKS_OFF, virt: virtKnown,
    addon,
  };
}

// What restarts this agent when it exits, so an update can finish by exiting.
function supervisor() {
  if (process.env.RC_SVCNAME) return 'openrc';
  if (process.env.INVOCATION_ID) return 'systemd';
  if (process.platform === 'darwin' && (process.env.XPC_SERVICE_NAME || process.ppid === 1)) return 'launchd';
  if (fs.existsSync('/data/options.json') && process.env.SUPERVISOR_TOKEN !== undefined) return 'homeassistant';
  if (fs.existsSync('/.dockerenv') || fs.existsSync('/run/.containerenv')) return 'docker';
  if (process.platform === 'win32') return 'task';
  return null;
}

let afterResult = null; // runs once the command's result is sent (the update's restart)
function restart() {
  log.info('restarting to finish the update');
  const how = supervisor();
  if (how === 'openrc') { spawn('rc-service', [process.env.RC_SVCNAME, 'restart'], { detached: true, stdio: 'ignore' }).unref(); return; }
  // Task Scheduler doesn't restart a program that exits on its own: run the task again a few seconds after this exits.
  if (how === 'task') {
    // ping waits ~5 s without a console (timeout.exe exits at once when it has none).
    spawn('cmd.exe', ['/c', 'ping -n 6 127.0.0.1 >nul & schtasks /Run /TN "BmhDrives Agent"'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    process.exit(0);
  }
  if (how && how !== 'homeassistant') process.exit(75); // its service manager starts it again
  // Run by hand: start the new version, then leave.
  spawn(process.execPath, process.argv.slice(1), { detached: true, stdio: 'inherit', env: process.env }).unref();
  process.exit(0);
}

// The update command: new agent files (each checked against the checksum the server sent) and,
// optionally, a new address. The new address is tried before it is kept, so a wrong one can't
// cut the agent off.
const UPDATABLE = new Set(['agent.js', 'collector.js', 'package.json']);
// Whether a move to `next` may be taken over the connection `from`, and how far the new connection is
// trusted. Exported for the tests. Over plain HTTP anyone on the network can write the command, so a pin
// in it proves nothing: only a move to an HTTPS address that the system's authorities vouch for is taken.
export function checkMove(from, next) {
  if (!/^https?:\/\/\S+$/.test(next.url) || (next.pin && !PIN_RE.test(next.pin))) throw new Error('The new address isn’t valid.');
  // Only to the same machine (its HTTPS port), so nobody can send this agent, and its key, to another server.
  if (new URL(next.url).hostname !== new URL(from.url).hostname) throw new Error(`The new address must be the same machine as ${from.url}.`);
  if (from.url.startsWith('https:') && !next.url.startsWith('https:')) throw new Error('The agent doesn’t move from HTTPS back to plain HTTP.');
  if (!from.trusted && next.pin) throw new Error('A pinned key sent over plain HTTP can’t be trusted. Run the HTTPS install command from Add Host in BmhDrives on this machine.');
  return { ...next, trusted: from.trusted || next.url.startsWith('https:') };
}

async function update(a) {
  // Move first (HTTP to HTTPS), then fetch any new code over the new connection.
  let next = null;
  if (a.url) {
    next = checkMove(conn, { url: String(a.url).replace(/\/+$/, ''), pin: String(a.pin || '') });
    try { await call('/api/agent/hello', { base: next, timeout: 20000 }); } catch (e) { throw new Error(`Couldn’t reach BmhDrives at ${next.url} (${e.message}), so the agent stays on ${conn.url}.`); }
  }
  // New code runs as root: take it only from a server whose identity is checked (pinned key from the
  // install command, or a trusted certificate), never over a connection that plain HTTP set up.
  const via = next || conn;
  const files = Object.entries(a.files || {});
  if (files.length && (!via.url.startsWith('https:') || !via.trusted)) throw new Error('Updates come only over HTTPS set up by the install command. Install the agent again with the HTTPS command from Add Host in BmhDrives.');
  const got = [];
  for (const [f, hash] of files) {
    if (!UPDATABLE.has(f) || !/^[a-f0-9]{64}$/.test(String(hash))) throw new Error(`The update lists an unexpected file ${f}.`);
    const r = await request('GET', `/agent/${f}`, { timeout: 60000, base: via });
    if (r.status !== 200) throw new Error(`Downloading ${f} failed (${r.status}).`);
    if (sha256(r.body).toString('hex') !== hash) throw new Error(`${f} didn’t match its checksum, so nothing was changed.`);
    got.push([f, r.body]);
  }
  if (got.length && process.env.BMHDRIVES_NO_SELF_UPDATE && !UPDATE_DIR) throw new Error('This agent is updated with its app or image, not remotely.');
  const dir = UPDATE_DIR || HERE;
  if (got.length && UPDATE_DIR) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const [f, b] of got) fs.writeFileSync(path.join(dir, `${f}.new`), b);
  for (const [f] of got) fs.renameSync(path.join(dir, `${f}.new`), path.join(dir, f));
  if (next) {
    fs.mkdirSync(cfg.state, { recursive: true, mode: 0o700 });
    fs.writeFileSync(connFile(), JSON.stringify({ from: cfg.url, url: next.url, pin: next.pin, trusted: next.trusted }), { mode: 0o600 });
    conn = next;
  }
  const encrypted = next && next.url.startsWith('https:');
  const parts = [];
  if (got.length) parts.push(`updated to ${a.version || 'the latest version'}`);
  if (next) parts.push(encrypted ? `now connected over HTTPS${next.pin ? ' with the pinned key' : ''}` : `now connected to ${next.url}`);
  if (got.length) afterResult = () => setTimeout(restart, 500);
  return parts.length ? `${parts.join(', ')[0].toUpperCase()}${parts.join(', ').slice(1)}${got.length ? '; restarting' : ''}` : 'Already up to date';
}

// ---- operating system updates ---------------------------------------------------------------------
// The agent checks this machine's OS and package updates with the system's own tools, and, only where
// the machine's owner allowed it here (BMHDRIVES_UPDATES=allow), installs them when BmhDrives asks.
// BmhDrives sends only which updates (security or all) and whether to reboot: never a command, a
// package name or a repository. The updates come from the repositories this machine already uses.
const UPDATES_ALLOWED = ['allow', 'on', 'yes', 'security'].includes(cfg.updates);
// What this machine lets BmhDrives do, whatever the server asks: all updates or security ones only, and restarts or not.
const ALLOWED_MODES = !UPDATES_ALLOWED ? [] : cfg.updates === 'security' ? ['security'] : ['security', 'all'];
const REBOOTS_ALLOWED = cfg.reboot !== 'never' && cfg.reboot !== 'off';
const DRIVES_OFF = ['off', 'no', 'none', 'false', '0'].includes(cfg.drives);
// A burn-in's write scan erases a drive: only where this machine allows it (BMHDRIVES_WRITE_SCANS=allow), so
// a server that someone else took over still can't wipe the drives here.
const WRITE_SCANS = ['allow', 'on', 'yes', 'true', '1'].includes(cfg.writeScans);
const FAKE_PACKAGES = process.env.BMHDRIVES_FAKE_PACKAGES || ''; // tests and the demo: a JSON file stands in for the package manager
const CHECKS_OFF = process.env.BMHDRIVES_UPDATES_CHECK === 'off';

// Runs a program without a shell, in the C locale so its output reads the same everywhere.
function sh(cmd, args, { timeout = 600000, env = {}, max = 64 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    let out = ''; let err = ''; let done = false;
    let p;
    try { p = spawn(cmd, args, { env: { ...process.env, LC_ALL: 'C', LANG: 'C', ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { resolve({ code: -1, stdout: '', stderr: e.message, missing: e.code === 'ENOENT' }); return; }
    const t = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, timeout);
    p.stdout.on('data', (b) => { if (out.length < max) out += b; });
    p.stderr.on('data', (b) => { if (err.length < 1024 * 1024) err += b; });
    p.on('error', (e) => { if (done) return; done = true; clearTimeout(t); resolve({ code: -1, stdout: out, stderr: e.message, missing: e.code === 'ENOENT' }); });
    p.on('close', (code) => { if (done) return; done = true; clearTimeout(t); resolve({ code: code ?? -1, stdout: out, stderr: err, missing: false }); });
  });
}
const has = (f) => { try { return fs.existsSync(f); } catch { return false; } };

// /etc/os-release as an object: { id, like: [...], version_id, codename, pretty, version }.
export function osRelease(text) {
  const v = {};
  for (const line of String(text || '').split('\n')) {
    const m = /^([A-Z_]+)=("?)(.*)\2\s*$/.exec(line.trim());
    if (m) v[m[1]] = m[3];
  }
  return { id: (v.ID || '').toLowerCase(), like: (v.ID_LIKE || '').toLowerCase().split(/\s+/).filter(Boolean), version_id: v.VERSION_ID || '', codename: v.VERSION_CODENAME || '', pretty: v.PRETTY_NAME || '', version: v.VERSION || '' };
}

// The OSV ecosystem for this release, where OSV has one: "Debian:12", "Ubuntu:24.04:LTS", "Alpine:v3.20".
export function ecosystemFor(rel) {
  if (!rel) return null;
  const is = (x) => rel.id === x || rel.like.includes(x);
  if (rel.id === 'ubuntu' && rel.version_id) return `Ubuntu:${rel.version_id}${/LTS/.test(rel.version) ? ':LTS' : ''}`;
  if ((rel.id === 'debian' || rel.id === 'raspbian') && rel.version_id) return `Debian:${rel.version_id.split('.')[0]}`;
  if (rel.id === 'alpine' && rel.version_id) return `Alpine:v${rel.version_id.split('.').slice(0, 2).join('.')}`;
  if (is('debian') && !is('ubuntu') && /^\d+/.test(rel.version_id)) return null; // a derivative with its own numbering: no reliable match
  return null;
}

// Which package manager this machine uses, and whether BmhDrives can install updates with it.
// `facts`: { platform, rel, container (Docker or a Home Assistant app), has(cmd) }. Pure, for the tests.
export function detectManager({ platform, rel, container, haApp, hasCmd }) {
  const say = (manager, extra = {}) => ({ manager, supported: true, installs: true, modes: ['security', 'all'], ...extra });
  const off = (reason, manager = null) => ({ manager, supported: false, installs: false, modes: [], reason });
  if (haApp) return off('homeassistant', 'homeassistant');
  // TrueNAS and Unraid update themselves, also when the agent runs in Docker on them.
  if (platform === 'truenas') return { manager: 'truenas', supported: true, installs: false, modes: [], reason: 'appliance' };
  if (platform === 'unraid') return { manager: 'unraid', supported: true, installs: false, modes: [], reason: 'appliance' };
  if (container) return off('container');
  if (platform === 'windows') return say('windows');
  if (platform === 'macos') return say('softwareupdate', { modes: ['all'] });
  const is = (x) => rel?.id === x || rel?.like?.includes(x);
  if (is('debian') || is('ubuntu') || hasCmd('apt-get')) return say('apt', platform === 'proxmox' ? { proxmox: true } : {});
  if (is('fedora') || is('rhel') || is('centos') || hasCmd('dnf')) return hasCmd('dnf') ? say('dnf') : say('yum');
  if (is('alpine') || hasCmd('apk')) return say('apk', { modes: ['all'] });
  if (is('arch') || hasCmd('pacman')) return { manager: 'pacman', supported: true, installs: false, modes: [], reason: 'report_only' };
  if (is('suse') || is('opensuse') || hasCmd('zypper')) return { manager: 'zypper', supported: true, installs: false, modes: [], reason: 'report_only' };
  return off('unknown');
}

const SECURITY_REPO = /-security\b|Debian-Security|security\.debian|security\.ubuntu/i;
// `apt-get -s upgrade` output: what would be installed, from which repository.
export function parseAptSim(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^Inst (\S+) (?:\[([^\]]*)\] )?\((\S+) ([^)]*)\)/.exec(line);
    if (!m) continue;
    const repos = m[4].replace(/\s*\[[^\]]*\]\s*$/, '').split(/,\s*/).filter(Boolean);
    out.push({ name: m[1], from: m[2] || null, to: m[3], repo: repos.join(', ') || null, security: repos.some((r) => SECURITY_REPO.test(r)) });
  }
  return out;
}

// dpkg-query: package, version, source package and its version (for OSV, which lists source packages).
export function parseDpkg(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const [pkg, version, source, sourceVersion, status] = line.split('\t');
    if (!pkg || !version || (status && !/^ii/.test(status))) continue;
    const src = (source || '').replace(/\s*\(.*\)$/, '').trim();
    out.push({ name: pkg.replace(/:[a-z0-9]+$/, ''), version, source: src || pkg.replace(/:[a-z0-9]+$/, ''), source_version: (sourceVersion || '').trim() || version });
  }
  return out;
}

// `apk version -l '<'`: "busybox-1.36.1-r2 < 1.36.1-r5".
export function parseApkUpgradable(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = /^(\S+?)-(\d[^\s]*-r\d+)\s+<\s+(\S+)/.exec(line.trim());
    if (m) out.push({ name: m[1], from: m[2], to: m[3], repo: null, security: false });
  }
  return out;
}

// /lib/apk/db/installed: blocks of P: (name), V: (version), o: (origin, the source package).
export function parseApkInstalled(text) {
  const out = [];
  for (const block of String(text || '').split(/\n\s*\n/)) {
    const f = {};
    for (const line of block.split('\n')) { const m = /^([A-Za-z]):(.*)$/.exec(line); if (m && !(m[1] in f)) f[m[1]] = m[2]; }
    if (f.P && f.V) out.push({ name: f.P, version: f.V, source: f.o || f.P, source_version: f.V });
  }
  return out;
}

const ARCH = /\.(x86_64|noarch|aarch64|i686|i386|ppc64le|s390x|armv7hl|src)$/;
// "openssl-libs-1:3.0.7-27.el9.x86_64" -> "openssl-libs"
export const rpmName = (nevra) => String(nevra).replace(ARCH, '').replace(/-(?:\d+:)?[^-]+-[^-]+$/, '');

// `dnf check-update`: "openssl-libs.x86_64    1:3.0.7-27.el9    baseos". Stops at "Obsoleting Packages".
export function parseDnfCheck(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    if (/^Obsoleting/i.test(line)) break;
    const m = /^(\S+?)\.(x86_64|noarch|aarch64|i686|i386|ppc64le|s390x|armv7hl)\s+(\S+)\s+(\S+)\s*$/.exec(line.trim());
    if (m) out.push({ name: m[1], from: null, to: m[3], repo: m[4], security: false });
  }
  return out;
}

// `dnf updateinfo list` (with or without --with-cve) and dnf5's `advisory list`: one advisory or
// CVE per line, its severity, and the package it fixes.
export function parseDnfAdvisories(text) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t.length < 3 || /^(Name|Last|Updating)/i.test(t[0])) continue;
    const nevra = t.find((x) => ARCH.test(x));
    if (!nevra) continue;
    const sev = (t.find((x) => /^(critical|important|moderate|low|none|unknown)(\/sec\.?)?$/i.test(x)) || '').replace(/\/sec\.?$/i, '').toLowerCase() || null;
    const security = t.some((x) => /\/sec\.?$/i.test(x) || /^security$/i.test(x)) || /^CVE-/.test(t[0]);
    out.push({ id: t[0], severity: sev === 'none' || sev === 'unknown' ? null : sev, package: rpmName(nevra), security, cve: /^CVE-\d{4}-\d+$/.test(t[0]) ? t[0] : null });
  }
  return out;
}

// pacman-contrib's `checkupdates`: "linux 6.6.1.arch1-1 -> 6.6.2.arch1-1".
export function parseCheckupdates(text) {
  return String(text || '').split('\n').map((l) => /^(\S+)\s+(\S+)\s+->\s+(\S+)/.exec(l.trim())).filter(Boolean).map((m) => ({ name: m[1], from: m[2], to: m[3], repo: null, security: false }));
}

// zypper's tables (`list-updates`, `list-patches`), read by their header row.
export function parseZypperTable(text) {
  const rows = String(text || '').split('\n').filter((l) => l.includes('|'));
  if (!rows.length) return [];
  const head = rows[0].split('|').map((c) => c.trim().toLowerCase());
  return rows.slice(1).filter((l) => !/^[-+|\s]+$/.test(l)).map((l) => Object.fromEntries(l.split('|').map((c, i) => [head[i] || String(i), c.trim()])));
}

// `softwareupdate -l`: "* Label: …" and a "Title: …, Version: …, Recommended: YES, Action: restart," line.
export function parseSoftwareUpdate(text) {
  const out = [];
  let cur = null;
  for (const line of String(text || '').split('\n')) {
    const l = /^\s*\*\s*Label:\s*(.+?)\s*$/.exec(line);
    if (l) { cur = { name: l[1], label: l[1], from: null, to: null, repo: 'Apple', security: false, restart: false }; out.push(cur); continue; }
    if (cur && /Title:/.test(line)) {
      const f = Object.fromEntries([...line.matchAll(/(\w[\w ]*?):\s*([^,]*)/g)].map((m) => [m[1].trim().toLowerCase(), m[2].trim()]));
      cur.name = f.title || cur.label; cur.to = f.version || null;
      cur.restart = /restart/i.test(f.action || '');
      cur.recommended = /yes/i.test(f.recommended || '');
      // Apple's security releases, and the macOS updates that carry security content (each point release does).
      cur.security = /security|xprotect|rapid|macos/i.test(`${cur.name} ${cur.label}`);
    }
  }
  return out;
}

// The Windows Update script's JSON: missing updates, with KB, MSRC severity and CVE ids.
export function parseWindows(json) {
  let d;
  try { d = typeof json === 'string' ? JSON.parse(json.replace(/^\uFEFF/, '')) : json; } catch { return null; }
  if (!d) return null;
  const list = Array.isArray(d.updates) ? d.updates : d.updates ? [d.updates] : [];
  const updates = list.map((u) => {
    const cats = [].concat(u.categories || []).map(String);
    const kb = [].concat(u.kb || []).map(String).filter(Boolean);
    const cves = [].concat(u.cves || []).map(String).filter((c) => /^CVE-\d{4}-\d+$/.test(c));
    return {
      name: String(u.title || 'Windows update').slice(0, 200), kb: kb.map((k) => `KB${k.replace(/^KB/i, '')}`), from: null, to: kb.length ? `KB${kb[0].replace(/^KB/i, '')}` : null, repo: 'Windows Update',
      security: cats.includes('Security Updates') || Boolean(u.severity), severity: u.severity ? String(u.severity).toLowerCase() : null, categories: cats, cves, eula: u.eula !== false, restart: Boolean(u.reboot),
    };
  });
  return { updates, reboot: Boolean(d.reboot_pending) };
}

// TrueNAS's own updater (the method name changed between releases): whether a newer TrueNAS is out.
export function parseTrueNAS(json) {
  let d; try { d = typeof json === 'string' ? JSON.parse(json) : json; } catch { return null; }
  if (!d || typeof d !== 'object') return null;
  const st = d.status && typeof d.status === 'object' ? d.status : d;
  const next = st.new_version?.version || (/AVAILABLE/i.test(String(d.status)) && !/UNAVAILABLE/i.test(String(d.status)) ? d.version : null);
  return { current: st.current_version?.version || d.current_version || null, latest: next || null };
}

// ---- TrueNAS's middleware -----------------------------------------------------------------------------
// TrueNAS's own update check, update.status (25.10) or update.check_available (older), asked of its middleware
// over a WebSocket: on the host with midclt; from the Docker agent through the middleware socket mounted into
// the container (the socket is root's, so no key), or over the network with an API key. Read-only calls only.
let trueNasVersion = null; // learned from the middleware, for the report's OS name
const truenasSocket = () => process.env.BMHDRIVES_TRUENAS_SOCKET || '/var/run/middleware/middlewared.sock';
const TRUENAS_CALLS = ['system.version', 'update.status', 'update.check_available'];

// One WebSocket frame, masked as a client must. Text frames only.
export function wsFrame(text, opcode = 1) {
  const data = Buffer.from(text);
  const n = data.length;
  const head = n < 126 ? Buffer.from([0x80 | opcode, 0x80 | n]) : n < 65536 ? Buffer.from([0x80 | opcode, 0x80 | 126, n >> 8, n & 255]) : Buffer.concat([Buffer.from([0x80 | opcode, 0x80 | 127]), (() => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n)); return b; })()]);
  const mask = crypto.randomBytes(4);
  const body = Buffer.alloc(n);
  for (let i = 0; i < n; i++) body[i] = data[i] ^ mask[i & 3];
  return Buffer.concat([head, mask, body]);
}
// Whole frames from the start of buf: [{ fin, opcode, data }, rest].
export function wsRead(buf) {
  const out = [];
  let at = 0;
  while (buf.length - at >= 2) {
    const fin = (buf[at] & 0x80) !== 0; const opcode = buf[at] & 15; const masked = (buf[at + 1] & 0x80) !== 0;
    let len = buf[at + 1] & 127; let p = at + 2;
    if (len === 126) { if (buf.length < p + 2) break; len = buf.readUInt16BE(p); p += 2; } else if (len === 127) { if (buf.length < p + 8) break; len = Number(buf.readBigUInt64BE(p)); p += 8; }
    if (len > 16 * 1024 * 1024) throw new Error('a message from TrueNAS was too large');
    const key = masked ? buf.subarray(p, p + 4) : null; if (masked) p += 4;
    if (buf.length < p + len) break;
    let data = Buffer.from(buf.subarray(p, p + len));
    if (key) for (let i = 0; i < data.length; i++) data[i] ^= key[i & 3];
    out.push({ fin, opcode, data }); at = p + len;
  }
  return [out, buf.subarray(at)];
}

// Calls methods on TrueNAS's middleware at `path` (/api/current speaks JSON-RPC 2.0; /websocket the older
// DDP). Resolves { results: { method: value | { error } } }; rejects when it can't connect.
function trueNasSession({ socketPath, url, apiKey, pin, path, methods, timeout = 60000 }) {
  return new Promise((resolve, reject) => {
    const u = url ? new URL(url.replace(/^http/, 'ws')) : null;
    const secure = u?.protocol === 'wss:';
    const sock = socketPath ? net.connect(socketPath)
      : secure ? tls.connect({ host: u.hostname, port: Number(u.port) || 443, servername: net.isIP(u.hostname) ? undefined : u.hostname, rejectUnauthorized: !pin, checkServerIdentity: pin ? (_h, cert) => (pinOf(cert.raw) === pin ? undefined : new Error('TrueNAS’s certificate doesn’t match BMHDRIVES_TRUENAS_PIN')) : undefined })
        : net.connect({ host: u.hostname, port: Number(u.port) || 80 });
    const jsonrpc = path === '/api/current';
    let buf = Buffer.alloc(0); let open = false; let text = ''; let id = 0;
    const want = new Map(); const results = {};
    const done = (err) => { clearTimeout(timer); sock.destroy(); if (err) reject(err); else resolve({ results }); };
    const timer = setTimeout(() => done(new Error('TrueNAS didn’t answer in time')), timeout);
    const send = (o) => sock.write(wsFrame(JSON.stringify(o)));
    const call = (method, params = []) => new Promise((ok) => {
      const n = String(++id); want.set(n, ok);
      send(jsonrpc ? { jsonrpc: '2.0', id: Number(n), method, params } : { msg: 'method', id: n, method, params });
    });
    const run = async () => {
      if (apiKey) {
        const r = await call('auth.login_with_api_key', [apiKey]);
        if (r.error || r.result === false) return done(Object.assign(new Error('TrueNAS refused the API key'), { auth: true }));
      }
      for (const m of methods) { const r = await call(m); results[m] = r.error ? { error: r.error } : r.result; }
      done();
    };
    const onMessage = (m) => {
      let o; try { o = JSON.parse(m); } catch { return; }
      if (!jsonrpc && o.msg === 'connected') return run().catch(done);
      if (!jsonrpc && o.msg === 'failed') return done(new Error('TrueNAS refused the connection'));
      const key = o.id != null ? String(o.id) : null;
      if (key && want.has(key)) { const ok = want.get(key); want.delete(key); ok({ result: o.result, error: o.error || null }); }
    };
    sock.on(socketPath || !secure ? 'connect' : 'secureConnect', () => {
      sock.write(`GET ${path} HTTP/1.1\r\nHost: ${u?.host || 'localhost'}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${crypto.randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    });
    sock.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!open) {
        const end = buf.indexOf('\r\n\r\n'); if (end < 0) return;
        const status = /^HTTP\/1\.1 (\d+)/.exec(buf.subarray(0, end).toString())?.[1];
        if (status !== '101') return done(Object.assign(new Error(`TrueNAS answered ${status || 'something else'} at ${path}`), { status }));
        open = true; buf = buf.subarray(end + 4);
        if (jsonrpc) run().catch(done); else send({ msg: 'connect', version: '1', support: ['1'] });
      }
      try {
        const [frames, rest] = wsRead(buf); buf = rest;
        for (const f of frames) {
          if (f.opcode === 9) { sock.write(wsFrame(f.data.toString(), 10)); continue; }
          if (f.opcode === 8) return done(new Error('TrueNAS closed the connection'));
          if (f.opcode === 1 || f.opcode === 0) { text += f.data.toString(); if (f.fin) { const m = text; text = ''; onMessage(m); } }
        }
      } catch (e) { done(e); }
    });
    sock.on('error', (e) => done(e));
  });
}

// TrueNAS's updates, from wherever its middleware can be reached. { ok, current, latest } on success;
// { unreachable } when the Docker agent has neither the socket nor an API key; { error } otherwise.
export async function trueNasUpdates({ container }) {
  if (!container) {
    let r = await sh('midclt', ['call', 'update.status'], { timeout: 120000 });
    if (r.code !== 0) r = await sh('midclt', ['call', 'update.check_available'], { timeout: 120000 });
    const t = r.code === 0 ? parseTrueNAS(r.stdout) : null;
    return t ? { ok: true, ...t } : { error: `The TrueNAS update check failed${r.stderr ? `: ${r.stderr.trim().split('\n').pop().slice(0, 200)}` : '.'}` };
  }
  const url = process.env.BMHDRIVES_TRUENAS_URL; const apiKey = process.env.BMHDRIVES_TRUENAS_API_KEY; const pin = process.env.BMHDRIVES_TRUENAS_PIN;
  const ways = [];
  if (fs.existsSync(truenasSocket())) ways.push({ socketPath: truenasSocket() });
  if (url && apiKey) {
    // TrueNAS revokes an API key that's sent over plain HTTP, so only an encrypted address takes it.
    if (!/^(wss|https):/i.test(url)) return { error: 'BMHDRIVES_TRUENAS_URL has to start with https:// or wss://: TrueNAS revokes API keys sent unencrypted.' };
    if (pin && !PIN_RE.test(pin)) return { error: 'BMHDRIVES_TRUENAS_PIN isn’t a valid pin (sha256//…).' };
    ways.push({ url, apiKey, pin });
  }
  if (!ways.length) return { unreachable: true };
  let last = null;
  for (const way of ways) {
    for (const path of ['/api/current', '/websocket']) {
      try {
        const { results } = await trueNasSession({ ...way, path, methods: TRUENAS_CALLS });
        const t = parseTrueNAS(results['update.status']?.error ? results['update.check_available'] : results['update.status'] ?? results['update.check_available']);
        const current = t?.current || (typeof results['system.version'] === 'string' ? results['system.version'].replace(/^TrueNAS-(SCALE-)?/, '') : null);
        if (t) return { ok: true, current, latest: t.latest };
        last = new Error('TrueNAS answered, but not with its update status');
      } catch (e) {
        last = e;
        if (e.auth) return { error: e.message };
        if (e.status === '404' || e.status === '400') continue; // the other protocol
        break;
      }
    }
  }
  return { error: `TrueNAS couldn’t be asked for its updates: ${last?.message || 'no answer'}` };
}

// "6.8.12-4-pve" < "6.8.12-5-pve": numbers compared as numbers.
export function versionCompare(a, b) {
  const pa = String(a).split(/[^0-9]+/).filter(Boolean).map(Number); const pb = String(b).split(/[^0-9]+/).filter(Boolean).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) { const d = (pa[i] || 0) - (pb[i] || 0); if (d) return d; }
  return 0;
}

// What kind of machine this is: a VM or a container (Proxmox CT, LXC), and which.
async function virtualization() {
  if (FAKE_PACKAGES) return fakeData()?.virt || null;
  if (process.platform !== 'linux') return null;
  const env = read('/proc/1/environ');
  const container = /container=([a-z-]+)/.exec(env.replace(/\0/g, '\n'))?.[1];
  const r = await sh('systemd-detect-virt', [], { timeout: 5000 });
  const t = r.code === 0 ? r.stdout.trim() : '';
  const CONTAINERS = ['lxc', 'lxc-libvirt', 'openvz', 'systemd-nspawn', 'wsl'];
  // The Docker agent runs in a container of its own: what matters is the machine around it.
  const own = ['docker', 'podman', 'oci'];
  if (t && t !== 'none' && !own.includes(t)) return { kind: CONTAINERS.includes(t) ? 'container' : 'vm', type: t };
  if (container && !own.includes(container)) return { kind: 'container', type: container };
  const product = read('/sys/class/dmi/id/product_name') + ' ' + read('/sys/class/dmi/id/sys_vendor');
  const vm = /KVM|QEMU|VirtualBox|VMware|Hyper-V|Virtual Machine|Xen|Bochs|DigitalOcean|Linode|Vultr|Hetzner|Amazon EC2|Google Compute/i.exec(product);
  return vm ? { kind: 'vm', type: vm[0].toLowerCase() } : null;
}

// What kind of machine this is, learned once at start: a VM, a container, or (null) a machine of its own.
let virtKnown = null;
const learnVirt = () => virtualization().then((v) => { virtKnown = v || { kind: 'machine', type: null }; }).catch(() => { virtKnown = { kind: 'machine', type: null }; });

let fakeCache = null;
function fakeData() {
  if (!FAKE_PACKAGES) return null;
  try { fakeCache = JSON.parse(fs.readFileSync(FAKE_PACKAGES, 'utf8')); } catch { /* keep the last one */ }
  return fakeCache;
}

const hasCmd = (c) => ['/usr/bin', '/bin', '/usr/sbin', '/sbin', '/usr/local/bin'].some((d) => has(path.join(d, c)));
const updatesDir = () => path.join(cfg.state, 'updates');

// The Windows Update script: what is missing (software only: no drivers), as JSON.
const WIN_CHECK = `$ErrorActionPreference='Stop'
$s=New-Object -ComObject Microsoft.Update.Session
$r=$s.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
$list=@(); foreach($u in $r.Updates){ $c=@(); foreach($x in $u.Categories){ $c+=$x.Name }
 if($c -contains 'Upgrades'){ continue }
 $list+=[ordered]@{ title=$u.Title; kb=@($u.KBArticleIDs); severity=$u.MsrcSeverity; categories=$c; cves=@($u.CveIDs); reboot=($u.InstallationBehavior.RebootBehavior -ne 0); eula=$u.EulaAccepted } }
$rb=(Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired') -or (Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending')
[ordered]@{ updates=$list; reboot_pending=$rb } | ConvertTo-Json -Depth 5 -Compress`;
// Installs them: security only, or security and quality updates. Never drivers or feature upgrades
// (the search and the 'Upgrades' category leave those out), and never one whose license still waits
// for someone to accept it: that is the owner's to accept in Windows Update.
const WIN_INSTALL = `param([string]$Mode)
$ErrorActionPreference='Stop'
$s=New-Object -ComObject Microsoft.Update.Session
Write-Output "Searching Windows Update"
$r=$s.CreateUpdateSearcher().Search("IsInstalled=0 and IsHidden=0 and Type='Software'")
$todo=New-Object -ComObject Microsoft.Update.UpdateColl
foreach($u in $r.Updates){ $c=@(); foreach($x in $u.Categories){ $c+=$x.Name }
 if($c -contains 'Upgrades'){ continue }
 if($Mode -eq 'security' -and -not ($c -contains 'Security Updates' -or $u.MsrcSeverity)){ continue }
 if(-not $u.EulaAccepted){ Write-Output "Skipped (its license must be accepted in Windows Update): $($u.Title)"; continue }
 Write-Output "Will install: $($u.Title)"; [void]$todo.Add($u) }
if($todo.Count -eq 0){ Write-Output 'Nothing to install'; exit 0 }
$d=$s.CreateUpdateDownloader(); $d.Updates=$todo; Write-Output "Downloading $($todo.Count) update(s)"; [void]$d.Download()
$i=$s.CreateUpdateInstaller(); $i.Updates=$todo; Write-Output 'Installing'; $res=$i.Install()
for($n=0;$n -lt $todo.Count;$n++){ Write-Output ("{0}: {1}" -f $todo.Item($n).Title, @('Not started','In progress','Installed','Installed with errors','Failed','Stopped')[$res.GetUpdateResult($n).ResultCode]) }
if($res.RebootRequired){ Write-Output 'A restart is needed to finish.' }
if($res.ResultCode -eq 2){ exit 0 } elseif($res.ResultCode -eq 3){ exit 3 } else { exit 1 }`;
const POWERSHELL = () => path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

// Is a reboot needed? Debian and Ubuntu say so in a file; elsewhere, a newer kernel than the running one.
async function rebootNeeded(det, virt) {
  if (det.manager === 'apt' && has('/var/run/reboot-required')) {
    const pkgs = read('/var/run/reboot-required.pkgs').split('\n').filter(Boolean);
    return { required: true, reason: pkgs.length ? `Updated: ${[...new Set(pkgs)].slice(0, 6).join(', ')}` : 'The system asks for a restart' };
  }
  if (det.manager === 'dnf' || det.manager === 'yum') {
    const r = await sh(det.manager, ['-q', 'needs-restarting', '-r'], { timeout: 60000 });
    if (r.code === 1) return { required: true, reason: (r.stdout.split('\n').find((l) => /reboot/i.test(l)) || 'Core libraries or the kernel were updated').trim().slice(0, 200) };
    if (r.code === 0) return { required: false, reason: null };
  }
  if (virt?.kind === 'container') return { required: false, reason: null }; // a container runs its host's kernel
  try {
    const running = os.release();
    const mods = fs.readdirSync('/lib/modules').filter((d) => /^\d/.test(d));
    const flavour = (v) => v.replace(/^[\d.]+-?\d*\.?/, '').replace(/^[^a-z]*/i, '');
    const same = mods.filter((m) => flavour(m) === flavour(running));
    const newest = same.sort(versionCompare).pop();
    if (newest && versionCompare(newest, running) > 0) {
      // Restarted since that kernel came, yet still on the older one: it isn't the kernel this machine
      // boots (pinned, or not the boot loader's default). Another restart wouldn't change that.
      const pinned = det.proxmox || has('/usr/sbin/proxmox-boot-tool') ? await proxmoxPin() : null;
      const boot = bootKernel({ running, newest, pinned, bootedAt: Date.now() - os.uptime() * 1000, installedAt: kernelInstalledAt(newest) });
      if (boot) return { required: false, reason: null, boots_older: boot };
      return { required: true, reason: `Kernel ${newest} is installed; ${running} is running` };
    }
  } catch { /* no modules folder */ }
  return { required: false, reason: null };
}

// When a kernel was installed: its modules folder (or /boot image) is written then.
function kernelInstalledAt(v) {
  for (const f of [`/boot/vmlinuz-${v}`, `/lib/modules/${v}`]) { try { return fs.statSync(f).mtimeMs; } catch { /* next */ } }
  return null;
}
// Proxmox's pinned kernel, from proxmox-boot-tool kernel list ("Pinned kernel:" then the version).
async function proxmoxPin() {
  const r = await sh('proxmox-boot-tool', ['kernel', 'list'], { timeout: 20000 });
  return r.code === 0 ? parseProxmoxPin(r.stdout) : null;
}
export function parseProxmoxPin(text) {
  const m = /Pinned kernel:\s*\n\s*(\S+)/i.exec(String(text || ''));
  return m ? m[1] : null;
}
// A newer kernel is installed but the machine came up on an older one after it arrived: null when a
// restart would still move it to the newer one. { running, newest, pinned, reason } otherwise.
export function bootKernel({ running, newest, pinned, bootedAt, installedAt }) {
  if (pinned && pinned === running) return { running, newest, pinned, reason: 'pinned' };
  if (installedAt && bootedAt && bootedAt > installedAt + 60000) return { running, newest, pinned: pinned || null, reason: 'default' };
  return null;
}

// Running Proxmox guests: a reboot would stop them.
async function proxmoxGuests() {
  const n = async (cmd, col) => {
    const r = await sh(cmd, ['list'], { timeout: 30000 });
    if (r.code !== 0) return 0;
    return r.stdout.split('\n').slice(1).filter((l) => l.trim().split(/\s+/)[col] === 'running').length;
  };
  return (await n('qm', 2)) + (await n('pct', 1));
}

// One check: what is pending, what is security, whether a reboot is needed, and what is installed.
async function checkUpdates({ refresh = true } = {}) {
  const t0 = Date.now();
  const virt = await virtualization();
  if (FAKE_PACKAGES) {
    const f = fakeData() || {};
    const c = f.after && f.updated ? f.after : f.check || {};
    return { result: { manager: 'apt', supported: true, installs: true, modes: ['security', 'all'], pending: [], security: 0, reboot: { required: false, reason: null }, ...c, virt, allowed: UPDATES_ALLOWED, allowed_modes: ALLOWED_MODES, reboots: REBOOTS_ALLOWED, checks: f.checks || [], checked_at: Date.now(), took_ms: Date.now() - t0 }, installed: f.installed || null };
  }
  const sys = system();
  const rel = osRelease(read('/etc/host-os-release') || read('/etc/os-release'));
  const container = has('/.dockerenv') || has('/run/.containerenv');
  const det = detectManager({ platform: sys.platform, rel, container, haApp: supervisor() === 'homeassistant', hasCmd });
  const res = { ...det, os: { id: rel.id || sys.platform, version: rel.version_id || null, codename: rel.codename || null, name: sys.os }, ecosystem: ecosystemFor(rel), virt, allowed: UPDATES_ALLOWED, allowed_modes: ALLOWED_MODES, reboots: REBOOTS_ALLOWED, pending: [], security: 0, reboot: { required: false, reason: null }, advisories: [], error: null };
  let installed = null;
  const fail = (r, what) => { res.error = `${what} failed: ${(r.stderr || r.stdout).trim().split('\n').slice(-2).join(' ').slice(0, 300) || `exit ${r.code}`}`; };
  try {
    if (det.manager === 'apt') {
      const env = { DEBIAN_FRONTEND: 'noninteractive' };
      if (refresh) { const u = await sh('apt-get', ['update', '-q', '-o', 'DPkg::Lock::Timeout=120'], { env, timeout: 600000 }); if (u.code !== 0) fail(u, 'apt-get update'); }
      const s = await sh('apt-get', ['-s', '-o', 'Debug::NoLocking=1', ...(det.proxmox ? ['dist-upgrade'] : ['upgrade', '--with-new-pkgs'])], { env, timeout: 300000 });
      if (s.code === 0) res.pending = parseAptSim(s.stdout); else fail(s, 'apt-get -s');
      const q = await sh('dpkg-query', ['-W', '-f', '${binary:Package}\t${Version}\t${source:Package}\t${source:Version}\t${db:Status-Abbrev}\n'], { timeout: 120000 });
      if (q.code === 0) installed = parseDpkg(q.stdout);
      if (det.proxmox) res.guests = await proxmoxGuests();
    } else if (det.manager === 'dnf' || det.manager === 'yum') {
      const c = await sh(det.manager, ['-q', 'check-update', ...(refresh ? ['--refresh'] : [])], { timeout: 600000 });
      if (c.code === 0 || c.code === 100) res.pending = parseDnfCheck(c.stdout); else fail(c, `${det.manager} check-update`);
      // dnf 4: updateinfo; dnf 5: advisory. With CVE ids, then the security advisories themselves.
      let a = await sh(det.manager, ['-q', 'updateinfo', 'list', '--available', '--with-cve'], { timeout: 300000 });
      if (a.code !== 0) a = await sh(det.manager, ['-q', 'advisory', 'list', '--with-cve'], { timeout: 300000 });
      let s = await sh(det.manager, ['-q', 'updateinfo', 'list', '--available', '--security'], { timeout: 300000 });
      if (s.code !== 0) s = await sh(det.manager, ['-q', 'advisory', 'list', '--security'], { timeout: 300000 });
      res.advisories = [...(a.code === 0 ? parseDnfAdvisories(a.stdout) : []), ...(s.code === 0 ? parseDnfAdvisories(s.stdout).map((x) => ({ ...x, security: true })) : [])];
      const secPkgs = new Set(res.advisories.filter((x) => x.security).map((x) => x.package));
      const rpm = await sh('rpm', ['-qa', '--qf', '%{NAME}\t%{EPOCHNUM}:%{VERSION}-%{RELEASE}\n'], { timeout: 120000 });
      const have = new Map(rpm.stdout.split('\n').map((l) => l.split('\t')).filter((x) => x[1]).map(([n, v]) => [n, v.replace(/^0:/, '')]));
      for (const p of res.pending) { p.security = secPkgs.has(p.name); p.from = have.get(p.name) || null; }
    } else if (det.manager === 'apk') {
      if (refresh) { const u = await sh('apk', ['update', '-q'], { timeout: 300000 }); if (u.code !== 0) fail(u, 'apk update'); }
      const v = await sh('apk', ['version', '-l', '<'], { timeout: 120000 });
      if (v.code === 0) res.pending = parseApkUpgradable(v.stdout); else fail(v, 'apk version');
      installed = parseApkInstalled(read('/lib/apk/db/installed'));
    } else if (det.manager === 'pacman') {
      const c = await sh('checkupdates', [], { timeout: 300000 });
      if (c.missing) res.error = 'Install pacman-contrib for checkupdates, which checks without changing the system.';
      else if (c.code === 0 || c.code === 2) res.pending = parseCheckupdates(c.stdout); else fail(c, 'checkupdates');
    } else if (det.manager === 'zypper') {
      if (refresh) await sh('zypper', ['-q', '--non-interactive', 'refresh'], { timeout: 600000 });
      const u = await sh('zypper', ['-q', '--non-interactive', 'list-updates'], { timeout: 300000 });
      if (u.code === 0) res.pending = parseZypperTable(u.stdout).map((r) => ({ name: r.name, from: r['current version'] || null, to: r['available version'] || null, repo: r.repository || null, security: false }));
      else fail(u, 'zypper list-updates');
      const p = await sh('zypper', ['-q', '--non-interactive', 'list-patches', '--category', 'security'], { timeout: 300000 });
      if (p.code === 0) res.advisories = parseZypperTable(p.stdout).filter((r) => /needed/i.test(r.status || '')).map((r) => ({ id: r.name, severity: (r.severity || '').toLowerCase() || null, package: null, security: true, cve: null }));
    } else if (det.manager === 'softwareupdate') {
      const r = await sh('/usr/sbin/softwareupdate', ['-l'], { timeout: 600000 });
      if (r.code === 0) res.pending = parseSoftwareUpdate(r.stdout + r.stderr); else fail(r, 'softwareupdate -l');
      res.reboot = { required: false, reason: null };
      // macOS updates themselves need the Mac's owner (Apple Silicon asks for their password): only the others install from here.
      res.installs = res.pending.some((p) => !p.restart);
    } else if (det.manager === 'windows') {
      const r = await sh(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_CHECK], { timeout: 900000 });
      const w = r.code === 0 ? parseWindows(r.stdout.trim()) : null;
      if (w) { res.pending = w.updates; res.reboot = { required: w.reboot, reason: w.reboot ? 'Windows is waiting to restart to finish updates' : null }; } else fail(r, 'Windows Update');
    } else if (det.manager === 'truenas') {
      const t = await trueNasUpdates({ container });
      if (t.ok) {
        if (t.latest) res.pending = [{ name: 'TrueNAS', from: t.current || sys.os, to: t.latest, repo: 'TrueNAS', security: false }];
        if (t.current) { res.version = t.current; trueNasVersion = t.current; }
      } else if (t.unreachable) {
        // The Docker agent can't reach TrueNAS's middleware: say where updates come from, and don't guess.
        Object.assign(res, { supported: false, reason: 'truenas_api' });
        if (t.error) res.error = t.error;
      } else res.error = t.error || 'The TrueNAS update check failed.';
    } else if (det.manager === 'unraid') {
      const cur = /version="([^"]+)"/.exec(read('/etc/unraid-version'))?.[1];
      const next = /ENTITY\s+version\s+"([^"]+)"/.exec(read('/tmp/plugins/unRAIDServer.plg'))?.[1];
      if (cur && next && versionCompare(next, cur) > 0) res.pending = [{ name: 'Unraid OS', from: cur, to: next, repo: 'Unraid', security: false }];
    }
    if (det.supported && !['softwareupdate', 'windows', 'truenas', 'unraid'].includes(det.manager)) res.reboot = await rebootNeeded(det, virt);
  } catch (e) { res.error = e.message; }
  // A Docker agent sees its own container, not the machine, so it reports no checks.
  try { res.checks = container ? [] : await securityChecks({ platform: sys.platform, manager: det.manager, virt, container }); } catch (e) { log.warn(`security checks: ${e.message}`); res.checks = []; }
  res.pending = res.pending.slice(0, 2000);
  res.security = res.pending.filter((p) => p.security).length;
  res.checked_at = Date.now(); res.took_ms = Date.now() - t0;
  if (det.installs && det.manager !== 'windows' && det.manager !== 'softwareupdate') res.snapshot = await rootDataset().catch(() => null);
  return { result: res, installed };
}

// ---- security checks ---------------------------------------------------------------------------------
// Read-only checks of how this machine is set up, the kind every hardening guide starts with (CIS and the
// like). Fixed commands and files only, nothing changed, and nothing secret sent: counts and yes or no.
// Each is { id, status: pass | warn | fail | na, detail }. BmhDrives adds what each means and how to fix it.
export function parseSshdT(text) {
  const kv = new Map(String(text || '').split('\n').map((l) => l.trim().toLowerCase().split(/\s+/)).filter((x) => x.length >= 2).map(([k, ...v]) => [k, v.join(' ')]));
  return { root: kv.get('permitrootlogin') || null, password: kv.get('passwordauthentication') || null, empty: kv.get('permitemptypasswords') || null };
}
export function shadowEmpty(text) {
  // Only how many accounts have an empty password field: never names or hashes.
  return String(text || '').split('\n').filter((l) => l.includes(':')).filter((l) => l.split(':')[1] === '').length;
}
export function extraRoot(text) {
  return String(text || '').split('\n').map((l) => l.split(':')).filter((f) => f.length > 3 && f[2] === '0' && f[0] !== 'root').map((f) => f[0]).slice(0, 10);
}
export function nftHasRules(text) {
  const t = String(text || '');
  return /hook input[^\n]*policy drop/.test(t) || t.split('\n').filter((l) => /^\s+(ip|ip6|tcp|udp|ct|iif|meta|counter|accept|drop|reject)\b/.test(l)).length > 3;
}
export function iptablesHasRules(text) {
  const lines = String(text || '').split('\n').filter(Boolean);
  return lines.some((l) => /^-P INPUT (DROP|REJECT)/.test(l)) || lines.filter((l) => /^-A INPUT/.test(l)).length > 0;
}
export function aptAutoUpdates(files) {
  const all = files.join('\n');
  return /APT::Periodic::Unattended-Upgrade\s+"?1"?/.test(all);
}

const WIN_SECURITY = `
$ErrorActionPreference = 'SilentlyContinue'
$o = @{}
try { $m = Get-MpComputerStatus; $o.defender = [bool]($m.AntivirusEnabled -and $m.RealTimeProtectionEnabled) } catch { $o.defender = $null }
try { $p = @(Get-NetFirewallProfile); $o.firewall = [bool](($p | Where-Object { -not $_.Enabled }).Count -eq 0 -and $p.Count -gt 0) } catch { $o.firewall = $null }
try { $b = Get-BitLockerVolume -MountPoint $env:SystemDrive; $o.bitlocker = [string]$b.ProtectionStatus } catch { $o.bitlocker = $null }
try { $o.uac = [int](Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System').EnableLUA } catch { $o.uac = $null }
try { $o.smb1 = [bool](Get-SmbServerConfiguration).EnableSMB1Protocol } catch { $o.smb1 = $null }
try { $o.noauto = [int](Get-ItemProperty 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\WindowsUpdate\\AU').NoAutoUpdate } catch { $o.noauto = 0 }
$o | ConvertTo-Json -Compress
`;

export async function securityChecks({ platform, manager, virt, container }) {
  const out = [];
  const add = (id, status, detail = null) => out.push({ id, status, detail: detail ? String(detail).slice(0, 160) : null });
  if (FAKE_PACKAGES) return (fakeData() || {}).checks || [];
  if (platform === 'windows') {
    const r = await sh(POWERSHELL(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_SECURITY], { timeout: 120000 });
    let w = null; try { w = JSON.parse(r.stdout.trim()); } catch { /* none */ }
    if (!w) return out;
    add('win_defender', w.defender == null ? 'na' : w.defender ? 'pass' : 'fail');
    add('firewall', w.firewall == null ? 'na' : w.firewall ? 'pass' : 'fail');
    add('disk_encryption', w.bitlocker == null ? 'na' : /^(On|1)$/i.test(w.bitlocker) ? 'pass' : 'warn');
    add('win_uac', w.uac == null ? 'na' : w.uac === 1 ? 'pass' : 'fail');
    add('win_smb1', w.smb1 == null ? 'na' : w.smb1 ? 'fail' : 'pass');
    add('auto_updates', w.noauto === 1 ? 'warn' : 'pass');
    return out;
  }
  if (platform === 'macos') {
    const fv = await sh('/usr/bin/fdesetup', ['status'], { timeout: 20000 });
    add('disk_encryption', fv.code !== 0 ? 'na' : /FileVault is On/.test(fv.stdout) ? 'pass' : 'warn');
    const fw = await sh('/usr/libexec/ApplicationFirewall/socketfilterfw', ['--getglobalstate'], { timeout: 20000 });
    add('firewall', fw.code !== 0 && !fw.stdout ? 'na' : /enabled/i.test(fw.stdout) ? 'pass' : 'warn');
    const gk = await sh('/usr/sbin/spctl', ['--status'], { timeout: 20000 });
    add('mac_gatekeeper', !gk.stdout && !gk.stderr ? 'na' : /assessments enabled/.test(gk.stdout + gk.stderr) ? 'pass' : 'fail');
    const sip = await sh('/usr/bin/csrutil', ['status'], { timeout: 20000 });
    add('mac_sip', !sip.stdout ? 'na' : /enabled\./.test(sip.stdout) ? 'pass' : 'fail');
    const au = await sh('/usr/bin/defaults', ['read', '/Library/Preferences/com.apple.SoftwareUpdate', 'CriticalUpdateInstall'], { timeout: 20000 });
    add('auto_updates', au.code !== 0 ? 'warn' : au.stdout.trim() === '1' ? 'pass' : 'warn');
    return out;
  }
  if (platform !== 'linux' && platform !== 'proxmox' && platform !== 'truenas' && platform !== 'unraid' && platform !== 'homeassistant') return out;
  const host = !container && virt?.kind !== 'container';
  // SSH, as sshd itself reads its settings (Include files and Match defaults too).
  if (hasCmd('sshd')) {
    const t = await sh('sshd', ['-T', '-C', 'user=root,host=localhost,addr=127.0.0.1'], { timeout: 20000 });
    const c = t.code === 0 ? parseSshdT(t.stdout) : null;
    if (c?.root) add('ssh_root', c.root === 'yes' ? 'fail' : 'pass', `PermitRootLogin ${c.root}`);
    if (c?.password) add('ssh_password', c.password === 'yes' ? 'warn' : 'pass', `PasswordAuthentication ${c.password}`);
    if (c?.empty) add('ssh_empty', c.empty === 'yes' ? 'fail' : 'pass');
  } else add('ssh_root', 'na');
  // Accounts: an empty password, or a second account with root's user id.
  const shadow = read('/etc/shadow');
  if (shadow) { const n = shadowEmpty(shadow); add('empty_passwords', n ? 'fail' : 'pass', n ? `${n} account${n === 1 ? '' : 's'}` : null); }
  const extra = extraRoot(read('/etc/passwd'));
  add('extra_root', extra.length ? 'fail' : 'pass', extra.length ? extra.join(', ') : null);
  // Updates that install on their own (BmhDrives' own schedule counts too; the server adds that).
  if (manager === 'apt') {
    const dir = '/etc/apt/apt.conf.d';
    let files = []; try { files = fs.readdirSync(dir).map((f) => read(path.join(dir, f))); } catch { /* none */ }
    add('auto_updates', aptAutoUpdates(files) && hasCmd('unattended-upgrade') ? 'pass' : 'warn');
  } else if (manager === 'dnf' || manager === 'yum') {
    let on = false;
    for (const u of ['dnf-automatic-install.timer', 'dnf-automatic.timer', 'dnf5-automatic.timer']) {
      const r = await sh('systemctl', ['is-enabled', u], { timeout: 10000 });
      if (r.stdout.trim() === 'enabled') on = true;
    }
    add('auto_updates', on ? 'pass' : 'warn');
  }
  if (!host) return out;
  // A firewall: ufw, firewalld, Proxmox's, or rules in nftables or iptables.
  let fw = null;
  if (hasCmd('ufw')) { const r = await sh('ufw', ['status'], { timeout: 20000 }); if (/Status: active/.test(r.stdout)) fw = 'ufw'; }
  if (!fw && hasCmd('firewall-cmd')) { const r = await sh('firewall-cmd', ['--state'], { timeout: 20000 }); if (/^running/.test(r.stdout.trim())) fw = 'firewalld'; }
  if (!fw && hasCmd('pve-firewall')) { const r = await sh('pve-firewall', ['status'], { timeout: 20000 }); if (/Status: enabled/.test(r.stdout)) fw = 'Proxmox firewall'; }
  if (!fw && hasCmd('nft')) { const r = await sh('nft', ['list', 'ruleset'], { timeout: 20000 }); if (r.code === 0 && nftHasRules(r.stdout)) fw = 'nftables'; }
  if (!fw && hasCmd('iptables')) { const r = await sh('iptables', ['-S', 'INPUT'], { timeout: 20000 }); if (r.code === 0 && iptablesHasRules(r.stdout)) fw = 'iptables'; }
  add('firewall', fw ? 'pass' : 'warn', fw);
  // The clock: certificates and logs need the right time.
  if (hasCmd('timedatectl')) { const r = await sh('timedatectl', ['show', '-p', 'NTPSynchronized', '--value'], { timeout: 10000 }); if (r.code === 0) add('time_sync', r.stdout.trim() === 'yes' ? 'pass' : 'warn'); }
  // Mandatory access control: AppArmor or SELinux enforcing.
  const aa = read('/sys/module/apparmor/parameters/enabled');
  const se = read('/sys/fs/selinux/enforce');
  add('mac_framework', aa === 'Y' || se === '1' ? 'pass' : se === '0' ? 'warn' : 'warn', aa === 'Y' ? 'AppArmor' : se === '1' ? 'SELinux enforcing' : se === '0' ? 'SELinux permissive' : null);
  // Address space layout randomization, on in every distribution unless someone turned it off.
  const aslr = read('/proc/sys/kernel/randomize_va_space');
  if (aslr) add('aslr', aslr === '2' ? 'pass' : 'fail', `randomize_va_space ${aslr}`);
  return out;
}

let lastInstalledHash = null; // what the server has: the full list goes again only when it changes
let checkHours = 6;
let checkNow = null;
let lastCheck = null;
async function sendCheck({ refresh = true } = {}) {
  const { result, installed } = await checkUpdates({ refresh });
  const list = installed ? installed.slice(0, 20000) : null;
  result.installed_hash = list ? sha256(Buffer.from(JSON.stringify(list))).toString('hex').slice(0, 32) : null;
  result.installed_count = list ? list.length : null;
  const send = (withList) => call('/api/agent/updates', { method: 'POST', body: { ...result, installed: withList ? list : undefined }, timeout: 120000 });
  let out = await send(list && result.installed_hash !== lastInstalledHash);
  if (out?.want_installed && list) out = await send(true);
  if (list) lastInstalledHash = result.installed_hash;
  if (out?.check_hours) checkHours = Math.min(168, Math.max(1, Number(out.check_hours) || 6));
  lastCheck = result;
  log.info(`checked for updates: ${result.pending.length} pending (${result.security} security)${result.reboot?.required ? ', restart needed' : ''}${result.error ? `; ${result.error}` : ''}`);
  return result;
}

async function checkLoop() {
  await sleep(FAKE_PACKAGES ? 1000 : 20000);
  while (!stopping) {
    let wait = checkHours * 3600000;
    try { await sendCheck(); } catch (e) { log.warn(`update check failed: ${e.message}`); wait = e.status === 401 || e.status === 403 ? 3600000 : 600000; }
    await new Promise((resolve) => { const t = setTimeout(resolve, wait); checkNow = () => { clearTimeout(t); resolve(); }; });
    checkNow = null;
  }
}

// ---- running an update -------------------------------------------------------------------------------
// The update runs apart from the agent (its own systemd unit, or a detached process), so restarting
// services, or the agent itself, mid-update can't stop the package manager. Its output goes to a log
// file the agent sends to BmhDrives every few seconds; the exit code lands in a file next to it.
const PKG_NAME = /^[A-Za-z0-9][A-Za-z0-9+._:@-]{0,200}$/;
const runFile = () => path.join(updatesDir(), 'current.json');
// Writes its output and, at the end, its exit code. $1: log, $2: exit file; the rest is the command.
const WRAP = 'log="$1"; ex="$2"; shift 2; echo "== $(date -u +%Y-%m-%dT%H:%M:%SZ) $*" >>"$log"; "$@" >>"$log" 2>&1; echo $? >"$ex.tmp"; mv "$ex.tmp" "$ex"';

// The fixed command for this package manager and mode. `pkgs`: names from this machine's own check.
export function updateCommand(det, mode, pkgs = []) {
  const safe = pkgs.filter((p) => PKG_NAME.test(p));
  const APT_OPTS = '-y -q -o DPkg::Lock::Timeout=300 -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold';
  if (det.manager === 'apt') {
    if (mode === 'security') {
      if (!safe.length) return null;
      return ['sh', '-c', `apt-get update -q -o DPkg::Lock::Timeout=300 && apt-get ${APT_OPTS} install --only-upgrade "$@"`, 'sh', ...safe];
    }
    return ['sh', '-c', `apt-get update -q -o DPkg::Lock::Timeout=300 && apt-get ${APT_OPTS} ${det.proxmox ? 'dist-upgrade' : 'upgrade --with-new-pkgs'}`];
  }
  if (det.manager === 'dnf' || det.manager === 'yum') return [det.manager, '-y', 'upgrade', ...(mode === 'security' ? ['--security'] : [])];
  if (det.manager === 'apk') return ['sh', '-c', 'apk update && apk upgrade --no-interactive'];
  if (det.manager === 'softwareupdate') {
    const labels = pkgs.filter((p) => /^[^-\0\n][^\0\n]{0,200}$/.test(p)); // Apple's labels have spaces
    return labels.length ? ['/usr/sbin/softwareupdate', '--install', ...labels] : null;
  }
  return null;
}

// Snapshot Before Updating: where the system disk is on ZFS (Proxmox's default), a snapshot of it just before
// installing, so a bad update can be rolled back. Only BmhDrives' own snapshots (…@bmhdrives-…) are removed:
// the 3 newest stay.
export const SNAP_PREFIX = 'bmhdrives-';
export function snapshotName(ds, now = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${ds}@${SNAP_PREFIX}${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}${p(now.getSeconds())}`;
}
// From `zfs list -t snapshot -s creation` (oldest first): BmhDrives' own of this dataset beyond the newest `keep`.
export function oldSnapshots(names, ds, keep = 3) {
  const mine = names.filter((n) => n.startsWith(`${ds}@${SNAP_PREFIX}`) && !n.slice(ds.length + 1).includes('@'));
  return mine.slice(0, Math.max(0, mine.length - keep));
}
let rootDs;
async function rootDataset() {
  if (rootDs !== undefined) return rootDs;
  rootDs = null;
  if (process.platform !== 'linux' || !(hasCmd('zfs') || process.env.BMHDRIVES_ZFS_TEST)) return rootDs;
  const r = await sh('findmnt', ['-n', '-o', 'FSTYPE,SOURCE', '/'], { timeout: 10000 });
  const [type, src] = r.stdout.trim().split(/\s+/);
  if (r.code !== 0 || type !== 'zfs' || !/^[\w.:/-]{1,200}$/.test(src || '') || src.startsWith('-')) return rootDs;
  // Only where zfs works here: in a container (a Proxmox CT on ZFS) the dataset shows, but only the host can snapshot it.
  if (virtKnown?.kind === 'container') return rootDs;
  const l = await sh('zfs', ['list', '-H', '-o', 'name', src], { timeout: 15000 });
  if (l.code === 0 && l.stdout.trim() === src) rootDs = src;
  return rootDs;
}
async function snapshotRoot(logFile) {
  const ds = await rootDataset();
  if (!ds) { fs.appendFileSync(logFile, 'No snapshot: the system disk isn’t on ZFS.\n'); return null; }
  const name = snapshotName(ds);
  const r = await sh('zfs', ['snapshot', name], { timeout: 120000 });
  if (r.code !== 0) throw new Error(`Couldn’t take a snapshot before updating, so nothing was installed: ${(r.stderr || r.stdout).trim().split('\n').pop().slice(0, 200)}. To install without one, turn off Snapshot Before Updating in BmhDrives.`);
  fs.appendFileSync(logFile, `Snapshot taken: ${name}\nTo roll back, don’t roll back the running system: start a rescue system (or the installer’s debug shell), import the pool, and run zfs rollback -r ${name}. On Proxmox this also takes /etc/pve back to that time, and a kernel installed since stays on the boot partition: run proxmox-boot-tool refresh after you start again.\n`);
  const l = await sh('zfs', ['list', '-H', '-t', 'snapshot', '-o', 'name', '-s', 'creation', '-d', '1', ds], { timeout: 60000 });
  if (l.code === 0) {
    for (const old of oldSnapshots(l.stdout.split('\n').map((x) => x.trim()).filter(Boolean), ds)) {
      const d = await sh('zfs', ['destroy', old], { timeout: 120000 });
      fs.appendFileSync(logFile, d.code === 0 ? `Removed an older BmhDrives snapshot: ${old}\n` : `Couldn’t remove the older snapshot ${old}.\n`);
    }
  }
  return name;
}

// A run that never wrote its exit code (the machine lost power mid-install, say) and whose output hasn't
// grown for hours is over: it mustn't stop every later update. BmhDrives has marked it failed by then.
const STALE_RUN_H = 6;
export function staleRun(cur, now = Date.now(), stat = (f) => fs.statSync(f, { throwIfNoEntry: false })) {
  if (!cur || cur.sent_done) return false;
  if (cur.exit && stat(cur.exit)) return false; // finished: its result is still being sent
  const since = Math.max(Number(cur.started_at) || 0, stat(cur.log)?.mtimeMs || 0);
  return now - since > STALE_RUN_H * 3600000;
}

// Snapshot Before Updating, just before the package manager runs and only when something waits to install:
// a run that installs nothing would otherwise push out the snapshot taken before a real update.
export async function snapshotFirst(a, run, logFile, waiting) {
  if (a.snapshot !== true || a.restart_only === true) return;
  if (!waiting) { fs.appendFileSync(logFile, 'No snapshot: nothing is waiting to install.\n'); return; }
  run.snapshot = await snapshotRoot(logFile);
}

async function startRun(a) {
  if (!UPDATES_ALLOWED) throw new Error('Updates from BmhDrives aren’t allowed on this machine. To allow them, set BMHDRIVES_UPDATES=allow in the agent’s settings on this machine (or run the install command again with “Allow updates from BmhDrives” on), then restart the agent.');
  // Like new agent code, this runs as root: only over a connection whose identity the install command set up.
  if (!conn.trusted || !conn.url.startsWith('https:')) throw new Error('Updates run only over HTTPS set up by the install command. Install the agent again with the HTTPS command from Add Host in BmhDrives.');
  const mode = a.mode === 'security' ? 'security' : a.mode === 'all' ? 'all' : null;
  const reboot = a.reboot === 'if-needed' && REBOOTS_ALLOWED ? 'if-needed' : 'never';
  const id = String(a.run || '');
  if (!mode || !/^[A-Za-z0-9_-]{4,60}$/.test(id)) throw new Error('The update request isn’t valid.');
  if (!ALLOWED_MODES.includes(mode)) throw new Error('This machine allows only security updates from BmhDrives (BMHDRIVES_UPDATES=security).');
  let cur = null; try { cur = JSON.parse(fs.readFileSync(runFile(), 'utf8')); } catch { /* none */ }
  if (cur && !cur.sent_done && !staleRun(cur)) throw new Error('An update is already running on this machine.');
  if (cur && !cur.sent_done) log.warn(`the update ${cur.id} never finished (no exit code, nothing new in its output for ${STALE_RUN_H} hours): starting a new one`);
  fs.mkdirSync(updatesDir(), { recursive: true, mode: 0o700 });
  const logFile = path.join(updatesDir(), `${id}.log`); const exitFile = path.join(updatesDir(), `${id}.exit`);
  fs.rmSync(exitFile, { force: true }); fs.writeFileSync(logFile, '', { mode: 0o600 });
  const run = { id, mode, reboot, log: logFile, exit: exitFile, started_at: Date.now(), offset: 0, sent_done: false };
  if (FAKE_PACKAGES) {
    const f = fakeData() || {};
    await snapshotFirst(a, run, logFile, (f.check?.pending || []).some((p) => mode === 'all' || p.security));
    const lines = f.log || ['Reading package lists...', 'Setting up openssl ...', 'Done'];
    lines.forEach((l, i) => setTimeout(() => fs.appendFileSync(logFile, `${l}\n`), 200 * (i + 1)));
    setTimeout(() => {
      try { fs.writeFileSync(FAKE_PACKAGES, JSON.stringify({ ...f, updated: (f.exit ?? 0) === 0 })); } catch { /* read-only fake */ }
      fs.writeFileSync(exitFile, String(f.exit ?? 0));
    }, 200 * (lines.length + 2));
    fs.writeFileSync(runFile(), JSON.stringify({ ...run, manager: 'fake' }), { mode: 0o600 });
    watchRun(run);
    return `Started ${mode === 'security' ? 'security updates' : 'all updates'}`;
  }
  if (a.restart_only === true && reboot === 'if-needed') {
    // A restart with nothing to install: no package manager runs, so nothing new installs unannounced.
    fs.appendFileSync(logFile, 'Nothing to install. Restarting if this machine still needs it.\n'); fs.writeFileSync(exitFile, '0');
    fs.writeFileSync(runFile(), JSON.stringify({ ...run, manager: 'restart' }), { mode: 0o600 });
    watchRun(run);
    return 'Restarting';
  }
  const { result } = await checkUpdates({ refresh: false });
  if (!result.supported || !result.installs) throw new Error(result.manager === 'truenas' ? 'TrueNAS updates itself: update it in TrueNAS (System → Update).' : result.manager === 'unraid' ? 'Unraid updates itself: update it in Unraid (Tools → Update OS).' : 'BmhDrives can’t install updates on this system; it only reports them.');
  if (!result.modes.includes(mode)) throw new Error(`This system has no separate security updates: choose all updates.`);
  const pkgs = mode === 'security' ? result.pending.filter((p) => p.security).map((p) => p.name) : result.manager === 'softwareupdate' ? result.pending.filter((p) => !p.restart).map((p) => p.label) : [];
  // Windows and macOS have no ZFS system disk, so only the commands below take one.
  if (result.manager === 'windows') {
    const script = path.join(updatesDir(), 'install.ps1');
    fs.writeFileSync(script, WIN_INSTALL, { mode: 0o600 });
    // cmd writes the exit code once PowerShell is done; the detached cmd outlives an agent restart.
    const ps = `"${POWERSHELL()}" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${script}" -Mode ${mode} >> "${logFile}" 2>&1 & call echo %^ERRORLEVEL% > "${exitFile}"`;
    spawn('cmd.exe', ['/d', '/s', '/c', `"${ps}"`], { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true }).unref();
  } else {
    const cmd = updateCommand(result, mode, pkgs);
    if (!cmd && mode === 'security' && result.manager === 'apt') {
      // Nothing to install: a run that finishes at once, so a schedule doesn't read as failed.
      fs.appendFileSync(logFile, 'No security updates are waiting.\n'); fs.writeFileSync(exitFile, '0');
      fs.writeFileSync(runFile(), JSON.stringify({ ...run, manager: result.manager }), { mode: 0o600 });
      watchRun(run);
      return 'Nothing to install';
    }
    if (!cmd) throw new Error('Nothing here can be installed from BmhDrives.');
    await snapshotFirst(a, run, logFile, mode === 'security' ? pkgs.length > 0 : result.pending.length > 0);
    const env = ['DEBIAN_FRONTEND=noninteractive', 'NEEDRESTART_MODE=a', 'APT_LISTCHANGES_FRONTEND=none', 'LC_ALL=C'];
    if (has('/run/systemd/system') && hasCmd('systemd-run')) {
      // Its own transient unit: outside the agent's service (and its sandbox), so nothing it restarts can stop it.
      const r = await sh('systemd-run', ['--unit', `bmhdrives-update-${id.slice(-12).toLowerCase().replace(/[^a-z0-9]/g, '')}`, '--collect', '--quiet', '--no-block', ...env.flatMap((e) => ['--setenv', e]), '/bin/sh', '-c', WRAP, 'sh', logFile, exitFile, ...cmd], { timeout: 30000 });
      if (r.code !== 0) throw new Error(`Couldn’t start the update: ${(r.stderr || r.stdout).trim().slice(0, 300)}`);
    } else {
      spawn('/bin/sh', ['-c', WRAP, 'sh', logFile, exitFile, ...cmd], { detached: true, stdio: 'ignore', env: { ...process.env, ...Object.fromEntries(env.map((e) => e.split('='))) } }).unref();
    }
  }
  fs.writeFileSync(runFile(), JSON.stringify({ ...run, manager: result.manager, guests: result.guests || 0 }), { mode: 0o600 });
  watchRun(run);
  return `Started ${mode === 'security' ? 'security updates' : 'all updates'}`;
}

// Sends the run's output as it grows, then its result; then checks again and, if asked, restarts.
let watching = null;
function watchRun(run) {
  if (watching === run.id) return;
  watching = run.id;
  (async () => {
    let quietSince = Date.now();
    let saidAt = Date.now();
    for (;;) {
      await sleep(FAKE_PACKAGES ? 300 : 3000);
      let chunk = '';
      try {
        const size = fs.statSync(run.log).size;
        if (size > run.offset) {
          const fd = fs.openSync(run.log, 'r'); const len = Math.min(size - run.offset, 256 * 1024); const b = Buffer.alloc(len);
          fs.readSync(fd, b, 0, len, run.offset); fs.closeSync(fd);
          chunk = b.toString('utf8'); quietSince = Date.now();
        }
      } catch { /* not there yet */ }
      const exitText = read(run.exit);
      const done = exitText !== '' && run.offset + Buffer.byteLength(chunk) >= (fs.statSync(run.log, { throwIfNoEntry: false })?.size || 0);
      // Still going with nothing new to show (Windows Update is silent while it downloads and installs):
      // say so every 5 minutes, so BmhDrives doesn't take the run for one that went quiet.
      const alive = !chunk && !done && Date.now() - saidAt > 5 * 60000;
      if (chunk || done || alive) {
        try {
          const body = { run: run.id, offset: run.offset, log: chunk, ...(run.snapshot ? { snapshot: run.snapshot } : {}) };
          if (done) {
            const exit = Number(exitText.trim());
            const after = await sendCheck({ refresh: false }).catch(() => null);
            Object.assign(body, { done: true, exit, ok: exit === 0, pending: after?.pending.length ?? null, security: after?.security ?? null, reboot_required: Boolean(after?.reboot?.required) });
            // Restart If Needed restarts, running guests or not: Proxmox shuts them down cleanly first and
            // starts the ones set to start at boot again.
            if (run.reboot === 'if-needed' && after?.reboot?.required) body.reboot = 'in a minute';
          }
          const out = await call('/api/agent/os-update', { method: 'POST', body, timeout: 60000 });
          saidAt = Date.now();
          run.offset += Buffer.byteLength(chunk);
          if (done) {
            run.sent_done = true;
            fs.writeFileSync(runFile(), JSON.stringify(run), { mode: 0o600 });
            for (const f of fs.readdirSync(updatesDir())) if (/\.(log|exit)$/.test(f) && !f.startsWith(run.id)) fs.rmSync(path.join(updatesDir(), f), { force: true });
            watching = null;
            if (body.reboot === 'in a minute' && out?.reboot !== false) scheduleReboot();
            return;
          }
          fs.writeFileSync(runFile(), JSON.stringify(run), { mode: 0o600 });
        } catch (e) { log.warn(`sending update progress failed: ${e.message}`); }
      }
      // Some systems never write the exit code (killed by a reboot): after six quiet hours, give up watching.
      if (Date.now() - quietSince > STALE_RUN_H * 3600000 && staleRun(run)) { watching = null; return; }
    }
  })();
}

function scheduleReboot() {
  log.info('restarting this machine in a minute to finish the updates');
  if (FAKE_PACKAGES) return;
  if (process.platform === 'win32') { spawn('shutdown.exe', ['/r', '/t', '60', '/c', 'BmhDrives: restarting to finish updates'], { detached: true, stdio: 'ignore', windowsHide: true }).unref(); return; }
  if (has('/run/systemd/system') && hasCmd('systemd-run')) { spawn('systemd-run', ['--on-active=60', '--collect', '--quiet', 'systemctl', 'reboot'], { detached: true, stdio: 'ignore' }).unref(); return; }
  spawn('shutdown', ['-r', '+1'], { detached: true, stdio: 'ignore' }).unref();
}

// After a restart: go on sending a run that was still going.
function resumeRun() {
  try {
    const run = JSON.parse(fs.readFileSync(runFile(), 'utf8'));
    if (run && !run.sent_done && run.id) watchRun(run);
  } catch { /* none */ }
}

async function run(c) {
  const a = c.args || {};
  if (c.action === 'update') return update(a);
  if (c.action === 'test') { await startTest(a.device, a.kind); return `Started a ${a.kind} self-test on ${a.device?.name}`; }
  if (c.action === 'abort') { await abortTest(a.device); return `Stopped the self-test on ${a.device?.name}`; }
  if (c.action === 'report') { if (a.fresh !== false) freshScan = true; return 'Reading now'; }
  if (c.action === 'updates_check') {
    if (CHECKS_OFF) throw new Error('Update checks are turned off on this machine.');
    if (checkNow) checkNow(); else sendCheck().catch((e) => log.warn(`update check failed: ${e.message}`));
    return 'Checking for updates';
  }
  if (c.action === 'os_update') return startRun(a);
  if (c.action === 'surface_scan') {
    if (DRIVES_OFF) throw new Error('Drives are off on this machine.');
    if (a.mode === 'write' && !WRITE_SCANS) throw new Error('Write scans aren’t allowed on this machine: set BMHDRIVES_WRITE_SCANS=allow for its agent and restart it. Nothing was written.');
    return (await startScan(a)).message;
  }
  if (c.action === 'surface_scan_stop') return stopScan(a.id).message;
  if (c.action === 'power') {
    // Which of the listed drives are spun down, without waking any: their positions, as "0,3".
    const asleep = [];
    for (const [i, d] of (a.devices || []).entries()) if ((await powerState(d)) === 'standby') asleep.push(i);
    return asleep.join(',');
  }
  throw new Error(`Unknown command “${c.action}”. Update the agent.`);
}

async function pollLoop() {
  while (!stopping) {
    try {
      const out = await call('/api/agent/poll?wait=25', { timeout: 70000 });
      let again = false;
      for (const c of out?.commands || []) {
        log.info(`command: ${c.action}${c.args?.device ? ` ${c.args.device.name}` : ''}`);
        let ok = true; let message;
        try { message = await run(c); } catch (e) { ok = false; message = e.message; log.warn(`command ${c.action} failed: ${e.message}`); }
        await call('/api/agent/result', { method: 'POST', body: { id: c.id, ok, message } }).catch((e) => log.warn(`sending a result failed: ${e.message}`));
        if (afterResult) { const f = afterResult; afterResult = null; f(); return; }
        if (c.action !== 'power') again = true; // a power check needs no fresh report
      }
      // Report soon after a command, so a started test or fresh readings show quickly.
      if (again) soon(4000);
    } catch (e) {
      if (stopping) break;
      log.warn(`connecting to ${conn.url} failed: ${e.message}`);
      await sleep(await pause(e));
    }
  }
}

async function main() {
  fromEnroll = !cfg.key;
  await ensureKey();
  const v = DRIVES_OFF ? null : await smartctlVersion().catch(() => null);
  const how = conn.url.startsWith('https:') ? (conn.pin ? 'encrypted, pinned key' : 'encrypted') : 'not encrypted';
  log.info(`BmhDrives agent ${VERSION} reporting to ${conn.url} (${how})${v ? `, smartctl ${v}` : ''}`);
  if (!conn.url.startsWith('https:')) log.warn('the connection isn’t encrypted: use the HTTPS command from Add Host in BmhDrives, or Update on the Hosts page');
  if (!v && !DRIVES_OFF) log.warn('smartctl wasn’t found. Install smartmontools 7 or newer, or set SMARTCTL to its path.');
  if (DRIVES_OFF) log.info('drives are off on this machine (BMHDRIVES_DRIVES=off): it reports its updates only');
  log.info(UPDATES_ALLOWED ? `updates from BmhDrives are allowed on this machine (${ALLOWED_MODES.length === 1 ? 'security updates only' : 'security and all updates'}${REBOOTS_ALLOWED ? '' : ', never restarting'})` : 'updates from BmhDrives aren’t allowed on this machine (BMHDRIVES_UPDATES=allow allows them): it only reports them');
  resumeRun();
  scanCap = !DRIVES_OFF && await scanSupported().catch(() => false);
  if (scanCap) log.info(WRITE_SCANS ? 'burn-in surface scans are allowed here, write scans too (BMHDRIVES_WRITE_SCANS=allow)' : 'burn-in surface scans are allowed here, read-only (BMHDRIVES_WRITE_SCANS=allow allows write scans, which erase the drive)');
  // A surface scan that moves on or finishes is reported soon, so its burn-in goes on to its next step.
  onScanChange(() => soon(2000));
  await learnVirt();
  await Promise.all([reportLoop(), pollLoop(), CHECKS_OFF ? null : checkLoop()]);
}

// BMHDRIVES_IMPORT_ONLY: loaded by the tests, which call checkMove without starting the agent.
if (!process.env.BMHDRIVES_IMPORT_ONLY) {
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { stopping = true; log.info('stopping'); process.exit(0); });
  main().catch((e) => { log.error(e.stack || e.message); process.exit(1); });
}

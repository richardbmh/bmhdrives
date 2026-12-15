#!/usr/bin/env node
// BmhDrives agent: reads this machine's drives with smartctl and reports them to a BmhDrives server.
// It only makes outgoing connections: commands (run or stop a self-test, read now) are picked up by
// long-polling the server, so no port needs to be opened on this machine.
//
// Settings come from the environment (or, as a Home Assistant app, from /data/options.json):
//   BMHDRIVES_URL     the server's address, such as https://192.168.1.10:8443
//   BMHDRIVES_PIN     the server certificate's key pin (sha256//…), from the install command: the
//                     agent then talks only to the server holding that key, fully encrypted
//   BMHDRIVES_ENROLL  the setup token (bde_…) from Add Agent in BmhDrives: the agent sets itself up
//   BMHDRIVES_KEY     or this host's own agent key (bda_…), from the host's page in BmhDrives
//   BMHDRIVES_NAME    the name to show (default: this machine's name)
//   BMHDRIVES_STATE   folder where the agent keeps its key after setting itself up
//   SMARTCTL          path to smartctl, if it isn't on the PATH
//   LOG_LEVEL         debug, info (default), warn or error
// or from settings.json next to this file (Windows: url, pin, key, enroll, name, state, smartctl,
// log_level, log_file), for anything the environment doesn't set.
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
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, startTest, abortTest, smartctlVersion, system, scan, powerState } from './collector.js';

export const VERSION = '0.5.3';
const CAPS = ['update', 'tls', 'reading', 'power'];
const HA_OPTIONS = '/data/options.json';

function settings() {
  const env = {
    url: process.env.BMHDRIVES_URL, pin: process.env.BMHDRIVES_PIN, key: process.env.BMHDRIVES_KEY, enroll: process.env.BMHDRIVES_ENROLL,
    name: process.env.BMHDRIVES_NAME, state: process.env.BMHDRIVES_STATE, level: process.env.LOG_LEVEL, logFile: null,
  };
  const here = path.dirname(fileURLToPath(import.meta.url));
  const file = path.join(here, 'settings.json');
  if (fs.existsSync(file)) {
    try {
      const o = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
      env.url ||= o.url; env.pin ||= o.pin; env.key ||= o.key; env.enroll ||= o.enroll; env.name ||= o.name; env.state ||= o.state;
      env.level ||= o.log_level; env.logFile = o.log_file || null;
      if (o.smartctl && !process.env.SMARTCTL) process.env.SMARTCTL = o.smartctl;
    } catch (e) { console.error(`${file} couldn’t be read: ${e.message}`); }
  }
  if (fs.existsSync(HA_OPTIONS)) {
    try {
      const o = JSON.parse(fs.readFileSync(HA_OPTIONS, 'utf8'));
      env.url = env.url || o.server_url; env.pin = env.pin || o.server_pin; env.key = env.key || o.agent_key; env.enroll = env.enroll || o.setup_token;
      env.name = env.name || o.name; env.level = env.level || o.log_level; env.state = env.state || '/data';
      if (o.smartctl && !process.env.SMARTCTL) process.env.SMARTCTL = o.smartctl;
    } catch { /* not a Home Assistant app */ }
  }
  return {
    url: String(env.url || '').trim().replace(/\/+$/, ''), pin: String(env.pin || '').trim(), key: String(env.key || '').trim(), enroll: String(env.enroll || '').trim(),
    name: String(env.name || '').trim(), state: env.state || here, level: env.level || 'info', logFile: env.logFile,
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
  log.error('Set BMHDRIVES_URL (such as https://192.168.1.10:8443) and BMHDRIVES_ENROLL (the setup token from Agents in BmhDrives).');
  process.exit(2);
}
const PIN_RE = /^sha256\/\/[A-Za-z0-9+/]{43}=$/;
if (cfg.pin && !PIN_RE.test(cfg.pin)) { log.error('BMHDRIVES_PIN isn’t a valid pin (sha256//…). Copy the install command again from Agents in BmhDrives.'); process.exit(2); }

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
      if (got !== base.pin) return reject(Object.assign(new Error(`the server at ${u.host} doesn’t hold the expected key (pin ${got}). If BmhDrives was reinstalled, copy the install command again from Agents.`), { pinMismatch: true }));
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
    let n = null;
    try { n = (await scan(options.extra || [])).length; } catch { /* no smartctl yet */ }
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
  try {
    r = await collect({ extra: options.extra || [], exclude: options.exclude || [], standby: Boolean(reading.standby), withStorage: options.storage !== false, fresh, scanHours: reading.scan_hours, wakeHours: reading.wake_hours });
  } catch (e) {
    r = { drives: [], error: e.message, system: system() }; // keep the host's details on a failed scan
    log.warn(`reading drives failed: ${e.message}`);
  }
  r.agent_version = VERSION;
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

// How this agent is doing, for the Agents page.
const started = Date.now();
function agentInfo() {
  return {
    version: VERSION, caps: CAPS, url: conn.url, pinned: Boolean(conn.pin), trusted: conn.trusted, node: process.versions.node,
    started_at: started, rss: process.memoryUsage().rss, managed: supervisor(), dir: HERE,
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
  if (!from.trusted && next.pin) throw new Error('A pinned key sent over plain HTTP can’t be trusted. Run the HTTPS install command from Agents in BmhDrives on this machine.');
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
  if (files.length && (!via.url.startsWith('https:') || !via.trusted)) throw new Error('Updates come only over HTTPS set up by the install command. Install the agent again with the HTTPS command from Agents in BmhDrives.');
  const got = [];
  for (const [f, hash] of files) {
    if (!UPDATABLE.has(f) || !/^[a-f0-9]{64}$/.test(String(hash))) throw new Error(`The update lists an unexpected file ${f}.`);
    const r = await request('GET', `/agent/${f}`, { timeout: 60000, base: via });
    if (r.status !== 200) throw new Error(`Downloading ${f} failed (${r.status}).`);
    if (sha256(r.body).toString('hex') !== hash) throw new Error(`${f} didn’t match its checksum, so nothing was changed.`);
    got.push([f, r.body]);
  }
  if (got.length && process.env.BMHDRIVES_NO_SELF_UPDATE) throw new Error('This agent is updated with its app or image, not remotely.');
  for (const [f, b] of got) fs.writeFileSync(path.join(HERE, `${f}.new`), b);
  for (const [f] of got) fs.renameSync(path.join(HERE, `${f}.new`), path.join(HERE, f));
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

async function run(c) {
  const a = c.args || {};
  if (c.action === 'update') return update(a);
  if (c.action === 'test') { await startTest(a.device, a.kind); return `Started a ${a.kind} self-test on ${a.device?.name}`; }
  if (c.action === 'abort') { await abortTest(a.device); return `Stopped the self-test on ${a.device?.name}`; }
  if (c.action === 'report') { if (a.fresh !== false) freshScan = true; return 'Reading now'; }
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
  const v = await smartctlVersion().catch(() => null);
  const how = conn.url.startsWith('https:') ? (conn.pin ? 'encrypted, pinned key' : 'encrypted') : 'not encrypted';
  log.info(`BmhDrives agent ${VERSION} reporting to ${conn.url} (${how})${v ? `, smartctl ${v}` : ''}`);
  if (!conn.url.startsWith('https:')) log.warn('the connection isn’t encrypted: use the HTTPS command from Agents in BmhDrives, or Update on the Agents page');
  if (!v) log.warn('smartctl wasn’t found. Install smartmontools 7 or newer, or set SMARTCTL to its path.');
  await Promise.all([reportLoop(), pollLoop()]);
}

// BMHDRIVES_IMPORT_ONLY: loaded by the tests, which call checkMove without starting the agent.
if (!process.env.BMHDRIVES_IMPORT_ONLY) {
  for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { stopping = true; log.info('stopping'); process.exit(0); });
  main().catch((e) => { log.error(e.stack || e.message); process.exit(1); });
}

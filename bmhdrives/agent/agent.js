#!/usr/bin/env node
// BmhDrives agent: reads this machine's drives with smartctl and reports them to a BmhDrives server.
// It only makes outgoing connections: commands (run or stop a self-test, read now) are picked up by
// long-polling the server, so no port needs to be opened on this machine.
//
// Settings come from the environment (or, as a Home Assistant app, from /data/options.json):
//   BMHDRIVES_URL     the server's address, such as http://192.168.1.10:8097
//   BMHDRIVES_ENROLL  the setup token (bde_…) from Add Agent in BmhDrives: the agent sets itself up
//   BMHDRIVES_KEY     or this host's own agent key (bda_…), from the host's page in BmhDrives
//   BMHDRIVES_NAME    the name to show (default: this machine's name)
//   BMHDRIVES_STATE   folder where the agent keeps its key after setting itself up
//   SMARTCTL          path to smartctl, if it isn't on the PATH
//   LOG_LEVEL         debug, info (default), warn or error
// No dependencies: Node 22 or newer and smartmontools 7 or newer.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { collect, startTest, abortTest, smartctlVersion, system } from './collector.js';

export const VERSION = '0.2.0';
const HA_OPTIONS = '/data/options.json';

function settings() {
  const env = {
    url: process.env.BMHDRIVES_URL, key: process.env.BMHDRIVES_KEY, enroll: process.env.BMHDRIVES_ENROLL,
    name: process.env.BMHDRIVES_NAME, state: process.env.BMHDRIVES_STATE, level: process.env.LOG_LEVEL,
  };
  if (fs.existsSync(HA_OPTIONS)) {
    try {
      const o = JSON.parse(fs.readFileSync(HA_OPTIONS, 'utf8'));
      env.url = env.url || o.server_url; env.key = env.key || o.agent_key; env.enroll = env.enroll || o.setup_token;
      env.name = env.name || o.name; env.level = env.level || o.log_level; env.state = env.state || '/data';
      if (o.smartctl && !process.env.SMARTCTL) process.env.SMARTCTL = o.smartctl;
    } catch { /* not a Home Assistant app */ }
  }
  const here = path.dirname(fileURLToPath(import.meta.url));
  return {
    url: String(env.url || '').trim().replace(/\/+$/, ''), key: String(env.key || '').trim(), enroll: String(env.enroll || '').trim(),
    name: String(env.name || '').trim(), state: env.state || here, level: env.level || 'info',
  };
}

const cfg = settings();
const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const log = Object.fromEntries(Object.keys(LEVELS).map((l) => [l, (msg) => {
  if (LEVELS[l] >= (LEVELS[cfg.level] || 20)) console[l === 'debug' ? 'log' : l](`${new Date().toISOString()} ${l.toUpperCase().padEnd(5)} ${msg}`);
}]));

if (!/^https?:\/\/[^\s]+$/.test(cfg.url) || !(cfg.key.startsWith('bda_') || cfg.enroll.startsWith('bde_'))) {
  log.error('Set BMHDRIVES_URL (such as http://192.168.1.10:8097) and BMHDRIVES_ENROLL (the setup token from Add Agent in BmhDrives).');
  process.exit(2);
}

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

async function enroll() {
  const sys = system();
  const res = await fetch(`${cfg.url}/api/agent/enroll`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': `BmhDrives-Agent/${VERSION}` },
    body: JSON.stringify({ token: cfg.enroll, machine_id: machineId(), name: machineName(), platform: sys.platform }),
    signal: AbortSignal.timeout(30000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(data.error || `${res.status} ${res.statusText}`); e.status = res.status; throw e; }
  cfg.key = data.key;
  try {
    fs.mkdirSync(cfg.state, { recursive: true, mode: 0o700 });
    fs.writeFileSync(keyFile(), data.key, { mode: 0o600 });
  } catch (e) { log.warn(`couldn’t keep the agent key in ${cfg.state} (${e.message}); it is asked for again at the next start`); }
  log.info(`${data.created ? 'set up as a new host' : 'reconnected to host'} “${data.host.name}”`);
}

// The key to use: the one given, or the one kept from setting up, or set up now.
async function ensureKey() {
  if (cfg.key) return;
  const kept = read(keyFile());
  if (kept.startsWith('bda_')) { cfg.key = kept; return; }
  for (;;) {
    try { await enroll(); return; } catch (e) {
      log.warn(`setting up with BmhDrives at ${cfg.url} failed: ${e.message}`);
      await sleep(e.status === 401 ? 300000 : 20000);
    }
  }
}
let fromEnroll = false;
let reenrolling = null;
// A kept key that was revoked (or a host deleted in BmhDrives): set up again with the token.
async function keyRefused() {
  if (!fromEnroll || !cfg.enroll) return false;
  reenrolling ||= enroll().then(() => true, (e) => { log.warn(`setting up again failed: ${e.message}`); return false; }).finally(() => { reenrolling = null; });
  return reenrolling;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let options = { extra: [], exclude: [], storage: true, standby: true };
let nextReport = 0;
let reportNow = null; // resolves the report loop's wait early
let stopping = false;

async function call(path, { method = 'GET', body, timeout = 60000 } = {}) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const res = await fetch(`${cfg.url}${path}`, {
      method, signal: ctl.signal,
      headers: { Authorization: `Bearer ${cfg.key}`, 'User-Agent': `BmhDrives-Agent/${VERSION}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) { const e = new Error(data?.error || `${res.status} ${res.statusText}`); e.status = res.status; throw e; }
    return data;
  } finally { clearTimeout(t); }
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
    r = await collect({ extra: options.extra || [], exclude: options.exclude || [], standby: Boolean(options.standby), withStorage: options.storage !== false, fresh });
  } catch (e) {
    r = { drives: [], error: e.message };
    log.warn(`reading drives failed: ${e.message}`);
  }
  r.agent_version = VERSION;
  const out = await call('/api/agent/report', { method: 'POST', body: r, timeout: 120000 });
  if (out?.options) options = { ...out.options, standby: out.standby ?? out.options.standby };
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

async function run(c) {
  const a = c.args || {};
  if (c.action === 'test') { await startTest(a.device, a.kind); return `Started a ${a.kind} self-test on ${a.device?.name}`; }
  if (c.action === 'abort') { await abortTest(a.device); return `Stopped the self-test on ${a.device?.name}`; }
  if (c.action === 'report') { freshScan = true; return 'Reading now'; }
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
        again = true;
      }
      // Report soon after a command, so a started test or fresh readings show quickly.
      if (again) soon(4000);
    } catch (e) {
      if (stopping) break;
      log.warn(`connecting to ${cfg.url} failed: ${e.message}`);
      await sleep(await pause(e));
    }
  }
}

async function main() {
  fromEnroll = !cfg.key;
  await ensureKey();
  const v = await smartctlVersion().catch(() => null);
  log.info(`BmhDrives agent ${VERSION} reporting to ${cfg.url}${v ? `, smartctl ${v}` : ''}`);
  if (!v) log.warn('smartctl wasn’t found. Install smartmontools 7 or newer, or set SMARTCTL to its path.');
  await Promise.all([reportLoop(), pollLoop()]);
}

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { stopping = true; log.info('stopping'); process.exit(0); });
main().catch((e) => { log.error(e.stack || e.message); process.exit(1); });

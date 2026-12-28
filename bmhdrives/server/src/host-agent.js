// Updates for the machine BmhDrives runs on, when that isn't Home Assistant: BmhDrives installs the
// updates-only agent there itself, after an administrator says yes (or at first start, where the
// deployment asks for it with HOST_UPDATES=auto). The agent then reports that machine's updates like any
// other host, and its row takes the place of This Server on Updates.
//
// It can only do that when it runs with that machine's root: as a Node.js service run by root, or in
// Docker with `pid: host` and privileged mode, where it enters the machine's own namespaces with nsenter.
// Anywhere else it hands back the one command to run there, with a key already made, so nothing waits for
// an approval.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { config } from './config.js';
import { db, settings } from './db.js';
import { HttpError } from './http.js';
import { tlsState } from './tls.js';
import { createHost, newHostKey } from './hosts.js';
import { emit } from './events.js';
import { logger } from './log.js';

const log = logger('host-agent');
const KEY = 'host_agent';
const read = (f) => { try { return fs.readFileSync(f, 'utf8').trim(); } catch { return ''; } };
const has = (f) => { try { fs.accessSync(f); return true; } catch { return false; } };
const inDocker = () => has('/.dockerenv') || has('/run/.containerenv');
// With `pid: host`, process 1 is the machine's own init; without it, the container's (tini, node).
const hostPid = () => ['systemd', 'init'].includes(read('/proc/1/comm'));
const nsenter = () => ['/usr/bin/nsenter', '/bin/nsenter', '/usr/sbin/nsenter'].find(has) || null;
const isRoot = () => typeof process.getuid === 'function' && process.getuid() === 0;
export const machineName = () => read('/etc/host-hostname') || read('/etc/hostname') || 'This Server';

// How BmhDrives can set it up here: 'nsenter' (Docker with the machine's processes), 'direct' (a root
// service on the machine), or null with the reason, and the command to run by hand instead.
export function setupWay() {
  if (process.env.HOST_AGENT_INSTALL === 'off') return { way: null, reason: 'Installing from here is turned off (HOST_AGENT_INSTALL=off). Run the command below on this machine.' };
  if (config.localUpdates) return { way: null, reason: 'homeassistant' };
  if (process.platform !== 'linux') return { way: null, reason: 'Only Linux machines can be set up from here.' };
  if (inDocker()) {
    if (!hostPid()) return { way: null, reason: 'BmhDrives runs in Docker without access to this machine. Add `pid: host` under the bmhdrives service in docker-compose.yml and run docker compose up -d, or run the command below on this machine.' };
    if (!nsenter()) return { way: null, reason: 'This image has no nsenter. Run the command below on this machine.' };
    if (!isRoot()) return { way: null, reason: 'BmhDrives doesn’t run as root in its container. Run the command below on this machine.' };
    return { way: 'nsenter' };
  }
  if (!isRoot()) return { way: null, reason: 'BmhDrives doesn’t run as root on this machine. Run the command below on it, as root.' };
  return { way: 'direct' };
}

// The address the machine reaches BmhDrives at, from itself: HTTPS with the served key pinned whenever
// HTTPS is on, your own certificate too (the pin replaces the name check, so 127.0.0.1 is fine). Updates
// install only over HTTPS that the install command set up, so plain HTTP would leave it report-only.
function serverUrl() {
  if (tlsState.enabled && tlsState.pin) return { url: `https://127.0.0.1:${config.httpsPublicPort || tlsState.port}`, pin: tlsState.pin };
  return { url: `http://127.0.0.1:${config.httpPort}`, pin: null };
}

// The command to run on the machine. With `key` null the key isn't written into it: BmhDrives passes it in
// the installer's environment instead, which only root reads, where a command line shows in the process list.
function installCommand(key) {
  const { url, pin } = serverUrl();
  const curl = pin ? `curl -fsSLk --pinnedpubkey ${pin}` : 'curl -fsSL';
  const q = (v) => (/^[A-Za-z0-9._-]+$/.test(v) ? v : `'${String(v).replace(/'/g, "'\\''")}'`);
  const vars = [`BMHDRIVES_URL=${url}`, pin && `BMHDRIVES_PIN=${pin}`, key && `BMHDRIVES_KEY=${key}`, `BMHDRIVES_NAME=${q(machineName())}`, 'BMHDRIVES_DRIVES=off', 'BMHDRIVES_UPDATES=allow'].filter(Boolean);
  return `${curl} ${url}/agent/install.sh | ${vars.join(' ')} sh`;
}

// "running" kept from before BmhDrives restarted: the installer went with it (it runs in BmhDrives'
// container or service), so it ended there, and setting up again is allowed.
const INTERRUPTED = 'BmhDrives restarted before the install finished. Set up updates again.';
const current = (s) => (s?.status === 'running' && !running ? { ...s, status: 'error', log: `${s.log || ''}\n${INTERRUPTED}`.trim() } : s);

export async function setupState() {
  const s = current(await settings.get(KEY, null));
  const w = setupWay();
  return { can: Boolean(w.way), reason: w.reason || null, status: s?.status || null, log: s?.log || '', started_at: s?.started_at || null, finished_at: s?.finished_at || null, by: s?.by || null };
}

// The host the agent joins as: made once and kept, so asking again gives it a new key, not a second host.
async function agentHost() {
  const s = await settings.get(KEY, null);
  const old = s?.host_id && await db.get('SELECT id FROM hosts WHERE id = ? AND local = 0', [s.host_id]);
  if (old) return { id: old.id, key: await newHostKey(old.id) };
  const made = await createHost(machineName());
  return { id: made.host.id, key: made.key };
}

let running = false;
export async function setUpUpdates({ by = 'an administrator', auto = false } = {}) {
  if (config.localUpdates) throw new HttpError(409, 'Home Assistant’s own updates are on this host already.');
  const prev = current(await settings.get(KEY, null));
  if (running || prev?.status === 'running') throw new HttpError(409, 'The updates agent is being installed on this machine already.');
  const w = setupWay();
  const h = await agentHost();
  const command = installCommand(h.key);
  if (!w.way) {
    // Nothing runs here: the command, with its key, is for whoever runs the machine. The key is shown once
    // and not kept; asking again makes a new one.
    await settings.set(KEY, { host_id: h.id, status: null, by, started_at: Date.now(), log: '' });
    return { started: false, command, reason: w.reason };
  }
  const own = installCommand(null);
  const argv = w.way === 'nsenter' ? [nsenter(), '-t', '1', '-m', '-u', '-i', '-n', '-p', '--', '/bin/sh', '-c', own] : ['/bin/sh', '-c', own];
  const state = { host_id: h.id, status: 'running', by, auto, started_at: Date.now(), log: '' };
  await settings.set(KEY, state);
  running = true;
  log.info(`installing the updates agent on this machine (${w.way}), asked by ${by}`);
  const p = spawn(argv[0], argv.slice(1), { env: { PATH: '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin', LC_ALL: 'C', BMHDRIVES_KEY: h.key }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  // The key is in the command; it never goes into the log.
  const add = (b) => { out = (out + String(b).split(h.key).join('bda_…')).slice(-20000); };
  p.stdout.on('data', add); p.stderr.on('data', add);
  const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch { /* gone */ } }, 10 * 60000);
  const save = () => settings.set(KEY, { ...state, log: out }).catch(() => {});
  const tick = setInterval(save, 2000);
  p.on('close', async (code) => {
    clearTimeout(timer); clearInterval(tick); running = false;
    const ok = code === 0;
    await settings.set(KEY, { ...state, log: out, status: ok ? 'done' : 'error', finished_at: Date.now() });
    const host = await db.get('SELECT * FROM hosts WHERE id = ?', [h.id]);
    await emit('agent_update', { level: ok ? 'positive' : 'warning', host, title: ok ? `Updates set up on ${machineName()}` : `Setting up updates on ${machineName()} failed`, message: ok ? '' : out.trim().split('\n').slice(-3).join('\n') });
    log[ok ? 'info' : 'warn'](`updates agent install ${ok ? 'finished' : `failed (exit ${code})`}`);
  });
  p.on('error', async (e) => { clearTimeout(timer); clearInterval(tick); running = false; await settings.set(KEY, { ...state, log: `${out}\n${e.message}`, status: 'error', finished_at: Date.now() }); });
  return { started: true };
}

// New deployments ask for it with HOST_UPDATES=auto: once, at first start, where BmhDrives can do it and
// the machine has no agent yet.
export async function autoSetUp() {
  if (String(process.env.HOST_UPDATES || '').toLowerCase() !== 'auto' || config.localUpdates) return;
  if (await settings.get(KEY, null)) return;
  if (!setupWay().way) return;
  const name = machineName().toLowerCase();
  const hosts = await db.all('SELECT hostname, agent_info FROM hosts WHERE local = 0');
  if (hosts.some((x) => String(x.hostname || '').toLowerCase() === name && String(x.agent_info || '').includes('packages'))) return;
  try { await setUpUpdates({ by: 'first start (HOST_UPDATES=auto)', auto: true }); } catch (e) { log.warn(`couldn’t set up updates on this machine: ${e.message}`); }
}

// Reads drives on this machine with smartctl, starts and stops self-tests and burn-in surface scans,
// and describes the host and its storage (RAID, ZFS pools, volumes). Shared by the BmhDrives server (its own drives,
// no agent needed) and the BmhDrives agent: keep both copies identical (tools/sync-collector.mjs).
// No dependencies: Node's own modules only.
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';

const IS_WIN = process.platform === 'win32';
const WIN_SMARTCTL = 'C:\\Program Files\\smartmontools\\bin\\smartctl.exe';

export function smartctlPath() {
  if (process.env.SMARTCTL) return process.env.SMARTCTL;
  if (IS_WIN && fs.existsSync(WIN_SMARTCTL)) return WIN_SMARTCTL;
  return 'smartctl';
}

// Runs a program without a shell (arguments are never parsed as shell text).
function run(cmd, args, { timeout = 120000, maxBuffer = 32 * 1024 * 1024 } = {}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout, maxBuffer, windowsHide: true }, (err, stdout, stderr) => {
      const code = err && typeof err.code === 'number' ? err.code : err ? -1 : 0;
      resolve({ code, stdout: String(stdout || ''), stderr: String(stderr || ''), missing: err?.code === 'ENOENT' });
    });
  });
}

const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
// Device names and types come from smartctl's own scan or the owner's settings; still, only allow
// plain device-like text so nothing odd reaches smartctl's argument list.
// A leading dash would make the name an option to smartctl.
const SAFE = /^(?!-)[\w./:,+\-\\[\]]{1,200}$/;
const safeDev = (d) => d && SAFE.test(d.name || '') && (!d.type || SAFE.test(d.type));

export async function smartctlVersion() {
  const r = await run(smartctlPath(), ['--version'], { timeout: 15000 });
  if (r.missing) return null;
  const m = /smartctl\s+(\d+\.\d+)/i.exec(r.stdout);
  return m ? m[1] : 'unknown';
}

// Every drive smartctl can open. extra: [{ name, type }] for drives the scan can't find
// (behind a RAID card, for example: { name: '/dev/sda', type: 'megaraid,0' }).
export async function scan(extra = []) {
  const r = await run(smartctlPath(), ['--scan-open', '--json=c'], { timeout: 60000 });
  if (r.missing) throw Object.assign(new Error('smartctl isn’t installed on this machine. Install smartmontools.'), { code: 'NO_SMARTCTL' });
  const j = parse(r.stdout);
  // A failed listing (timeout, no permission) is not "no drives": without this, every drive would be marked missing.
  // No list and no error from smartctl means no drives.
  if (!j || (!Array.isArray(j.devices) && r.code & 3)) throw new Error(`Listing the drives failed: ${r.stderr.trim() || `smartctl exited with code ${r.code}`}`);
  const out = [];
  const seen = new Set();
  let found = j.devices || [];
  if (process.platform === 'darwin' && found.some((d) => String(d.name || '').startsWith('IOService:'))) {
    // On Apple silicon the scan names the internal SSD by an IOService path that can't be passed on
    // safely; smartctl reads the same disk as /dev/diskN. Use the Mac's physical disks instead
    // (internal and external; an external disk without SMART pass-through is skipped when read).
    const dl = await run('diskutil', ['list', 'physical'], { timeout: 15000 });
    const disks = [...dl.stdout.matchAll(/^(\/dev\/disk\d+) \((?:internal|external)[^)]*\):/gm)].map((m) => ({ name: m[1] }));
    found = [...disks, ...found.filter((d) => !String(d.name || '').startsWith('IOService:') && !disks.some((x) => x.name === d.name))];
  }
  for (const d of [...found, ...extra]) {
    if (!safeDev(d)) continue;
    const k = `${d.name}|${d.type || ''}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push({ name: d.name, type: d.type || null, info_name: d.info_name || d.name, protocol: d.protocol || null });
  }
  return out;
}

// The full smartctl report for one drive. standby: true leaves sleeping drives asleep.
export async function readDrive(dev, { standby = false } = {}) {
  if (!safeDev(dev)) return { device: dev, error: 'Invalid device name.' };
  const args = ['-x', '--json=c'];
  if (dev.type) args.push('-d', dev.type);
  if (standby) args.push('-n', 'standby,3');
  args.push(dev.name);
  const r = await run(smartctlPath(), args);
  const j = parse(r.stdout);
  if (standby && r.code === 3 && !j?.ata_smart_attributes && !j?.nvme_smart_health_information_log) return { device: dev, asleep: true };
  // smartctl's exit code is a bit mask: bit 0/1 mean it couldn't read the drive at all; the higher
  // bits describe the drive's health and still come with a full JSON report.
  if (!j || (r.code & 3 && !j.smart_status && !j.ata_smart_attributes && !j.nvme_smart_health_information_log && !j.scsi_error_counter_log)) {
    const msg = j?.smartctl?.messages?.map((m) => m.string).join(' ') || r.stderr.trim() || `smartctl exited with code ${r.code}`;
    return { device: dev, error: msg.slice(0, 500) };
  }
  // Apple's SSDs don't report their size to smartctl; macOS knows it.
  if (process.platform === 'darwin' && !j.user_capacity?.bytes && !j.nvme_total_capacity && /^\/dev\/disk\d+$/.test(dev.name)) {
    const di = await run('diskutil', ['info', dev.name], { timeout: 15000 });
    const bytes = Number(/Disk Size:.*\((\d+) Bytes\)/.exec(di.stdout)?.[1]);
    if (bytes > 0) j.user_capacity = { bytes };
  }
  return { device: dev, smart: j, exit_code: r.code };
}

// Whether a drive is spun down, asked without waking it: with -n standby,3 smartctl stops with
// exit code 3 instead of spinning the drive up.
export async function powerState(dev) {
  if (!safeDev(dev)) return 'unknown';
  const args = ['-i', '-n', 'standby,3', '--json=c'];
  if (dev.type) args.push('-d', dev.type);
  args.push(dev.name);
  const r = await run(smartctlPath(), args, { timeout: 30000 });
  if (r.missing) return 'unknown';
  return r.code === 3 ? 'standby' : r.code & 3 ? 'unknown' : 'active';
}

export async function startTest(dev, kind) {
  if (!safeDev(dev)) throw new Error('Invalid device name.');
  if (!['short', 'long', 'conveyance'].includes(kind)) throw new Error('Choose a short, long or conveyance test.');
  const args = ['-t', kind, '--json=c'];
  if (dev.type) args.push('-d', dev.type);
  args.push(dev.name);
  const r = await run(smartctlPath(), args, { timeout: 60000 });
  const j = parse(r.stdout);
  const msgs = (j?.smartctl?.messages || []).map((m) => m.string).join(' ');
  if (r.code & 3 || /fail|not supported|can't|cannot/i.test(msgs) && !/has begun|started/i.test(r.stdout)) {
    throw new Error(msgs || r.stderr.trim() || 'The drive refused the self-test.');
  }
  return { ok: true, message: msgs || 'Self-test started.' };
}

export async function abortTest(dev) {
  if (!safeDev(dev)) throw new Error('Invalid device name.');
  const args = ['-X', '--json=c'];
  if (dev.type) args.push('-d', dev.type);
  args.push(dev.name);
  const r = await run(smartctlPath(), args, { timeout: 60000 });
  if (r.code & 3) throw new Error(r.stderr.trim() || 'The drive refused to stop the self-test.');
  return { ok: true };
}

// ---- surface scans (burn-in) --------------------------------------------------------------------------
// A burn-in's surface scan reads every block of a drive with badblocks (Linux): read-only, or a write test
// that fills the drive with patterns and reads them back, which erases it. A write scan starts only on a
// drive that is the one asked for (its serial number) and isn't in use: nothing on it is mounted, and it
// isn't part of a ZFS pool, RAID array, LVM, encrypted volume or swap.
const scans = new Map(); // id -> { state, child }
let scanListener = null;
export const onScanChange = (fn) => { scanListener = fn; };
const tell = () => { try { scanListener?.(); } catch { /* the listener's own problem */ } };
export const badblocksPath = () => process.env.BADBLOCKS || 'badblocks';
// Whole disks only, by their kernel name: a scan never goes through a RAID card or a partition.
const WHOLE_DISK = /^\/dev\/(?:sd[a-z]{1,3}|vd[a-z]{1,3}|hd[a-z]{1,3}|xvd[a-z]{1,3}|nvme\d+n\d+)$/;
let canScan = null;
export async function scanSupported() {
  if (process.platform !== 'linux') return false;
  if (canScan == null) { const r = await run(badblocksPath(), ['-V'], { timeout: 15000 }); canScan = !r.missing; }
  return canScan;
}

const IN_USE_FS = { zfs_member: 'a ZFS pool', linux_raid_member: 'a RAID array', LVM2_member: 'LVM', crypto_LUKS: 'an encrypted volume', bcache: 'bcache', ceph_bluestore: 'Ceph', swap: 'swap space' };
// Why a drive can't be written to now: mounted, part of a pool or array, held by another device, or swap.
export async function inUse(name) {
  if (!WHOLE_DISK.test(name || '')) return ['it isn’t a whole disk BmhDrives can scan'];
  const r = await run(process.env.LSBLK || 'lsblk', ['-J', '-p', '-o', 'NAME,TYPE,FSTYPE,MOUNTPOINT', name], { timeout: 15000 });
  if (r.missing) throw new Error('lsblk (util-linux) isn’t installed, so BmhDrives can’t check that the drive is free. Nothing was written.');
  const tree = parse(r.stdout)?.blockdevices;
  if (!Array.isArray(tree) || !tree.length) throw new Error(`lsblk couldn’t read ${name}: ${r.stderr.trim() || 'no answer'}. Nothing was written.`);
  const why = [];
  const swaps = readText('/proc/swaps').split('\n').slice(1).map((l) => l.split(/\s+/)[0]).filter(Boolean);
  const walk = (n, top) => {
    const nm = n.name || '';
    if (n.mountpoint) why.push(`${nm} is mounted at ${n.mountpoint}`);
    if (IN_USE_FS[n.fstype]) why.push(`${nm} is part of ${IN_USE_FS[n.fstype]}`);
    if (!top && !['part', 'disk'].includes(n.type)) why.push(`${nm} (${n.type}) is built on it`);
    if (swaps.includes(nm)) why.push(`${nm} is in use as swap`);
    let holders = [];
    try { holders = fs.readdirSync(`/sys/class/block/${nm.replace(/^\/dev\//, '')}/holders`); } catch { /* not there */ }
    if (holders.length) why.push(`${nm} is held by ${holders.slice(0, 3).join(', ')}`);
    for (const c of n.children || []) walk(c, false);
  };
  for (const n of tree) walk(n, true);
  // The kernel's own answer, which holds inside a container too (where mounts on the host don't show): a disk
  // or partition that's mounted, in a pool or array, or swap is claimed, and opening it exclusively fails.
  // SCAN_PROBE=off: only for the tests, whose drives aren't real.
  if (process.env.SCAN_PROBE !== 'off') {
    const base = name.replace(/^\/dev\//, '');
    let parts = [];
    try { parts = fs.readdirSync(`/sys/class/block/${base}`).filter((x) => x.startsWith(base) && fs.existsSync(`/sys/class/block/${base}/${x}/partition`)); } catch { /* not there */ }
    for (const p of [base, ...parts]) {
      const dev = `/dev/${p}`;
      if (!fs.existsSync(dev)) { why.push(`${dev} can’t be checked from here (it isn’t in this container)`); continue; }
      try { fs.closeSync(fs.openSync(dev, fs.constants.O_RDONLY | fs.constants.O_EXCL)); } catch (e) { if (e.code === 'EBUSY') why.push(`${dev} is in use by the system`); else if (e.code !== 'ENOENT') why.push(`${dev} couldn’t be opened to check it (${e.code})`); }
    }
  }
  return [...new Set(why)];
}

// What badblocks has said so far: which pass, how far, and the read, write and corruption errors.
export function badblocksProgress(text, { mode = 'read', passes = 1 } = {}) {
  const phases = [...String(text).matchAll(/Testing with (?:random )?pattern|Reading and comparing|Checking for bad blocks \(read-only test\)/g)].length;
  const pct = [...String(text).matchAll(/(\d+(?:\.\d+)?)% done/g)].pop();
  const err = [...String(text).matchAll(/\((\d+)\/(\d+)\/(\d+) errors\)/g)].pop();
  const total = mode === 'write' ? 2 * passes : 1;
  const done = Math.max(0, Math.min(total, phases) - 1) + (pct ? Math.min(100, Number(pct[1])) / 100 : 0);
  const phase = [...String(text).matchAll(/(Testing with (?:random )?pattern(?: 0x[0-9a-f]+)?|Reading and comparing|Checking for bad blocks)/g)].pop()?.[1] || null;
  return { percent: Math.round((done / total) * 1000) / 10, phase: phase === 'Checking for bad blocks' ? 'Reading' : phase ? phase.replace(/^Testing with /, 'Writing ').replace(/^Reading and comparing/, 'Reading back') : null, errors: err ? { read: Number(err[1]), write: Number(err[2]), corrupt: Number(err[3]) } : { read: 0, write: 0, corrupt: 0 } };
}

const normSerial = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');
export async function startScan({ id, device, mode = 'read', passes = 1, serial = null } = {}) {
  if (!/^b_[\w-]{1,40}$/.test(id || '')) throw new Error('Invalid burn-in.');
  if (!(await scanSupported())) throw new Error('Surface scans need badblocks (e2fsprogs) on Linux.');
  const name = device?.name;
  if (!safeDev(device) || !WHOLE_DISK.test(name || '')) throw new Error(`${name || 'This drive'} isn’t a whole disk BmhDrives can scan (a drive behind a RAID card can’t be).`);
  if (!['read', 'write'].includes(mode)) throw new Error('Choose a read or write scan.');
  passes = mode === 'write' && Number(passes) === 4 ? 4 : 1;
  if ([...scans.values()].some((s) => s.state.state === 'running' && (s.state.id === id || s.state.device === name))) throw new Error(`A surface scan is already running on ${name}.`);
  if ([...scans.values()].filter((s) => s.state.state === 'running').length >= 8) throw new Error('8 surface scans are already running on this machine.');
  // The drive at this name must be the one chosen: names like /dev/sdb can move to another drive after a restart.
  const info = await readDrive({ name, type: device.type || null });
  const found = normSerial(info.smart?.serial_number);
  if (!found || (serial && found !== normSerial(serial))) throw new Error(`${name} is ${found ? `now the drive with serial ${info.smart.serial_number}` : 'not readable'}, not the one chosen. Nothing was ${mode === 'write' ? 'written' : 'read'}.`);
  if (mode === 'write') {
    const why = await inUse(name);
    if (why.length) throw new Error(`Not started, since a write scan erases the drive: ${why.join('; ')}. Nothing was written.`);
  }
  // badblocks counts blocks in 32 bits: past 16 TiB at 4 KiB blocks, use bigger ones.
  const bytes = Number(info.smart?.user_capacity?.bytes || info.smart?.nvme_total_capacity || 0);
  let block = 4096; while (bytes / block > 4294967295) block *= 2;
  const args = mode === 'write' ? ['-w', '-s', '-v', '-b', String(block), '-e', '1000', ...(passes === 1 ? ['-t', 'random'] : [])] : ['-s', '-v', '-b', String(block), '-e', '1000'];
  args.push(name);
  const state = { id, device: name, mode, passes, state: 'running', percent: 0, phase: null, errors: { read: 0, write: 0, corrupt: 0 }, bad: 0, started_at: Date.now(), finished_at: null, message: null, block };
  const child = spawn(badblocksPath(), args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const entry = { state, child, tail: '', stopping: false };
  scans.set(id, entry);
  let last = 0;
  child.stdout.on('data', (b) => { state.bad += String(b).split('\n').filter((l) => /^\d+$/.test(l.trim())).length; });
  child.stderr.on('data', (b) => {
    entry.tail = (entry.tail + String(b).replace(/\x08+/g, '\n')).slice(-20000);
    Object.assign(state, badblocksProgress(entry.tail, { mode, passes }));
    if (Date.now() - last > 60000) { last = Date.now(); tell(); }
  });
  const finish = (code, signal, err) => {
    if (state.state !== 'running') return;
    state.finished_at = Date.now();
    const said = /Pass completed, (\d+) bad blocks found/.exec(entry.tail);
    if (said) state.bad = Math.max(state.bad, Number(said[1]));
    if (entry.stopping) { state.state = 'stopped'; state.message = 'Stopped from BmhDrives.'; }
    else if (code === 0) { state.state = 'done'; state.percent = 100; state.message = `Pass completed, ${state.bad} bad block${state.bad === 1 ? '' : 's'} found.`; }
    else { state.state = 'failed'; state.message = (err?.message || entry.tail.trim().split('\n').filter(Boolean).pop() || `badblocks stopped (${signal || `exit code ${code}`})`).slice(0, 300); }
    setTimeout(() => scans.delete(id), 6 * 3600000).unref?.();
    tell();
  };
  child.on('error', (e) => finish(-1, null, e));
  child.on('close', (code, signal) => finish(code, signal));
  return { ok: true, message: `Started a ${mode === 'write' ? `${passes === 4 ? 'four-pattern' : 'one-pass'} write` : 'read-only'} surface scan on ${name}` };
}

export function stopScan(id) {
  const s = scans.get(id);
  if (!s || s.state.state !== 'running') return { ok: true, message: 'No surface scan was running.' };
  s.stopping = true;
  s.child.kill('SIGTERM');
  return { ok: true, message: `Stopped the surface scan on ${s.state.device}` };
}

// The scans this machine knows about (running, and finished in the last 6 hours), for its report.
export const scanList = () => [...scans.values()].map((s) => ({ ...s.state, errors: { ...s.state.errors } }));
// A scan dies with this process (or its container): stop it with it, rather than leave it running unseen.
process.once('exit', () => { for (const s of scans.values()) if (s.state.state === 'running') try { s.child.kill('SIGTERM'); } catch { /* gone */ } });

// ---- the host ---------------------------------------------------------------------------------------
const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

export function system() {
  let flavour = process.platform;
  let osName = `${os.type()} ${os.release()}`;
  if (process.platform === 'linux') {
    // In Docker, the host's own files are mounted at /etc/host-os-release and /etc/host-hostname.
    const rel = readText('/etc/host-os-release') || readText('/etc/os-release');
    const pretty = /PRETTY_NAME="?([^"\n]+)"?/.exec(rel);
    if (pretty) osName = pretty[1];
    // TrueNAS SCALE: its own files, or in Docker (where its /etc/os-release still says Debian) its kernel,
    // which the container shares and which is named like 6.6.44-production+truenas.
    const truenas = /truenas/i.test(readText('/etc/version')) || /truenas/i.test(readText('/etc/host-version')) || fs.existsSync('/usr/local/bin/midclt') || /\+truenas/i.test(os.release());
    if (fs.existsSync('/etc/pve')) flavour = 'proxmox';
    else if (truenas) {
      flavour = 'truenas';
      const v = /\d+\.\d+(?:\.\d+)*/.exec(readText('/etc/host-version') || readText('/etc/version'))?.[0];
      if (!/truenas/i.test(osName)) osName = `TrueNAS${v ? ` ${v}` : ''}`;
    }
    else if (fs.existsSync('/etc/unraid-version')) flavour = 'unraid';
    else if (process.env.SUPERVISOR_TOKEN) flavour = 'homeassistant';
    else flavour = 'linux';
  } else if (IS_WIN) {
    flavour = 'windows';
    // "Windows 11 Pro" rather than "Windows_NT 10.0.22631".
    try { if (os.version()) osName = os.version(); } catch { /* older Node */ }
  }
  else if (process.platform === 'darwin') {
    flavour = 'macos';
    const v = /<key>ProductVersion<\/key>\s*<string>([^<]+)<\/string>/.exec(readText('/System/Library/CoreServices/SystemVersion.plist'));
    if (v) osName = `macOS ${v[1]}`;
  }
  return {
    hostname: process.env.BMHDRIVES_HOSTNAME || readText('/etc/host-hostname').trim() || os.hostname(),
    platform: flavour,
    os: osName,
    arch: process.arch,
    docker: fs.existsSync('/.dockerenv'),
    uptime_s: Math.round(os.uptime()),
    cpu: os.cpus()[0]?.model || null,
    memory_bytes: os.totalmem(),
    // How far this machine's clock is from UTC, in minutes: times its tools print (zpool's) are in local time.
    utc_offset_min: -new Date().getTimezoneOffset(),
  };
}

// A Linux RAID array's recovery, resync, reshape or check, from the lines under it in /proc/mdstat:
// "[==>....]  recovery = 12.6% (123/976) finish=85.3min speed=155000K/sec". Only the lines up to the next array count.
export function mdProgress(after) {
  const own = String(after || '').split(/\n(?=md\d+\s*:)/)[0];
  const m = /(recovery|resync|reshape|check)\s*=\s*([\d.]+)%(?:.*?finish\s*=\s*([\d.]+)min)?/.exec(own);
  if (!m) return { progress: null };
  return { progress: m[2], sync: m[1], finish_min: m[3] ? Number(m[3]) : null };
}

// RAID arrays, ZFS pools and volumes with their usage. Best effort: whatever isn't available is left out.
export async function storage() {
  const out = { volumes: [], pools: [], arrays: [] };
  if (process.platform === 'linux') {
    const l = await run(process.env.LSBLK || 'lsblk', ['-J', '-b', '-o', 'NAME,PATH,SIZE,TYPE,MOUNTPOINT,FSTYPE,MODEL,SERIAL,FSUSED,FSSIZE,PKNAME,PARTUUID'], { timeout: 20000 });
    const tree = parse(l.stdout)?.blockdevices || [];
    // Which disk each partition is on, by its path and its partition UUID: pool members are listed by
    // /dev/disk/by-partuuid paths, which say nothing about the drive.
    const diskOf = new Map();
    const walk = (n, disk) => {
      const d = n.type === 'disk' ? n.path || `/dev/${n.name}` : disk;
      if (d) { diskOf.set(n.path || `/dev/${n.name}`, d); if (n.partuuid) diskOf.set(`uuid:${n.partuuid.toLowerCase()}`, d); }
      if (n.mountpoint && n.fssize) out.volumes.push({ name: n.mountpoint, device: n.path, disk: d, fs: n.fstype, size: Number(n.fssize), used: Number(n.fsused) || null });
      for (const c of n.children || []) walk(c, d);
    };
    for (const n of tree) walk(n, null);
    out.disks = tree.filter((n) => n.type === 'disk').map((n) => ({ path: n.path || `/dev/${n.name}`, serial: n.serial || null, model: n.model || null, size: Number(n.size) || null }));
    const md = readText('/proc/mdstat');
    for (const m of md.matchAll(/^(md\d+)\s*:\s*(\w+)(?:\s+\([\w-]+\))*\s+(raid\d+|linear)?\s*(.*)\n\s*(\d+) blocks.*?\[(\d+)\/(\d+)\]\s*\[([U_]+)\]/gm)) {
      out.arrays.push({
        name: m[1], state: m[2], level: m[3] || null, members: m[4].split(/\s+/).filter(Boolean).map((x) => `/dev/${x.replace(/\[\d+\].*$/, '')}`),
        size: Number(m[5]) * 1024, devices: Number(m[6]), active: Number(m[7]), health: m[8].includes('_') ? 'degraded' : 'healthy', ...mdProgress(md.slice(m.index + m[0].length, m.index + m[0].length + 400)),
      });
    }
    const zl = await run('zpool', ['list', '-H', '-p', '-o', 'name,size,alloc,free,health'], { timeout: 20000 });
    if (!zl.missing && zl.code === 0) {
      const zs = await run('zpool', ['status', '-P'], { timeout: 20000 });
      for (const line of zl.stdout.trim().split('\n').filter(Boolean)) {
        const [name, size, alloc, free, health] = line.split('\t');
        const block = zs.stdout.split(/^\s*pool: /m).find((b) => b.startsWith(`${name}\n`)) || '';
        const members = [...block.matchAll(/^\s+(\/dev\/\S+)\s+(\w+)/gm)].map((x) => {
          const uuid = /by-partuuid\/([\w-]+)/.exec(x[1])?.[1];
          let real = null; try { real = fs.realpathSync(x[1]); } catch { /* the link isn't visible here (a container) */ }
          return { path: x[1], state: x[2], disk: (uuid && diskOf.get(`uuid:${uuid.toLowerCase()}`)) || (real && diskOf.get(real)) || null };
        });
        // The scan line, with the lines under it while a resilver or scrub runs ("…, 22.10% done, 03:21:10 to go").
        const sm = /^\s*scan: (.+(?:\n[ \t]+(?![a-z]+:)\S.*)*)/m.exec(block);
        const scan = sm ? sm[1].split('\n').map((x) => x.trim()).join('\n') : null;
        out.pools.push({ name, kind: 'zfs', size: Number(size), used: Number(alloc), free: Number(free), health: health.toLowerCase(), members, scan });
      }
    }
  } else if (IS_WIN) {
    const ps = (cmd) => run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `${cmd} | ConvertTo-Json -Depth 3 -Compress`], { timeout: 30000 });
    const arr = (j) => (Array.isArray(j) ? j : j ? [j] : []);
    const v = parse((await ps('Get-Volume | Where-Object { $_.DriveLetter } | Select-Object DriveLetter,FileSystemLabel,FileSystem,Size,SizeRemaining,HealthStatus')).stdout);
    for (const x of arr(v)) out.volumes.push({ name: `${x.DriveLetter}:`, label: x.FileSystemLabel || null, fs: x.FileSystem, size: x.Size, used: x.Size - x.SizeRemaining, health: String(x.HealthStatus ?? '').toLowerCase() || null });
    const p = parse((await ps('Get-StoragePool -IsPrimordial $false | Select-Object FriendlyName,HealthStatus,OperationalStatus,Size,AllocatedSize')).stdout);
    for (const x of arr(p)) out.pools.push({ name: x.FriendlyName, kind: 'storage-spaces', size: x.Size, used: x.AllocatedSize, health: String(x.HealthStatus ?? '').toLowerCase(), members: [] });
  } else if (process.platform === 'darwin') {
    const df = await run('df', ['-kP'], { timeout: 15000 });
    for (const line of df.stdout.trim().split('\n').slice(1)) {
      const f = line.split(/\s+/);
      if (!f[0]?.startsWith('/dev/')) continue;
      const mount = f.slice(5).join(' ');
      // APFS: the sealed system ("/") and the helper volumes share the Data volume's container.
      // Show the Data volume as the startup disk, and other disks under /Volumes.
      if (mount === '/' || mount === '/Volumes/Recovery' || (mount.startsWith('/System/Volumes/') && mount !== '/System/Volumes/Data')) continue;
      out.volumes.push({ name: mount, label: mount === '/System/Volumes/Data' ? 'Startup Disk' : mount.replace(/^\/Volumes\//, ''), device: f[0], size: Number(f[1]) * 1024, used: Number(f[2]) * 1024 });
    }
  }
  return out;
}

// One full report: every drive, the host, and (optionally) storage.
// With sleeping drives left asleep: listing the drives opens each one, which wakes some models, so
// the list is kept for a few hours (scanHours; fresh: list them again, for Read Now). And a drive
// that has slept through every reading can still be read every wakeHours, so a failing drive isn't
// missed. The default, 0, never wakes a drive: it is read only while it is spinning.
let scanCache = null;
const lastRead = new Map();

export async function collect({ extra = [], standby = false, withStorage = true, exclude = [], fresh = false, scanHours = 6, wakeHours = 0 } = {}) {
  const started = Date.now();
  const key = JSON.stringify(extra);
  const keepMs = Math.max(0, Number(scanHours) || 0) * 3600000;
  const wakeMs = Math.max(0, Number(wakeHours) || 0) * 3600000;
  let found;
  if (standby && !fresh && scanCache?.key === key && started - scanCache.at < keepMs) found = scanCache.devices;
  else { found = await scan(extra); scanCache = { key, at: started, devices: found }; }
  const devices = found.filter((d) => !exclude.includes(d.name));
  const drives = [];
  for (const d of devices) { // one at a time: kinder to busy controllers
    const due = wakeMs > 0 && Date.now() - (lastRead.get(d.name) || 0) > wakeMs;
    const r = await readDrive(d, { standby: standby && !due });
    if (r.smart) lastRead.set(d.name, Date.now());
    drives.push(r);
  }
  return {
    collected_at: Date.now(),
    took_ms: Date.now() - started,
    smartctl: await smartctlVersion(),
    system: system(),
    storage: withStorage ? await storage().catch(() => null) : null,
    drives,
  };
}

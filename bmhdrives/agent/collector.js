// Reads drives on this machine with smartctl, starts and stops self-tests, and describes the host
// and its storage (RAID, ZFS pools, volumes). Shared by the BmhDrives server (its own drives,
// no agent needed) and the BmhDrives agent: keep both copies identical (tools/sync-collector.mjs).
// No dependencies: Node's own modules only.
import { execFile } from 'node:child_process';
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
      if (!/truenas/i.test(osName)) osName = `TrueNAS SCALE${v ? ` ${v}` : ''}`;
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
  };
}

// RAID arrays, ZFS pools and volumes with their usage. Best effort: whatever isn't available is left out.
export async function storage() {
  const out = { volumes: [], pools: [], arrays: [] };
  if (process.platform === 'linux') {
    const l = await run('lsblk', ['-J', '-b', '-o', 'NAME,PATH,SIZE,TYPE,MOUNTPOINT,FSTYPE,MODEL,SERIAL,FSUSED,FSSIZE,PKNAME,PARTUUID'], { timeout: 20000 });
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
        size: Number(m[5]) * 1024, devices: Number(m[6]), active: Number(m[7]), health: m[8].includes('_') ? 'degraded' : 'healthy', progress: (/(recovery|resync|reshape|check)\s*=\s*([\d.]+)%/.exec(md.slice(m.index, m.index + 400)) || [])[2] || null,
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
        const scan = (/scan: (.+)/.exec(block) || [])[1] || null;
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

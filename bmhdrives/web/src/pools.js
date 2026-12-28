// ZFS pools, Linux RAID arrays and Storage Spaces, as a host reports them.

// Healthy is ONLINE for ZFS and healthy (or clean/active) for RAID; anything else needs a look.
export const poolBad = (p) => Boolean(p?.health) && !/^(online|healthy|clean|active)$/i.test(String(p.health));

// Every pool and array of a host, arrays shaped like pools.
export const poolsOf = (st) => [...(st?.pools || []), ...(st?.arrays || []).map((a) => ({ ...a, kind: a.level ? a.level.toUpperCase() : 'RAID', members: (a.members || []).map((m) => (typeof m === 'string' ? { path: m, state: '', disk: m } : m)) }))];

// Nearly full: 90% or more of a pool in use. ZFS slows down well before it's full, and stops writing at the end.
export const poolFull = (p) => p?.size > 0 && p.used != null && p.used / p.size >= 0.9;
export const fullPools = (hosts) => hosts.filter((h) => !h.disabled).flatMap((h) => poolsOf(h.storage).filter(poolFull).map((pool) => ({ host: h, pool })));

// The pools and arrays across hosts that aren't healthy, each with its host.
export const badPools = (hosts) => hosts.filter((h) => !h.disabled).flatMap((h) => poolsOf(h.storage).filter(poolBad).map((pool) => ({ host: h, pool })));

// "The tank pool", but "TheWarehouse pool" when the name already starts with The.
// "The tank pool", but "The BigPool" and "The boot-pool" when the name already says it.
export const poolTitle = (p) => { const word = p.kind === 'zfs' ? 'pool' : 'array'; return `${/^[Tt]he(?:[\s_-]|[A-Z])/.test(p.name) ? '' : 'The '}${p.name}${new RegExp(`${word}$`, 'i').test(p.name) ? '' : ` ${word}`}`; };

// The disk a member path is on, read from the path: /dev/sda3 is on /dev/sda, /dev/nvme0n1p2 on /dev/nvme0n1.
export const diskOfPath = (p) => /^(\/dev\/(?:sd|vd|hd|xvd)[a-z]+)\d*$/.exec(p || '')?.[1] || /^(\/dev\/nvme\d+n\d+)(?:p\d+)?$/.exec(p || '')?.[1] || null;
// The drive a pool member sits on: by the disk the agent resolved for it (agent 1.0.2 and later), by a
// partition of a whole-disk path, or by the serial number in a /dev/disk/by-id name.
export function memberDrive(m, drives = []) {
  if (!m) return null;
  const disk = m.disk || diskOfPath(m.path);
  const byDisk = disk && drives.find((x) => x.device === disk);
  if (byDisk) return byDisk;
  const id = /\/by-id\/[^/]*$/.test(m.path || '') ? m.path.split('/').pop().replace(/-part\d+$/, '') : '';
  return (id && drives.find((x) => x.serial && x.serial.length >= 6 && id.endsWith(`_${x.serial}`))) || null;
}

const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
// zpool's scan line in plain words: "scrub repaired 0B in 05:31:51 with 2 errors on Wed Dec 16 22:44:51 2026"
// reads "Last scrub Dec 16: 2 errors, took 5 hr 32 min". Anything else (a scrub or resilver under way)
// is shown as zpool wrote it.
export function scanLine(scan) {
  if (!scan) return null;
  const m = /^(scrub|resilver(?:ed)?) repaired (\S+) in (?:(\d+) days? )?(\d+):(\d+):(\d+) with (\d+) errors? on \w+ (\w+) (\d+) [\d:]+ (\d+)/i.exec(scan.trim());
  if (!m) return scan.charAt(0).toUpperCase() + scan.slice(1);
  const [, kind, repaired, days, hh, mm, , errors, mon, day, year] = m;
  const mins = (Number(days) || 0) * 1440 + Number(hh) * 60 + Number(mm);
  const took = mins >= 60 ? `${Math.floor(mins / 60)} hr${mins % 60 ? ` ${mins % 60} min` : ''}` : `${Math.max(1, mins)} min`;
  const when = new Date(Number(year), MONTHS[mon] ?? 0, Number(day)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(Number(year) !== new Date().getFullYear() ? { year: 'numeric' } : {}) });
  const errs = Number(errors) ? `${errors} error${errors === '1' ? '' : 's'}` : 'no errors';
  const fixed = /^0B?$/i.test(repaired) ? '' : `, ${repaired} repaired`;
  return `Last ${/^scrub/i.test(kind) ? 'scrub' : 'resilver'} ${when}: ${errs}${fixed}, took ${took}`;
}

// A resilver, rebuild, scrub or check under way, as BmhDrives adds it to each pool: "Resilvering, 42% done,
// about 3 hr 10 min left". The estimate is the host's own (agent 1.0.13 on), else from the pace so far.
export const busyPools = (hosts, { rebuildsOnly = false } = {}) => hosts.filter((h) => !h.disabled).flatMap((h) => poolsOf(h.storage).filter((p) => p.rebuild && (!rebuildsOnly || p.rebuild.rebuild)).map((pool) => ({ host: h, pool })));
export function leftText(ms) {
  if (!(ms > 0)) return 'almost done';
  const m = Math.round(ms / 60000);
  if (m < 2) return 'about a minute left';
  if (m < 60) return `about ${m} min left`;
  const h = Math.floor(m / 60);
  if (h < 48) return `about ${h} hr${m % 60 && h < 10 ? ` ${m % 60} min` : ''} left`;
  return `about ${Math.round(h / 24)} days left`;
}
export function progressLine(rb, now = Date.now()) {
  if (!rb) return null;
  const pct = rb.percent != null ? `${rb.percent >= 10 ? Math.floor(rb.percent) : rb.percent.toFixed(1)}% done` : 'started';
  const left = rb.eta_at ? leftText(rb.eta_at - now) : rb.percent != null ? 'working out how long it takes' : null;
  return [rb.label || 'Working', pct, left].filter(Boolean).join(', ');
}

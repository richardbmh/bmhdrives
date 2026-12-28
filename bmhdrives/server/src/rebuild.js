// Pool rebuild watch: a ZFS resilver or a Linux RAID recovery, resync or reshape, with how far it has got
// and about when it ends, and a notification when it's done. Scrubs and RAID checks show their progress
// too, but finishing one isn't news (a scrub's errors already are, through the pool's health).
//
// The estimate is the host's own where it gives one (zpool's "to go", mdadm's "finish="), from agent 1.0.13
// on. Otherwise it comes from how fast the percent has moved between reports.
import { settings } from './db.js';
import { emit } from './events.js';

const REBUILD = new Set(['resilver', 'recovery', 'resync', 'reshape', 'rebuild']);
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const KIND_WORD = { resilver: 'Resilvering', scrub: 'Scrubbing', recovery: 'Rebuilding', resync: 'Resyncing', reshape: 'Reshaping', check: 'Checking', rebuild: 'Rebuilding' };

// "Sun Dec 28 10:00:01 2026", as zpool writes it, in the host's local time. Agents from 1.0.14 say how far
// their clock is from UTC (utc_offset_min); without it the time is read as this server's, which is right only
// when both are in the same time zone.
export function zpoolDate(s, offsetMin = null) {
  const m = /(\w{3})\s+(\d{1,2})\s+(\d{1,2}):(\d{2}):(\d{2})\s+(\d{4})/.exec(s || '');
  if (!m || MONTHS[m[1].toLowerCase()] == null) return null;
  const parts = [Number(m[6]), MONTHS[m[1].toLowerCase()], Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5])];
  const t = Number.isFinite(offsetMin) ? Date.UTC(...parts) - offsetMin * 60000 : new Date(...parts).getTime();
  return Number.isFinite(t) ? t : null;
}

// What a pool or array is doing now: { kind, percent, eta_s, since } while a resilver, scrub, recovery,
// resync, reshape or check runs; null otherwise.
export function parseProgress(p, offsetMin = null) {
  if (!p) return null;
  if (p.kind === 'zfs' || p.scan) {
    const scan = String(p.scan || '');
    const head = /^\s*(resilver|scrub)\b[^\n]*?in progress since ([^\n]+)/i.exec(scan);
    if (!head) return null;
    const pct = /([\d.]+)%\s*done/i.exec(scan);
    const togo = /(?:(\d+)\s+days?\s+)?(\d+):(\d{2}):(\d{2})\s+to go/i.exec(scan);
    return {
      kind: head[1].toLowerCase(), percent: pct ? Number(pct[1]) : null, since: zpoolDate(head[2], offsetMin),
      eta_s: togo ? (Number(togo[1]) || 0) * 86400 + Number(togo[2]) * 3600 + Number(togo[3]) * 60 + Number(togo[4]) : null,
    };
  }
  if (p.progress == null || p.progress === '') return null;
  // Agents before 1.0.13 don't say which: on a degraded array it's a rebuild, on a healthy one most often
  // the monthly check (Debian's checkarray), whose end isn't news.
  const kind = ['recovery', 'resync', 'reshape', 'check'].includes(p.sync) ? p.sync : String(p.health).toLowerCase() === 'degraded' ? 'rebuild' : 'check';
  return { kind, percent: Number(p.progress), since: null, eta_s: Number.isFinite(Number(p.finish_min)) && p.finish_min != null ? Math.round(Number(p.finish_min) * 60) : null };
}

const took = (ms) => { const m = Math.max(1, Math.round(ms / 60000)); if (m < 60) return `${m} min`; const h = Math.floor(m / 60); if (h < 48) return `${h} hr${m % 60 ? ` ${m % 60} min` : ''}`; return `${Math.round(h / 24)} days`; };

// Called with each report's storage: adds a `rebuild` to every pool or array that's busy (what the web app
// and the metrics show), and says when a rebuild has finished. What's under way is kept per host.
export async function trackRebuilds(host, storage, now = Date.now(), { offsetMin = null } = {}) {
  if (!storage) return storage;
  const key = `rebuilds:${host.id}`;
  const was = await settings.get(key, {});
  const next = {};
  const all = [...(storage.pools || []), ...(storage.arrays || [])];
  for (const p of all) {
    const r = parseProgress(p, offsetMin);
    // A start time in the future can only be a clock or time zone mix-up: when BmhDrives first saw it is used instead.
    if (r?.since && r.since > now + 5 * 60000) r.since = null;
    const prev = was[p.name];
    if (r) {
      const same = prev && prev.kind === r.kind && (r.percent == null || prev.last_pct == null || r.percent >= prev.last_pct - 0.5);
      const e = same ? { ...prev } : { kind: r.kind, first_ts: now, first_pct: r.percent, started_at: r.since || now };
      e.last_ts = now; e.last_pct = r.percent;
      if (r.since) e.started_at = r.since;
      next[p.name] = e;
      // The host's own estimate first; else the pace since BmhDrives first saw it, after 5 minutes of it.
      let eta = r.eta_s != null ? now + r.eta_s * 1000 : null;
      if (eta == null && r.percent != null && e.first_pct != null && r.percent > e.first_pct && now - e.first_ts >= 5 * 60000) {
        const perMs = (r.percent - e.first_pct) / (now - e.first_ts);
        eta = now + (100 - r.percent) / perMs;
      }
      p.rebuild = { kind: r.kind, rebuild: REBUILD.has(r.kind), label: KIND_WORD[r.kind], percent: r.percent, eta_at: eta == null ? null : Math.round(eta), started_at: e.started_at, estimate: r.eta_s != null ? 'host' : eta != null ? 'pace' : null };
      continue;
    }
    if (prev && REBUILD.has(prev.kind)) await rebuildDone(host, p, prev, now);
  }
  if (JSON.stringify(next) !== JSON.stringify(was)) await settings.set(key, next);
  return storage;
}

async function rebuildDone(host, p, prev, now) {
  const { poolTitle, poolBad } = await import('./hosts.js');
  const errors = /with (\d+) errors?/.exec(p.scan || '')?.[1];
  const bad = poolBad(p);
  const lines = [
    `Took about ${took(now - (prev.started_at || prev.first_ts))}${errors != null ? `, with ${Number(errors) ? `${errors} error${errors === '1' ? '' : 's'}` : 'no errors'}` : ''}.`,
    bad ? `It still reads ${String(p.health).toLowerCase()}: check it on the host.` : 'It’s healthy again.',
  ];
  await emit('rebuild_done', {
    level: bad ? 'warning' : 'positive', host, title: `${poolTitle(p)} on ${host.name} finished ${prev.kind === 'resilver' ? 'resilvering' : 'rebuilding'}`, message: lines.join('\n'),
  });
}

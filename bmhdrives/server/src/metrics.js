// Prometheus metrics, for Grafana dashboards: GET /api/metrics with a read API key as the bearer token,
// like the rest of the API. Plain text in Prometheus's exposition format. Names and labels don't change
// between versions, so dashboards keep working.
import { db, parseJson } from './db.js';
import { config } from './config.js';
import { listDrives, counts } from './drives.js';
import { listHosts } from './hosts.js';
import { hostSummary } from './updates.js';
import { modelRate } from './failure-rates.js';
import { powerOverview } from './power.js';

// Pools and arrays as the host reported them, with the rebuild BmhDrives added.
const poolsOf = (st) => [...(st?.pools || []), ...(st?.arrays || []).map((a) => ({ ...a, kind: a.level || 'raid' }))];
const HEALTH = { healthy: 0, replace_soon: 1, unhealthy: 2 };
// Label values: backslash, quote and newline escaped, as the format asks.
const esc = (v) => String(v ?? '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
const labels = (o) => `{${Object.entries(o).filter(([, v]) => v != null && v !== '').map(([k, v]) => `${k}="${esc(v)}"`).join(',')}}`;

class Out {
  constructor() { this.blocks = new Map(); }
  add(name, help, type, lbl, value) {
    if (value == null || value === '' || !Number.isFinite(Number(value))) return;
    if (!this.blocks.has(name)) this.blocks.set(name, { help, type, lines: [] });
    this.blocks.get(name).lines.push(`${name}${lbl ? labels(lbl) : ''} ${Number(value)}`);
  }
  text() {
    return [...this.blocks].map(([name, b]) => [`# HELP ${name} ${b.help}`, `# TYPE ${name} ${b.type}`, ...b.lines].join('\n')).join('\n') + '\n';
  }
}

// The newest reading's attributes for each drive, for sector and error counts.
async function latestAttrs() {
  const rows = await db.all('SELECT r.drive_id, r.attrs FROM readings r JOIN (SELECT drive_id, MAX(ts) AS ts FROM readings GROUP BY drive_id) m ON m.drive_id = r.drive_id AND m.ts = r.ts');
  return new Map(rows.map((r) => [r.drive_id, parseJson(r.attrs, {})]));
}

// A scrape every 15 seconds from Prometheus (or several of them) is answered from the last one for a little
// while: the numbers change only with each host's report, minutes apart.
const CACHE_MS = () => Number(process.env.METRICS_CACHE_MS ?? 20000);
let cached = null; // { at, text } or { at, pending }
export async function metricsText(now = Date.now()) {
  if (cached && now - cached.at < CACHE_MS()) return cached.pending || cached.text;
  const pending = build(now);
  cached = { at: now, pending };
  try { const text = await pending; cached = { at: now, text }; return text; } catch (e) { cached = null; throw e; }
}

async function build(now) {
  const o = new Out();
  const [drives, hosts, c, attrs, power] = await Promise.all([listDrives(), listHosts(), counts(), latestAttrs(), powerOverview(now)]);
  const watts = new Map(power.drives.map((x) => [x.id, x]));
  o.add('bmhdrives_info', 'This BmhDrives server, with its version.', 'gauge', { version: config.version }, 1);
  for (const g of ['healthy', 'replace_soon', 'unhealthy', 'missing']) o.add('bmhdrives_drives', 'Drives by health (virtual disks left out).', 'gauge', { health: g }, c[g]);

  for (const d of drives) {
    if (d.virtual) continue;
    const l = { drive: d.id, name: d.name, host: d.host_name, model: d.model, serial: d.serial, type: d.type, device: d.device };
    o.add('bmhdrives_drive_health', 'Drive health: 0 Healthy, 1 Replace Soon, 2 Unhealthy.', 'gauge', l, HEALTH[d.grade]);
    o.add('bmhdrives_drive_missing', '1 when the drive was missing from its host’s last report.', 'gauge', l, d.missing ? 1 : 0);
    o.add('bmhdrives_drive_asleep', '1 when the drive was asleep (spun down) at its last reading.', 'gauge', l, d.asleep ? 1 : 0);
    o.add('bmhdrives_drive_self_test_running', '1 while a self-test runs on the drive.', 'gauge', l, d.test_running ? 1 : 0);
    o.add('bmhdrives_drive_temperature_celsius', 'Drive temperature at the last reading.', 'gauge', l, d.temp);
    o.add('bmhdrives_drive_power_on_hours', 'Hours the drive has been powered on.', 'gauge', l, d.power_on_hours);
    o.add('bmhdrives_drive_power_cycles', 'Times the drive has been powered on.', 'gauge', l, d.power_cycles);
    o.add('bmhdrives_drive_capacity_bytes', 'Drive size.', 'gauge', l, d.capacity);
    o.add('bmhdrives_drive_read_bytes', 'Data the drive has read, where it reports it.', 'gauge', l, d.bytes_read);
    o.add('bmhdrives_drive_written_bytes', 'Data the drive has written, where it reports it.', 'gauge', l, d.bytes_written);
    o.add('bmhdrives_drive_life_used_percent', 'Share of an SSD’s rated writes used.', 'gauge', l, d.wear_pct);
    o.add('bmhdrives_drive_spare_percent', 'An SSD’s spare blocks left.', 'gauge', l, d.spare_pct);
    const a = attrs.get(d.id) || {};
    o.add('bmhdrives_drive_reallocated_sectors', 'Reallocated sectors (SMART 5).', 'gauge', l, a['5']);
    o.add('bmhdrives_drive_pending_sectors', 'Sectors waiting to be reallocated (SMART 197).', 'gauge', l, a['197']);
    o.add('bmhdrives_drive_uncorrectable_sectors', 'Uncorrectable sectors (SMART 198).', 'gauge', l, a['198']);
    o.add('bmhdrives_drive_crc_errors', 'Interface (cable) errors (SMART 199).', 'gauge', l, a['199']);
    o.add('bmhdrives_drive_media_errors', 'NVMe media and data integrity errors.', 'gauge', l, a.media_errors);
    o.add('bmhdrives_drive_start_stop_count', 'Times a hard drive has spun up (SMART 4).', 'gauge', l, a['4']);
    o.add('bmhdrives_drive_load_cycle_count', 'Head load cycles (SMART 193).', 'gauge', l, a['193']);
    const r = modelRate(d);
    if (r) o.add('bmhdrives_drive_model_failure_rate_percent', 'Yearly failure rate of the drive’s model in Backblaze’s Drive Stats (lifetime table).', 'gauge', l, r.afr);
    const p = watts.get(d.id);
    if (p) {
      o.add('bmhdrives_drive_power_watts', 'Estimated average draw over the last 7 days (Settings → General → Power).', 'gauge', l, p.watts);
      o.add('bmhdrives_drive_asleep_ratio', 'Share of the last 7 days the hard drive was asleep, where it’s watched.', 'gauge', l, p.asleep_share);
      o.add('bmhdrives_drive_spin_ups_per_day', 'Spin-ups a day over the last 7 days.', 'gauge', l, p.spin_ups_per_day);
    }
  }

  for (const h of hosts) {
    const l = { host: h.name, host_id: h.id };
    o.add('bmhdrives_host_up', '1 while the host reports on time.', 'gauge', l, h.disabled ? null : h.offline || !h.last_seen ? 0 : 1);
    o.add('bmhdrives_host_last_report_timestamp_seconds', 'When the host last reported.', 'gauge', l, h.last_report ? Math.round(h.last_report / 1000) : null);
    if (!h.local) {
      const u = await hostSummary(await db.get('SELECT * FROM hosts WHERE id = ?', [h.id])).catch(() => null);
      if (u && u.pending != null) {
        o.add('bmhdrives_host_updates_pending', 'Updates waiting on the host.', 'gauge', l, u.pending);
        o.add('bmhdrives_host_security_updates_pending', 'Security updates waiting on the host.', 'gauge', l, u.security);
        o.add('bmhdrives_host_restart_needed', '1 when the host needs a restart to finish updates.', 'gauge', l, u.reboot?.required ? 1 : 0);
        o.add('bmhdrives_host_urgent_vulnerabilities', 'Exploited, or critical or high with a fix out.', 'gauge', l, u.vulns?.urgent);
      }
    }
    for (const p of poolsOf(h.storage)) {
      const pl = { host: h.name, pool: p.name, kind: p.kind };
      const health = String(p.health || '').toLowerCase();
      o.add('bmhdrives_pool_healthy', '1 when the pool or array is healthy.', 'gauge', pl, health ? (['online', 'healthy', 'clean', 'active'].includes(health) ? 1 : 0) : null);
      o.add('bmhdrives_pool_size_bytes', 'Pool or array size.', 'gauge', pl, p.size);
      o.add('bmhdrives_pool_used_bytes', 'Space used in the pool.', 'gauge', pl, p.used);
      const rb = p.rebuild;
      o.add('bmhdrives_pool_rebuilding', '1 while a resilver or RAID rebuild runs.', 'gauge', pl, rb?.rebuild ? 1 : 0);
      o.add('bmhdrives_pool_scrubbing', '1 while a scrub or RAID check runs.', 'gauge', pl, rb && !rb.rebuild ? 1 : 0);
      if (rb) {
        o.add('bmhdrives_pool_progress_percent', 'How far the running resilver, rebuild, scrub or check has got.', 'gauge', { ...pl, operation: rb.kind }, rb.percent);
        o.add('bmhdrives_pool_progress_remaining_seconds', 'About how long the running operation has left.', 'gauge', { ...pl, operation: rb.kind }, rb.eta_at ? Math.max(0, Math.round((rb.eta_at - now) / 1000)) : null);
      }
    }
  }

  const sp = await db.get("SELECT SUM(status = 'shelf') AS shelf FROM spares");
  const rm = await db.get("SELECT SUM(status NOT IN ('replaced','refused')) AS open FROM rmas");
  o.add('bmhdrives_spares_on_shelf', 'Spare drives on the shelf.', 'gauge', null, sp?.shelf || 0);
  o.add('bmhdrives_warranty_returns_open', 'Warranty returns not yet replaced or refused.', 'gauge', null, rm?.open || 0);
  o.add('bmhdrives_power_watts', 'Estimated draw of all drives.', 'gauge', null, power.watts);
  if (power.cost_month != null) o.add('bmhdrives_power_cost_per_month', `Estimated cost a month of running all drives, in ${power.currency}.`, 'gauge', { currency: power.currency }, power.cost_month);
  return o.text();
}

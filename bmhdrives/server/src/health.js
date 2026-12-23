// Drive health from one `smartctl -x --json` result.
//
// Three grades, from best to worst:
//   healthy       nothing to act on
//   replace_soon  still working, but heading toward failure: plan a replacement
//   unhealthy     failing now: back up and replace
//
// The attribute failure rates come from Scrutiny (MIT, github.com/AnalogJ/scrutiny), which
// derived them from Backblaze's published drive statistics. BmhDrives changes three things:
//   - a non-critical attribute alone can only make a drive "replace soon", never "unhealthy"
//     (vendor-specific normalized values cause false alarms otherwise);
//   - UDMA CRC errors (199) count only while they keep rising: they point at a cable, not the
//     drive, and a one-off count from years ago shouldn't keep the drive flagged;
//   - growth matters: reallocated sectors that rose in the last 30 days, a failed self-test,
//     NVMe wear, high temperature and (optionally) age all feed the grade.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const META = require('./data/attributes.json');

export const GRADES = ['healthy', 'replace_soon', 'unhealthy'];
const worse = (a, b) => (GRADES.indexOf(a) >= GRADES.indexOf(b) ? a : b);

export const DEFAULT_RULES = {
  tempLimitHdd: 55, // °C, HDDs: above this counts as too hot
  tempLimitSsd: 70, // °C, SSD and NVMe
  maxAgeYears: 0, // 0 = off; otherwise "replace soon" once power-on time passes this
  nvmeWearPct: 90, // NVMe/SSD "percentage used" at or above this: replace soon
};

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ataStat = (info, page, offset) => {
  for (const p of info.ata_device_statistics?.pages || []) {
    if (p.number !== page) continue;
    for (const t of p.table || []) if (t.offset === offset && t.flags?.valid !== false) return num(t.value);
  }
  return null;
};

// Seagate packs three counters into attribute 188; the last one is the one that matters.
function transform(id, value, raw, rawString) {
  if (id === 194 || id === 190) return raw & 0xff;
  if (id === 188) {
    const p = String(rawString || '').split(' ').map(Number);
    if (p.length === 3 && p.every(Number.isInteger) && p[2] >= p[1] && p[1] >= p[0]) return p[2];
    return raw;
  }
  return raw;
}

// Attribute numbers whose meaning depends on the maker (mostly SSD wear and life counters).
const VENDOR_IDS = new Set([170, 171, 172, 173, 174, 175, 176, 177, 178, 179, 180, 181, 182, 202, 230, 231, 232, 233, 234, 235, 241, 242, 245, 246, 247, 248, 249, 250, 251, 252]);

function bucketRate(meta, v) {
  for (const [lo, hi, rate] of meta.thresholds || []) if (lo <= v && v <= hi) return rate;
  return null;
}

export function driveType(info) {
  const proto = protocolOf(info);
  if (proto === 'NVMe') return 'nvme';
  const rpm = info.rotation_rate;
  if (rpm === 0) return 'ssd';
  if (typeof rpm === 'number' && rpm > 0) return 'hdd';
  return /ssd|solid state|flash/i.test(`${info.model_name || ''} ${info.model_family || ''}`) ? 'ssd' : 'hdd';
}

export function protocolOf(info) {
  const p = String(info.device?.protocol || '').toUpperCase();
  if (p === 'NVME') return 'NVMe';
  if (p === 'SCSI') return 'SCSI';
  if (p === 'ATA') return 'ATA';
  if (info.nvme_smart_health_information_log) return 'NVMe';
  if (info.ata_smart_attributes) return 'ATA';
  return p || 'unknown';
}

// Who the drive is: model, serial, size, kind. Used to recognise the same drive on every report.
export function identity(info) {
  const proto = protocolOf(info);
  const wwn = info.wwn ? `${info.wwn.naa ?? ''}${(info.wwn.oui ?? 0).toString(16).padStart(6, '0')}${(info.wwn.id ?? 0).toString(16)}` : null;
  return {
    protocol: proto,
    type: driveType(info),
    model: info.model_name || info.scsi_model_name || [info.scsi_vendor, info.scsi_product].filter(Boolean).join(' ') || null,
    family: info.model_family || null,
    vendor: info.scsi_vendor || (info.model_name || '').split(/[\s_-]/)[0] || null,
    serial: info.serial_number || null,
    wwn,
    firmware: info.firmware_version || info.scsi_revision || null,
    capacity: num(info.user_capacity?.bytes) ?? num(info.nvme_total_capacity) ?? null,
    rpm: num(info.rotation_rate) || null,
    form_factor: info.form_factor?.name || null,
    interface: info.interface_speed?.current?.string || info.sata_version?.string || info.nvme_version?.string || null,
    logical_block: num(info.logical_block_size),
    physical_block: num(info.physical_block_size),
    smart_supported: info.smart_support?.available ?? (proto === 'NVMe' ? true : null),
    smart_enabled: info.smart_support?.enabled ?? (proto === 'NVMe' ? true : null),
    smartctl: info.smartctl?.version ? info.smartctl.version.join('.') : null,
  };
}

// A drive's lasting key: WWN, else model + serial. Device paths (/dev/sda) change between boots.
export function driveKey(id) {
  if (id.wwn && !/^0+$/.test(id.wwn)) return `wwn:${id.wwn}`.toLowerCase();
  if (id.serial) return `sn:${(id.model || '').trim()}:${id.serial.trim()}`.toLowerCase();
  return null;
}

// ---- self-tests -------------------------------------------------------------------------------
const ATA_TEST_FAILED = new Set([3, 4, 5, 6, 7, 8]);
const NVME_TEST_FAILED = new Set([5, 6, 7]);
const testKind = (s) => (/short/i.test(s) ? 'short' : /extended|long/i.test(s) ? 'long' : /conveyance/i.test(s) ? 'conveyance' : /offline/i.test(s) ? 'offline' : 'other');

// A short fingerprint of a self-test log: it changes when the drive logs a new result.
export const testLogSignature = (log) => JSON.stringify([log.length, log.filter((x) => x.result !== 'running').slice(0, 3).map((x) => [x.kind, x.hours, x.result, x.lba])]);

export function selfTests(info) {
  const out = { running: false, remaining: null, kind: null, log: [], supported: null };
  const proto = protocolOf(info);
  // The drive says whether it has self-tests; when it doesn't say, assume it does.
  const flag = info.ata_smart_data?.capabilities?.self_tests_supported ?? info.nvme_optional_admin_commands?.self_test;
  if (typeof flag === 'boolean') out.supported = flag;
  if (proto === 'ATA') {
    const st = info.ata_smart_data?.self_test?.status;
    if (st && st.value >> 4 === 0xf) { out.running = true; out.remaining = num(st.remaining_percent); }
    // How long the drive says each test takes, in minutes.
    const poll = info.ata_smart_data?.self_test?.polling_minutes;
    if (poll) out.minutes = { short: num(poll.short), long: num(poll.extended) };
    // smartctl -x reads the extended log (xselftest) where the drive has one, else the standard log.
    const ataLog = info.ata_smart_self_test_log || {};
    for (const t of ataLog.extended?.table || ataLog.standard?.table || []) {
      // High nibble = the result; low nibble = percent remaining (not the result).
      const code = (Number(t.status?.value) || 0) >> 4;
      out.log.push({
        kind: testKind(t.type?.string || ''), hours: num(t.lifetime_hours),
        result: code === 0xf ? 'running' : code === 0 ? 'passed' : ATA_TEST_FAILED.has(code) ? 'failed' : 'aborted',
        text: t.status?.string || '', lba: num(t.lba),
      });
    }
  } else if (proto === 'NVMe') {
    const log = info.nvme_self_test_log || {};
    if (log.current_self_test_operation?.value) {
      out.running = true;
      out.kind = log.current_self_test_operation.value === 1 ? 'short' : 'long';
      const done = num(log.current_self_test_completion_percent);
      out.remaining = done == null ? null : 100 - done;
    }
    for (const t of log.table || []) {
      const r = t.self_test_result?.value;
      out.log.push({
        kind: testKind(t.self_test_code?.string || ''), hours: num(t.power_on_hours),
        result: r === 0 ? 'passed' : NVME_TEST_FAILED.has(r) ? 'failed' : 'aborted', text: t.self_test_result?.string || '', lba: num(t.lba),
      });
    }
  } else if (proto === 'SCSI') {
    for (let i = 0; i < 20; i++) {
      const t = info[`scsi_self_test_${i}`];
      if (!t) break;
      const r = t.result?.value;
      out.log.push({
        kind: testKind(t.code?.string || ''), hours: num(t.power_on_time?.hours),
        result: r === 15 ? 'running' : r === 0 ? 'passed' : r >= 3 && r <= 7 ? 'failed' : 'aborted', text: t.result?.string || '', lba: num(t.failed_lba),
      });
    }
  }
  if (out.running && !out.kind) out.kind = out.log[0]?.result === 'running' ? out.log[0].kind : null;
  return out;
}

// ---- grading ------------------------------------------------------------------------------------
// baseline: { [attributeId]: raw value about 30 days ago } for growth checks (optional).
// ignored:  attribute IDs the owner chose to ignore on this drive.
export function assess(info, { rules = {}, baseline = {}, ignored = [] } = {}) {
  const R = { ...DEFAULT_RULES, ...rules };
  const id = identity(info);
  const skip = new Set(ignored.map(String));
  let grade = 'healthy';
  const reasons = [];
  const flag = (level, text, attr = null) => { grade = worse(grade, level); reasons.push({ level, text, attr }); };
  const attributes = [];

  if (info.smart_status && info.smart_status.passed === false) flag('unhealthy', 'SMART health check failed');

  const metrics = {
    temp: num(info.temperature?.current),
    power_on_hours: num(info.power_on_time?.hours),
    power_cycles: num(info.power_cycle_count),
    bytes_read: null, bytes_written: null, wear_pct: null, spare_pct: null,
  };

  if (id.protocol === 'ATA') {
    const lbs = id.logical_block || 512;
    const w = ataStat(info, 1, 0x18); const r = ataStat(info, 1, 0x28);
    metrics.bytes_written = w != null ? w * lbs : null;
    metrics.bytes_read = r != null ? r * lbs : null;
    metrics.wear_pct = ataStat(info, 7, 0x08);
    const table = info.ata_smart_attributes?.table || [];
    // SSDs that keep no device statistics still report their wear and writes as attributes, under
    // their maker's names (smartctl's drive database knows which).
    const named = (re) => table.find((a) => re.test(a.name || ''));
    const solid = id.type !== 'hdd';
    if (metrics.wear_pct == null && solid) {
      const left = named(/^(Wear_Leveling_Count|Percent_Lifetime_Remain|Media_Wearout_Indicator|SSD_Life_Left|Remaining_Lifetime_Perc|Percent_Life_Remaining)$/i);
      if (left && left.value > 0 && left.value <= 100) metrics.wear_pct = 100 - left.value;
    }
    if (metrics.bytes_written == null) {
      const lba = named(/^Total_LBAs_Written$/i); const mib = named(/^Host_Writes_32MiB$/i); const gib = named(/^(Host_Writes_GiB|Lifetime_Writes_GiB|Total_Writes_GiB)$/i);
      metrics.bytes_written = lba ? num(lba.raw?.value) * lbs : mib ? num(mib.raw?.value) * 32 * 2 ** 20 : gib ? num(gib.raw?.value) * 2 ** 30 : null;
    }
    for (const a of table) {
      const meta = META.ata[a.id];
      const raw = num(a.raw?.value) ?? 0;
      const tv = transform(a.id, a.value, raw, a.raw?.string);
      // Some numbers mean different things to different makers (on Crucial SSDs 202 is life used, on
      // Samsung's 177 is wear leveling): where smartctl names the attribute for this drive, that name
      // is used, without the general description that would not fit.
      const own = a.name && !/^Unknown/i.test(a.name) ? a.name.replace(/_/g, ' ') : null;
      const vendor = own && VENDOR_IDS.has(a.id) && own.toLowerCase().replace(/[^a-z]/g, '') !== (meta?.name || '').toLowerCase().replace(/[^a-z]/g, '');
      const row = {
        id: String(a.id), name: vendor ? own : meta?.name || own || `Attribute ${a.id}`, value: a.value, worst: a.worst, thresh: a.thresh,
        raw, raw_string: a.raw?.string ?? String(raw), when_failed: a.when_failed || '', critical: vendor ? false : Boolean(meta?.critical),
        description: vendor ? 'Named by smartctl for this drive’s maker.' : meta?.description || '', unit: vendor ? null : meta?.unit || null, status: 'ok', reason: '', failure_rate: null, ignored: skip.has(String(a.id)),
      };
      row.display = meta?.display === 'normalized' ? a.value : meta?.display === 'transformed' ? tv : raw;
      attributes.push(row);
      if (row.ignored) continue;
      const set = (status, level, text) => { row.status = status; row.reason = text; flag(level, `${row.name}: ${text}`, row.id); };
      if (a.when_failed === 'now') { set('fail', 'unhealthy', 'below the maker’s failure limit'); continue; }
      // A worst value of 0 beside a current value at its best is how some SSDs (Intel's among them) say
      // "not recorded": smartctl then reports a past failure that never happened.
      const unrecorded = a.worst === 0 && a.value >= 100 && raw === 0;
      if (a.when_failed === 'past' && unrecorded) { row.status = 'watch'; row.reason = 'worst value reads 0, which this drive uses for “not recorded”.'; }
      else if (a.when_failed === 'past') set('warn', 'replace_soon', 'was below the maker’s failure limit before');
      if (a.id === 199) {
        const before = baseline['199'];
        if (before != null && raw > before) set('warn', 'replace_soon', `${raw - before} new cable errors in 30 days (check the SATA cable)`);
        continue;
      }
      if (a.id === 5 && raw > 0) {
        const before = baseline['5'];
        if (before != null && raw > before) set('warn', 'replace_soon', `${raw - before} more replaced sectors in 30 days (${raw} total)`);
      }
      if (!meta?.thresholds?.length) {
        if (meta?.critical && meta.display !== 'normalized' && meta.ideal === 'low' && raw > 0 && row.status === 'ok') set('warn', 'replace_soon', `${raw} (should be 0)`);
        continue;
      }
      const cmp = a.when_failed === 'now' ? a.value : meta.display === 'normalized' ? a.value : meta.display === 'transformed' ? tv : raw;
      // The failure rates come from Backblaze's hard drives: an SSD is judged by its maker's limit and
      // by whether a count that should be 0 isn't, never by a hard drive's odds.
      if (solid) {
        if (meta.critical && meta.display !== 'normalized' && meta.ideal === 'low' && raw > 0 && row.status === 'ok') set('warn', 'replace_soon', `${raw} (should be 0)`);
        continue;
      }
      const rate = bucketRate(meta, cmp);
      row.failure_rate = rate;
      // Shown on the attribute only (no grade change): a value no drive in the statistics had
      // (often a vendor packing several counters into one raw number), or a non-critical value
      // with a modestly raised failure rate.
      const note = (text) => { if (row.status === 'ok') { row.status = 'watch'; row.reason = text; } };
      if (rate == null) {
        if (meta.critical) note('value outside every observed range (often vendor-specific packing).');
      } else if (meta.critical && rate >= 0.10) {
        set('fail', 'unhealthy', `${fmtRate(rate)} of drives at this value fail within a year`);
      } else if (!meta.critical && rate >= 0.20 && row.status === 'ok') {
        set('warn', 'replace_soon', `${fmtRate(rate)} of drives at this value fail within a year`);
      } else if (!meta.critical && rate >= 0.10) {
        note(`${fmtRate(rate)} of drives at this value fail within a year (not a critical attribute).`);
      }
    }
  } else if (id.protocol === 'NVMe') {
    const L = info.nvme_smart_health_information_log || {};
    metrics.bytes_read = num(L.data_units_read) != null ? L.data_units_read * 512000 : null;
    metrics.bytes_written = num(L.data_units_written) != null ? L.data_units_written * 512000 : null;
    metrics.wear_pct = num(L.percentage_used);
    metrics.spare_pct = num(L.available_spare);
    if (metrics.temp == null) metrics.temp = num(L.temperature);
    if (metrics.power_on_hours == null) metrics.power_on_hours = num(L.power_on_hours);
    if (metrics.power_cycles == null) metrics.power_cycles = num(L.power_cycles);
    // Apple's built-in SSDs report a fixed placeholder for power-on hours (and no busy time), so
    // those are left out rather than shown as facts.
    const apple = /^APPLE SSD/i.test(id.model || '');
    if (apple) metrics.power_on_hours = null;
    for (const [key, meta] of Object.entries(META.nvme)) {
      const v = num(L[key]);
      if (v == null) continue;
      if (apple && (key === 'power_on_hours' || key === 'controller_busy_time')) continue;
      const row = { id: key, name: meta.name, value: v, worst: null, thresh: null, raw: v, raw_string: String(v), when_failed: '', critical: meta.critical, description: meta.description, unit: key === 'temperature' ? '°C' : key.endsWith('percentage_used') || key === 'available_spare' ? '%' : null, status: 'ok', reason: '', failure_rate: null, display: v, ignored: skip.has(key) };
      attributes.push(row);
      if (row.ignored) continue;
      const set = (status, level, text) => { row.status = status; row.reason = text; flag(level, `${row.name}: ${text}`, key); };
      if (key === 'critical_warning' && v !== 0) set('fail', 'unhealthy', nvmeWarning(v));
      if (key === 'media_errors' && v > 0) set('fail', 'unhealthy', `${v} data integrity errors`);
      if (key === 'available_spare') {
        const th = num(L.available_spare_threshold);
        row.thresh = th;
        if (th != null && v < th) set('fail', 'unhealthy', `spare space ${v}% (limit ${th}%)`);
        else if (th != null && v <= th + 10 && v < 100) set('warn', 'replace_soon', `spare space down to ${v}% (limit ${th}%)`);
      }
      if (key === 'percentage_used') {
        row.thresh = 100;
        if (v >= 100) set('fail', 'unhealthy', `${v}% of rated life used.`);
        else if (v >= R.nvmeWearPct) set('warn', 'replace_soon', `${v}% of rated life used.`);
      }
    }
  } else if (id.protocol === 'SCSI') {
    const E = info.scsi_error_counter_log || {};
    const vals = {
      scsi_grown_defect_list: num(info.scsi_grown_defect_list),
      read_total_uncorrected_errors: num(E.read?.total_uncorrected_errors),
      write_total_uncorrected_errors: num(E.write?.total_uncorrected_errors),
      read_errors_corrected_by_rereads_rewrites: num(E.read?.errors_corrected_by_rereads_rewrites),
      write_errors_corrected_by_rereads_rewrites: num(E.write?.errors_corrected_by_rereads_rewrites),
      read_total_errors_corrected: num(E.read?.total_errors_corrected),
      write_total_errors_corrected: num(E.write?.total_errors_corrected),
    };
    const gb = (x) => (num(x) != null ? Math.round(Number(x) * 1e9) : null);
    metrics.bytes_read = gb(E.read?.gigabytes_processed);
    metrics.bytes_written = gb(E.write?.gigabytes_processed);
    if (metrics.power_on_hours == null) metrics.power_on_hours = num(info.power_on_time?.hours);
    metrics.wear_pct = num(info.scsi_percentage_used_endurance_indicator);
    const limits = { scsi_grown_defect_list: 40, read_total_uncorrected_errors: 10, write_total_uncorrected_errors: 10 };
    for (const [key, v] of Object.entries(vals)) {
      if (v == null) continue;
      const meta = META.scsi[key] || { name: key, description: '', critical: false };
      const row = { id: key, name: meta.name, value: v, worst: null, thresh: limits[key] ?? null, raw: v, raw_string: String(v), when_failed: '', critical: meta.critical, description: meta.description, unit: null, status: 'ok', reason: '', failure_rate: null, display: v, ignored: skip.has(key) };
      attributes.push(row);
      if (row.ignored || limits[key] == null) continue;
      if (v > limits[key]) { row.status = 'fail'; row.reason = `${v} (limit ${limits[key]})`; flag('unhealthy', `${meta.name}: ${row.reason}`, key); }
      else if (key === 'scsi_grown_defect_list' && v > 0 && baseline[key] != null && v > baseline[key]) { row.status = 'warn'; row.reason = `${v - baseline[key]} new defects in 30 days`; flag('replace_soon', `${meta.name}: ${row.reason}`, key); }
    }
  }

  // Wear on SATA SSDs that report it in device statistics.
  if (id.protocol === 'ATA' && metrics.wear_pct != null && !skip.has('wear')) {
    if (metrics.wear_pct >= 100) flag('unhealthy', `Life Used: ${metrics.wear_pct}%`);
    else if (metrics.wear_pct >= R.nvmeWearPct) flag('replace_soon', `Life Used: ${metrics.wear_pct}% (limit ${R.nvmeWearPct}%)`);
  }

  const tests = selfTests(info);
  const lastDone = tests.log.find((t) => t.result === 'passed' || t.result === 'failed');
  if (lastDone?.result === 'failed') flag('unhealthy', `The last ${lastDone.kind === 'other' ? '' : `${lastDone.kind} `}self-test failed${lastDone.text ? ` (${lastDone.text.replace(/\.$/, '')})` : ''}`);

  const limit = id.type === 'hdd' ? R.tempLimitHdd : R.tempLimitSsd;
  const deg = (c) => (R.tempUnit === 'F' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${c}°C`);
  if (metrics.temp != null && limit && metrics.temp > limit && !skip.has('temperature')) flag('replace_soon', `Too hot: ${deg(metrics.temp)} (limit ${deg(limit)})`);
  if (R.maxAgeYears > 0 && metrics.power_on_hours != null && metrics.power_on_hours > R.maxAgeYears * 8766) {
    flag('replace_soon', `Older than ${R.maxAgeYears} years (${Math.floor(metrics.power_on_hours / 8766)} years powered on)`);
  }
  if (info.smart_support && info.smart_support.available === false) reasons.push({ level: 'healthy', text: 'No SMART support, so health can’t be read', attr: null });

  return { identity: id, metrics, attributes, tests, smart_passed: info.smart_status?.passed ?? null, grade, reasons };
}

const fmtRate = (r) => `${Math.round(r * 100)}%`;

function nvmeWarning(v) {
  const bits = [];
  if (v & 1) bits.push('spare space low');
  if (v & 2) bits.push('temperature out of range');
  if (v & 4) bits.push('reliability degraded');
  if (v & 8) bits.push('read-only mode');
  if (v & 16) bits.push('volatile memory backup failed');
  if (v & 32) bits.push('persistent memory read-only');
  return `critical warning (${bits.join(', ') || `code ${v}`})`;
}

// Attribute values worth keeping for history charts (all numeric display values, small).
export function attributeSnapshot(attributes) {
  const out = {};
  for (const a of attributes) out[a.id] = a.raw;
  return out;
}

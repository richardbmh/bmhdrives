// A drive's condition report: what a buyer wants to know about a used drive (its model, size, hours, health,
// last self-test and damage counters), for an image or PDF to post with a listing. Only facts about the drive
// itself go in. Nothing about where it runs (the host, its device name, pools or arrays, its label, location or
// notes), since the report is meant to be shared. The serial number is shortened unless the full one is asked for.
import { db, parseJson, prefs } from './db.js';
import { HttpError } from './http.js';
import { GRADE_LABEL } from './events.js';
import { isVirtual, warrantyEnd } from './drives.js';
import { config } from './config.js';

// The damage counters a buyer looks at, by protocol: [key in the reading's attributes, name].
const COUNTERS = {
  ATA: [['5', 'Reallocated sectors'], ['197', 'Pending sectors'], ['198', 'Uncorrectable sectors'], ['187', 'Reported uncorrectable errors'], ['199', 'Interface (cable) errors']],
  NVMe: [['media_errors', 'Media and data integrity errors'], ['critical_warning', 'Critical warnings']],
  SCSI: [['scsi_grown_defect_list', 'Grown defects'], ['read_total_uncorrected_errors', 'Uncorrected read errors'], ['write_total_uncorrected_errors', 'Uncorrected write errors']],
};
// A cable error comes from the cable or the port, not the drive: worth showing, never a mark against it.
const NOT_THE_DRIVE = new Set(['199']);

// The serial number as shown: whole, or its last four characters only.
export function maskSerial(s, full = false) {
  const v = String(s || '').trim();
  if (!v) return null;
  if (full || v.length <= 4) return v;
  return `${'•'.repeat(Math.min(8, v.length - 4))}${v.slice(-4)}`;
}

const finite = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

export async function driveReport(id, { fullSerial = false, now = Date.now() } = {}) {
  const d = await db.get('SELECT * FROM drives WHERE id = ?', [id]);
  if (!d) throw new HttpError(404, 'That drive wasn’t found. It may have been deleted.');
  if (isVirtual(d)) throw new HttpError(409, 'A virtual disk has no condition of its own to report.');
  const raw = await db.get('SELECT ts FROM drive_raw WHERE drive_id = ?', [id]);
  const reading = await db.get('SELECT ts, attrs FROM readings WHERE drive_id = ? ORDER BY ts DESC LIMIT 1', [id]);
  if (!raw && !reading) throw new HttpError(409, 'This drive hasn’t been read yet. Read it first, then make the report.');
  const attrs = parseJson(reading?.attrs, {});
  const p = await prefs();

  const counters = (COUNTERS[d.protocol] || []).map(([k, name]) => ({ key: k, name, value: finite(attrs[k]), drive: !NOT_THE_DRIVE.has(k) }))
    .filter((c) => c.value != null);
  const last = parseJson(d.last_test, null);
  const lastTest = last && ['passed', 'failed', 'aborted'].includes(last.status)
    ? { kind: last.kind || null, status: last.status, finished_at: finite(last.finished_at), hours: finite(last.hours), by: last.source === 'drive' ? 'drive' : 'bmhdrives' }
    : null;
  const bi = await db.get("SELECT status, scan, passes, finished_at FROM burnins WHERE drive_id = ? AND status IN ('passed','failed') ORDER BY finished_at DESC LIMIT 1", [id]).catch(() => null);
  const until = d.warranty_until || warrantyEnd(d);
  const today = new Date(now).toISOString().slice(0, 10);
  const problems = parseJson(d.reasons, []).filter((r) => r && r.level !== 'healthy').map((r) => String(r.text || '')).filter(Boolean).slice(0, 4);

  return {
    made_at: now,
    read_at: raw?.ts || reading?.ts || d.last_read || d.last_seen || null,
    app_version: config.version,
    unit: p.tempUnit === 'F' ? 'F' : 'C',
    drive: {
      model: d.model || null, family: d.family || null, vendor: d.vendor || null, type: d.type || null, protocol: d.protocol || null,
      capacity: finite(d.capacity), rpm: finite(d.rpm), form_factor: d.form_factor || null, interface: d.interface || null, firmware: d.firmware || null,
      serial: maskSerial(d.serial, fullSerial), serial_full: Boolean(fullSerial && d.serial), has_serial: Boolean(d.serial),
      power_on_hours: finite(d.power_on_hours), power_cycles: finite(d.power_cycles), start_stops: d.type === 'hdd' ? finite(attrs['4']) : null,
      bytes_read: finite(d.bytes_read), bytes_written: finite(d.bytes_written), wear_pct: finite(d.wear_pct), spare_pct: finite(d.spare_pct),
      temp: finite(d.temp), temp_max: finite(d.temp_max),
      grade: d.grade || null, grade_label: GRADE_LABEL[d.grade] || null, smart_passed: d.smart_passed == null ? null : Boolean(d.smart_passed),
      problems,
    },
    counters,
    last_test: lastTest,
    burnin: bi ? { status: bi.status, scan: bi.scan, passes: finite(bi.passes), finished_at: finite(bi.finished_at) } : null,
    warranty: until ? { until, active: until >= today } : null,
  };
}

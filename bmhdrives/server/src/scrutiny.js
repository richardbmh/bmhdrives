// Import from Scrutiny: a Scrutiny user's drive history (attributes, power-on hours and temperatures)
// comes into the same drives in BmhDrives, matched by serial number (or WWN where a drive has no serial).
// Read-only on Scrutiny's side: GET /api/summary for its drives, then GET /api/device/<id>/details for each
// one's history (newest first). Only what Scrutiny saw before BmhDrives first read the drive comes in, so
// nothing is counted twice, and imported rows are marked, so they can be taken out again.
import { db, prefs, settings } from './db.js';
import { HttpError } from './http.js';
import { logger } from './log.js';
import { bus, driveName } from './events.js';
import { updateTrends } from './trends.js';
import { meaningful } from './drives.js';

const log = logger('scrutiny');
const DAY = 86400000;
const MAX_BODY = 64 * 1024 * 1024; // one drive's full history from years of daily readings is a few MB
const MAX_DEVICES = 300;
const MAX_TEMPS = 50000;

// The address as typed: http(s), no username or password in it, no path past Scrutiny's own base path.
export function cleanUrl(v) {
  let u;
  try { u = new URL(String(v || '').trim()); } catch { throw new HttpError(400, 'Enter Scrutiny’s address, such as http://192.168.1.20:8080.'); }
  if (!['http:', 'https:'].includes(u.protocol)) throw new HttpError(400, 'Enter an address starting with http:// or https://.');
  if (u.username || u.password) throw new HttpError(400, 'Leave the username and password out of the address.');
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (/^169\.254\.|^fe80:|^metadata(\.google\.internal)?$/.test(host) || host === '100.100.100.200') throw new HttpError(400, 'That address is a cloud metadata service, not Scrutiny.');
  // Scrutiny can run under a base path (/scrutiny); its own pages (/web/dashboard) are taken off.
  const p = u.pathname.replace(/\/(web(\/.*)?|api(\/.*)?)?$/, '').replace(/\/+$/, '');
  return `${u.origin}${p}`;
}

async function getJson(url) {
  let r;
  try {
    r = await fetch(url, { redirect: 'manual', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(60000) });
  } catch (e) {
    throw new HttpError(502, `Scrutiny didn’t answer at that address (${e.name === 'TimeoutError' ? 'timed out' : e.cause?.code || e.message}).`);
  }
  if (r.status >= 300 && r.status < 400) throw new HttpError(502, `Scrutiny answered ${r.status}, a redirect, which BmhDrives doesn’t follow. Enter the final address.`);
  if (!r.ok) throw new HttpError(502, `Scrutiny answered ${r.status}${r.status === 404 ? ': check the address (it’s the one you open Scrutiny at)' : ''}.`);
  // Read with a cap, so a wrong address can't send gigabytes.
  const chunks = []; let n = 0;
  for await (const c of r.body) { n += c.length; if (n > MAX_BODY) throw new HttpError(502, 'Scrutiny sent more than BmhDrives reads at once.'); chunks.push(c); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(502, 'That address didn’t answer like Scrutiny. Check it’s the address you open Scrutiny at.'); }
}

const normSerial = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '') || null;
// Scrutiny writes a WWN as 0x + NAA + OUI (6) + id (9 hex digits); BmhDrives doesn't pad the id.
const normWwn = (w) => {
  const x = String(w || '').trim().toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{8,}$/.test(x) || /^0+$/.test(x)) return null;
  return x.slice(0, 7) + x.slice(7).padStart(9, '0');
};

// Scrutiny's drives, each with the BmhDrives drive it matches (if any).
export async function preview(rawUrl) {
  const base = cleanUrl(rawUrl);
  const sum = await getJson(`${base}/api/summary`);
  const list = sum?.data?.summary;
  if (!sum?.success || !list || typeof list !== 'object') throw new HttpError(502, 'That address didn’t answer like Scrutiny. Check it’s the address you open Scrutiny at.');
  const drives = await db.all('SELECT d.id, d.serial, d.wwn, d.model, d.label, d.device, d.archived, d.last_seen, d.first_seen, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id');
  const bySerial = new Map(); const byWwn = new Map();
  // The same drive on two hosts (passed through to a VM): the one in use, seen most recently, wins.
  const better = (a, b) => {
    if (!a) return b;
    if (a.archived !== b.archived) return a.archived ? b : a;
    return (b.last_seen || 0) > (a.last_seen || 0) ? b : a;
  };
  for (const d of drives) {
    const s = normSerial(d.serial); if (s) bySerial.set(s, better(bySerial.get(s), d));
    const w = normWwn(d.wwn); if (w) byWwn.set(w, better(byWwn.get(w), d));
  }
  const out = [];
  for (const [key, entry] of Object.entries(list).slice(0, MAX_DEVICES)) {
    const dev = entry?.device || {};
    // Scrutiny 0.8 names drives by WWN in its addresses; newer versions by their own id.
    const id = String(dev.scrutiny_uuid && !/^0{8}-/.test(dev.scrutiny_uuid) ? dev.scrutiny_uuid : dev.wwn || key);
    if (!/^[\w.:-]{1,80}$/.test(id)) continue;
    const serial = normSerial(dev.serial_number);
    const match = (serial && bySerial.get(serial)) || (!serial && normWwn(dev.wwn) && byWwn.get(normWwn(dev.wwn))) || null;
    out.push({
      id, serial: dev.serial_number ? String(dev.serial_number).slice(0, 80) : null, model: dev.model_name ? String(dev.model_name).slice(0, 120) : null,
      protocol: ['ATA', 'NVMe', 'SCSI'].includes(dev.device_protocol) ? dev.device_protocol : null, archived: Boolean(dev.archived),
      host: dev.host_id ? String(dev.host_id).slice(0, 80) : null, device: dev.device_name ? String(dev.device_name).slice(0, 40) : null,
      last_read: Date.parse(entry?.smart?.collector_date) || null,
      match: match ? { drive_id: match.id, name: driveName(match), host_name: match.host_name, by: serial ? 'serial' : 'wwn' } : null,
    });
  }
  return { url: base, drives: out };
}

const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// One Scrutiny reading as a BmhDrives history row: the same attribute keys (ATA ids, NVMe and SCSI names),
// with an ATA attribute's raw value and an NVMe or SCSI one's value, as BmhDrives keeps them.
export function rowFrom(r, protocol) {
  const ts = Date.parse(r?.date);
  if (!ts) return null;
  const attrs = {};
  for (const [k, a] of Object.entries(r.attrs || {}).slice(0, 200)) {
    if (!/^\w{1,60}$/.test(k) || !a || typeof a !== 'object') continue;
    const v = num(protocol === 'ATA' ? a.raw_value : a.value);
    if (v != null) attrs[k] = v;
  }
  const temp = num(r.temp);
  return {
    ts, attrs, power_on_hours: num(r.power_on_hours) || null, temp: temp && temp > 0 && temp < 150 ? temp : null,
    wear_pct: protocol === 'NVMe' ? attrs.percentage_used ?? null : null,
  };
}

// History rows to keep: one a day, and every reading where a value that matters changed (as BmhDrives keeps its own).
export function thin(rows) {
  const out = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (!last || r.ts - last.ts > DAY - 60000 || JSON.stringify(meaningful(last.attrs)) !== JSON.stringify(meaningful(r.attrs))) out.push(r);
  }
  return out;
}

// Imports the history of the chosen Scrutiny drives (all matched ones when ids is empty).
export async function importHistory(rawUrl, ids = null, by = 'system') {
  const { url, drives } = await preview(rawUrl);
  const p = await prefs();
  const now = Date.now();
  const keepReadings = p.readingsDays > 0 ? now - p.readingsDays * DAY : 0;
  const keepTemps = p.tempsDays > 0 ? now - p.tempsDays * DAY : 0;
  const want = Array.isArray(ids) && ids.length ? new Set(ids.map(String)) : null;
  const results = [];
  for (const s of drives) {
    if (!s.match || (want && !want.has(s.id))) continue;
    const d = await db.get('SELECT * FROM drives WHERE id = ?', [s.match.drive_id]);
    if (!d) continue;
    const res = { scrutiny_id: s.id, drive_id: d.id, name: driveName(d), host_name: s.match.host_name, readings: 0, temps: 0, from: null, to: null, note: null };
    results.push(res);
    let detail;
    try { detail = await getJson(`${url}/api/device/${encodeURIComponent(s.id)}/details?duration_key=forever`); } catch (e) { res.note = e.message; continue; }
    const protocol = ['ATA', 'NVMe', 'SCSI'].includes(detail?.data?.device?.device_protocol) ? detail.data.device.device_protocol : s.protocol || d.protocol;
    // Only before BmhDrives' own first reading of this drive: after it, BmhDrives has its own.
    const own = await db.get("SELECT MIN(ts) AS t FROM readings WHERE drive_id = ? AND COALESCE(source, '') <> 'scrutiny'", [d.id]);
    const ownTemp = await db.get("SELECT MIN(ts) AS t FROM temps WHERE drive_id = ? AND COALESCE(source, '') <> 'scrutiny'", [d.id]);
    const cutoff = Math.min(d.first_seen || now, own?.t || now, ownTemp?.t || now) - 60000;
    const rows = (Array.isArray(detail?.data?.smart_results) ? detail.data.smart_results : []).map((r) => rowFrom(r, protocol)).filter((r) => r && r.ts < cutoff && r.ts > Date.UTC(2000, 0, 1)).sort((a, b) => a.ts - b.ts);
    if (!rows.length) { res.note = detail?.data?.smart_results?.length ? 'Scrutiny has nothing from before BmhDrives started reading it.' : 'Scrutiny has no history for it.'; continue; }
    const readings = thin(rows.filter((r) => r.ts >= keepReadings));
    const temps = rows.filter((r) => r.temp != null && r.ts >= keepTemps).slice(-MAX_TEMPS);
    if (!readings.length && !temps.length) { res.note = 'Its history in Scrutiny is older than BmhDrives keeps (Settings → General → Keep History).'; continue; }
    await db.tx(async (q) => {
      for (const r of readings) {
        const x = await q.run("INSERT OR IGNORE INTO readings(drive_id, ts, grade, power_on_hours, wear_pct, attrs, source) VALUES(?,?,?,?,?,?,'scrutiny')", [d.id, r.ts, null, r.power_on_hours, r.wear_pct, JSON.stringify(r.attrs)]);
        res.readings += x.changes;
      }
      for (const r of temps) {
        const x = await q.run("INSERT OR IGNORE INTO temps(drive_id, ts, temp, source) VALUES(?,?,?,'scrutiny')", [d.id, r.ts, r.temp]);
        res.temps += x.changes;
      }
      const hottest = temps.reduce((m, r) => Math.max(m, r.temp), -999);
      if (hottest > -999) await q.run('UPDATE drives SET temp_max = MAX(COALESCE(temp_max, -999), ?) WHERE id = ?', [hottest, d.id]);
    });
    res.from = rows[0].ts; res.to = rows[rows.length - 1].ts;
    const host = await db.get('SELECT * FROM hosts WHERE id = ?', [d.host_id]);
    await updateTrends(d.id, host, { notify: false }).catch((e) => log.warn(`trends for ${d.id}: ${e.message}`));
  }
  await settings.set('scrutiny', { url, imported_at: now, by });
  bus.emit('changed', { kinds: ['drives'] });
  return { url, results, unmatched: drives.filter((s) => !s.match).length };
}

// Takes imported history out again (one drive, or every drive).
export async function removeImported(driveId = null) {
  const where = driveId ? ' AND drive_id = ?' : '';
  const args = driveId ? [driveId] : [];
  const r = await db.run(`DELETE FROM readings WHERE source = 'scrutiny'${where}`, args);
  const t = await db.run(`DELETE FROM temps WHERE source = 'scrutiny'${where}`, args);
  const touched = driveId ? [{ id: driveId }] : await db.all('SELECT id FROM drives');
  for (const d of touched) {
    const host = await db.get('SELECT h.* FROM hosts h JOIN drives d ON d.host_id = h.id WHERE d.id = ?', [d.id]);
    await updateTrends(d.id, host, { notify: false }).catch(() => {});
  }
  bus.emit('changed', { kinds: ['drives'] });
  return { readings: r.changes, temps: t.changes };
}

// What's been imported, for Settings: the address used last and how much history came in.
export async function importState() {
  const s = await settings.get('scrutiny', null);
  const r = await db.get("SELECT COUNT(*) AS n, COUNT(DISTINCT drive_id) AS drives, MIN(ts) AS since FROM readings WHERE source = 'scrutiny'");
  const t = await db.get("SELECT COUNT(*) AS n FROM temps WHERE source = 'scrutiny'");
  return { url: s?.url || null, imported_at: s?.imported_at || null, readings: r?.n || 0, drives: r?.drives || 0, since: r?.since || null, temps: t?.n || 0 };
}


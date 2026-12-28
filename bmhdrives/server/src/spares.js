// Spares and warranty returns: the drives on the shelf, ready to go in, and the drives sent back to their
// maker, from To Send to Replaced. A spare whose serial number shows up in a host's pool, array or mounted
// volume is marked In Use by itself, and a return whose replacement shows up in a host is Replaced. Nothing here touches a drive.
import { db, newId, parseJson } from './db.js';
import { HttpError } from './http.js';
import { bus } from './events.js';

export const RMA_STATUS = {
  preparing: 'To Send', sent: 'Sent', received: 'Received By Maker', shipped: 'Replacement Shipped', replaced: 'Replaced', refused: 'Refused',
};
// The date each step was reached, filled with today when it's chosen without one.
const STEP_DATE = { sent: 'sent_on', received: 'received_on', shipped: 'shipped_on', replaced: 'replaced_on', refused: 'replaced_on' };
const TYPES = ['hdd', 'ssd', 'nvme'];
// Serial numbers compare without case or spaces: typed off a label, they rarely match a drive's own exactly.
export const normSerial = (v) => String(v ?? '').toUpperCase().replace(/\s+/g, '');
const SQL_SERIAL = (col) => `UPPER(REPLACE(REPLACE(REPLACE(${col}, ' ', ''), char(9), ''), char(10), ''))`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const text = (v, n) => (v == null || String(v).trim() === '' ? null : String(v).trim().slice(0, n));
const date = (v, what) => { if (v == null || v === '') return null; if (!DATE.test(String(v))) throw new HttpError(400, `Enter ${what} as YYYY-MM-DD.`); return String(v); };
const money = (v) => { if (v == null || v === '') return null; const n = Number(v); if (!(n >= 0 && n < 1e7)) throw new HttpError(400, 'Enter a price of 0 or more.'); return n; };
const bytesOf = (v) => { if (v == null || v === '') return null; const n = Math.round(Number(v)); if (!(n > 0 && n < 1e15)) throw new HttpError(400, 'Enter the size in terabytes, such as 16.'); return n; };

// ---- spares --------------------------------------------------------------------------------------------
export function cleanSpare(b, cur = {}) {
  const f = { ...cur };
  const set = (k, fn) => { if (k in b) f[k] = fn(b[k]); };
  set('model', (v) => text(v, 120)); set('serial', (v) => text(v, 80)); set('location', (v) => text(v, 120)); set('seller', (v) => text(v, 120)); set('notes', (v) => text(v, 2000));
  set('type', (v) => (v == null || v === '' ? null : TYPES.includes(v) ? v : (() => { throw new HttpError(400, 'Choose Hard Drive, SSD or NVMe SSD.'); })()));
  set('capacity', bytesOf); set('purchased_on', (v) => date(v, 'the date bought')); set('purchase_price', money);
  set('warranty_months', (v) => { if (v == null || v === '') return null; const m = Math.round(Number(v)); if (!(m >= 0 && m <= 240)) throw new HttpError(400, 'Enter a warranty of 0 to 240 months.'); return m; });
  set('warranty_until', (v) => date(v, 'the warranty end'));
  if (!f.model && !f.serial) throw new HttpError(400, 'Enter the model or the serial number.');
  return f;
}

export const publicSpare = (s) => (s ? { ...s, status: s.status || 'shelf' } : null);

export async function listSpares() {
  const spares = await db.all(`SELECT s.*, d.label AS drive_label, d.model AS drive_model, d.host_id AS drive_host_id, h.name AS drive_host_name
    FROM spares s LEFT JOIN drives d ON d.id = s.drive_id LEFT JOIN hosts h ON h.id = d.host_id ORDER BY s.status = 'used', s.created_at`);
  const rmas = await db.all(`SELECT r.*, d.label AS drive_label, h.name AS host_name FROM rmas r LEFT JOIN drives d ON d.id = r.drive_id LEFT JOIN hosts h ON h.id = d.host_id
    ORDER BY r.status IN ('replaced','refused'), COALESCE(r.sent_on, '9999'), r.created_at`);
  return { spares: spares.map(publicSpare), rmas: rmas.map(publicRma), statuses: RMA_STATUS };
}

const COLS_SPARE = ['model', 'serial', 'type', 'capacity', 'location', 'purchased_on', 'purchase_price', 'seller', 'warranty_months', 'warranty_until', 'notes'];
export async function addSpare(f, extra = {}) {
  const id = newId('sp_');
  const now = Date.now();
  if (f.serial && (await db.get(`SELECT id FROM spares WHERE ${SQL_SERIAL('serial')} = ? AND status = 'shelf'`, [normSerial(f.serial)]))) throw new HttpError(409, `A spare with serial number ${f.serial} is already on the shelf.`);
  // Already in a host and in use there (in a pool or array, or mounted): it goes on the list as In Use.
  const inUse = f.serial ? await driveInUse(normSerial(f.serial)) : null;
  await db.run(`INSERT INTO spares(id, ${COLS_SPARE.join(', ')}, status, drive_id, used_at, rma_id, created_at, updated_at) VALUES(?, ${COLS_SPARE.map(() => '?').join(', ')}, ?, ?, ?, ?, ?, ?)`,
    [id, ...COLS_SPARE.map((k) => f[k] ?? null), inUse ? 'used' : 'shelf', inUse?.id || null, inUse ? now : null, extra.rma_id || null, now, now]);
  bus.emit('changed', { kinds: ['spares'] });
  return db.get('SELECT * FROM spares WHERE id = ?', [id]);
}
export async function saveSpare(id, f, status) {
  const sets = [...COLS_SPARE.map((k) => `${k} = ?`), 'updated_at = ?'];
  const vals = [...COLS_SPARE.map((k) => f[k] ?? null), Date.now()];
  // Back on the shelf (taken out again, say): no longer tied to a drive.
  if (status === 'shelf') sets.push("status = 'shelf'", 'drive_id = NULL', 'used_at = NULL');
  else if (status === 'used') sets.push("status = 'used'", 'used_at = COALESCE(used_at, ?)'), vals.push(Date.now());
  await db.run(`UPDATE spares SET ${sets.join(', ')} WHERE id = ?`, [...vals, id]);
  bus.emit('changed', { kinds: ['spares'] });
  return db.get('SELECT * FROM spares WHERE id = ?', [id]);
}

// ---- warranty returns ----------------------------------------------------------------------------------
export function publicRma(r) {
  return r ? { ...r, status_label: RMA_STATUS[r.status] || r.status, open: !['replaced', 'refused'].includes(r.status) } : null;
}
export function cleanRma(b, cur = {}) {
  const f = { ...cur };
  const set = (k, fn) => { if (k in b) f[k] = fn(b[k]); };
  set('model', (v) => text(v, 120)); set('serial', (v) => text(v, 80)); set('maker', (v) => text(v, 80)); set('rma_number', (v) => text(v, 80));
  set('reason', (v) => text(v, 500)); set('tracking_out', (v) => text(v, 120)); set('tracking_back', (v) => text(v, 120)); set('replacement_serial', (v) => text(v, 80)); set('notes', (v) => text(v, 2000));
  set('capacity', bytesOf);
  set('type', (v) => (v == null || v === '' ? null : TYPES.includes(v) ? v : (() => { throw new HttpError(400, 'Choose Hard Drive, SSD or NVMe SSD.'); })()));
  for (const k of ['sent_on', 'received_on', 'shipped_on', 'replaced_on']) set(k, (v) => date(v, 'the date'));
  set('status', (v) => { if (!RMA_STATUS[v]) throw new HttpError(400, 'Choose where the return is.'); return v; });
  f.status = f.status || 'preparing';
  if (STEP_DATE[f.status] && !f[STEP_DATE[f.status]]) f[STEP_DATE[f.status]] = today();
  if (!f.model && !f.serial) throw new HttpError(400, 'Enter the model or the serial number.');
  return f;
}
const COLS_RMA = ['drive_id', 'model', 'serial', 'type', 'capacity', 'maker', 'rma_number', 'reason', 'status', 'sent_on', 'received_on', 'shipped_on', 'replaced_on', 'tracking_out', 'tracking_back', 'replacement_serial', 'notes'];
export async function addRma(f) {
  const id = newId('rma_');
  const now = Date.now();
  await db.run(`INSERT INTO rmas(id, ${COLS_RMA.join(', ')}, created_at, updated_at) VALUES(?, ${COLS_RMA.map(() => '?').join(', ')}, ?, ?)`, [id, ...COLS_RMA.map((k) => f[k] ?? null), now, now]);
  bus.emit('changed', { kinds: ['spares'] });
  return db.get('SELECT * FROM rmas WHERE id = ?', [id]);
}
export async function saveRma(id, f) {
  await db.run(`UPDATE rmas SET ${COLS_RMA.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...COLS_RMA.map((k) => f[k] ?? null), Date.now(), id]);
  bus.emit('changed', { kinds: ['spares'] });
  return db.get('SELECT * FROM rmas WHERE id = ?', [id]);
}

// A drive with this serial number that its host uses: in a pool or array, or with a volume mounted from it.
// A drive that's only plugged in (for a burn-in, say) isn't in use yet.
async function driveInUse(serial) {
  const { storageUse } = await import('./burnin.js');
  for (const d of await db.all(`SELECT * FROM drives WHERE ${SQL_SERIAL('serial')} = ? AND archived = 0 AND missing = 0`, [serial])) {
    const host = await db.get('SELECT storage FROM hosts WHERE id = ?', [d.host_id]);
    const all = await db.all('SELECT id, device, serial FROM drives WHERE host_id = ? AND archived = 0', [d.host_id]);
    if (storageUse(d, parseJson(host?.storage, null), all).length) return d;
  }
  return null;
}

// After each report: a spare on the shelf whose drive this host now uses (in a pool or array, or mounted) is In Use.
export async function linkInUse(hostId, now = Date.now()) {
  const shelf = await db.all("SELECT id, serial FROM spares WHERE status = 'shelf' AND serial IS NOT NULL");
  if (!shelf.length) return;
  const here = await db.all('SELECT id, serial FROM drives WHERE host_id = ? AND archived = 0 AND missing = 0 AND serial IS NOT NULL', [hostId]);
  const bySerial = new Map(here.map((d) => [normSerial(d.serial), d]));
  let changed = false;
  for (const s of shelf) {
    if (!bySerial.has(normSerial(s.serial))) continue;
    const d = await driveInUse(normSerial(s.serial));
    if (!d) continue;
    await db.run("UPDATE spares SET status = 'used', drive_id = ?, used_at = ?, updated_at = ? WHERE id = ? AND status = 'shelf'", [d.id, now, now, s.id]);
    changed = true;
  }
  if (changed) bus.emit('changed', { kinds: ['spares'] });
}

// A new drive in a host: a return whose replacement it is has been replaced, and a spare with its serial number
// is named (it's marked In Use once the host uses it, so a burn-in first leaves it on the shelf). Returns a
// line for the new drive's notification, or null.
export async function linkNewDrive(d, now = Date.now()) {
  if (!d?.serial) return null;
  const notes = [];
  const spare = await db.get(`SELECT * FROM spares WHERE ${SQL_SERIAL('serial')} = ? AND status = 'shelf'`, [normSerial(d.serial)]);
  if (spare) notes.push(`It’s a spare from the shelf${spare.location ? ` (${spare.location})` : ''}: it’s marked In Use once it’s in a pool or array, or mounted.`);
  const rma = await db.get(`SELECT * FROM rmas WHERE ${SQL_SERIAL('replacement_serial')} = ? AND status IN ('preparing','sent','received','shipped')`, [normSerial(d.serial)]);
  if (rma) {
    await db.run("UPDATE rmas SET status = 'replaced', replaced_on = COALESCE(replaced_on, ?), updated_at = ? WHERE id = ?", [today(), now, rma.id]);
    notes.push(`It replaces ${rma.model || 'the drive'}${rma.rma_number ? ` from return ${rma.rma_number}` : ''}: marked Replaced.`);
  }
  if (rma) bus.emit('changed', { kinds: ['spares'] });
  return notes.length ? notes.join(' ') : null;
}

// The spare that fits a drive best: the same kind, at least as large (a fraction smaller still fits a pool
// that was made with room), the smallest such first.
export function spareFor(d, spares) {
  if (!d?.capacity) return null;
  const fits = spares.filter((s) => s.status === 'shelf' && s.capacity && (!s.type || !d.type || s.type === d.type) && s.capacity >= d.capacity * 0.995);
  return fits.sort((a, b) => a.capacity - b.capacity)[0] || null;
}

export const shelfSpares = () => db.all("SELECT * FROM spares WHERE status = 'shelf'");

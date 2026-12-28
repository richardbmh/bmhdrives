// A drive's condition report, drawn on a canvas for a sale listing: an image (PNG) or a one-page PDF. Only the
// drive's own facts are in it (the server leaves out the host, device name, pools, label, location and notes),
// and the serial number is shortened unless asked for whole. Light, printable colours, whatever the app's theme.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from './api.js';
import { Icon } from './icons.jsx';
import { Modal, SwitchRow, BusyButton, toast, bytes, age, fmt, TYPE_LABEL } from './ui.jsx';
import { jpegToPdf, pageFor } from './report-pdf.js';
import { REPORT_COLORS } from './themes.js';

const W = 1200; // the report's width, in its own pixels (drawn at twice that for a sharp picture)
const PAD = 64;
const C = REPORT_COLORS;
const TONE = { healthy: ['positive', 'positiveBg'], replace_soon: ['warning', 'warningBg'], unhealthy: ['negative', 'negativeBg'] };
const FONT = "'Inter Variable', 'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif";
const KIND = { short: 'Short self-test', long: 'Extended self-test', extended: 'Extended self-test', conveyance: 'Conveyance self-test', selective: 'Selective self-test', other: 'Self-test' };
const RESULT = { passed: 'Passed', failed: 'Failed', aborted: 'Stopped before it finished' };

// Dates always with the year, since a listing is read long after.
const day = (v) => (v ? new Date(typeof v === 'number' ? v : `${v}T12:00:00`).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : null);
const dayTime = (v) => (v ? new Date(v).toLocaleString(undefined, { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null);
const deg = (c, unit) => (c == null ? null : unit === 'F' ? `${fmt(c * 9 / 5 + 32)}°F` : `${fmt(c)}°C`);

// The tiles: what a buyer reads first.
function tiles(r) {
  const d = r.drive;
  const ssd = d.type === 'ssd' || d.type === 'nvme';
  return [
    ['Power-On Time', d.power_on_hours == null ? 'Not reported' : age(d.power_on_hours), d.power_on_hours != null ? `${fmt(d.power_on_hours)} hours` : null],
    ['Power Cycles', d.power_cycles == null ? 'Not reported' : fmt(d.power_cycles), 'Times it was switched on'],
    ['Temperature', deg(d.temp, r.unit) || 'Not reported', d.temp_max != null ? `Highest seen ${deg(d.temp_max, r.unit)}` : null],
    d.bytes_written != null && ['Data Written', bytes(d.bytes_written), 'Over its whole life'],
    d.bytes_read != null && ['Data Read', bytes(d.bytes_read), 'Over its whole life'],
    ssd && d.wear_pct != null && ['Life Used', `${fmt(d.wear_pct)}%`, `Of its rated writes, so about ${fmt(Math.max(0, 100 - d.wear_pct))}% left`],
    ssd && d.spare_pct != null && ['Spare Blocks Left', `${fmt(d.spare_pct)}%`, 'Reserve for worn cells'],
    d.type === 'hdd' && d.start_stops != null && ['Spin-Ups', fmt(d.start_stops), 'Start/stop count'],
  ].filter(Boolean);
}

function subline(d) {
  const kind = TYPE_LABEL[d.type] || null;
  const maker = d.family && !String(d.model || '').toLowerCase().includes(String(d.family).toLowerCase()) ? d.family : d.vendor;
  return [maker, d.capacity ? `${bytes(d.capacity)}${kind ? ` ${kind}` : ''}` : kind, d.rpm ? `${fmt(d.rpm)} rpm` : null, d.form_factor].filter(Boolean).join('  ·  ');
}

// Draws the report from the top. With measure, nothing is painted: it only works out the height.
export function paint(ctx, r, { measure = false } = {}) {
  const d = r.drive;
  const font = (size, weight = 400) => { ctx.font = `${weight} ${size}px ${FONT}`; };
  const text = (s, x, y, color = C.text) => { if (!measure) { ctx.fillStyle = color; ctx.fillText(s, x, y); } };
  // Words wrapped to a width: the lines, for drawing one under another.
  const wrap = (s, width) => {
    const lines = []; let line = '';
    for (const w of String(s).split(/\s+/)) {
      const t = line ? `${line} ${w}` : w;
      if (ctx.measureText(t).width > width && line) { lines.push(line); line = w; } else line = t;
    }
    if (line) lines.push(line);
    return lines;
  };
  const box = (x, y, w, h, fill, stroke = null, radius = 18) => {
    if (measure) return;
    ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(x, y, w, h, radius); else ctx.rect(x, y, w, h);
    ctx.fillStyle = fill; ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1.5; ctx.stroke(); }
  };
  const mark = (x, y, ok, color) => {
    if (measure) return;
    ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    if (ok) { ctx.moveTo(x - 7, y); ctx.lineTo(x - 2, y + 5); ctx.lineTo(x + 8, y - 6); }
    else { ctx.moveTo(x, y - 8); ctx.lineTo(x, y + 2); ctx.moveTo(x, y + 8); ctx.lineTo(x, y + 8.5); }
    ctx.stroke(); ctx.restore();
  };
  const section = (title, y) => { font(15, 650); text(title.toUpperCase(), PAD, y, C.faint); return y + 18; };

  if (!measure) { ctx.fillStyle = C.paper; ctx.fillRect(0, 0, W, ctx.canvas.height); }
  ctx.textBaseline = 'alphabetic';
  let y = PAD + 6;
  // The heading.
  font(15, 650); text('DRIVE CONDITION REPORT', PAD, y, C.accent);
  const made = `Made ${day(r.made_at)}`;
  font(15, 450); if (!measure) { ctx.textAlign = 'right'; text(made, W - PAD, y, C.faint); ctx.textAlign = 'left'; }
  y += 52;
  font(40, 680);
  for (const l of wrap(d.model || 'Unknown drive', W - 2 * PAD)) { text(l, PAD, y); y += 48; }
  font(19, 450);
  const sub = subline(d);
  if (sub) { for (const l of wrap(sub, W - 2 * PAD)) { text(l, PAD, y - 6, C.muted); y += 28; } }
  y += 18;

  // The verdict: the grade, the drive's own health check, and why, where it isn't healthy.
  const [ink, bg] = (TONE[d.grade] || ['muted', 'panel']).map((k) => C[k]);
  font(18, 450);
  const why = d.problems.flatMap((p) => wrap(p, W - 2 * PAD - 120));
  const checks = [
    d.smart_passed == null ? null : `The drive’s own SMART health check: ${d.smart_passed ? 'Passed' : 'Failed'}`,
    r.last_test ? `Last self-test: ${RESULT[r.last_test.status] || r.last_test.status}` : 'No self-test recorded',
  ].filter(Boolean);
  const vh = 112 + checks.length * 30 + (why.length ? 14 + why.length * 28 : 0) + 6;
  box(PAD, y, W - 2 * PAD, vh, bg);
  if (!measure) { ctx.beginPath(); ctx.arc(PAD + 52, y + 56, 24, 0, Math.PI * 2); ctx.fillStyle = C.paper; ctx.fill(); }
  mark(PAD + 52, y + 56, d.grade === 'healthy', ink);
  font(34, 700); text(d.grade_label || 'Not graded yet', PAD + 96, y + 68, ink);
  let vy = y + 112;
  font(18, 500);
  for (const c of checks) { text(c, PAD + 96, vy, C.text); vy += 30; }
  if (why.length) { vy += 14; font(18, 450); for (const l of why) { text(l, PAD + 96, vy, C.muted); vy += 28; } }
  y += vh + 28;

  // The tiles, three to a row.
  const ts = tiles(r);
  const gap = 18; const cols = 3; const tw = (W - 2 * PAD - gap * (cols - 1)) / cols; const th = 132;
  ts.forEach(([label, value, note], i) => {
    const x = PAD + (i % cols) * (tw + gap); const ty = y + Math.floor(i / cols) * (th + gap);
    box(x, ty, tw, th, C.panel);
    font(15, 550); text(label, x + 24, ty + 38, C.faint);
    font(30, 680); text(value, x + 24, ty + 82);
    if (note) { font(15, 450); text(note.length > 44 ? `${note.slice(0, 43)}…` : note, x + 24, ty + 112, C.muted); }
  });
  y += Math.ceil(ts.length / cols) * (th + gap) + 22;

  // The last self-test, and a burn-in, where there was one.
  y = section('Self-Test', y);
  const st = r.last_test;
  const stLines = st ? [
    `${KIND[st.kind] || 'Self-test'}: ${RESULT[st.status] || st.status}`,
    [st.hours != null ? `At ${fmt(st.hours)} power-on hours` : null, st.finished_at ? day(st.finished_at) : null].filter(Boolean).join(', ') || null,
    st.by === 'drive' ? 'From the drive’s own self-test log' : 'Run from BmhDrives',
  ].filter(Boolean) : ['No self-test is recorded for this drive yet.'];
  if (r.burnin) stLines.push(`Burn-in ${r.burnin.status === 'passed' ? 'passed' : 'failed'}${r.burnin.finished_at ? ` on ${day(r.burnin.finished_at)}` : ''}: self-tests${r.burnin.scan === 'read' ? ' and a read-only surface scan' : r.burnin.scan === 'write' ? ` and a write surface scan (${r.burnin.passes === 4 ? 'four patterns' : 'one pass'})` : ''}`);
  const sh = 34 + stLines.length * 32;
  box(PAD, y, W - 2 * PAD, sh, C.paper, C.line);
  const stOk = st?.status === 'passed';
  if (st) mark(PAD + 40, y + 42, stOk, stOk ? C.positive : st.status === 'failed' ? C.negative : C.warning);
  stLines.forEach((l, i) => { font(i === 0 ? 20 : 17, i === 0 ? 620 : 450); text(l, PAD + (st ? 72 : 28), y + 50 + i * 32, i === 0 ? C.text : C.muted); });
  y += sh + 36;

  // The damage counters.
  if (r.counters.length) {
    y = section('Sector And Error Counts', y);
    const rh = 50;
    const ch = r.counters.length * rh + 12;
    box(PAD, y, W - 2 * PAD, ch, C.paper, C.line);
    r.counters.forEach((c, i) => {
      const ry = y + 6 + i * rh;
      if (i && !measure) { ctx.fillStyle = C.line; ctx.fillRect(PAD + 24, ry, W - 2 * PAD - 48, 1.5); }
      const ok = c.value === 0;
      const color = ok ? C.positive : c.drive ? C.negative : C.warning;
      mark(PAD + 40, ry + 25, ok, color);
      font(18, 500); text(c.name, PAD + 72, ry + 32);
      font(20, 680);
      if (!measure) { ctx.textAlign = 'right'; text(ok ? 'None' : fmt(c.value), W - PAD - 28, ry + 32, ok ? C.positive : color); ctx.textAlign = 'left'; }
    });
    y += ch + 36;
  }

  // The rest: serial number, firmware, warranty.
  y = section('Details', y);
  const w = r.warranty;
  const rows = [
    ['Serial Number', d.serial ? `${d.serial}${d.serial_full ? '' : '  (last four shown)'}` : 'Not reported'],
    d.firmware && ['Firmware', d.firmware],
    d.interface && ['Interface', d.interface],
    ['Warranty', w ? `${w.active ? 'Until' : 'Ended'} ${day(w.until)}` : 'Not recorded'],
  ].filter(Boolean);
  rows.forEach(([k, v], i) => {
    font(17, 450); text(k, PAD, y + 22 + i * 36, C.faint);
    font(18, 550); text(String(v), PAD + 230, y + 22 + i * 36);
  });
  y += rows.length * 36 + 30;

  // Where it came from, and what it isn't.
  if (!measure) { ctx.fillStyle = C.line; ctx.fillRect(PAD, y, W - 2 * PAD, 1.5); }
  y += 34;
  font(15, 450);
  const foot = `Read from the drive’s own SMART data${r.read_at ? ` on ${dayTime(r.read_at)}` : ''}, by BmhDrives ${r.app_version}. It shows the drive as it read then, and isn’t a promise of how long it will last.`;
  for (const l of wrap(foot, W - 2 * PAD)) { text(l, PAD, y, C.faint); y += 22; }
  return y + PAD - 20;
}

// The report as a canvas at `scale` times its size, with the app's font loaded first.
export async function renderReport(r, scale = 2) {
  try { await Promise.all([document.fonts.load(`400 18px 'Inter Variable'`), document.fonts.load(`700 34px 'Inter Variable'`)]); } catch { /* the system font, then */ }
  const probe = document.createElement('canvas').getContext('2d');
  const h = Math.ceil(paint(probe, r, { measure: true }));
  const canvas = document.createElement('canvas');
  canvas.width = W * scale; canvas.height = h * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  paint(ctx, r);
  return canvas;
}

const fileName = (r, ext) => `${String(r.drive.model || 'drive').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'drive'}-condition-${new Date(r.made_at).toISOString().slice(0, 10)}.${ext}`;
function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
const toBlob = (canvas, type, q) => new Promise((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error('The picture couldn’t be made.'))), type, q));

export function ReportDialog({ d, onClose }) {
  const [full, setFull] = useState(false);
  const [r, setR] = useState(null);
  const [err, setErr] = useState(null);
  const [preview, setPreview] = useState(null);
  const canvas = useRef(null);
  useEffect(() => {
    let gone = false;
    setErr(null);
    api(`api/drives/${d.id}/report${full ? '?serial=full' : ''}`).then(async (out) => {
      const c = await renderReport(out.report);
      if (gone) return;
      canvas.current = c; setR(out.report);
      setPreview((old) => { if (old) URL.revokeObjectURL(old); return null; });
      const b = await toBlob(c, 'image/png');
      if (!gone) setPreview(URL.createObjectURL(b));
    }).catch((e) => { if (!gone) setErr(e.message); });
    return () => { gone = true; };
  }, [d.id, full]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const png = async () => { try { save(await toBlob(canvas.current, 'image/png'), fileName(r, 'png')); } catch (e) { toast(e.message, 'negative'); } };
  const pdf = async () => {
    try {
      const c = canvas.current;
      const jpeg = new Uint8Array(await (await toBlob(c, 'image/jpeg', 0.92)).arrayBuffer());
      save(new Blob([jpegToPdf(jpeg, c.width, c.height, { title: `${r.drive.model || 'Drive'}: condition report`, page: pageFor() })], { type: 'application/pdf' }), fileName(r, 'pdf'));
    } catch (e) { toast(e.message, 'negative'); }
  };
  const ready = Boolean(r && canvas.current && !err);
  return (
    <Modal title="Condition Report" wide onClose={onClose}
      foot={<><span class="grow" /><button class="btn" onClick={onClose}>Close</button>
        <BusyButton class="btn" disabled={!ready} onClick={png}><Icon name="camera" size={16} />Download Image</BusyButton>
        <BusyButton class="btn primary" disabled={!ready} onClick={pdf}><Icon name="file" size={16} />Download PDF</BusyButton></>}>
      <div class="form-stack">
        <p class="muted" style={{ margin: 0 }}>For a sale listing: the drive’s health, hours, last self-test and sector counts. It leaves out the machine it’s in, its device name, pools and arrays, and your label, location and notes.</p>
        {d.serial && <SwitchRow title="Show Full Serial Number" desc="Off, only its last four characters show. A buyer may want the whole number to check the warranty." checked={full} onChange={setFull} />}
        {err ? <div class="notice negative">{err}</div>
          : preview ? <img class="report-preview" src={preview} alt={`Condition report for ${d.model || 'this drive'}`} />
            : <div class="report-preview loading" aria-busy="true" />}
      </div>
    </Modal>
  );
}

// Bays: the front of the real machine, with each drive in the bay it sits in and a light for its
// health. Green is healthy, amber Replace Soon, red Unhealthy or missing, blue while a self-test
// runs, dark for an empty bay. M.2 (NVMe) slots are drawn as a row of sticks below the bays.
import { useState } from 'preact/hooks';
import { api } from './api.js';
import { Icon } from './icons.jsx';
import { Modal, Field, Text, Num, Select, Seg, toast, bytes, useApp } from './ui.jsx';

// Common machines. bays: count and columns; vertical = desktop NAS trays, horizontal = rack sleds.
export const PRESETS = [
  { id: 'nas2', label: 'Desktop NAS, 2 bays', bays: { count: 2, cols: 2, orientation: 'vertical', form: '3.5' }, m2: 0 },
  { id: 'nas4', label: 'Desktop NAS, 4 bays', bays: { count: 4, cols: 4, orientation: 'vertical', form: '3.5' }, m2: 2 },
  { id: 'nas5', label: 'Desktop NAS, 5 bays', bays: { count: 5, cols: 5, orientation: 'vertical', form: '3.5' }, m2: 2 },
  { id: 'nas6', label: 'Desktop NAS, 6 bays', bays: { count: 6, cols: 6, orientation: 'vertical', form: '3.5' }, m2: 2 },
  { id: 'nas8', label: 'Desktop NAS, 8 bays', bays: { count: 8, cols: 8, orientation: 'vertical', form: '3.5' }, m2: 2 },
  { id: 'rack1u4', label: '1U rack, 4 bays', bays: { count: 4, cols: 4, orientation: 'horizontal', form: '3.5' }, m2: 0 },
  { id: 'rack2u8', label: '2U rack, 8 bays', bays: { count: 8, cols: 4, orientation: 'horizontal', form: '3.5' }, m2: 0 },
  { id: 'rack2u12', label: '2U rack, 12 bays', bays: { count: 12, cols: 4, orientation: 'horizontal', form: '3.5' }, m2: 0 },
  { id: 'rack2u24', label: '2U rack, 24 small bays', bays: { count: 24, cols: 24, orientation: 'vertical', form: '2.5' }, m2: 0 },
  { id: 'rack4u24', label: '4U rack, 24 bays', bays: { count: 24, cols: 4, orientation: 'horizontal', form: '3.5' }, m2: 0 },
  { id: 'pc', label: 'PC or mini PC', bays: { count: 2, cols: 2, orientation: 'horizontal', form: '2.5' }, m2: 2 },
  { id: 'custom', label: 'Custom' },
];

export function slotLabel(layout, slot) {
  const n = Number(slot.slice(1));
  return slot[0] === 'm' ? `M.2 ${n}` : `${n - 1 + (layout.bays?.start ?? 1)}`;
}

export function bayOf(layout, driveId) {
  const slot = layout?.slots && Object.keys(layout.slots).find((k) => layout.slots[k] === driveId);
  if (!slot) return null;
  return slot[0] === 'm' ? `M.2 slot ${slot.slice(1)}` : `Bay ${slotLabel(layout, slot)}`;
}

// The light's colour and words for a drive (or an empty bay).
function status(d) {
  if (!d) return { tone: 'vacant', text: 'Empty' };
  if (d.missing) return { tone: 'unhealthy', text: 'Missing', blink: true };
  if (d.test_running) return { tone: 'testing', text: 'Self-test running' };
  if (d.grade === 'unhealthy') return { tone: 'unhealthy', text: 'Unhealthy', blink: true };
  if (d.grade === 'replace_soon') return { tone: 'replace_soon', text: 'Replace Soon' };
  if (d.grade === 'healthy') return { tone: 'healthy', text: 'Healthy' };
  return { tone: 'unknown', text: 'Not graded yet' };
}

// Grid positions: slots numbered across rows (left to right, then down) or down columns.
function grid(layout) {
  const { count, cols, order } = layout.bays;
  const rows = Math.ceil(count / cols) || 1;
  return Array.from({ length: count }, (_, i) => {
    const n = i + 1;
    const pos = order === 'columns' ? { row: (i % rows) + 1, col: Math.floor(i / rows) + 1 } : { row: Math.floor(i / cols) + 1, col: (i % cols) + 1 };
    return { slot: `b${n}`, ...pos };
  });
}

// size: 'full' on a host page, 'card' on the dashboard, 'small' where space is tight.
export function Chassis({ layout, drives, size = 'full', onPick, picked, title }) {
  const byId = new Map(drives.map((d) => [d.id, d]));
  const { bays, m2 } = layout;
  const cells = grid(layout);
  const horizontal = bays.orientation === 'horizontal';
  const open = (slot, d) => {
    if (onPick) return onPick(slot);
    if (d) location.hash = `#/d/${d.id}`;
  };
  const Bay = ({ slot, row, col, stick }) => {
    const d = byId.get(layout.slots?.[slot]);
    const st = status(d);
    const name = d ? d.label || d.model || 'Drive' : 'Empty';
    const label = `${slot[0] === 'm' ? `M.2 slot ${slot.slice(1)}` : `Bay ${slotLabel(layout, slot)}`}: ${d ? `${name}, ${st.text}` : 'empty'}`;
    return (
      <button type="button" class={`bay ${stick ? 'stick' : horizontal ? 'h' : 'v'} ${st.tone} ${st.blink ? 'blink' : ''} ${picked === slot ? 'picked' : ''} ${d ? '' : 'is-empty'}`}
        style={row ? { gridRow: row, gridColumn: col } : undefined} title={label} aria-label={label} disabled={!onPick && !d} onClick={() => open(slot, d)}>
        <span class="led" aria-hidden="true" />
        <span class="num">{stick ? slot.slice(1) : slotLabel(layout, slot)}</span>
        {size === 'full' && <span class="what">{d ? <><b>{bytes(d.capacity, 0)}</b><i>{name}</i></> : <i>Empty</i>}</span>}
        <span class="grip" aria-hidden="true" />
      </button>
    );
  };
  return (
    <div class={`chassis ${size === 'card' ? 'small card' : size} ${horizontal ? 'rack' : 'desk'} form-${bays.form}${!bays.count ? ' m2-only' : ''}`}>
      {title && <div class="chassis-title">{title}</div>}
      {bays.count > 0 && (
        <div class="bay-grid" style={{ '--cols': Math.min(bays.cols, bays.count) }}>
          {cells.map((c) => <Bay key={c.slot} {...c} />)}
        </div>
      )}
      {m2.count > 0 && (
        <div class="m2-row">
          <span class="m2-label">M.2</span>
          {Array.from({ length: m2.count }, (_, i) => <Bay key={i} slot={`m${i + 1}`} stick />)}
        </div>
      )}
    </div>
  );
}

export function BayLegend() {
  return (
    <div class="bay-legend" aria-hidden="true">
      {[['healthy', 'Healthy'], ['replace_soon', 'Replace Soon'], ['unhealthy', 'Unhealthy Or Missing'], ['testing', 'Self-Test Running'], ['vacant', 'Empty Bay']].map(([t, l]) => <span key={t}><i class={`led ${t}`} />{l}</span>)}
    </div>
  );
}

// ---- editing --------------------------------------------------------------------------------------------
const blank = (p) => ({ preset: p.id, model: '', bays: { start: 1, order: 'rows', ...p.bays }, m2: { count: p.m2 }, slots: {} });

export function EditBays({ host, drives, onClose, onSaved }) {
  const [l, setL] = useState(() => host.layout ? JSON.parse(JSON.stringify(host.layout)) : blank(PRESETS[1]));
  const [picked, setPicked] = useState(null);
  const [err, setErr] = useState('');
  const live = drives.filter((d) => !d.archived);
  const setBays = (k) => (v) => setL({ ...l, preset: 'custom', bays: { ...l.bays, [k]: v } });
  const usePreset = (id) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p || id === 'custom') return setL({ ...l, preset: 'custom' });
    // Keep assignments that still fit.
    const next = blank(p);
    for (const [slot, d] of Object.entries(l.slots || {})) {
      const n = Number(slot.slice(1));
      if (n <= (slot[0] === 'm' ? next.m2.count : next.bays.count)) next.slots[slot] = d;
    }
    setL({ ...next, model: l.model });
  };
  const assign = (slot, driveId) => {
    const slots = Object.fromEntries(Object.entries(l.slots || {}).filter(([k, v]) => k !== slot && v !== driveId));
    if (driveId) slots[slot] = driveId;
    setL({ ...l, slots });
  };
  // Fill the empty bays in order: NVMe drives into M.2 slots, the rest into bays.
  const autoFill = () => {
    const slots = { ...(l.slots || {}) };
    const placed = new Set(Object.values(slots));
    const sorted = live.filter((d) => !placed.has(d.id)).sort((a, b) => String(a.device).localeCompare(String(b.device), undefined, { numeric: true }));
    const free = (kind, count) => Array.from({ length: count }, (_, i) => `${kind}${i + 1}`).filter((s) => !slots[s]);
    const bFree = free('b', l.bays.count); const mFree = free('m', l.m2.count);
    for (const d of sorted) {
      const slot = d.type === 'nvme' ? mFree.shift() : bFree.shift();
      if (slot) slots[slot] = d.id;
    }
    setL({ ...l, slots });
  };
  const save = async (layout) => {
    try { await api(`api/hosts/${host.id}/layout`, { method: 'PUT', body: { layout } }); toast(layout ? 'Bays saved' : 'Bays removed', 'positive'); onSaved(); onClose(); }
    catch (e) { setErr(e.message); }
  };
  const slotDrive = picked ? l.slots?.[picked] || '' : '';
  const placedIds = new Set(Object.values(l.slots || {}));
  const unplaced = live.filter((d) => !placedIds.has(d.id));
  return (
    <Modal wide title={`Bays Of ${host.name}`} onClose={onClose} foot={<>
      {host.layout && <button class="btn danger" onClick={() => save(null)}><Icon name="trash" size={16} />Remove Bays</button>}
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" onClick={() => save(l)}>Save Bays</button>
    </>}>
      <div class="form-grid">
        <Field label="Model">{(id) => <Select id={id} value={l.preset || 'custom'} onChange={usePreset} options={PRESETS.map((p) => ({ value: p.id, label: p.label }))} />}</Field>
        <Field label="Model" help="Shown above the bays">{(id) => <Text id={id} value={l.model} onInput={(v) => setL({ ...l, model: v })} placeholder="Synology DS920+" />}</Field>
        <Field label="Drive Bays">{(id) => <Num id={id} value={l.bays.count} onInput={(v) => setBays('count')(Math.max(0, Math.min(60, Number(v) || 0)))} />}</Field>
        <Field label="Bays Per Row">{(id) => <Num id={id} value={l.bays.cols} onInput={(v) => setBays('cols')(Math.max(1, Math.min(24, Number(v) || 1)))} />}</Field>
        <Field label="M.2 Slots" help="NVMe drives inside the host">{(id) => <Num id={id} value={l.m2.count} onInput={(v) => setL({ ...l, preset: 'custom', m2: { count: Math.max(0, Math.min(8, Number(v) || 0)) } })} />}</Field>
        <Field label="First Bay Is">{(id) => <Select id={id} value={String(l.bays.start)} onChange={(v) => setBays('start')(Number(v))} options={[{ value: '1', label: 'Bay 1' }, { value: '0', label: 'Bay 0' }]} />}</Field>
      </div>
      <div class="toolbar">
        <Seg value={l.bays.orientation} onChange={setBays('orientation')} label="Trays" options={[{ value: 'vertical', label: 'Upright Trays' }, { value: 'horizontal', label: 'Flat Trays' }]} />
        <Seg value={l.bays.form} onChange={setBays('form')} label="Size" options={[{ value: '3.5', label: '3.5″' }, { value: '2.5', label: '2.5″' }]} />
        <Seg value={l.bays.order} onChange={setBays('order')} label="Numbering" options={[{ value: 'rows', label: 'Numbered Across' }, { value: 'columns', label: 'Numbered Down' }]} />
      </div>
      <p class="muted" style={{ margin: 0 }}>Select a bay, then choose the drive in it. Check the serial number on the drive’s label when unsure.</p>
      <Chassis layout={l} drives={live} onPick={setPicked} picked={picked} title={l.model || host.name} />
      {picked ? (
        <div class="toolbar">
          <strong>{picked[0] === 'm' ? `M.2 slot ${picked.slice(1)}` : `Bay ${slotLabel(l, picked)}`}</strong>
          <div style={{ flex: 1, minWidth: 240 }}>
            <Select value={slotDrive} onChange={(v) => assign(picked, v || null)} empty="Empty" aria-label="Drive in this bay"
              options={live.map((d) => ({ value: d.id, label: `${d.label || d.model || 'Drive'} · ${bytes(d.capacity, 0)} · ${d.device}${d.serial ? ` · ${d.serial}` : ''}${placedIds.has(d.id) && l.slots[picked] !== d.id ? ' (in another bay)' : ''}` }))} />
          </div>
        </div>
      ) : null}
      <div class="toolbar">
        {unplaced.length > 0 && <span class="muted">{unplaced.length} drive{unplaced.length === 1 ? '' : 's'} not in a bay yet.</span>}
        <span class="grow" />
        {unplaced.length > 0 && <button class="btn small" onClick={autoFill}>Fill Empty Bays In Order</button>}
        {Object.keys(l.slots || {}).length > 0 && <button class="btn small quiet" onClick={() => setL({ ...l, slots: {} })}>Clear All</button>}
      </div>
    </Modal>
  );
}

// The bays section on a host page.
export function HostBays({ host, drives, onChange }) {
  const { can } = useApp();
  const [edit, setEdit] = useState(false);
  const l = host.layout;
  const live = drives.filter((d) => !d.archived);
  const placed = new Set(Object.values(l?.slots || {}));
  const outside = l ? live.filter((d) => !placed.has(d.id)) : [];
  return (
    <>
      <div class="section-row">
        <h2>Bays</h2>
        {can('operator') && <button class="btn small" onClick={() => setEdit(true)}><Icon name="bays" size={16} />{l ? 'Edit Bays' : 'Set Up Bays'}</button>}
      </div>
      {l ? (
        <div class="panel bays-panel">
          <Chassis layout={l} drives={live} title={l.model || host.name} />
          <BayLegend />
          {outside.length > 0 && <p class="muted" style={{ margin: '12px 0 0' }}>Not in a bay: {outside.map((d) => d.label || d.model).join(', ')}.</p>}
        </div>
      ) : (
        <div class="panel empty-bays">
          <span class="drive-ico"><Icon name="bays" size={18} /></span>
          <div><strong>See the drives where they really are</strong><p class="muted">Draw this host’s bays and M.2 slots and put each drive in its place. Each bay lights up with its drive’s health, so a failing drive is easy to find in the real machine. Optional.</p></div>
        </div>
      )}
      {edit && <EditBays host={host} drives={drives} onClose={() => setEdit(false)} onSaved={onChange} />}
    </>
  );
}


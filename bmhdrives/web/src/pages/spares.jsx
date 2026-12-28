// Spares and warranty returns: the drives on the shelf, ready to go in, and the drives sent back to their
// maker, from To Send to Replaced. A spare that shows up in a host is marked In Use by itself.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, driveIcon } from '../icons.jsx';
import { useApp, useLoad, Empty, Pill, Modal, Field, Text, Num, Select, toast, confirmAsk, Skeleton, BusyButton, bytes, dateStr, daysUntil, TYPE_LABEL, ago } from '../ui.jsx';

const TB = 1e12;
const KINDS = [{ value: 'hdd', label: 'Hard Drive' }, { value: 'ssd', label: 'SSD' }, { value: 'nvme', label: 'NVMe SSD' }];
const STATUS_TONE = { preparing: '', sent: 'info', received: 'info', shipped: 'info', replaced: 'positive', refused: 'negative' };
export const RMA_STEPS = [
  { value: 'preparing', label: 'To Send' }, { value: 'sent', label: 'Sent' }, { value: 'received', label: 'Received By Maker' },
  { value: 'shipped', label: 'Replacement Shipped' }, { value: 'replaced', label: 'Replaced' }, { value: 'refused', label: 'Refused' },
];
const stepLabel = (v) => RMA_STEPS.find((s) => s.value === v)?.label || v;
const tbOf = (b) => (b ? Math.round((b / TB) * 100) / 100 : null);
const sizeOf = (b) => (b ? bytes(b, 0) : '—');
// "Until Mar 3, 2029", or how many days are left when it's close.
function warrantyText(s) {
  const until = s.warranty_until || (s.purchased_on && s.warranty_months ? addMonths(s.purchased_on, s.warranty_months) : null);
  if (!until) return null;
  const left = daysUntil(until);
  return left < 0 ? `Ended ${dateStr(until)}` : left <= 60 ? `${left} days left` : `Until ${dateStr(until)}`;
}
function addMonths(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + Number(n), 1));
  t.setUTCDate(Math.min(d, new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate()));
  return t.toISOString().slice(0, 10);
}

export function Spares() {
  const { can } = useApp();
  const q = useLoad(() => Promise.all([api('api/spares'), api('api/drives')]), [], { live: ['spares', 'drives'] });
  const [spare, setSpare] = useState(null);
  const [rma, setRma] = useState(null);
  if (!q.data) return q.error ? <div class="empty"><strong>Couldn’t Load Spares</strong><span>{q.error}</span></div> : <Skeleton rows={5} action cols={4} />;
  const [{ spares, rmas }, { drives }] = q.data;
  const shelf = spares.filter((s) => s.status === 'shelf');
  const used = spares.filter((s) => s.status === 'used');
  const open = rmas.filter((r) => r.open);
  const done = rmas.filter((r) => !r.open);
  const lede = [
    shelf.length ? `${shelf.length} spare${shelf.length === 1 ? '' : 's'} on the shelf.` : 'No spares on the shelf.',
    open.length ? `${open.length} warranty return${open.length === 1 ? '' : 's'} under way.` : null,
  ].filter(Boolean).join(' ');
  return (
    <>
      <div class="title-row">
        <div><h1>Spares</h1><p class="lede">{lede}</p></div>
        {can('operator') && <div class="actions"><button class="btn" onClick={() => setRma('new')}><Icon name="receipt" size={16} />Start A Return</button><button class="btn primary" onClick={() => setSpare('new')}><Icon name="plus" size={16} />Add Spare</button></div>}
      </div>
      <div class="section-row"><h2>On The Shelf</h2></div>
      <div class="panel">
        {!shelf.length ? (
          <Empty icon="box" title="No Spares Yet" action={can('operator') ? <button class="btn primary small" onClick={() => setSpare('new')}><Icon name="plus" size={16} />Add Spare</button> : null}>
            A spare for each pool means a failed drive can be replaced the same day. The Replacement Plan shows which spare fits.
          </Empty>
        ) : (
          <div class="table-wrap">
            <table class="rows">
              <thead><tr><th>Drive</th><th class="right">Size</th><th class="hide-sm">Location</th><th class="hide-sm">Bought</th><th>Warranty</th></tr></thead>
              <tbody>{shelf.map((s) => (
                <tr key={s.id} class={can('operator') ? 'link' : ''} tabIndex={can('operator') ? 0 : undefined} onClick={() => can('operator') && setSpare(s)} onKeyDown={(e) => { if (e.key === 'Enter' && can('operator')) setSpare(s); }}>
                  <td><SpareCell s={s} /></td>
                  <td class="right num">{sizeOf(s.capacity)}</td>
                  <td class="muted hide-sm">{s.location || '—'}</td>
                  <td class="muted hide-sm">{s.purchased_on ? `${dateStr(s.purchased_on)}${s.seller ? ` from ${s.seller}` : ''}` : '—'}</td>
                  <td class="muted">{warrantyText(s) || '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
      {used.length > 0 && <details class="panel spares-used"><summary><strong>In Use</strong> <span class="muted">{used.length} spare{used.length === 1 ? '' : 's'} put in a host</span></summary>
        <ul class="plain-list">{used.map((s) => (
          <li key={s.id}><span class="grow"><strong>{s.model || 'Drive'}</strong>{s.serial && <span class="muted"> · {s.serial}</span>}</span>
            {s.drive_id ? <a href={`#/d/${s.drive_id}`}>In {s.drive_host_name || 'a host'}{s.used_at ? `, ${ago(s.used_at)}` : ''}</a> : <span class="muted">Put in use{s.used_at ? ` ${ago(s.used_at)}` : ''}</span>}
            {can('operator') && <button class="btn small quiet" onClick={() => setSpare(s)}>Edit</button>}</li>
        ))}</ul>
      </details>}

      <div class="section-row"><h2>Warranty Returns</h2></div>
      <div class="panel">
        {!rmas.length ? (
          <Empty icon="receipt" title="No Returns">Start one here, or from a failing drive’s Details & Warranty tab. Each step keeps its date, the tracking numbers and the replacement’s serial number.</Empty>
        ) : (
          <div class="table-wrap">
            <table class="rows">
              <thead><tr><th>Drive</th><th class="hide-sm">Return</th><th>Where</th><th class="hide-sm">Sent</th><th class="hide-sm">Replacement</th></tr></thead>
              <tbody>{[...open, ...done].map((r) => (
                <tr key={r.id} class={can('operator') ? 'link' : ''} tabIndex={can('operator') ? 0 : undefined} onClick={() => can('operator') && setRma(r)} onKeyDown={(e) => { if (e.key === 'Enter' && can('operator')) setRma(r); }}>
                  <td><span class="drive-cell"><span class="drive-ico"><Icon name={driveIcon(r.type)} size={18} /></span><span><span class="main">{r.model || 'Drive'}</span><span class="sub">{[r.serial, r.host_name && `from ${r.host_name}`].filter(Boolean).join(' · ')}</span></span></span></td>
                  <td class="muted hide-sm">{[r.maker, r.rma_number].filter(Boolean).join(' ') || '—'}</td>
                  <td><Pill tone={STATUS_TONE[r.status]}>{stepLabel(r.status)}</Pill>{stepDate(r) && <span class="sub">{stepDate(r)}</span>}</td>
                  <td class="muted hide-sm">{r.sent_on ? dateStr(r.sent_on) : '—'}</td>
                  <td class="muted hide-sm">{r.replacement_serial || '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </div>
      {spare && <EditSpare s={spare === 'new' ? null : spare} onClose={() => setSpare(null)} onSaved={q.reload} />}
      {rma && <EditRma r={rma === 'new' ? null : rma} drives={drives} onClose={() => setRma(null)} onSaved={q.reload} />}
    </>
  );
}

const stepDate = (r) => { const d = { sent: r.sent_on, received: r.received_on, shipped: r.shipped_on, replaced: r.replaced_on, refused: r.replaced_on }[r.status]; return d ? dateStr(d) : null; };

function SpareCell({ s }) {
  return (
    <span class="drive-cell">
      <span class="drive-ico"><Icon name={driveIcon(s.type)} size={18} /></span>
      <span><span class="main">{s.model || 'Drive'}</span><span class="sub">{[s.serial && `Serial ${s.serial}`, TYPE_LABEL[s.type]].filter(Boolean).join(' · ')}</span></span>
    </span>
  );
}

function EditSpare({ s, onClose, onSaved }) {
  const [f, setF] = useState(s ? { ...s, tb: tbOf(s.capacity) } : { model: '', serial: '', type: 'hdd', tb: null, location: '', purchased_on: '', seller: '', purchase_price: null, warranty_months: null, warranty_until: '', notes: '' });
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const body = (extra = {}) => ({ model: f.model, serial: f.serial, type: f.type, capacity: f.tb ? Math.round(f.tb * TB) : null, location: f.location, purchased_on: f.purchased_on, seller: f.seller, purchase_price: f.purchase_price, warranty_months: f.warranty_months, warranty_until: f.purchased_on && f.warranty_months ? null : f.warranty_until, notes: f.notes, ...extra });
  const save = async (extra) => {
    try { await api(s ? `api/spares/${s.id}` : 'api/spares', { method: s ? 'PUT' : 'POST', body: body(extra) }); toast(extra?.status === 'shelf' ? 'Back on the shelf' : 'Spare saved', 'positive'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  const del = async () => {
    if (!(await confirmAsk(`Take ${s.model || 'this spare'} off the list? Only the record goes: nothing happens to the drive.`, { title: 'Remove Spare?', yes: 'Remove', danger: true }))) return;
    try { await api(`api/spares/${s.id}`, { method: 'DELETE' }); toast('Spare removed'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={s ? 'Edit Spare' : 'Add Spare'} onClose={onClose} foot={<>
      {s && <button class="btn danger" onClick={del}><Icon name="trash" size={16} />Remove</button>}
      {s?.status === 'used' && <BusyButton class="btn" onClick={() => save({ status: 'shelf' })}>Back On The Shelf</BusyButton>}
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" onClick={() => save()}>{s ? 'Save Changes' : 'Add Spare'}</BusyButton>
    </>}>
      <div class="form-grid">
        <Field label="Model">{(id) => <Text id={id} value={f.model} onInput={set('model')} placeholder="ST16000NM001G" />}</Field>
        <Field label="Serial Number" help="Marks it In Use when a host reports it">{(id) => <Text id={id} value={f.serial} onInput={set('serial')} autoCapitalize="characters" spellcheck={false} />}</Field>
        <Field label="Kind">{(id) => <Select id={id} value={f.type} onChange={set('type')} options={KINDS} />}</Field>
        <Field label="Size">{(id) => <Num id={id} value={f.tb} onInput={set('tb')} unit="TB" />}</Field>
        <Field label="Location" help="Shelf, box or cupboard">{(id) => <Text id={id} value={f.location} onInput={set('location')} placeholder="Office shelf" />}</Field>
        <Field label="Bought On">{(id) => <input id={id} class="input" type="date" value={f.purchased_on || ''} onInput={(e) => set('purchased_on')(e.currentTarget.value)} />}</Field>
        <Field label="Bought From">{(id) => <Text id={id} value={f.seller} onInput={set('seller')} />}</Field>
        <Field label="Price">{(id) => <Num id={id} value={f.purchase_price} onInput={set('purchase_price')} />}</Field>
        <Field label="Warranty Length" help="From the date bought">{(id) => <Num id={id} value={f.warranty_months} onInput={set('warranty_months')} unit="months" />}</Field>
        <Field label="Or Warranty Ends On">{(id) => <input id={id} class="input" type="date" value={f.warranty_until || ''} onInput={(e) => set('warranty_until')(e.currentTarget.value)} />}</Field>
        <Field label="Notes" class="full">{(id) => <textarea id={id} class="input" value={f.notes || ''} onInput={(e) => set('notes')(e.currentTarget.value)} />}</Field>
      </div>
    </Modal>
  );
}

// Start or follow a warranty return. From a drive's page, `drive` fills in what's known about it.
export function EditRma({ r, drive = null, drives = [], onClose, onSaved }) {
  const [f, setF] = useState(r ? { ...r } : { drive_id: drive?.id || '', model: drive?.model || '', serial: drive?.serial || '', maker: '', rma_number: '', reason: drive ? (drive.reasons || []).filter((x) => x.level !== 'healthy').map((x) => x.text).join('; ') : '', status: 'preparing', tracking_out: '', tracking_back: '', replacement_serial: '', notes: '' });
  const [shelve, setShelve] = useState(true);
  const [where, setWhere] = useState('');
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const pickDrive = (id) => { const d = drives.find((x) => x.id === id); setF({ ...f, drive_id: id || '', model: d?.model || f.model, serial: d?.serial || f.serial }); };
  const save = async () => {
    const keys = ['model', 'serial', 'maker', 'rma_number', 'reason', 'status', 'sent_on', 'received_on', 'shipped_on', 'replaced_on', 'tracking_out', 'tracking_back', 'replacement_serial', 'notes'];
    const b = Object.fromEntries(keys.filter((k) => k in f).map((k) => [k, f[k] === '' ? null : f[k]]));
    if (!r && f.drive_id) b.drive_id = f.drive_id;
    if (f.status === 'replaced' && f.replacement_serial && shelve) Object.assign(b, { add_spare: true, spare_location: where || null });
    try { await api(r ? `api/rmas/${r.id}` : 'api/rmas', { method: r ? 'PUT' : 'POST', body: b }); toast(r ? 'Return saved' : 'Return started', 'positive'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  const del = async () => {
    if (!(await confirmAsk('Take this return off the list? Only the record goes.', { title: 'Remove Return?', yes: 'Remove', danger: true }))) return;
    try { await api(`api/rmas/${r.id}`, { method: 'DELETE' }); toast('Return removed'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  const dateField = (k, label) => <Field label={label}>{(id) => <input id={id} class="input" type="date" value={f[k] || ''} onInput={(e) => set(k)(e.currentTarget.value)} />}</Field>;
  const at = RMA_STEPS.findIndex((s) => s.value === f.status);
  return (
    <Modal title={r ? 'Warranty Return' : 'Start A Warranty Return'} onClose={onClose} foot={<>
      {r && <button class="btn danger" onClick={del}><Icon name="trash" size={16} />Remove</button>}
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" onClick={save}>{r ? 'Save Changes' : 'Start Return'}</BusyButton>
    </>}>
      <div class="form-grid">
        {!r && !drive && drives.length > 0 && <Field label="Drive" class="full" help="Or type the model and serial number for one that’s no longer in a host">{(id) => <Select id={id} value={f.drive_id} onChange={pickDrive} empty="Not in a host" options={drives.filter((d) => !d.virtual).map((d) => ({ value: d.id, label: `${d.name}${d.serial ? `, ${d.serial}` : ''} · ${d.host_name}` }))} />}</Field>}
        <Field label="Model">{(id) => <Text id={id} value={f.model} onInput={set('model')} />}</Field>
        <Field label="Serial Number">{(id) => <Text id={id} value={f.serial} onInput={set('serial')} spellcheck={false} />}</Field>
        <Field label="Maker">{(id) => <Text id={id} value={f.maker} onInput={set('maker')} placeholder="Seagate" />}</Field>
        <Field label="Return Number" help="The RMA or case number the maker gives">{(id) => <Text id={id} value={f.rma_number} onInput={set('rma_number')} spellcheck={false} />}</Field>
        <Field label="Why" class="full">{(id) => <Text id={id} value={f.reason} onInput={set('reason')} placeholder="Pending sectors rising" />}</Field>
        <Field label="Where It Is" class="full">{(id) => <Select id={id} value={f.status} onChange={(v) => set('status')(v || 'preparing')} options={RMA_STEPS} />}</Field>
        {at >= 1 && dateField('sent_on', 'Sent On')}
        {at >= 1 && <Field label="Tracking, Sent">{(id) => <Text id={id} value={f.tracking_out} onInput={set('tracking_out')} spellcheck={false} />}</Field>}
        {at >= 2 && at <= 4 && dateField('received_on', 'Received By Maker On')}
        {at >= 3 && at <= 4 && dateField('shipped_on', 'Replacement Shipped On')}
        {at >= 3 && at <= 4 && <Field label="Tracking, Back">{(id) => <Text id={id} value={f.tracking_back} onInput={set('tracking_back')} spellcheck={false} />}</Field>}
        {at >= 3 && at <= 4 && <Field label="Replacement Serial Number" help="Marks the return Replaced when a host reports it">{(id) => <Text id={id} value={f.replacement_serial} onInput={set('replacement_serial')} spellcheck={false} />}</Field>}
        {at >= 4 && dateField('replaced_on', f.status === 'refused' ? 'Refused On' : 'Replaced On')}
        <Field label="Notes" class="full">{(id) => <textarea id={id} class="input" value={f.notes || ''} onInput={(e) => set('notes')(e.currentTarget.value)} />}</Field>
      </div>
      {f.status === 'replaced' && f.replacement_serial && (!r || r.status !== 'replaced') && (
        <div class="check-list"><label><input type="checkbox" checked={shelve} onChange={(e) => setShelve(e.currentTarget.checked)} />Put the replacement on the shelf as a spare</label>
          {shelve && <Field label="Location">{(id) => <Text id={id} value={where} onInput={setWhere} placeholder="Office shelf" />}</Field>}</div>
      )}
    </Modal>
  );
}

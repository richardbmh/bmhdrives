// Self-test schedules. Each one also appears in Home Assistant as a switch.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useApp, useLoad, Empty, Pill, Modal, Field, Text, Select, Seg, Toggle, toast, confirmAsk, withWakeCheck, dateTime, ago, Skeleton, BusyButton, clockStr } from '../ui.jsx';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ord = (n) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;

export function describe(s) {
  const at = `at ${clockStr(s.time)}`;
  if (s.frequency === 'daily') return `Every day ${at}`;
  if (s.frequency === 'weekly') return `Every ${DAYS[s.weekday]} ${at}`;
  const n = s.every_months > 1 ? s.every_months : 1;
  const every = n > 1 ? `Every ${n} months` : 'Monthly';
  if (s.monthday != null) return `${every} on the ${ord(s.monthday)} ${at}`;
  return `${every} on the first ${DAYS[s.weekday]} ${at}`;
}

function targetText(t, hosts) {
  if (t.all) return 'All drives';
  const parts = [];
  if (t.hosts?.length) parts.push(t.hosts.map((id) => hosts.find((h) => h.id === id)?.name || 'Removed host').join(', '));
  if (t.types?.length) parts.push(t.types.map((x) => ({ hdd: 'all hard drives', ssd: 'all SSDs', nvme: 'all NVMe drives' }[x])).join(', '));
  if (t.drives?.length) parts.push(`${t.drives.length} chosen drive${t.drives.length === 1 ? '' : 's'}`);
  return parts.join(' + ');
}

export function Schedules() {
  const { can } = useApp();
  const q = useLoad(() => Promise.all([api('api/schedules'), api('api/hosts'), api('api/drives')]), [], { live: ['schedules', 'tests'] });
  const [edit, setEdit] = useState(null);
  const [running, setRunning] = useState(null);
  if (!q.data) return <Skeleton rows={4} action cols={3} />;
  const [{ schedules }, { hosts }, { drives }] = q.data;
  const toggle = async (s) => {
    try { await api(`api/schedules/${s.id}`, { method: 'PUT', body: { enabled: !s.enabled } }); q.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  const runNow = async (s) => {
    if (!(await confirmAsk(`Start “${s.name}” now? It runs a ${s.kind} self-test on ${targetText(s.targets, hosts).toLowerCase()}.`, { title: 'Run Schedule Now?', yes: 'Run Now' }))) return;
    setRunning(s.id); // checking which drives are asleep can take a few seconds
    try {
      const r = await withWakeCheck((wake) => api(`api/schedules/${s.id}/run`, { method: 'POST', body: { wake } }));
      if (!r) { toast('Schedule not run. Spun-down drives stay asleep.'); return; }
      toast(`Started ${r.started} self-test${r.started === 1 ? '' : 's'}${r.waiting ? `, ${r.waiting} waiting for a sleeping drive` : ''}${r.skipped.length ? `, ${r.skipped.length} skipped (Last Run lists why)` : ''}`, 'positive'); q.reload(); }
    catch (e) { toast(e.message, 'negative'); } finally { setRunning(null); }
  };
  return (
    <>
      <div class="title-row">
        <h1>Schedules</h1>
        {can('operator') && <div class="actions"><button class="btn primary" onClick={() => setEdit('new')}><Icon name="plus" size={16} />Add Schedule</button></div>}
      </div>
      <div class="panel">
        {!schedules.length ? (
          <Empty icon="calendar" title="No Schedules Yet" action={can('operator') ? <button class="btn primary small" onClick={() => addStarter(q.reload)}><Icon name="plus" size={16} />Add Recommended Schedules</button> : null}>
            A weekly short self-test and a long self-test every 3 months suit most drives.
          </Empty>
        ) : (
          <div class="table-wrap">
            <table class="rows">
              <thead><tr><th>Schedule</th><th>Drives</th><th>Next Run</th><th class="hide-sm">Last Run</th><th class="right">On</th></tr></thead>
              <tbody>
                {schedules.map((s) => (
                  <tr key={s.id} class={can('operator') ? 'link' : ''} onClick={(e) => { if (can('operator') && !e.target.closest('button')) setEdit(s); }}>
                    <td class="wrap schedule-cell"><span class="main">{s.name}{s.wake_drives ? <> <Pill tone="warning">Wakes Drives</Pill></> : s.wake_after_days ? <> <Pill>Wakes After {s.wake_after_days} Day{s.wake_after_days === 1 ? '' : 's'}</Pill></> : null}</span><span class="sub">{s.kind === 'long' ? 'Long' : 'Short'} self-test, {describe(s).replace(/^./, (x) => x.toLowerCase())}</span></td>
                    <td class="muted wrap narrow">{targetText(s.targets, hosts)}</td>
                    <td class="muted">{s.enabled && s.next_run ? dateTime(s.next_run) : 'Off'}</td>
                    <td class="muted hide-sm">{s.last_run ? ago(s.last_run) : 'Never'}{s.last_run && s.last_skipped?.length > 0 && (
                      <details class="skipped" onClick={(e) => e.stopPropagation()}><summary>{s.last_skipped.length} skipped</summary><ul>{s.last_skipped.map((x) => <li key={x}>{x}</li>)}</ul></details>
                    )}</td>
                    <td class="right row-actions">
                      {can('operator') && <button class="btn small quiet" disabled={running === s.id} onClick={() => runNow(s)} title="Run Now"><Icon name="play" size={15} />{running === s.id ? 'Starting…' : 'Run Now'}</button>}
                      {can('operator') ? <Toggle checked={s.enabled} onChange={() => toggle(s)} label={`${s.name} On`} /> : <Pill>{s.enabled ? 'On' : 'Off'}</Pill>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {edit && <EditSchedule s={edit === 'new' ? null : edit} hosts={hosts} drives={drives} onClose={() => setEdit(null)} onSaved={q.reload} />}
    </>
  );
}

async function addStarter(done) {
  try {
    await api('api/schedules', { method: 'POST', body: { name: 'Weekly Short Self-Test', kind: 'short', frequency: 'weekly', weekday: 0, time: '03:00', targets: { all: true } } });
    await api('api/schedules', { method: 'POST', body: { name: 'Quarterly Long Self-Test', kind: 'long', frequency: 'monthly', every_months: 3, weekday: 6, time: '01:00', targets: { all: true } } });
    toast('Recommended schedules added', 'positive');
  } catch (e) { toast(e.message, 'negative'); }
  done();
}

function EditSchedule({ s, hosts, drives, onClose, onSaved }) {
  const [f, setF] = useState(s ? { ...s, monthMode: s.monthday != null ? 'date' : 'first' } : { name: '', kind: 'short', frequency: 'weekly', weekday: 0, monthday: 1, every_months: 1, monthMode: 'first', time: '03:00', targets: { all: true }, enabled: true, wake_drives: false, wake_after_days: null });
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const sleepMode = f.wake_drives ? 'now' : f.wake_after_days ? 'later' : 'wait';
  const setSleepMode = (m) => setF({ ...f, wake_drives: m === 'now', wake_after_days: m === 'later' ? f.wake_after_days || 3 : null });
  const t = f.targets;
  const pick = (k, id) => {
    const cur = new Set(t[k] || []);
    cur.has(id) ? cur.delete(id) : cur.add(id);
    setF({ ...f, targets: { hosts: [], drives: [], types: [], ...t, all: false, [k]: [...cur] } });
  };
  const save = async () => {
    const body = { ...f, wake_drives: Boolean(f.wake_drives), wake_after_days: f.wake_drives || !f.wake_after_days ? null : Number(f.wake_after_days), weekday: Number(f.weekday), monthday: f.frequency === 'monthly' && f.monthMode === 'date' ? Number(f.monthday) : null, every_months: f.frequency === 'monthly' ? Number(f.every_months || 1) : 1 };
    try { await api(s ? `api/schedules/${s.id}` : 'api/schedules', { method: s ? 'PUT' : 'POST', body }); toast('Schedule saved', 'positive'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  const del = async () => {
    if (!(await confirmAsk(`Delete “${s.name}”? Self-tests it already started keep running.`, { title: 'Delete Schedule?', yes: 'Delete', danger: true }))) return;
    try { await api(`api/schedules/${s.id}`, { method: 'DELETE' }); toast('Schedule deleted'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={s ? 'Edit Schedule' : 'Add Schedule'} onClose={onClose} foot={<>
      {s && <button class="btn danger" onClick={del}><Icon name="trash" size={16} />Delete Schedule</button>}
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" onClick={save}>{s ? 'Save Changes' : 'Add Schedule'}</BusyButton>
    </>}>
      <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={set('name')} placeholder={`${f.kind === 'long' ? 'Long' : 'Short'} self-test, ${f.frequency}`} />}</Field>
      <div class="field"><span class="label">Self-Test</span><Seg value={f.kind} onChange={set('kind')} label="Self-Test" options={[{ value: 'short', label: 'Short (about 2 minutes)' }, { value: 'long', label: 'Long (several hours)' }]} /></div>
      <div class="field"><span class="label">How Often</span><Seg value={f.frequency} onChange={set('frequency')} label="How Often" options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'monthly', label: 'Monthly' }]} /></div>
      {f.kind === 'long' && (f.frequency !== 'monthly' || Number(f.every_months || 1) < 3) && <div class="notice warning">A long self-test reads the whole drive for hours. Every 3 to 4 months is enough; more often adds wear and heat.</div>}
      {f.kind === 'short' && f.frequency === 'daily' && <div class="notice">A weekly or monthly short self-test is enough for most drives.</div>}
      <div class="form-grid">
        {f.frequency === 'monthly' && <Field label="Repeat">{(id) => <Select id={id} value={String(f.every_months || 1)} onChange={set('every_months')} options={Array.from({ length: 12 }, (_, i) => ({ value: String(i + 1), label: i ? `Every ${i + 1} months` : 'Every month' }))} />}</Field>}
        {f.frequency === 'monthly' && <Field label="Day Of The Month">{(id) => <Select id={id} value={f.monthMode} onChange={set('monthMode')} options={[{ value: 'first', label: 'First chosen weekday' }, { value: 'date', label: 'A date' }]} />}</Field>}
        {f.frequency === 'monthly' && f.monthMode === 'date' && <Field label="Date">{(id) => <Select id={id} value={String(f.monthday ?? 1)} onChange={set('monthday')} options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: ord(i + 1) }))} />}</Field>}
        {(f.frequency === 'weekly' || (f.frequency === 'monthly' && f.monthMode === 'first')) && <Field label={f.frequency === 'weekly' ? 'Day' : 'Weekday'}>{(id) => <Select id={id} value={String(f.weekday ?? 0)} onChange={set('weekday')} options={DAYS.map((d, i) => ({ value: String(i), label: d }))} />}</Field>}
        <Field label="Time" help="This server’s local time">{(id) => <input id={id} class="input" type="time" value={f.time} onInput={(e) => set('time')(e.currentTarget.value)} />}</Field>
      </div>
      <div class="field"><span class="label">When A Hard Drive Is Asleep</span>
        <Seg value={sleepMode} onChange={setSleepMode} label="When A Hard Drive Is Asleep" options={[{ value: 'wait', label: 'Wait For It' }, { value: 'later', label: 'Wait, Then Wake' }, { value: 'now', label: 'Wake It Now' }]} />
        <span class="help">{{
          wait: 'Recommended. The self-test waits until the drive spins up on its own. If it stays asleep for 7 days, the test is skipped.',
          later: 'The self-test waits for the drive to spin up on its own. If it’s still asleep after the days you choose, BmhDrives wakes it and runs the test.',
          now: 'The self-test wakes the drive and runs on time.',
        }[sleepMode]}</span>
      </div>
      {sleepMode === 'later' && <Field label="Wake After">{(id) => <Select id={id} value={String(f.wake_after_days || 3)} onChange={set('wake_after_days')} options={[1, 2, 3, 4, 5, 6].map((n) => ({ value: String(n), label: `${n} day${n === 1 ? '' : 's'}` }))} />}</Field>}
      {sleepMode !== 'wait' && <div class="notice warning">Every wake-up is a spin-up, and spin-ups wear a hard drive over time. Use this as rarely as you can, or pick a time when your drives are usually spinning anyway.</div>}
      <div class="field"><span class="label">Drives</span>
        <Seg value={t.all ? 'all' : 'some'} onChange={(v) => setF({ ...f, targets: v === 'all' ? { all: true } : { all: false, hosts: [], drives: [], types: [] } })} label="Drives" options={[{ value: 'all', label: 'All Drives' }, { value: 'some', label: 'Choose' }]} />
      </div>
      {!t.all && (
        <div class="grid two">
          <div class="check-list"><strong>Hosts And Drive Types</strong>
            {hosts.map((h) => <label key={h.id}><input type="checkbox" checked={t.hosts?.includes(h.id)} onChange={() => pick('hosts', h.id)} />All drives on {h.name}</label>)}
            {['hdd', 'ssd', 'nvme'].map((k) => <label key={k}><input type="checkbox" checked={t.types?.includes(k)} onChange={() => pick('types', k)} />All {{ hdd: 'hard drives', ssd: 'SSDs', nvme: 'NVMe drives' }[k]}</label>)}
          </div>
          <div class="check-list"><strong>Individual Drives</strong>
            {drives.map((d) => <label key={d.id}><input type="checkbox" checked={t.drives?.includes(d.id)} onChange={() => pick('drives', d.id)} />{d.name} <span class="faint">· {d.host_name}</span></label>)}
          </div>
        </div>
      )}
    </Modal>
  );
}

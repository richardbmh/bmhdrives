// One drive: why it's graded as it is, its readings and history, self-tests, and its own details
// (label, location, warranty, notes).
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, driveIcon } from '../icons.jsx';
import {
  useApp, useLoad, GradePill, GRADE, Pill, Seg, Field, Text, Num, Modal, toast, confirmAsk, withWakeCheck, bytes, age, temp, fmt, ago, dateTime, dateStr,
  TYPE_LABEL, daysUntil, Empty, title as titleCase, useIndicator, Skeleton, BusyButton } from '../ui.jsx';
import { LineChart, SERIES } from '../charts.jsx';
import { EventRow } from './overview.jsx';
import { bayOf } from '../bays.jsx';

const TABS = [['overview', 'Overview'], ['attributes', 'Attributes'], ['tests', 'Self-Tests'], ['details', 'Details & Warranty'], ['alerts', 'Notifications'], ['raw', 'Raw Output']];

export function Drive({ id, tab }) {
  const { can } = useApp();
  const q = useLoad(() => api(`api/drives/${id}`), [id], { every: 30000, live: ['drives', 'tests'] });
  const tabsRef = useIndicator(`${tab}|${q.data ? 1 : 0}`);
  // Shown as starting from the moment Run is pressed, before the server's answer comes back.
  const [asked, setAsked] = useState(null);
  useEffect(() => setAsked(null), [id]);
  if (q.error && !q.data) return <div class="empty"><strong>Couldn’t Load This Drive</strong><span>{q.error}</span><a class="btn" href="#/">Back To Drives</a></div>;
  if (!q.data) return <Skeleton tiles={4} rows={0} action chart />;
  const { drive: got, host, detail } = q.data;
  const d = asked && !got.test_running && !got.test_pending ? { ...got, test_pending: asked } : got;
  const tone = d.missing ? 'missing' : d.grade || '';
  return (
    <>
      <a class="back" href={`#/h/${d.host_id}`}><Icon name="back" size={16} />{d.host_name}</a>
      <div class="title-row">
        <div class="hero">
          <span class={`hero-ico ${tone}`}><Icon name={driveIcon(d.type)} /></span>
          <div>
            <h1>{d.label || d.model || 'Unknown Drive'} <GradePill d={d} /></h1>
            <p>{[bayOf(host?.layout, d.id) && `${bayOf(host.layout, d.id)} of ${d.host_name}`, d.label ? d.model : null, TYPE_LABEL[d.type], bytes(d.capacity), d.device, d.serial && `Serial ${d.serial}`].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        {can('operator') && <TestButtons d={d} onAsk={setAsked} onDone={async () => { try { await q.reload(); } finally { setAsked(null); } }} />}
      </div>
      <nav class="tabs" aria-label="Drive" ref={tabsRef}>
        {TABS.map(([k, label]) => <a key={k} href={`#/d/${id}/${k}`} aria-current={tab === k ? 'page' : undefined}>{label}{k === 'attributes' && detail.attributes.some((a) => a.status === 'fail' || a.status === 'warn') ? <span class="n">{detail.attributes.filter((a) => a.status === 'fail' || a.status === 'warn').length}</span> : null}</a>)}
      </nav>
      {tab === 'overview' && <Overview d={d} host={host} detail={detail} />}
      {tab === 'attributes' && <Attributes d={d} detail={detail} onChange={q.reload} />}
      {tab === 'tests' && <Tests d={d} />}
      {tab === 'details' && <Details d={d} detail={detail} host={host} onChange={q.reload} />}
      {tab === 'alerts' && <DriveAlerts d={d} />}
      {tab === 'raw' && <Raw d={d} />}
    </>
  );
}

function TestButtons({ d, onAsk, onDone }) {
  const [busy, setBusy] = useState(false);
  const start = async (kind) => {
    if (kind === 'long' && d.grade === 'unhealthy' && !(await confirmAsk('This drive is Unhealthy. A long self-test reads all of it for hours and can push a failing drive further. Back up its data first. Start the long self-test anyway?', { title: 'Run A Long Self-Test?', yes: 'Start Anyway', danger: true }))) return;
    setBusy(true);
    try {
      onAsk({ kind, requested_at: Date.now() });
      const out = await withWakeCheck((wake) => api(`api/drives/${d.id}/test`, { method: 'POST', body: { kind, wake } }));
      if (!out) { onAsk(null); toast('Self-test not started. The drive stays asleep.'); return; }
      onDone();
    }
    catch (e) { onAsk(null); toast(e.message, 'negative'); } finally { setBusy(false); }
  };
  const stop = async () => {
    if (!(await confirmAsk('Stop the self-test? It doesn’t harm the drive, but the self-test gives no result.', { title: 'Stop Self-Test?', yes: 'Stop Self-Test' }))) return;
    try { await api(`api/drives/${d.id}/abort`, { method: 'POST' }); toast('Self-test stopping'); onDone(); } catch (e) { toast(e.message, 'negative'); }
  };
  const refresh = async () => { try { await api(`api/drives/${d.id}/refresh`, { method: 'POST' }); toast('Reading the drive now'); } catch (e) { toast(e.message, 'negative'); } };
  if (d.missing) return null;
  return (
    <div class="actions">
      <BusyButton min={2000} class="btn" onClick={refresh} title="Read Now"><Icon name="refresh" size={16} />Read Now</BusyButton>
      {d.test_running || d.test_pending
        ? <button class="btn danger" onClick={stop}><Icon name="stop" size={16} />Stop Self-Test</button>
        : d.tests_supported === false ? null : <><button class="btn" disabled={busy} onClick={() => start('short')}><Icon name="play" size={16} />Run Short Self-Test</button>
          <button class={`btn${d.grade === 'unhealthy' ? '' : ' primary'}`} disabled={busy} onClick={() => start('long')}><Icon name="play" size={16} />Run Long Self-Test</button></>}
    </div>
  );
}

const REASON_ICON = { unhealthy: 'alert', replace_soon: 'alert', healthy: 'check' };

function Overview({ d, host, detail }) {
  const { unit } = useApp();
  // A drive seen for less than two days has no week to show yet: its charts open on the day.
  const [days, setDays] = useState(() => (d.first_seen && Date.now() - d.first_seen < 2 * 86400000 ? 1 : 7));
  const h = useLoad(() => api(`api/drives/${d.id}/history?days=${days}`), [d.id, days]);
  const m = detail.metrics || {};
  const bad = detail.reasons.filter((r) => r.level !== 'healthy');
  const info = detail.reasons.filter((r) => r.level === 'healthy');
  const life = m.wear_pct != null ? Math.max(0, 100 - m.wear_pct) : null;
  const tiles = [
    ['Temperature', temp(d.temp, unit), d.temp_max != null ? `Highest seen ${temp(d.temp_max, unit)}` : null],
    ['Power-On Time', d.power_on_hours == null ? '—' : age(d.power_on_hours), d.power_on_hours != null ? `${fmt(d.power_on_hours)} hours` : /^APPLE SSD/i.test(d.model || '') ? 'Apple SSDs don’t report it' : null],
    ['Power Cycles', fmt(d.power_cycles)],
    d.bytes_written != null && ['Data Written', bytes(d.bytes_written)],
    d.bytes_read != null && ['Data Read', bytes(d.bytes_read)],
    life != null && ['Life Used', `${fmt(m.wear_pct)}%`, 'Share of its rated writes used'],
    d.spare_pct != null && ['Spare Blocks Left', `${fmt(d.spare_pct)}%`, 'Reserve for worn cells, not free space'],
    ['SMART Health Check', d.smart_passed == null ? '—' : d.smart_passed ? 'Passed' : 'Failed'],
  ].filter(Boolean);
  // Trend lines that matter for this kind of drive.
  const trend = d.protocol === 'ATA' ? [['5', 'Reallocated Sectors'], ['197', 'Pending Sectors'], ['198', 'Uncorrectable Sectors'], ['199', 'Cable Errors (CRC)']]
    : d.protocol === 'NVMe' ? [['percentage_used', 'Life Used (%)'], ['media_errors', 'Media Errors'], ['available_spare', 'Spare Blocks Left (%)']]
      : [['scsi_grown_defect_list', 'Grown Defects'], ['read_total_uncorrected_errors', 'Uncorrected Read Errors']];
  const readings = h.data?.readings || [];
  const series = trend.map(([k, name], i) => ({ name, color: SERIES[i], points: readings.filter((r) => r.attrs[k] != null).map((r) => [r.ts, r.attrs[k]]) })).filter((s) => s.points.length);
  // Readings that start inside the period: the charts start with the first one, not with empty weeks.
  const firstReading = Math.min(...(h.data?.temps || []).map((t) => t.ts).filter(Number.isFinite), Date.now());
  const since = Math.max(Date.now() - days * 86400000, firstReading - 3600000);
  return (
    <>
      {(d.test_running || d.test_pending) && <RunningTest d={d} />}
      {d.missing && <div class="reason unhealthy reasons"><Icon name="alert" /><span>Missing from {host?.name || 'its host'}’s last report: removed, failed or renamed. Last seen {ago(d.last_seen)}.</span></div>}
      {d.asleep && <div class="reason info reasons"><Icon name="clock" /><span>Asleep, so left alone: it’s read the next time it spins. Readings shown are from {ago(d.last_read || d.last_seen)}.</span></div>}
      {d.error && <div class="reason replace_soon reasons"><Icon name="alert" /><span>Last reading failed: {d.error}</span></div>}
      <div class={`reasons${bad.length ? ` grade-${d.grade}` : ''}`}>
        {bad.length > 0 && <h2 class="reasons-title">{d.grade === 'unhealthy' ? 'Why It’s Unhealthy' : d.grade === 'replace_soon' ? 'Why It’s Replace Soon' : 'Worth Knowing'}</h2>}
        {bad.length ? bad.map((r, i) => <div class={`reason ${r.level}`} key={i}><Icon name={REASON_ICON[r.level]} /><span>{r.text}</span></div>)
          : d.grade && <div class="reason healthy"><Icon name="check" /><span>No problems found. {d.grade_since ? `Healthy since ${dateStr(d.grade_since)}.` : ''}</span></div>}
        {info.map((r, i) => <div class="reason info" key={`i${i}`}><Icon name="alert" /><span>{r.text}</span></div>)}
      </div>
      <Trends d={d} />
      {/* All on one row when they fit, else two even rows: never one number left alone on a row. */}
      <div class={`facts even half-${Math.ceil(tiles.length / 2)}`} style={{ '--n': tiles.length, '--half': Math.ceil(tiles.length / 2) }}>
        {tiles.map(([k, v, sub]) => <div key={k}><span>{k}</span><strong>{v}</strong>{sub && <em>{sub}</em>}</div>)}
      </div>
      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head">
          <h2>Temperature</h2>
          <Seg value={days} onChange={setDays} label="Period" options={[{ value: 1, label: 'Day' }, { value: 7, label: 'Week' }, { value: 30, label: 'Month' }, { value: 365, label: 'Year' }]} />
        </div>
        <div class={h.loading && h.data ? 'chart-stale' : ''}>
          <LineChart series={[{ name: 'Temperature', color: 'var(--s1)', points: (h.data?.temps || []).map((t) => [t.ts, unit === 'F' ? t.temp * 9 / 5 + 32 : t.temp]) }]} fmtVal={(v) => `${fmt(v)}°`} from={since} to={Date.now()} />
        </div>
      </div>
      <div class="panel">
        <div class="panel-head"><div><h2>Wear And Errors</h2><p>Flat lines are good.</p></div></div>
        <LineChart series={series.length ? series : [{ name: 'None', color: SERIES[0], points: [] }]} step area={false} yMin={0} yMax={Math.max(1, ...series.flatMap((x) => x.points.map((p) => p[1])))} from={since} to={Date.now()} empty="No history yet for this period" />
      </div>
    </>
  );
}

// Where the drive is heading: projections from its own history (server/src/trends.js).
function Trends({ d }) {
  const list = d.trends || [];
  const early = d.first_seen && Date.now() - d.first_seen < 14 * 86400000;
  return (
    <div class="reasons trends">
      <h2 class="reasons-title">Trends</h2>
      {list.length ? list.map((t) => (
        <div class={`reason ${t.level === 'warning' ? 'replace_soon' : 'info'}`} key={t.key}>
          <Icon name="activity" /><span><strong>{t.title}.</strong> {t.text}</span>
        </div>
      )) : early ? <div class="reason info"><Icon name="clock" /><span>Too early to tell: trends need a few weeks of readings.</span></div> : <div class="reason healthy"><Icon name="check" /><span>Steady: nothing is heading toward a problem.</span></div>}
    </div>
  );
}

// A self-test on the drive, or one just asked for that the host hasn't started yet (Starting).
function RunningTest({ d }) {
  const starting = !d.test_running;
  const kind = starting ? d.test_pending?.kind : d.test_kind;
  const done = !starting && d.test_remaining != null ? 100 - d.test_remaining : null;
  return (
    <div class="running-test" role="status">
      <div><strong><Icon name={d.test_stuck ? 'alert' : 'pulse'} size={16} /> {kind ? `${titleCase(kind)} self-test` : 'Self-test'} {starting ? 'starting' : d.test_stuck ? 'seems stuck' : 'running'}</strong><span>{starting ? `Sent to ${d.host_name || 'the host'}` : done != null ? `${done}% done` : 'Started'}</span></div>
      <div class={`progress${done == null ? ' waiting' : ''}`}><i style={done == null ? null : { width: `${done}%` }} /></div>
      {d.test_stuck && <p class="muted" style={{ margin: '8px 0 0' }}>It hasn’t moved since {dateTime(d.test_moved_at)}. Stop it, then run it again when the drive is idle. If it sticks again, the drive may not be able to finish one.</p>}
    </div>
  );
}

const STATUS_TONE = { fail: 'negative', warn: 'warning', watch: 'info', ok: '' };
const STATUS_LABEL = { fail: 'Failing', warn: 'Warning', watch: 'Watch', ok: 'OK' };

function Attributes({ d, detail, onChange }) {
  const { can } = useApp();
  const [show, setShow] = useState(null);
  const [open, setOpen] = useState(null);
  const attrs = detail.attributes || [];
  if (!attrs.length) return <Empty icon="gauge" title="No Attributes">This drive didn’t report any SMART attributes.</Empty>;
  const toggleIgnore = async (a) => {
    const next = a.ignored ? d.ignored.filter((x) => x !== a.id) : [...d.ignored, a.id];
    if (!a.ignored && !(await confirmAsk(`Ignore “${a.name}” on this drive? It won’t affect the drive’s health until you turn it back on.`, { title: 'Ignore Attribute?', yes: 'Ignore' }))) return;
    try { await api(`api/drives/${d.id}`, { method: 'PUT', body: { ignored: next } }); toast(a.ignored ? 'Attribute counted again' : 'Attribute ignored on this drive'); onChange(); } catch (e) { toast(e.message, 'negative'); }
  };
  const ata = d.protocol === 'ATA';
  return (
    <>
      <div class="panel">
        <div class="panel-head"><div><h2>SMART Attributes</h2><p>Read {ago(detail.ts)}. Select one for its history.</p></div></div>
        <div class="table-wrap">
          <table class="rows">
            <thead><tr><th>Attribute</th><th>Status</th><th class="right">Value</th>{ata && <th class="right hide-sm">Normalized</th>}{ata && <th class="right hide-sm">Worst</th>}<th class="right hide-sm">Threshold</th><th class="right hide-sm">Failure Rate</th></tr></thead>
            <tbody>
              {attrs.map((a) => [
                <tr key={a.id} class={`link ${a.status} ${a.ignored ? 'ignored' : ''}`} tabIndex={0} onClick={() => setOpen(open === a.id ? null : a.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(open === a.id ? null : a.id)}>
                  <td><span class="main">{a.name}{a.critical && <span class="faint" title="Critical attribute"> ●</span>}</span><span class="sub">{ata ? `ID ${a.id}` : a.id}{a.reason ? ` · ${a.reason}` : ''}</span></td>
                  <td>{a.ignored ? <Pill icon="eyeOff">Ignored</Pill> : <Pill tone={STATUS_TONE[a.status]}>{STATUS_LABEL[a.status]}</Pill>}</td>
                  <td class="right num">{a.raw_string && a.raw_string !== String(a.raw) ? a.raw_string : fmt(a.raw)}{a.unit && !['%', '°C'].includes(a.unit) ? ` ${a.unit}` : a.unit || ''}</td>
                  {ata && <td class="right num hide-sm">{a.value ?? '—'}</td>}
                  {ata && <td class="right num hide-sm">{a.worst ?? '—'}</td>}
                  <td class="right num hide-sm">{a.thresh ?? '—'}</td>
                  <td class="right num hide-sm">{a.failure_rate != null ? `${fmt(a.failure_rate * 100, 1)}%` : '—'}</td>
                </tr>,
                open === a.id && (
                  <tr key={`${a.id}-x`}><td colSpan={ata ? 7 : 5} style={{ height: 'auto', padding: '6px 12px 16px' }}>
                    {a.description && <p class="attr-desc">{a.description}</p>}
                    <AttrHistory d={d} a={a} />
                    {can('operator') && <button class="btn small" onClick={() => toggleIgnore(a)}><Icon name={a.ignored ? 'eye' : 'eyeOff'} size={15} />{a.ignored ? 'Count It Again' : 'Ignore On This Drive'}</button>}
                  </td></tr>
                ),
              ])}
            </tbody>
          </table>
        </div>
        {show}
      </div>
      <p class="faint" style={{ fontSize: 12, marginTop: 12 }}>● Critical attribute. Failure rate is the share of drives with the same value that failed within a year, from Backblaze data.</p>
    </>
  );
}

function AttrHistory({ d, a }) {
  const h = useLoad(() => api(`api/drives/${d.id}/history?days=365`), [d.id]);
  const pts = (h.data?.readings || []).filter((r) => r.attrs[a.id] != null).map((r) => [r.ts, r.attrs[a.id]]);
  if (!h.data) return null;
  return <div style={{ margin: '10px 0 12px' }}><LineChart series={[{ name: a.name, color: 'var(--s1)', points: pts }]} step height={150} empty="No history yet" /></div>;
}

function Tests({ d }) {
  const q = useLoad(() => api(`api/drives/${d.id}/tests`), [d.id], { live: ['tests', 'drives'] });
  // A self-test the drive runs that BmhDrives didn't start (another tool, the drive's own schedule):
  // listed as running too, so the list matches the banner above it.
  const listed = q.data?.tests || [];
  const outside = d.test_running && !listed.some((t) => ['queued', 'running'].includes(t.status));
  const tests = outside ? [{ id: 'outside', kind: d.test_kind || 'other', source: 'outside', status: 'running', hours: d.power_on_hours ?? null, message: d.test_remaining != null ? `${100 - d.test_remaining}% done` : null }, ...listed] : listed;
  const kind = (t) => ({ short: 'Short', long: 'Long', conveyance: 'Conveyance', offline: 'Offline' }[t.kind] || 'Other');
  const src = (t) => (t.source === 'schedule' ? (t.requested_by && t.requested_by !== 'schedule' ? 'Schedule run manually' : 'Scheduled') : { manual: 'Started in BmhDrives', drive: 'Found in the drive’s log', outside: 'Started outside BmhDrives' }[t.source] || t.source);
  const tone = { passed: 'positive', failed: 'negative', error: 'negative', running: 'info', queued: '', aborted: '', until_awake: '' };
  const { can } = useApp();
  const waiting = tests.find((t) => t.status === 'until_awake');
  const cancelWait = async () => { try { await api(`api/drives/${d.id}/abort`, { method: 'POST' }); toast('Self-test cancelled'); q.reload(); } catch (e) { toast(e.message, 'negative'); } };
  return (
    <>
      {(d.test_running || d.test_pending) && <RunningTest d={d} />}
      <div class="panel">
        <div class="panel-head"><div><h2>Self-Tests</h2><p>Short takes about 2 minutes, Long several hours, and the drive stays usable. Dates marked About come from the drive’s own log.</p></div></div>
        {waiting && (
          <div class="notice toolbar" style={{ justifyContent: 'space-between' }}>
            <span>A scheduled {kind(waiting).toLowerCase()} self-test waits for this drive to spin up. It starts the next time the drive is found spinning.</span>
            {can('operator') && <button class="btn small" onClick={cancelWait}>Cancel Self-Test</button>}
          </div>
        )}
        {d.tests_supported === false && <div class="notice">{d.virtual ? 'A virtual disk has no self-tests of its own. Test the drive behind it on its host.' : 'This drive has no self-tests (Apple’s built-in SSDs, for example). Its health is still read with every report.'}</div>}
        {!q.data ? <Skeleton rows={4} title={false} cols={3} /> : !tests.length || d.virtual ? (d.tests_supported === false ? null : <Empty icon="pulse" title="No Self-Tests Yet">Run Short Self-Test to check the drive in about 2 minutes.</Empty>) : (
          <div class="table-wrap">
            <table class="rows">
              <thead><tr><th>Self-Test</th><th>Result</th><th>When</th><th class="right hide-sm">Power-On Hours</th><th class="hide-sm">Notes</th></tr></thead>
              <tbody>
                {tests.map((t) => (
                  <tr key={t.id}>
                    <td><span class="main">{kind(t)}</span>{t.source !== 'drive' && <span class="sub">{src(t)}{t.requested_by && t.requested_by !== 'schedule' ? ` · ${t.requested_by}` : ''}</span>}</td>
                    <td><Pill tone={tone[t.status]}>{t.status === 'until_awake' ? (t.wake_at ? `Waits Until ${dateStr(t.wake_at)}` : 'Waits For Spin-Up') : titleCase(t.status === 'queued' ? 'waiting' : t.status)}</Pill></td>
                    <td class="muted">{t.finished_at ? (t.source === 'drive' ? <span title="Worked out from the drive’s power-on hours">About {dateStr(t.finished_at)}</span> : dateTime(t.finished_at)) : t.started_at ? `Started ${dateTime(t.started_at)}` : t.requested_at ? dateTime(t.requested_at) : '—'}</td>
                    <td class="right num hide-sm">{(t.age_hours ?? t.hours) != null ? fmt(t.age_hours ?? t.hours) : '—'}</td>
                    <td class="hide-sm wrap muted">{t.status === 'passed' && /^Completed without error\.?$/i.test(t.message || '') ? '' : t.message}{t.lba != null ? `${t.message && !/[.!?]$/.test(t.message) ? '.' : ''} First error at LBA ${t.lba}.` : ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

function Details({ d, detail, host, onChange }) {
  const { can } = useApp();
  const id = detail.identity || {};
  const [edit, setEdit] = useState(false);
  const left = daysUntil(d.warranty_until);
  const rows = [
    ['Model', d.model], ['Family', d.family], ['Serial Number', d.serial], ['WWN', d.wwn], ['Firmware', d.firmware], ['Capacity', d.capacity ? `${bytes(d.capacity)} (${fmt(d.capacity)} bytes)` : null],
    ['Kind', TYPE_LABEL[d.type]], ['Speed', d.rpm ? `${fmt(d.rpm)} rpm` : null], ['Form Factor', d.form_factor], ['Interface', d.interface], ['Protocol', d.protocol],
    ['Sector Size', id.logical_block ? `${id.logical_block} bytes logical${id.physical_block && id.physical_block !== id.logical_block ? `, ${id.physical_block} physical` : ''}` : null],
    ['Device', [d.device, d.dev_type && `(${d.dev_type})`].filter(Boolean).join(' ')], ['Host', d.host_name], ['Bay', bayOf(host?.layout, d.id)], ['First Seen', dateTime(d.first_seen)], ['Last Read', dateTime(d.last_seen)], ['smartctl', id.smartctl],
  ].filter(([, v]) => v);
  return (
    <div class="grid two">
      <div class="panel">
        <div class="panel-head"><h2>Drive</h2></div>
        <dl class="kv">{rows.map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}v`}>{v}</dd>])}</dl>
      </div>
      <div class="stack">
        <div class="panel">
          <div class="panel-head"><h2>Your Details</h2>{can('operator') && <button class="btn small" onClick={() => setEdit(true)}><Icon name="edit" size={15} />Edit</button>}</div>
          <dl class="kv">
            <dt>Name</dt><dd>{d.label || <span class="faint">Not set</span>}</dd>
            <dt>Location</dt><dd>{d.location || <span class="faint">Not set</span>}</dd>
            <dt>Bought</dt><dd>{d.purchased_on ? `${dateStr(d.purchased_on)}${d.seller ? ` from ${d.seller}` : ''}${d.purchase_price != null ? `, ${fmt(d.purchase_price, 2)}` : ''}` : <span class="faint">Not set</span>}</dd>
            <dt>Warranty</dt><dd>{d.warranty_until ? <>{left < 0 ? 'Ended' : 'Until'} {dateStr(d.warranty_until)}{left >= 0 && <span class="muted"> ({left} days left)</span>}</> : <span class="faint">Not set</span>}</dd>
            {d.notes && <><dt>Notes</dt><dd style={{ whiteSpace: 'pre-line' }}>{d.notes}</dd></>}
          </dl>
        </div>
        {can('admin') && <div class="panel"><div class="panel-head"><div><h2>Remove</h2><p>{d.missing ? 'Gone for good? Archive it to keep its history, or delete it.' : 'Archive hides the drive; it comes back if it reports again.'}</p></div></div>
          <div class="toolbar"><ArchiveBtn d={d} onChange={onChange} /><DeleteBtn d={d} /></div></div>}
      </div>
      {edit && <EditDrive d={d} onClose={() => setEdit(false)} onSaved={onChange} />}
    </div>
  );
}

function ArchiveBtn({ d, onChange }) {
  const run = async () => { try { await api(`api/drives/${d.id}`, { method: 'PUT', body: { archived: !d.archived } }); toast(d.archived ? 'Drive restored' : 'Drive archived'); onChange(); } catch (e) { toast(e.message, 'negative'); } };
  return <BusyButton class="btn" onClick={run}><Icon name="archive" size={16} />{d.archived ? 'Restore Drive' : 'Archive Drive'}</BusyButton>;
}
function DeleteBtn({ d }) {
  const run = async () => {
    if (!(await confirmAsk(`Delete ${d.label || d.model} and all its history? This can’t be undone. If it’s still connected, it comes back as a new drive at the next reading.`, { title: 'Delete Drive?', yes: 'Delete', danger: true }))) return;
    try { await api(`api/drives/${d.id}`, { method: 'DELETE' }); toast('Drive deleted'); location.hash = '#/'; } catch (e) { toast(e.message, 'negative'); }
  };
  return <BusyButton class="btn danger" onClick={run}><Icon name="trash" size={16} />Delete Drive</BusyButton>;
}

function EditDrive({ d, onClose, onSaved }) {
  const [f, setF] = useState({ label: d.label || '', location: d.location || '', purchased_on: d.purchased_on || '', seller: d.seller || '', purchase_price: d.purchase_price, warranty_months: d.warranty_months, warranty_until: d.purchased_on && d.warranty_months ? '' : d.warranty_until || '', notes: d.notes || '' });
  const [err, setErr] = useState('');
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const save = async () => {
    try { await api(`api/drives/${d.id}`, { method: 'PUT', body: f }); toast('Drive saved', 'positive'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title="Edit Drive" onClose={onClose} foot={<><span class="grow">{err && <span class="error-text">{err}</span>}</span><button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" onClick={save}>Save Changes</BusyButton></>}>
      <div class="form-grid">
        <Field label="Name" help="Shown instead of the model">{(id) => <Text id={id} value={f.label} onInput={set('label')} placeholder={d.model} />}</Field>
        <Field label="Location" help="Bay, slot or shelf">{(id) => <Text id={id} value={f.location} onInput={set('location')} placeholder={d.protocol === 'NVMe' || /m\.?2/i.test(d.form_factor || '') ? 'M.2 slot 1' : d.type === 'ssd' && !/3\.5/.test(d.form_factor || '') ? 'Bay 1' : 'NAS bay 3'} />}</Field>
        <Field label="Bought On">{(id) => <input id={id} class="input" type="date" value={f.purchased_on} onInput={(e) => set('purchased_on')(e.currentTarget.value)} />}</Field>
        <Field label="Bought From">{(id) => <Text id={id} value={f.seller} onInput={set('seller')} />}</Field>
        <Field label="Price">{(id) => <Num id={id} value={f.purchase_price} onInput={set('purchase_price')} />}</Field>
        <Field label="Warranty Length" help="From the date bought">{(id) => <Num id={id} value={f.warranty_months} onInput={set('warranty_months')} unit="months" />}</Field>
        <Field label="Or Warranty Ends On" class="full" help="Use this when the maker gives an end date (check it on their site with the serial number)">{(id) => <input id={id} class="input" type="date" value={f.warranty_until} onInput={(e) => set('warranty_until')(e.currentTarget.value)} />}</Field>
        <Field label="Notes" class="full">{(id) => <textarea id={id} class="input" value={f.notes} onInput={(e) => set('notes')(e.currentTarget.value)} />}</Field>
      </div>
    </Modal>
  );
}

function DriveAlerts({ d }) {
  const q = useLoad(() => api(`api/events?drive=${d.id}&limit=200`), [d.id], { live: ['events'] });
  const list = q.data?.events || [];
  return <div class="panel">{list.length ? list.map((e) => <EventRow key={e.id} e={e} />) : <Empty icon="bell" title="No Notifications Yet">Notifications about this drive appear here.</Empty>}</div>;
}

function Raw({ d }) {
  const q = useLoad(() => api(`api/drives/${d.id}/raw`), [d.id]);
  if (!q.data) return null;
  return (
    <div class="panel">
      <div class="panel-head"><div><h2>smartctl Output</h2><p>From {ago(q.data.ts)}.</p></div></div>
      <pre class="raw">{JSON.stringify(q.data.smartctl, null, 2)}</pre>
    </div>
  );
}

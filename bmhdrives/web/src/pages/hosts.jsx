// Hosts: this server and every machine running the BmhDrives agent. Adding one gives a key and
// copy-and-paste setup for Docker, Linux and Proxmox, TrueNAS, Unraid, Windows and Home Assistant.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { HostLogo } from '../brands.jsx';
import { useApp, useLoad, Empty, Pill, Field, Text, Num, SwitchRow, Section, toast, confirmAsk, ago, bytes, fmt, Bar, PLATFORM, osLine, cpuName, Copy, age, Skeleton, BusyButton, KindSeg, kindLabel, useSort } from '../ui.jsx';
import { DriveTable } from './overview.jsx';
import { HostBays } from '../bays.jsx';
import { RemoveSteps, uninstallFor, AgentPanel } from './agents.jsx';
import { HostUpdatesPanel } from './updates.jsx';


function HostStatus({ h }) {
  if (h.disabled) return <Pill icon="close">Turned Off</Pill>;
  if (!h.last_seen) return <Pill tone="warning" icon="clock">Waiting For Agent</Pill>;
  if (h.offline) return <Pill tone="negative" icon="alert">Not Reporting</Pill>;
  if (h.error) return <Pill tone="warning" icon="alert">Read Error</Pill>;
  return <Pill tone="positive" icon="check">Connected</Pill>;
}

const HEALTH_RANK = (h) => (h.unhealthy ? 0 : h.replace_soon ? 1 : h.drive_count ? 2 : 3);
const STATUS_RANK = (h) => (h.disabled ? 4 : !h.last_seen ? 3 : h.offline ? 0 : h.error ? 1 : 2);
const HOST_COLS = {
  host: { label: 'Host', key: (h) => h.name.toLowerCase(), dir: 1 },
  type: { label: 'Type', key: (h) => (h.kind ? { machine: 0, vm: 1, container: 2 }[h.kind] : null), dir: 1 },
  status: { label: 'Status', key: STATUS_RANK, dir: 1 },
  drives: { label: 'Drives', key: (h) => h.drive_count, dir: -1, right: true },
  health: { label: 'Health', key: HEALTH_RANK, dir: 1 },
  seen: { label: 'Last Report', key: (h) => h.last_report, dir: -1 },
  agent: { label: 'Agent', key: (h) => (h.local ? null : h.agent_version || null), dir: -1 },
};

export function Hosts() {
  const { can } = useApp();
  const q = useLoad(() => api('api/hosts'), [], { every: 30000, live: ['drives'] });
  const all = q.data?.hosts || [];
  const [kind, setKind] = useState(() => localStorage.getItem('bmhdrives.hostsKind') || 'all');
  const pickKind = (k) => { setKind(k); try { localStorage.setItem('bmhdrives.hostsKind', k); } catch { /* private mode */ } };
  const { apply, Head } = useSort('bmhdrives.hostsSort', HOST_COLS);
  const hosts = apply(all.filter((h) => kind === 'all' || h.kind === kind));
  const go = (h) => { location.hash = `#/h/${h.id}`; };
  return (
    <>
      <div class="title-row">
        <div><h1>Hosts</h1><p>Every machine, VM and container with a BmhDrives agent.</p></div>
        {can('admin') && <div class="actions"><a class="btn primary" href="#/agents/add"><Icon name="plus" size={16} />Add Agent</a></div>}
      </div>
      <div class="panel">
        {new Set(all.map((h) => h.kind).filter(Boolean)).size > 1 && <div class="panel-head"><KindSeg value={kind} onChange={pickKind} hosts={all} /></div>}
        {q.data && !all.length ? <Empty icon="server" title="No Hosts Yet">Add Agent to connect your first host.</Empty> : q.data && !hosts.length ? <Empty icon="search" title="No Hosts Of This Type">Choose All Types to see every host.</Empty> : (
          <div class="table-wrap">
            <table class="rows">
              <thead><tr><Head by="host" /><Head by="type" class="hide-sm" /><Head by="status" /><Head by="drives" /><Head by="health" /><Head by="seen" class="hide-sm" /><Head by="agent" class="hide-sm" /></tr></thead>
              <tbody>
                {hosts.map((h) => (
                  <tr key={h.id} class="link" tabIndex={0} onClick={() => go(h)} onKeyDown={(e) => e.key === 'Enter' && go(h)}>
                    <td><span class="drive-cell"><HostLogo h={h} /><span><span class="main">{h.name}{h.local ? <span class="faint"> (This Server)</span> : ''}</span><span class="sub">{[osLine(h), h.hostname !== h.name && h.hostname].filter(Boolean).join(' · ') || 'Not reported yet'}</span></span></span></td>
                    <td class="hide-sm muted">{kindLabel(h.kind, h.virt) || <span class="faint">—</span>}</td>
                    <td><HostStatus h={h} /></td>
                    <td class="right num">{h.drive_count}</td>
                    <td>{h.unhealthy ? <Pill tone="negative" icon="alert">{h.unhealthy} Unhealthy</Pill> : h.replace_soon ? <Pill tone="warning" icon="alert">{h.replace_soon} Replace Soon</Pill> : h.drive_count ? <Pill tone="positive" icon="check">All Healthy</Pill> : h.agent?.drives === false ? <span class="faint">Updates only</span> : <span class="faint">—</span>}</td>
                    <td class="hide-sm muted">{h.last_report ? ago(h.last_report) : 'Never'}</td>
                    <td class="hide-sm muted">{h.local ? 'Built In' : h.agent_version ? `v${h.agent_version}` : '—'}</td>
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

// ---- one host -------------------------------------------------------------------------------------------
export function Host({ id }) {
  const { can } = useApp();
  const q = useLoad(() => api(`api/hosts/${id}`), [id], { every: 30000, live: ['drives'] });
  if (q.error && !q.data) return <div class="empty"><strong>Couldn’t Load This Host</strong><span>{q.error}</span><a class="btn" href="#/hosts">Back To Hosts</a></div>;
  if (!q.data) return <Skeleton tiles={4} rows={5} />;
  const { host: h, drives } = q.data;
  const sys = h.system || {};
  const st = h.storage || {};
  const live = drives.filter((d) => !d.archived);
  const refresh = async () => { try { await api(`api/hosts/${h.id}/refresh`, { method: 'POST' }); toast('Reading this host now'); } catch (e) { toast(e.message, 'negative'); } };
  return (
    <>
      <a class="back" href="#/hosts"><Icon name="back" size={16} />Hosts</a>
      <div class="title-row">
        <div class="hero">
          <HostLogo h={h} hero />
          <div><h1>{h.name} <HostStatus h={h} /></h1><p>{[osLine(h), h.kind && h.kind !== 'machine' && kindLabel(h.kind, h.virt), cpuName(sys.cpu), sys.memory_bytes && `${bytes(sys.memory_bytes, 0)} memory`].filter(Boolean).join(' · ') || 'Waiting for the first report'}</p></div>
        </div>
        {can('operator') && !h.disabled && <div class="actions"><BusyButton class="btn" onClick={refresh}><Icon name="refresh" size={16} />Read Now</BusyButton></div>}
      </div>
      {h.error && <div class="reason replace_soon reasons"><Icon name="alert" /><span>{h.error}</span></div>}
      {!h.last_seen && !h.local && <div class="notice" style={{ marginBottom: 'var(--gap)' }}>Waiting for the agent’s first report. To set it up, use the command on <a href="#/agents/add">Add Agent</a>.</div>}
      <div class="strip" style={{ '--n': 4 }}>
        <div><span>Drives</span><strong>{live.length}</strong></div>
        <div><span>Last Report</span><strong style={{ fontSize: 18 }}>{h.last_report ? ago(h.last_report) : 'Never'}</strong></div>
        <div><span>Reads Every</span><strong>{h.interval % 60 === 0 ? h.interval / 60 : h.interval}<small>{h.interval % 60 === 0 ? (h.interval === 60 ? 'hour' : 'hours') : 'min'}</small></strong>{h.reading?.standby ? <em>Sleeping drives left asleep</em> : <em>Wakes sleeping drives</em>}</div>
        <div><span>Up For</span><strong style={{ fontSize: 18 }}>{sys.uptime_s ? age(sys.uptime_s / 3600) : '—'}</strong></div>
      </div>
      <div class="section-row"><h2>Drives</h2></div>
      <div class="panel">{live.length ? <DriveTable drives={live} showHost={false} /> : <Empty icon="drive" title="No Drives Reported">{h.local ? 'This server can’t see any drives. In Docker, run it with --privileged and /dev mounted; as a Home Assistant app, turn off Protection Mode.' : h.agent?.drives === false ? 'Drives are off on this host (a VM, container or VPS): it reports its updates only.' : 'Nothing reported yet.'}</Empty>}</div>
      <Storage st={st} />
      {!(h.agent?.drives === false && !drives.length) && <HostBays host={h} drives={drives} onChange={q.reload} />}
      {!h.local && can('operator') && <HostUpdatesPanel id={h.id} />}
      {!h.local && <AgentPanel h={h} onChange={q.reload} />}
      {can('admin') && <HostSettings h={h} onChange={q.reload} />}
    </>
  );
}

function Storage({ st }) {
  const pools = [...(st.pools || []), ...(st.arrays || []).map((a) => ({ ...a, kind: a.level ? a.level.toUpperCase() : 'RAID', members: a.members.map((m) => ({ path: m, state: '' })) }))];
  const vols = st.volumes || [];
  if (!pools.length && !vols.length) return null;
  const tone = (u, s) => (u / s > 0.9 ? 'var(--negative)' : u / s > 0.8 ? 'var(--warning)' : 'var(--accent)');
  // "15.2 GB of 247 GB (6%)": what is used, out of the whole, then the share.
  const used = (u, s) => `${bytes(u || 0)} of ${bytes(s, 0)} (${fmt(((u || 0) / s) * 100)}%)`;
  return (
    <>
      {pools.length > 0 && <>
        <div class="section-row"><h2>Pools And Arrays</h2></div>
        <div class="panel">
          {pools.map((p) => {
            const health = (p.health || p.state || '').toUpperCase();
            return (
              <div class="pool" key={p.name}>
                <div class="usage">
                  <span class="main">{p.name} <span class="faint">{p.kind}</span></span>
                  {/* RAID arrays report a size but not how full they are: the size alone, no bar. */}
                  {p.size && p.used != null ? <Bar value={p.used} max={p.size} color={tone(p.used, p.size)} /> : <span />}
                  <span class="right num muted">{p.size ? (p.used != null ? used(p.used, p.size) : bytes(p.size, 0)) : ''}</span>
                  <span class="right">{health && <Pill tone={/online|healthy|active|clean/i.test(health) ? 'positive' : 'negative'}>{health}</Pill>}</span>
                </div>
                {p.members?.length > 0 && <ul class="pool-members">{p.members.map((m) => (
                  <li key={m.path}><span class="mono">{m.path.replace('/dev/disk/by-id/', '')}</span>{m.state && !/^online$/i.test(m.state) && <span class="faint"> {m.state}</span>}</li>
                ))}</ul>}
                {(p.progress || p.scan) && <p class="pool-scan muted">{p.progress ? `Rebuilding, ${p.progress}% done` : p.scan.charAt(0).toUpperCase() + p.scan.slice(1)}</p>}
              </div>
            );
          })}
        </div>
      </>}
      {vols.length > 0 && <>
        <div class="section-row"><h2>Volumes</h2></div>
        <div class="panel">
          {vols.filter((v) => v.size).map((v) => (
            <div class="usage vol" key={v.name + v.device}>
              <span><span class="main">{v.label || v.name}</span><span class="muted mono-wrap" style={{ display: 'block', fontSize: 13 }}>{[v.fs, v.device].filter(Boolean).join(' · ')}</span></span>
              <Bar value={v.used || 0} max={v.size} color={tone(v.used || 0, v.size)} />
              <span class="right num muted">{used(v.used, v.size)}</span>
            </div>
          ))}
        </div>
      </>}
    </>
  );
}

function HostSettings({ h, onChange }) {
  const o = h.options || {};
  const [f, setF] = useState({ name: h.name, interval_min: o.interval_min, standby: o.standby, scan_hours: o.scan_hours, wake_hours: o.wake_hours, storage: o.storage !== false, extra: (o.extra || []).map((x) => `${x.name}${x.type ? `:${x.type}` : ''}`).join('\n'), exclude: (o.exclude || []).join('\n') });
  const [key, setKey] = useState(null);
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const save = async () => {
    const extra = f.extra.split(/[\n;]|,(?=\s*\/)/).map((s) => s.trim()).filter(Boolean).map((s) => { const i = s.indexOf(':'); return i > 0 ? { name: s.slice(0, i), type: s.slice(i + 1) } : { name: s }; });
    const exclude = f.exclude.split(/\n|,/).map((s) => s.trim()).filter(Boolean);
    try { await api(`api/hosts/${h.id}`, { method: 'PUT', body: { name: f.name, options: { interval_min: f.interval_min, standby: f.standby, scan_hours: f.scan_hours, wake_hours: f.wake_hours, storage: f.storage, extra, exclude } } }); toast('Host saved', 'positive'); onChange(); }
    catch (e) { toast(e.message, 'negative'); }
  };
  const toggle = async () => { try { await api(`api/hosts/${h.id}`, { method: 'PUT', body: { disabled: !h.disabled } }); onChange(); } catch (e) { toast(e.message, 'negative'); } };
  const newKey = async () => {
    if (!confirmAsk('Replace the Agent Key? The current one stops working at once. Reinstall the agent with the new key.')) return;
    try { setKey((await api(`api/hosts/${h.id}/key`, { method: 'POST' })).key); } catch (e) { toast(e.message, 'negative'); }
  };
  const del = async () => {
    if (!confirmAsk(`Delete ${h.name}, its drives and all their history? This can’t be undone. Remove the agent from the host too.`)) return;
    try { await api(`api/hosts/${h.id}`, { method: 'DELETE' }); toast('Host deleted'); location.hash = '#/hosts'; } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <div style={{ marginTop: 30 }}>
      <Section title="Host Settings" desc="How this host is read.">
        <div class="form-grid">
          <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={set('name')} />}</Field>
          <Field label="Read Every" help={`Empty uses the default from Settings (${h.interval} min)`}>{(id) => <Num id={id} value={f.interval_min} onInput={set('interval_min')} unit="min" placeholder={String(h.interval)} />}</Field>
        </div>
        <SwitchRow title="Leave Sleeping Drives Asleep" desc="Skips a sleeping drive and reads it when it next wakes. Saves wear." checked={f.standby ?? h.standby_default ?? true} onChange={set('standby')} />
        {(f.standby ?? h.standby_default ?? true) && (
          <div class="form-grid">
            <Field label="Look For New Drives Every" help={`Empty uses Settings (${h.reading_default?.scan_hours ?? 6} hours)`}>{(id) => <Num id={id} value={f.scan_hours} onInput={set('scan_hours')} unit="hours" placeholder={String(h.reading_default?.scan_hours ?? 6)} />}</Field>
            <Field label="Wake A Sleeping Drive Every" help={`0 never wakes it: read only while spinning. Empty uses Settings (${h.reading_default?.wake_hours ? `${h.reading_default.wake_hours} hours` : 'only while spinning'})`}>{(id) => <Num id={id} value={f.wake_hours} onInput={set('wake_hours')} unit="hours" placeholder={String(h.reading_default?.wake_hours ?? 0)} />}</Field>
          </div>
        )}
        <SwitchRow title="Pools, RAID And Volumes" desc="Also report ZFS pools, Linux RAID and how full each volume is." checked={f.storage} onChange={set('storage')} />
        <Field label="Extra Drives" help="One per line, for drives the scan can’t find (behind a RAID card): /dev/sda:megaraid,0">{(id) => <textarea id={id} class="input mono" value={f.extra} onInput={(e) => set('extra')(e.currentTarget.value)} />}</Field>
        <Field label="Skip These Drives" help="One device per line, such as /dev/sdz">{(id) => <textarea id={id} class="input mono" value={f.exclude} onInput={(e) => set('exclude')(e.currentTarget.value)} />}</Field>
        <BusyButton class="btn primary" style={{ justifySelf: 'start' }} onClick={save}>Save Settings</BusyButton>
      </Section>
      <Section title={h.local ? 'This Server' : 'Agent'} desc={h.local ? 'Turn off if this server can’t or shouldn’t read its own drives.' : `Key starts ${h.key_prefix}…`}>
        {key && <><div class="notice warning">Copy the new Agent Key now. It’s shown only once.</div><div class="toolbar"><span class="secret" style={{ flex: 1 }}>{key}</span><Copy text={key} /></div></>}
        <div class="toolbar">
          {!h.local && <button class="btn" onClick={newKey}><Icon name="key" size={16} />Replace Agent Key</button>}
          <button class="btn" onClick={toggle}>{h.disabled ? 'Turn On' : 'Turn Off'}</button>
          {!h.local && <button class="btn danger" onClick={del}><Icon name="trash" size={16} />Delete Host</button>}
        </div>
        {!h.local && (
          <details class="remove-agent">
            <summary>Remove the agent from {h.name}</summary>
            <RemoveSteps system={uninstallFor(h)} />
          </details>
        )}
      </Section>
    </div>
  );
}

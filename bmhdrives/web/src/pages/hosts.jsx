// Hosts: this server and every machine, VM or container running the BmhDrives agent, with its agent's
// connection and version. One host's page has three tabs: Drives, Updates and Settings.
import { useEffect, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, deviceIcon } from '../icons.jsx';
import { HostLogo, HostIcon } from '../brands.jsx';
import { JoinRequests } from '../joins.jsx';
import { useApp, useLoad, title as titleCase, Empty, Pill, Field, Text, Num, SwitchRow, Section, toast, confirmAsk, ago, bytes, fmt, Bar, osLine, cpuName, Copy, age, Skeleton, BusyButton, KindSeg, kindLabel, useSort, useIndicator, countOf, intoGroups, GroupHead } from '../ui.jsx';
import { DriveTable } from './overview.jsx';
import { HostBays } from '../bays.jsx';
import { RemoveSteps, uninstallFor, AgentPanel, agentState, UpdateCell, sendUpdate, imageNote } from './agents.jsx';
import { HostUpdates } from './updates.jsx';
import { poolsOf, poolBad, poolFull, scanLine, poolTitle, memberDrive, progressLine } from '../pools.js';

export function HostStatus({ h }) {
  if (h.disabled) return <Pill icon="close">Turned Off</Pill>;
  if (!h.last_seen) return <Pill tone="warning" icon="clock">Waiting For Agent</Pill>;
  if (h.offline) return <Pill tone="negative" icon="alert">Not Reporting</Pill>;
  if (h.error) return <Pill tone="warning" icon="alert">Read Error</Pill>;
  return <Pill tone="positive" icon="check">Connected</Pill>;
}

const virtType = (h) => (typeof h.virt === 'string' ? h.virt : h.virt?.type);
const HEALTH_RANK = (h) => (h.unhealthy ? 0 : h.replace_soon ? 1 : h.drive_count ? 2 : 3);
const STATUS_RANK = (h) => (h.disabled ? 4 : !h.last_seen ? 3 : h.offline ? 0 : h.error ? 1 : 2);
const HOST_COLS = {
  host: { label: 'Host', key: (h) => h.name.toLowerCase(), dir: 1 },
  type: { label: 'Type', key: (h) => (h.kind ? { machine: 0, vm: 1, container: 2 }[h.kind] : null), dir: 1 },
  status: { label: 'Status', key: STATUS_RANK, dir: 1 },
  drives: { label: 'Drives', key: (h) => h.drive_count * 10 + (3 - HEALTH_RANK(h)), dir: -1 },
  agent: { label: 'Agent', key: (h) => (h.local ? null : h.agent_version || null), dir: -1 },
};

function DrivesCell({ h }) {
  // This server, when its container can't see the drives and an updates agent runs on its machine,
  // is updates only too.
  if (!h.drive_count) return <span class="faint">{h.agent?.drives === false || h.twin_id ? 'Updates only' : 'None'}</span>;
  const pool = poolsOf(h.storage).find(poolBad);
  return (
    <span class="drives-cell">
      <span class="num">{h.drive_count}</span>
      {/* A bad pool and a drive that needs attention are both shown: one doesn't hide the other. */}
      {pool && <Pill tone="negative" icon="alert">{pool.kind === 'zfs' ? 'Pool' : 'Array'} {titleCase(String(pool.health).toLowerCase())}</Pill>}
      {h.unhealthy ? <Pill tone="negative" icon={pool ? null : 'alert'}>{h.unhealthy} Unhealthy</Pill> : h.replace_soon ? <Pill tone="warning" icon={pool ? null : 'alert'}>{h.replace_soon} Replace Soon</Pill> : !pool && <span class="muted">Healthy</span>}
    </span>
  );
}

export function Hosts() {
  const { can } = useApp();
  const [fast, setFast] = useState(false);
  const q = useLoad(() => api('api/hosts'), [], { every: fast ? 3000 : 30000, live: ['drives', 'tests'] });
  const d = q.data;
  // The updates agent on this server's own machine is part of This Server's row, not a second host.
  const every = d?.hosts || [];
  const all = every.filter((h) => !h.twin_of);
  const twinOf = (h) => (h.twin_id ? every.find((x) => x.id === h.twin_id) : null);
  const latest = d?.agent_latest;
  const [kind, setKind] = useState(() => localStorage.getItem('bmhdrives.hostsKind') || 'all');
  const pickKind = (k) => { setKind(k); try { localStorage.setItem('bmhdrives.hostsKind', k); } catch { /* private mode */ } };
  const { apply, Head } = useSort('bmhdrives.hostsSort', HOST_COLS);
  const hosts = apply(all.filter((h) => kind === 'all' || h.kind === kind));
  // Faster while an agent update is under way, up to a minute after it says it's restarting.
  const pendingAny = Object.values(d?.updates || {}).some((u) => Date.now() - u.created_at < 10 * 60000 && (['pending', 'sent'].includes(u.status) || (u.status === 'done' && Date.now() - (u.done_at || 0) < 90000)));
  useEffect(() => setFast(pendingAny), [pendingAny]);
  const updatable = every.filter((h) => !h.local).map((h) => [h, agentState(h, latest)]).filter(([, s]) => s.canUpdate && s.status !== 'off' && ((s.outdated && !s.viaApp) || s.secure === false));
  // Busy only once confirmed: while the question is open, the button behind it stays as it was.
  const [sending, setSending] = useState(false);
  const updateAll = async () => {
    // Names the hosts, and the out-of-date ones this can't update (their agent comes with an image or an app).
    const names = (list) => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`);
    const byApp = every.filter((h) => !h.local && !h.twin_of).map((h) => [h, agentState(h, latest)]).filter(([, s]) => s.outdated && s.viaApp && s.status !== 'off');
    const image = byApp.filter(([, s]) => s.viaImage).map(([h, s]) => `${h.name} (agent ${s.version})`);
    const ha = byApp.filter(([, s]) => !s.viaImage).map(([h]) => h.name);
    const left = [image.length && `${names(image)}, whose Docker agent${image.length === 1 ? ' is' : 's are'} older than 1.0.4 and can’t update from here: pull the new image once, and later updates come from BmhDrives`, ha.length && `${names(ha)}: update it in Home Assistant`].filter(Boolean).join('. ');
    if (!(await confirmAsk(`Update the agent on ${names(updatable.map(([h]) => h.name))} to ${latest}? Each downloads it from this server, checks it and restarts.${left ? ` Not included: ${left}.` : ''}`, { title: `Update ${updatable.length} Agent${updatable.length === 1 ? '' : 's'}?`, yes: 'Update' }))) return;
    let sent = 0;
    setSending(true);
    try {
      const out = await api('api/agents/update', { method: 'POST', body: { ids: updatable.map(([h]) => h.id) } });
      sent = out.sent;
      for (const f of out.failed) toast(`${f.name || 'A host'}: ${f.error}`, 'negative');
    } catch (e) { toast(e.message, 'negative'); } finally { setSending(false); }
    if (sent) toast(`Updating ${sent} agent${sent === 1 ? '' : 's'}. Each row shows how it’s going.`, 'positive');
    q.reload();
  };
  const go = (h) => { location.hash = `#/h/${h.id}`; };
  const admin = can('admin');
  const quiet = all.filter((h) => !h.disabled && h.last_seen && h.offline).length;
  const needsHand = (h) => { const s = agentState(h, latest); return !h.disabled && (h.offline || !h.last_seen || Boolean(h.error) || poolsOf(h.storage).some(poolBad) || (!h.local && (s.outdated || s.secure === false))); };
  const hands = all.filter(needsHand).length;
  const lede = !all.length ? '' : quiet ? `${countOf(quiet, 'host')} ${quiet === 1 ? 'isn’t' : 'aren’t'} reporting.` : `${all.length === 1 ? 'The host is' : `All ${all.length} hosts are`} reporting.${hands ? ` ${countOf(hands, 'host')} need${hands === 1 ? 's' : ''} a hand.` : ''}`;
  const groups = [['hand', 'Needs A Hand', needsHand], ['connected', 'Connected', (h) => !h.disabled], ['off', 'Turned Off', () => true]];
  if (!d) return q.error ? <div class="empty"><strong>Couldn’t Load Hosts</strong><span>{q.error}</span></div> : <Skeleton rows={6} action cols={4} />;
  return (
    <>
      <JoinRequests declined />
      <div class="title-row">
        <div><h1>Hosts</h1><p class="lede">{lede}</p></div>
        {admin && <div class="actions">
          {updatable.length > 0 && <button type="button" class="btn" disabled={sending} onClick={updateAll}>{sending ? <span class="spin" /> : <Icon name="download" size={16} />}Update Agents ({updatable.length})</button>}
          <a class="btn primary" href="#/hosts/add"><Icon name="plus" size={16} />Add Host</a>
        </div>}
      </div>
      <div class="panel">
        {new Set(all.map((h) => h.kind).filter(Boolean)).size > 1 && <div class="filters"><KindSeg value={kind} onChange={pickKind} hosts={all} /></div>}
        {d && !all.length ? <Empty icon="server" title="No Hosts Yet" action={admin && <a class="btn primary" href="#/hosts/add"><Icon name="plus" size={16} />Add Host</a>}>Install the agent on a server, PC, VM or container.</Empty>
          : d && !hosts.length ? <Empty icon="search" title="No Hosts Of This Type" /> : (
            <div class="table-wrap">
              <table class="rows grouped hosts-table">
                <thead><tr><Head by="host" /><Head by="status" /><Head by="drives" /><Head by="type" class="hide-md" /><Head by="agent" class="hide-sm" />{admin && <th class="right hide-sm"><span class="sr">Agent Update</span></th>}</tr></thead>
                {intoGroups(hosts, groups).map((g) => (
                  <tbody key={g.id}>
                    <GroupHead g={g} cols={6} />
                    {g.rows.map((h) => {
                      const tw = twinOf(h);
                      const s = agentState(tw || h, latest);
                      return (
                        <tr key={h.id} class="link" tabIndex={0} onClick={() => go(h)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && go(h)}>
                          <td><span class="drive-cell"><HostIcon h={h} /><span><span class="main">{h.name}{h.local ? <span class="faint"> · This Server</span> : ''}</span><span class="sub">{[osLine(h), h.system?.docker && 'in Docker'].filter(Boolean).join(' · ') || 'Not reported yet'}</span>{/* On a phone the Agent column is hidden: say here what needs a hand. */}{!h.local && !h.disabled && (s.outdated || s.secure === false) && <span class="sub warn-ink show-sm">{[s.outdated && `Agent ${s.version} is out of date`, s.secure === false && 'Not encrypted'].filter(Boolean).join(' · ')}</span>}</span></span></td>
                          <td><HostStatus h={h} />{(h.offline || !h.last_seen) && !h.disabled && <span class="sub cell-sub">{h.last_seen ? `Seen ${ago(h.last_seen)}` : 'Never seen'}</span>}</td>
                          <td><DrivesCell h={h} /></td>
                          <td class="hide-md muted">{kindLabel(h.kind, virtType(h)) || <span class="faint">—</span>}</td>
                          <td class="hide-sm"><span class={`num ${s.outdated ? 'warn-text' : 'muted'}`}>{h.local && !tw ? 'Built In' : s.version ? `v${s.version}` : '—'}</span>{tw ? <span class="sub">Updates agent</span> : !h.local && s.secure != null && <span class={`sub ${s.secure ? '' : 'warn-ink'}`}>{s.secure ? 'Encrypted' : 'Not Encrypted'}</span>}</td>
                          {admin && <td class="right hide-sm">{(!h.local || tw) && <UpdateCell h={tw || h} s={s} latest={latest} last={d.updates?.[(tw || h).id]} onChange={q.reload} admin quiet />}</td>}
                        </tr>
                      );
                    })}
                  </tbody>
                ))}
              </table>
            </div>
          )}
      </div>
    </>
  );
}

// ---- one host: Drives, Updates and Settings ------------------------------------------------------------------
export function Host({ id, tab, from }) {
  const { can } = useApp();
  const q = useLoad(() => api(`api/hosts/${id}`), [id], { every: 30000, live: ['drives'] });
  const list = useLoad(() => api('api/hosts'), [id], { every: 20000 });
  const tabsRef = useIndicator(`${tab}|${q.data ? 1 : 0}`);
  if (q.error && !q.data) return <div class="empty"><strong>Couldn’t Load This Host</strong><span>{q.error}</span><a class="btn" href="#/hosts">Back To Hosts</a></div>;
  if (!q.data) return <Skeleton rows={5} action cols={6} />;
  const { host: h, drives } = q.data;
  const sys = h.system || {};
  const live = drives.filter((d) => !d.archived);
  const bad = live.filter((d) => d.missing || d.grade === 'unhealthy' || d.grade === 'replace_soon').length;
  // A drive whose own health reads fine can still be the member its pool marks degraded: its row says so.
  const inPool = new Map();
  for (const p of poolsOf(h.storage)) for (const m of p.members || []) {
    if (!m.state || /^(online|avail|inuse)$/i.test(m.state)) continue;
    const d = memberDrive(m, drives); if (d) inPool.set(d.id, `${titleCase(String(m.state).toLowerCase())} In ${p.name}`);
  }
  // This server's machine with the updates agent on it: its Updates tab shows the agent's updates.
  const twin = h.local ? (list.data?.hosts || []).find((x) => x.twin_of === h.id) : null;
  // Nothing to read here (an updates-only agent, or this server where its container can't see drives):
  // the page is about updates, so it opens on them and leaves out the Drives tab.
  const updatesOnly = (h.agent?.drives === false || Boolean(twin)) && !drives.length;
  const updates = can('operator');
  const tabs = [...(updatesOnly && updates ? [] : [['drives', 'Drives']]), ...(updates ? [['updates', 'Updates']] : []), ...(can('admin') ? [['settings', 'Settings']] : [])];
  const t = tabs.some(([k]) => k === tab) ? tab : tabs[0][0];
  const latest = list.data?.agent_latest;
  const s = agentState(h, latest);
  const refresh = async () => { try { await api(`api/hosts/${h.id}/refresh`, { method: 'POST' }); toast('Reading this host now'); } catch (e) { toast(e.message, 'negative'); } };
  const reload = () => { q.reload(); list.reload(); };
  return (
    <>
      <a class="back" href={from === 'updates' ? '#/updates' : '#/hosts'}><Icon name="back" size={16} />{from === 'updates' ? 'Updates' : 'Hosts'}</a>
      <div class="title-row">
        <div class="hero">
          <HostLogo h={h} hero />
          <div><h1>{h.name} <HostStatus h={h} /></h1>
            <p>{[osLine(h), h.kind && h.kind !== 'machine' && kindLabel(h.kind, virtType(h)), cpuName(sys.cpu), sys.memory_bytes && `${bytes(sys.memory_bytes, 0)} memory`, sys.uptime_s && (sys.uptime_s < 3600 ? 'up under an hour' : `up ${age(sys.uptime_s / 3600)}`)].filter(Boolean).join(' · ') || 'Waiting for the first report'}</p></div>
        </div>
        {t === 'drives' && can('operator') && !h.disabled && !updatesOnly && <div class="actions"><BusyButton min={2000} class="btn" onClick={refresh}><Icon name="refresh" size={16} />Read Now</BusyButton></div>}
      </div>
      {h.error && <div class="reason replace_soon reasons"><Icon name="alert" /><span>{h.error}</span></div>}
      {poolsOf(h.storage).filter(poolBad).map((p) => (
        <div class="reason unhealthy reasons" key={p.name}><Icon name="alert" /><span>{poolTitle(p)} is {String(p.health).toLowerCase()}. {poolProblem(p, drives)} <a href={`#/h/${id}#pools`} onClick={(e) => { e.preventDefault(); if (t !== 'drives') location.hash = `#/h/${id}`; setTimeout(() => document.getElementById('pools')?.scrollIntoView({ behavior: 'smooth' }), 50); }}>See Pools</a></span></div>
      ))}
      {poolsOf(h.storage).filter((p) => p.rebuild?.rebuild).map((p) => (
        <div class="reason info reasons" key={`rb-${p.name}`}><Icon name="refresh" /><span>{poolTitle(p)}: {progressLine(p.rebuild).replace(/^./, (c) => c.toLowerCase())}. You’re told when it’s done.</span></div>
      ))}
      {poolsOf(h.storage).filter((p) => poolFull(p) && !poolBad(p)).map((p) => (
        <div class="reason replace_soon reasons" key={`full-${p.name}`}><Icon name="alert" /><span>{poolTitle(p)} is {Math.round((p.used / p.size) * 100)}% full ({bytes(p.used, 1)} of {bytes(p.size, 0)}). Free some space or add drives before it fills.</span></div>
      ))}
      {!h.last_seen && !h.local && <div class="notice" style={{ marginBottom: 'var(--gap)' }}>Waiting for the agent’s first report. The install command is on <a href="#/hosts/add">Add Host</a>.</div>}
      {s.outdated && can('admin') && t !== 'settings' && <div class="notice row-notice" style={{ marginBottom: 'var(--gap)' }}><span class="grow">Agent v{s.version} is out of date: v{latest} is out.{s.viaImage ? <span class="muted"> {imageNote(s)}</span> : null}</span><UpdateCell h={h} s={s} latest={latest} last={list.data?.updates?.[h.id]} onChange={reload} admin /></div>}
      {tabs.length > 1 && (
        <nav class="tabs" aria-label="Host" ref={tabsRef}>
          {tabs.map(([k, label]) => <a key={k} href={`#/h/${id}/${k}`} aria-current={t === k ? 'page' : undefined}>{label}{k === 'drives' && live.length ? <span class="n">{live.length}</span> : null}{k === 'drives' && bad ? <span class="tab-alert" title={`${bad} need${bad === 1 ? 's' : ''} attention`}><Icon name="alert" size={13} /><span class="sr">, {bad} need{bad === 1 ? 's' : ''} attention</span></span> : null}</a>)}
        </nav>
      )}
      {t === 'drives' && (
        <>
          <div class="panel">{live.length ? <DriveTable drives={live} showHost={false} quiet={h.offline ? new Set([h.id]) : null} pool={inPool.size ? inPool : null} /> : <Empty icon="drive" title="No Drives Reported">{h.local ? 'This server can’t see its drives. In Docker, run it with --privileged and /dev mounted; as a Home Assistant app, turn off Protection Mode.' : updatesOnly ? 'Drives are off on this host: it reports updates only.' : 'Nothing reported yet.'}</Empty>}</div>
          <Storage st={h.storage || {}} drives={drives} agentOld={!h.local && s.outdated} />
          {/* A VM's virtual disks sit in no bay: the drives behind them do, on their own host. */}
          {!updatesOnly && !(live.length && live.every((d) => d.virtual)) && <HostBays host={h} drives={drives} onChange={q.reload} />}
        </>
      )}
      {t === 'updates' && <HostUpdates id={twin?.id || h.id} host={twin || h} />}
      {t === 'settings' && <HostSettings h={h} twin={twin} noDrives={updatesOnly} latest={latest} last={list.data?.updates?.[h.id]} twinLast={twin ? list.data?.updates?.[twin.id] : null} onChange={reload} />}
    </>
  );
}

// A pool member by the drive it is on, where the agent says (1.0.2 and later), else by its path.
const memberName = (m, drives) => {
  const d = memberDrive(m, drives);
  return d ? `${d.label || d.model || d.device} (${d.device})` : m.disk || m.path.replace('/dev/disk/by-id/', '').replace('/dev/disk/by-partuuid/', 'partition ');
};
// What's wrong with a pool, in a sentence: its members that aren't online, and its last scrub's errors.
function poolProblem(p, drives) {
  const bad = (p.members || []).filter((m) => m.state && !/^(online|avail|inuse)$/i.test(m.state));
  const errors = /with ([1-9]\d*) errors?/.exec(p.scan || '')?.[1];
  const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
  return [bad.length ? `${cap(bad.map((m) => `${memberName(m, drives)} is ${m.state.toLowerCase()}`).join('; '))}.` : null, errors ? `The last scrub found ${errors} error${errors === '1' ? '' : 's'}.` : null].filter(Boolean).join(' ');
}

function Storage({ st, drives = [], agentOld = false }) {
  const pools = poolsOf(st);
  const vols = st.volumes || [];
  if (!pools.length && !vols.length) return null;
  const tone = (u, s) => (u / s > 0.9 ? 'var(--negative)' : u / s > 0.8 ? 'var(--warning)' : 'var(--accent)');
  // "15.2 GB of 247 GB (6%)": what is used, out of the whole, then the share.
  const used = (u, s) => `${bytes(u || 0)} of ${bytes(s, 0)} (${fmt(((u || 0) / s) * 100)}%)`;
  const unnamed = pools.some((p) => (p.members || []).some((m) => !memberDrive(m, drives) && /by-(partuuid|id)/.test(m.path)));
  return (
    <>
      {pools.length > 0 && <>
        <div class="section-row" id="pools"><h2>Pools And Arrays</h2></div>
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
                  <span class="right">{health && <Pill tone={poolBad(p) ? 'negative' : 'positive'}>{titleCase(health.toLowerCase())}</Pill>}</span>
                </div>
                {p.members?.length > 0 && <ul class="pool-members">{p.members.map((m) => (
                  <li key={m.path}><span class={memberDrive(m, drives) ? '' : 'mono'}>{memberName(m, drives)}</span>{m.state && !/^online$/i.test(m.state) && <> <Pill tone="negative">{titleCase(m.state.toLowerCase())}</Pill></>}</li>
                ))}</ul>}
                {p.rebuild ? <div class="pool-progress"><p class="pool-scan">{progressLine(p.rebuild)}{p.rebuild.eta_at && <span class="muted"> (ends around {new Date(p.rebuild.eta_at).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })})</span>}</p>{p.rebuild.percent != null && <span class="progress"><i style={{ width: `${p.rebuild.percent}%` }} /></span>}</div>
                  : (p.progress || p.scan) && <p class="pool-scan muted">{p.progress ? `Rebuilding, ${p.progress}% done` : scanLine(String(p.scan).split('\n')[0])}</p>}
              </div>
            );
          })}
          {unnamed && <p class="faint" style={{ margin: '10px 0 0' }}>{agentOld ? 'Update this host’s agent to see which drive each partition is on.' : 'The agent here can’t see which drive each partition is on.'}</p>}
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

function HostSettings({ h, twin, noDrives, latest, last, twinLast, onChange }) {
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
    if (!(await confirmAsk('Replace the Agent Key? The current one stops working at once, so the agent must be installed again with the new key.', { title: 'Replace Agent Key?', yes: 'Replace', danger: true }))) return;
    try { setKey((await api(`api/hosts/${h.id}/key`, { method: 'POST' })).key); } catch (e) { toast(e.message, 'negative'); }
  };
  const del = async () => {
    if (!(await confirmAsk(`Delete ${h.name} with its drives and history? This can’t be undone.`, { title: 'Delete Host?', yes: 'Delete Host', danger: true, type: h.name }))) return;
    try { await api(`api/hosts/${h.id}`, { method: 'DELETE' }); toast('Host deleted'); location.hash = '#/hosts'; } catch (e) { toast(e.message, 'negative'); }
  };
  const standby = f.standby ?? h.standby_default ?? true;
  const def = h.reading_default || {};
  const reads = h.agent?.drives !== false && !noDrives;
  return (
    <>
      {!h.local && <AgentPanel h={h} latest={latest} last={last} onChange={onChange} />}
      {twin && <AgentPanel h={twin} latest={latest} last={twinLast} onChange={onChange} title="Updates Agent" more={<a class="btn small quiet" href={`#/h/${twin.id}/settings`}>Manage</a>} />}
      <Section title="Host">
        <div class="form-grid">
          <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={set('name')} />}</Field>
          {reads && <Field label="Read Every" help={`Leave empty to use ${h.interval} min from Settings`}>{(id) => <Num id={id} value={f.interval_min} onInput={set('interval_min')} unit="min" placeholder={String(h.interval)} />}</Field>}
        </div>
        {reads && <>
          <SwitchRow title="Leave Sleeping Drives Asleep" desc="Read them when they next wake. Saves wear." checked={standby} onChange={set('standby')} />
          {standby && (
            <div class="form-grid">
              <Field label="Look For New Drives Every" help={`Leave empty to use ${def.scan_hours ?? 6} hours`}>{(id) => <Num id={id} value={f.scan_hours} onInput={set('scan_hours')} unit="hours" placeholder={String(def.scan_hours ?? 6)} />}</Field>
              <Field label="Wake Sleeping Drives Every" help={def.wake_hours ? `0 for never. Leave empty to use ${def.wake_hours} hours from Settings` : 'Leave empty or 0 for never'}>{(id) => <Num id={id} value={f.wake_hours} onInput={set('wake_hours')} unit="hours" placeholder={String(def.wake_hours ?? 0)} />}</Field>
            </div>
          )}
          <SwitchRow title="Pools, RAID And Volumes" desc="Report ZFS pools, Linux RAID and how full each volume is." checked={f.storage} onChange={set('storage')} />
          <details class="more-fields">
            <summary>Extra And Skipped Drives</summary>
            <Field label="Extra Drives" help="One per line, for drives behind a RAID card: /dev/sda:megaraid,0">{(id) => <textarea id={id} class="input mono" value={f.extra} onInput={(e) => set('extra')(e.currentTarget.value)} />}</Field>
            <Field label="Skip These Drives" help="One per line, such as /dev/sdz">{(id) => <textarea id={id} class="input mono" value={f.exclude} onInput={(e) => set('exclude')(e.currentTarget.value)} />}</Field>
          </details>
        </>}
        <BusyButton class="btn primary" style={{ justifySelf: 'start' }} onClick={save}>Save</BusyButton>
      </Section>
      <Section title={h.local ? 'This Server' : 'Manage'} desc={h.local ? 'Turn off if this server shouldn’t read its own drives.' : null}>
        {key && <><div class="notice warning">Copy the new Agent Key now. It’s shown only once.</div><div class="toolbar"><span class="secret" style={{ flex: 1 }}>{key}</span><Copy text={key} /></div></>}
        <div class="toolbar">
          <button class="btn" onClick={toggle}>{h.disabled ? 'Turn On' : 'Turn Off'}</button>
          {!h.local && <button class="btn" onClick={newKey} title={`Key starts ${h.key_prefix}…`}><Icon name="key" size={16} />Replace Agent Key</button>}
          {!h.local && <button class="btn danger" onClick={del}><Icon name="trash" size={16} />Delete Host</button>}
        </div>
        {!h.local && (
          <details class="remove-agent">
            <summary>Remove the agent from {h.name}</summary>
            <RemoveSteps system={uninstallFor(h)} />
          </details>
        )}
      </Section>
    </>
  );
}

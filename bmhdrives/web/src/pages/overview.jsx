// Every drive on every host, at a glance: counts, what needs attention, then the full list.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, driveIcon } from '../icons.jsx';
import { Chassis } from '../bays.jsx';
import { JoinRequests } from '../joins.jsx';
import { HostLogo } from '../brands.jsx';
import { agentState, AgentStatus } from './agents.jsx';
import { useApp, useLoad, Empty, GradePill, Seg, bytes, age, temp, ago, dateStr, daysUntil, toast, dateTime, Pill, PLATFORM } from '../ui.jsx';

export function DriveCell({ d }) {
  const tone = d.missing ? 'missing' : d.grade || '';
  return (
    <span class="drive-cell">
      <span class={`drive-ico ${tone}`}><Icon name={driveIcon(d.type)} size={18} /></span>
      <span><span class="main">{d.label || d.model || 'Unknown Drive'}</span><span class="sub">{[d.label ? d.model : null, d.device, d.serial].filter(Boolean).join(' · ')}</span></span>
    </span>
  );
}

export function LastTest({ t, supported }) {
  if (supported === false) return <span class="faint">No self-tests</span>;
  if (!t) return <span class="faint">Never</span>;
  const name = { short: 'Short', long: 'Long', conveyance: 'Conveyance', offline: 'Offline' }[t.kind] || 'Test';
  const tone = t.status === 'passed' ? 'positive' : t.status === 'failed' ? 'negative' : '';
  return <span><Pill tone={tone} icon={t.status === 'passed' ? 'check' : t.status === 'failed' ? 'alert' : 'close'}>{name} {t.status === 'passed' ? 'Passed' : t.status === 'failed' ? 'Failed' : 'Stopped'}</Pill>{t.finished_at ? <span class="sub">{ago(t.finished_at)}</span> : null}</span>;
}

export function Warranty({ d }) {
  const { prefs } = useApp();
  if (!d.warranty_until) return <span class="faint">—</span>;
  const left = daysUntil(d.warranty_until);
  const warn = prefs?.warrantyWarnDays ?? 30; // the Warranty Reminder setting
  if (left < 0) return <span class="faint">Ended {dateStr(d.warranty_until)}</span>;
  return <span class={left <= warn ? 'pill warning' : ''}>{left <= warn ? `${left} days left` : `Until ${dateStr(d.warranty_until)}`}</span>;
}

export function DriveTable({ drives, showHost = true }) {
  const { unit } = useApp();
  const go = (d) => { location.hash = `#/d/${d.id}`; };
  return (
    <div class="table-wrap">
      <table class="rows">
        <thead><tr><th>Drive</th>{showHost && <th>Host</th>}<th>Health</th><th class="right">Temperature</th><th class="right">Power-On Time</th><th class="right">Size</th><th class="hide-sm">Last Self-Test</th><th class="hide-sm">Warranty</th></tr></thead>
        <tbody>
          {drives.map((d) => (
            <tr class="link" key={d.id} tabIndex={0} onClick={() => go(d)} onKeyDown={(e) => e.key === 'Enter' && go(d)}>
              <td><DriveCell d={d} /></td>
              {showHost && <td class="muted">{d.host_name}</td>}
              <td><GradePill d={d} /></td>
              <td class="right num">{temp(d.temp, unit)}</td>
              <td class="right num">{age(d.power_on_hours)}</td>
              <td class="right num">{bytes(d.capacity, 1)}</td>
              <td class="hide-sm"><LastTest t={d.last_test} supported={d.tests_supported} /></td>
              <td class="hide-sm"><Warranty d={d} /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function EventRow({ e }) {
  return (
    <div class="event-row">
      <span class={`dot ${e.level}`} />
      <div><strong>{e.title}</strong>{e.message && <p>{e.message}</p>}</div>
      <time>{ago(e.ts)}</time>
    </div>
  );
}

export function Overview() {
  const { can } = useApp();
  const q = useLoad(() => api('api/overview'), [], { every: 60000, live: ['drives', 'tests', 'events', 'schedules'] });
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const o = q.data;
  if (!o) return q.error ? <div class="empty"><strong>Couldn’t Load Drives</strong><span>{q.error}</span></div> : null;
  const c = o.counts;
  const online = o.hosts.filter((h) => !h.offline && h.last_seen).length;
  const trending = (d) => d.trends?.find((t) => t.level === 'warning');
  // "Unhealthy in about 5 weeks at this pace": the nearest projected step to a worse grade.
  const ORDER = ['healthy', 'replace_soon', 'unhealthy'];
  const nextStep = (d) => (d.trends || []).filter((t) => t.eta_days != null && t.eta_days <= 365 && ORDER.indexOf(t.eta_grade) > ORDER.indexOf(d.grade)).sort((a, b) => a.eta_days - b.eta_days)[0];
  const attention = o.drives.filter((d) => d.missing || d.grade === 'unhealthy' || d.grade === 'replace_soon' || trending(d))
    .sort((a, b) => (b.grade === 'unhealthy') - (a.grade === 'unhealthy') || b.missing - a.missing || (b.grade === 'replace_soon') - (a.grade === 'replace_soon'));
  const s = search.trim().toLowerCase();
  const list = o.drives.filter((d) => (filter === 'all' || (filter === 'attention' ? attention.includes(d) : d.type === filter))
    && (!s || [d.label, d.model, d.serial, d.device, d.host_name, d.location].some((x) => String(x || '').toLowerCase().includes(s))));
  const types = ['hdd', 'ssd', 'nvme'].filter((t) => o.drives.some((d) => d.type === t));
  const refresh = async () => {
    try { for (const h of o.hosts.filter((x) => !x.disabled)) await api(`api/hosts/${h.id}/refresh`, { method: 'POST' }); toast('Reading all hosts now', 'positive'); }
    catch (e) { toast(e.message, 'negative'); }
  };

  return (
    <>
      <JoinRequests />
      <div class="title-row">
        <div>
          <h1>Drives</h1>
          {c.total > 0 && (() => {
            const need = c.unhealthy + c.replace_soon + (c.missing || 0);
            const tone = c.unhealthy || c.missing ? 'unhealthy' : c.replace_soon ? 'replace_soon' : 'healthy';
            return <p class={`verdict ${tone}`}><i aria-hidden="true" />{need ? `${need} of ${c.total} drive${c.total === 1 ? '' : 's'} need${need === 1 ? 's' : ''} attention` : `All ${c.total} drive${c.total === 1 ? ' is' : 's are'} healthy`}</p>;
          })()}
          <p>{o.hosts.length} host{o.hosts.length === 1 ? '' : 's'}, {online} reporting{o.next_schedule ? ` · Next scheduled test ${dateTime(o.next_schedule.next_run)}` : ''}</p>
        </div>
        {can('operator') && <div class="actions"><button class="btn" onClick={refresh}><Icon name="refresh" size={16} />Read All Now</button></div>}
      </div>
      <div class="strip" style={{ '--n': 5 }}>
        <div><span>Drives</span><strong class={c.total ? '' : 'zero'}>{c.total}</strong>{c.missing ? <em>{c.missing} missing</em> : null}</div>
        <div><span>Healthy</span><strong class={c.healthy ? 'healthy' : 'zero'}>{c.healthy}</strong></div>
        <div><span>Replace Soon</span><strong class={c.replace_soon ? 'replace_soon' : 'zero'}>{c.replace_soon}</strong></div>
        <div><span>Unhealthy</span><strong class={c.unhealthy ? 'unhealthy' : 'zero'}>{c.unhealthy}</strong></div>
        <div><span>Self-Tests Running</span><strong class={c.running ? '' : 'zero'}>{c.running}</strong></div>
      </div>

      {attention.length > 0 && (
        <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
          <div class="panel-head"><div><h2>Needs Attention</h2><p>Back up these drives and plan replacements.</p></div></div>
          <div class="attention">
            {attention.map((d) => (
              <a class="att-row" key={d.id} href={`#/d/${d.id}`}>
                {d.grade === 'healthy' && !d.missing && !d.test_running ? <Pill tone="warning" icon="activity">Trending Worse</Pill> : <GradePill d={d} />}
                <span><span class="t">{d.label || d.model} <span class="muted">on {d.host_name}</span></span><span class="s" style={{ display: 'block' }}>{d.missing ? 'Missing from its host since the last report.' : d.grade === 'healthy' ? `${trending(d).title}: ${trending(d).text}` : (d.reasons.find((r) => r.level === d.grade) || d.reasons[0])?.text}</span>{!d.missing && nextStep(d) && <span class="s eta"><Icon name="activity" size={13} /> {nextStep(d).eta_grade === 'unhealthy' ? 'Unhealthy' : 'Replace Soon'} in {nextStep(d).eta_text} at this pace</span>}</span>
                <Icon name="chevron" size={16} />
              </a>
            ))}
          </div>
        </div>
      )}

      <div class="section-row">
        <h2>All Drives</h2>
        <div class="toolbar">
          <input class="input" style={{ width: 220, height: 36 }} placeholder="Search Drives" aria-label="Search Drives" value={search} onInput={(e) => setSearch(e.currentTarget.value)} />
          <Seg value={filter} onChange={setFilter} label="Show" options={[{ value: 'all', label: 'All' }, { value: 'attention', label: 'Needs Attention' }, ...types.map((t) => ({ value: t, label: { hdd: 'HDD', ssd: 'SSD', nvme: 'NVMe' }[t] }))]} />
        </div>
      </div>
      <div class="panel">
        {!o.drives.length ? (
          <Empty icon="drive" title="No Drives Yet" action={can('admin') ? <a class="btn primary small" href="#/agents/add"><Icon name="plus" size={16} />Add Agent</a> : null}>
            {o.hosts.some((h) => h.local && h.error) ? o.hosts.find((h) => h.local).error : 'No drives yet. Add Agent to connect your first host, or give this server access to its own drives.'}
          </Empty>
        ) : list.length ? <DriveTable drives={list} /> : <Empty icon="search" title="No Matches">No drives match this search.</Empty>}
      </div>

      <Agents hosts={o.hosts.filter((h) => !h.local)} latest={o.agent_latest} />

      {o.hosts.some((h) => h.layout) && (
        <>
          <div class="section-row"><h2>Bays</h2></div>
          <div class="enclosures">
            {o.hosts.filter((h) => h.layout).map((h) => {
              const mine = o.drives.filter((d) => d.host_id === h.id);
              const bad = mine.filter((d) => d.missing || d.grade === 'unhealthy' || d.grade === 'replace_soon').length;
              return (
                <a class="enclosure-card" key={h.id} href={`#/h/${h.id}`}>
                  <div class="enc-top"><strong>{h.name}</strong>{bad ? <span class="pill warning">{bad} need attention</span> : <span class="pill positive">All good</span>}</div>
                  <Chassis layout={h.layout} drives={mine} size="card" title={h.layout.model || null} />
                </a>
              );
            })}
          </div>
        </>
      )}


      {o.recent.length > 0 && (
        <>
          <div class="section-row"><h2>Recent Notifications</h2><a class="btn small" href="#/alerts">See All</a></div>
          <div class="panel">{o.recent.map((e) => <EventRow key={e.id} e={e} />)}</div>
        </>
      )}
    </>
  );
}

// The machines reporting drives: whether each is connected, its agent's version, and its drives.
function Agents({ hosts, latest }) {
  const { can } = useApp();
  if (!hosts.length) return null;
  return (
    <>
      <div class="section-row"><h2>Agents</h2><a class="btn small" href="#/agents">See All</a></div>
      <div class="panel agent-rows">
        {hosts.map((h) => {
          const s = agentState(h, latest);
          return (
            <a class="agent-row" key={h.id} href={`#/h/${h.id}`}>
              <HostLogo h={h} />
              <span class="grow">
                <strong>{h.name}</strong>
                <span class="muted">{[PLATFORM[h.platform] || h.platform, `${h.drive_count ?? 0} drive${h.drive_count === 1 ? '' : 's'}`, h.last_seen ? `last contact ${ago(h.last_seen)}` : 'never reported'].filter(Boolean).join(' · ')}</span>
              </span>
              <span class="agent-ver">{s.version ? `v${s.version}` : '—'}{s.outdated && can('admin') ? <span class="pill warning">v{latest} available</span> : null}</span>
              <AgentStatus s={s} />
              <Icon name="chevron" size={16} />
            </a>
          );
        })}
      </div>
    </>
  );
}

// Every drive on every host, at a glance: counts, what needs attention, then the full list.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, driveIcon } from '../icons.jsx';
import { Chassis } from '../bays.jsx';
import { JoinRequests } from '../joins.jsx';
import { HostLogo } from '../brands.jsx';
import { agentState, AgentStatus, Encryption } from './agents.jsx';
import { useApp, useLoad, Empty, GradePill, Seg, bytes, age, temp, ago, dateStr, daysUntil, toast, dateTime, Pill, osLine, Ago, Skeleton, BusyButton } from '../ui.jsx';

export function DriveCell({ d }) {
  const tone = d.missing ? 'missing' : d.grade || '';
  return (
    <span class="drive-cell">
      <span class={`drive-ico ${tone}`}><Icon name={driveIcon(d.type)} size={18} /></span>
      <span><span class="main">{d.label || d.model || 'Unknown Drive'}</span><span class="sub">{[d.label ? d.model : null, d.device].filter(Boolean).join(' · ')}</span></span>
    </span>
  );
}

export function LastTest({ t, supported }) {
  if (supported === false) return <span class="faint">No self-tests</span>;
  if (!t) return <span class="faint">Never</span>;
  const name = { short: 'Short', long: 'Long', conveyance: 'Conveyance', offline: 'Offline' }[t.kind] || 'Test';
  const tone = t.status === 'passed' ? 'positive' : t.status === 'failed' ? 'negative' : '';
  // "Passed", and under it "Short test · 20 hours ago".
  return <span><Pill tone={tone} icon={t.status === 'passed' ? 'check' : t.status === 'failed' ? 'alert' : 'close'}>{t.status === 'passed' ? 'Passed' : t.status === 'failed' ? 'Failed' : 'Stopped'}</Pill><span class="sub">{name} test{t.finished_at ? <> · <Ago ts={t.finished_at} /></> : null}</span></span>;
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
        <thead><tr><th>Drive</th>{showHost && <th>Host</th>}<th>Health</th><th class="right">Temperature</th><th class="right">Power-On Time</th><th class="right">Size</th><th class="hide-sm">Last Self-Test</th>{!showHost && <th class="hide-sm">Warranty</th>}</tr></thead>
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
              {!showHost && <td class="hide-sm"><Warranty d={d} /></td>}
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
  if (!o) return q.error ? <div class="empty"><strong>Couldn’t Load Drives</strong><span>{q.error}</span></div> : <Skeleton tiles={5} rows={8} />;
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
            const all = c.total === 1 ? 'Your drive is healthy' : c.total === 2 ? 'Both drives are healthy' : `All ${c.total} drives are healthy`;
            const hosts = o.hosts.filter((h) => h.drive_count > 0).length;
            return <p class={`verdict ${tone}`}><i aria-hidden="true" /><span>{need ? `${need} of ${c.total} drive${c.total === 1 ? '' : 's'} need${need === 1 ? 's' : ''} attention` : `${all}${hosts > 1 ? ` across ${hosts} hosts` : ''}`}</span></p>;
          })()}
          {(online < o.hosts.length || o.next_schedule) && <p>{[online < o.hosts.length && `${o.hosts.length - online} host${o.hosts.length - online === 1 ? '' : 's'} not reporting`, o.next_schedule && `Next self-test ${dateTime(o.next_schedule.next_run)}`].filter(Boolean).join(' · ')}</p>}
        </div>
        {can('operator') && <div class="actions"><BusyButton class="btn" onClick={refresh}><Icon name="refresh" size={16} />Read All Now</BusyButton></div>}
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

// The machines reporting drives: how many drives each has, whether its connection is encrypted,
// its agent's version and whether it's connected. Details and updates are on the Agents page.
function Agents({ hosts, latest }) {
  if (!hosts.length) return null;
  const go = (h) => { location.hash = `#/h/${h.id}`; };
  return (
    <>
      <div class="section-row"><h2>Agents</h2><a class="btn small" href="#/agents">See All</a></div>
      <div class="panel">
        <div class="table-wrap">
          <table class="rows">
            <thead><tr><th>Host</th><th class="right">Drives</th><th>Connection</th><th class="hide-sm">Agent</th><th>Status</th></tr></thead>
            <tbody>
              {hosts.map((h) => {
                const s = agentState(h, latest);
                return (
                  <tr class="link" key={h.id} tabIndex={0} onClick={() => go(h)} onKeyDown={(e) => e.key === 'Enter' && go(h)}>
                    <td><span class="drive-cell"><HostLogo h={h} /><span><span class="main">{h.name}</span><span class="sub">{osLine(h) || 'Not reported yet'}</span></span></span></td>
                    <td class="right num">{h.drive_count ?? 0}</td>
                    <td><Encryption s={s} /></td>
                    <td class="hide-sm"><span class={`num ${s.outdated ? 'warn-text' : ''}`} title={s.outdated ? `v${latest} is available` : undefined}>{s.version ? `v${s.version}` : '—'}</span></td>
                    <td><AgentStatus s={s} />{s.status !== 'ok' && <span class="sub cell-sub">{h.last_seen ? `Seen ${ago(h.last_seen)}` : 'Never seen'}</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

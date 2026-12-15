// Every drive on every host, at a glance: counts, what needs attention, then the full list.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, driveIcon } from '../icons.jsx';
import { Chassis } from '../bays.jsx';
import { JoinRequests } from '../joins.jsx';
import { HostLogo } from '../brands.jsx';
import { agentState, AgentStatus, Encryption } from './agents.jsx';
import { useApp, useLoad, Empty, GradePill, Seg, bytes, age, temp, ago, dateStr, daysUntil, toast, dateTime, Pill, osLine, Ago, Skeleton, BusyButton, Count } from '../ui.jsx';
import { reducedMotion } from '../theme.js';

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

// Columns that sort: each has its own natural first order (worst health, hottest, oldest, largest
// first; names A to Z). A third press goes back to the server's order. Drives with no figure go last.
const RANK = (d) => (d.missing ? 0 : d.grade === 'unhealthy' ? 1 : d.grade === 'replace_soon' ? 2 : d.test_running ? 3 : d.grade === 'healthy' ? 4 : 5);
const SORTS = {
  drive: { label: 'Drive', key: (d) => String(d.label || d.model || '').toLowerCase(), dir: 1 },
  host: { label: 'Host', key: (d) => String(d.host_name || '').toLowerCase(), dir: 1 },
  health: { label: 'Health', key: RANK, dir: 1 },
  temp: { label: 'Temperature', key: (d) => d.temp, dir: -1, right: true },
  hours: { label: 'Power-On Time', key: (d) => d.power_on_hours, dir: -1, right: true },
  size: { label: 'Size', key: (d) => d.capacity, dir: -1, right: true },
};
const SORT_KEY = 'bmhdrives.driveSort';
const readSort = () => { try { const v = JSON.parse(localStorage.getItem(SORT_KEY)); return v && SORTS[v.by] ? v : null; } catch { return null; } };

function sortDrives(drives, sort) {
  if (!sort) return drives;
  const { key } = SORTS[sort.by];
  return [...drives].sort((a, b) => {
    const x = key(a); const y = key(b);
    if (x == null || y == null) return (x == null) - (y == null);
    return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
  });
}

function SortHead({ by, sort, onSort, class: cls = '' }) {
  const c = SORTS[by];
  const on = sort?.by === by;
  // The arrow points down for largest, latest or Z first; it shows faintly on hover where unsorted.
  const down = (on ? sort.dir : c.dir) < 0;
  return (
    <th class={`${c.right ? 'right' : ''} ${cls}`} aria-sort={on ? (sort.dir > 0 ? 'ascending' : 'descending') : undefined}>
      <button type="button" class={`sort ${on ? 'on' : ''} ${down ? 'down' : 'up'}`} onClick={() => onSort(by)} title={`Sort by ${c.label}`}>
        {c.label}<Icon name="down" size={13} />
      </button>
    </th>
  );
}

export function DriveTable({ drives, showHost = true }) {
  const { unit } = useApp();
  const go = (d) => { location.hash = `#/d/${d.id}`; };
  const [sort, setSort] = useState(readSort);
  const body = useRef();
  const first = useRef(null);
  // Rows glide to their new places when the order changes (record where they were, then animate
  // each one from there to where it lands).
  const onSort = (by) => {
    if (body.current && !reducedMotion()) first.current = new Map([...body.current.children].map((tr) => [tr.dataset.id, tr.getBoundingClientRect().top]));
    const c = SORTS[by];
    const next = sort?.by !== by ? { by, dir: c.dir } : sort.dir === c.dir ? { by, dir: -c.dir } : null;
    setSort(next);
    try { next ? localStorage.setItem(SORT_KEY, JSON.stringify(next)) : localStorage.removeItem(SORT_KEY); } catch { /* private mode */ }
  };
  useLayoutEffect(() => {
    const f = first.current;
    first.current = null;
    if (!f || !body.current) return;
    for (const tr of body.current.children) {
      const before = f.get(tr.dataset.id);
      const dy = before == null ? 0 : before - tr.getBoundingClientRect().top;
      if (!dy) continue;
      tr.style.animation = 'none';
      tr.style.transition = 'none';
      tr.style.transform = `translateY(${dy}px)`;
      requestAnimationFrame(() => requestAnimationFrame(() => {
        tr.style.transition = 'transform .42s var(--spring)';
        tr.style.transform = '';
        tr.addEventListener('transitionend', () => { tr.style.transition = ''; }, { once: true });
      }));
    }
  }, [sort]);
  // A drive whose health changes while the page is open lights up for a moment.
  const seen = useRef(null);
  const timer = useRef();
  const [flash, setFlash] = useState(null);
  const sig = (d) => `${d.missing ? 1 : 0}|${d.grade}|${d.test_running ? 1 : 0}`;
  useEffect(() => {
    const now = new Map(drives.map((d) => [d.id, sig(d)]));
    const was = seen.current;
    seen.current = new Map([...(was || []), ...now]);
    if (!was) return;
    const changed = drives.filter((d) => was.has(d.id) && was.get(d.id) !== now.get(d.id)).map((d) => d.id);
    if (!changed.length) return;
    setFlash(new Set(changed));
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setFlash(null), 2000);
  }, [drives]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const rows = sortDrives(drives, sort);
  return (
    <div class="table-wrap">
      <table class="rows">
        <thead><tr>
          <SortHead by="drive" sort={sort} onSort={onSort} />
          {showHost && <SortHead by="host" sort={sort} onSort={onSort} />}
          <SortHead by="health" sort={sort} onSort={onSort} />
          <SortHead by="temp" sort={sort} onSort={onSort} />
          <SortHead by="hours" sort={sort} onSort={onSort} />
          <SortHead by="size" sort={sort} onSort={onSort} />
          <th class="hide-sm">Last Self-Test</th>{!showHost && <th class="hide-sm">Warranty</th>}
        </tr></thead>
        <tbody ref={body}>
          {rows.map((d) => (
            <tr class={`link ${flash?.has(d.id) ? 'changed' : ''}`} key={d.id} data-id={d.id} tabIndex={0} onClick={() => go(d)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(d); } }}>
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

// One count in the strip. With to, pressing it shows those drives in the list below.
function Cell({ label, value, tone, to, hint, show, children }) {
  const go = to && value > 0;
  const act = () => show(to);
  return (
    <div class={go ? 'go' : ''} {...(go ? { role: 'button', tabIndex: 0, title: hint, 'aria-label': `${label}: ${value}. ${hint}`, onClick: act, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); act(); } } } : {})}>
      <span>{label}</span><strong class={value ? tone || '' : 'zero'}><Count value={value} /></strong>{children}
    </div>
  );
}

export function Overview() {
  const { can } = useApp();
  const q = useLoad(() => api('api/overview'), [], { every: 60000, live: ['drives', 'tests', 'events', 'schedules'] });
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const searchRef = useRef();
  const listRef = useRef();
  // Press / anywhere on the page to jump to the drive search (as on many sites), unless you're typing.
  useEffect(() => {
    const on = (e) => {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      const t = e.target;
      if (t.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"], [role=dialog]')) return;
      if (!searchRef.current) return;
      e.preventDefault();
      searchRef.current.focus();
      searchRef.current.select();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);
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
  const list = o.drives.filter((d) => (filter === 'all' || (filter === 'attention' ? attention.includes(d) : filter === 'ssd' ? d.type === 'ssd' || d.type === 'nvme' : d.type === filter))
    && (!s || [d.label, d.model, d.serial, d.device, d.host_name, d.location].some((x) => String(x || '').toLowerCase().includes(s))));
  // Always offered, so the filter doesn't change shape with the drives you have. SSD includes NVMe drives (they are SSDs).
  const types = ['hdd', 'ssd', 'nvme'];
  const KIND = { hdd: 'hard drives', ssd: 'SSDs', nvme: 'NVMe drives', attention: 'drives that need attention' };
  // Pressing a count in the strip shows its drives in the list below.
  const show = (f) => {
    setFilter(f); setSearch('');
    listRef.current?.scrollIntoView({ behavior: reducedMotion() ? 'auto' : 'smooth', block: 'start' });
  };
  const refresh = async () => {
    try { for (const h of o.hosts.filter((x) => !x.disabled)) await api(`api/hosts/${h.id}/refresh`, { method: 'POST' }); toast('Reading all hosts now', 'positive'); }
    catch (e) { toast(e.message, 'negative'); }
  };

  return (
    <>
      <JoinRequests />
      <div class="title-row">
        <div>
          <h1>Status</h1>
          {online < o.hosts.length && <p class="verdict unhealthy"><i aria-hidden="true" />{o.hosts.length - online} host{o.hosts.length - online === 1 ? '' : 's'} not reporting</p>}
        </div>
        {can('operator') && <div class="actions"><BusyButton class="btn" onClick={refresh}><Icon name="refresh" size={16} />Read All Now</BusyButton></div>}
      </div>
      <div class="strip" style={{ '--n': 5 }}>
        <Cell show={show} label="Drives" value={c.total} to="all" hint="Show all drives">{c.missing ? <em>{c.missing} missing</em> : null}</Cell>
        <Cell label="Healthy" value={c.healthy} tone="healthy" />
        <Cell show={show} label="Replace Soon" value={c.replace_soon} tone="replace_soon" to="attention" hint="Show drives that need attention" />
        <Cell show={show} label="Unhealthy" value={c.unhealthy} tone="unhealthy" to="attention" hint="Show drives that need attention" />
        <Cell label="Self-Tests Running" value={c.running} />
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

      <div class="section-row" ref={listRef}>
        <h2>All Drives</h2>
        <div class="toolbar">
          <label class="search">
            <Icon name="search" size={16} />
            <input ref={searchRef} class="input" placeholder="Search Drives" aria-label="Search Drives" aria-keyshortcuts="/" value={search}
              onInput={(e) => setSearch(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && search) { e.preventDefault(); setSearch(''); } }} />
            {search ? <button type="button" class="clear" aria-label="Clear Search" onClick={() => { setSearch(''); searchRef.current?.focus(); }}><Icon name="close" size={14} /></button> : <kbd aria-hidden="true">/</kbd>}
          </label>
          <Seg value={filter} onChange={setFilter} label="Show" options={[{ value: 'all', label: 'All' }, { value: 'attention', label: 'Needs Attention' }, ...types.map((t) => ({ value: t, label: { hdd: 'HDD', ssd: 'SSD', nvme: 'NVMe' }[t] }))]} />
        </div>
      </div>
      <div class="panel">
        {!o.drives.length ? (
          <Empty icon="drive" title="No Drives Yet" action={can('admin') ? <a class="btn primary small" href="#/agents/add"><Icon name="plus" size={16} />Add Agent</a> : null}>
            {o.hosts.some((h) => h.local && h.error) ? o.hosts.find((h) => h.local).error : 'No drives yet. Add Agent to connect your first host, or give this server access to its own drives.'}
          </Empty>
        ) : list.length ? <DriveTable drives={list} /> : <Empty icon="search" title="No Matches">{s ? 'No drives match this search.' : `No ${KIND[filter] || 'drives'} yet.`}</Empty>}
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
          <div class="section-row"><h2>Recent Activity</h2><a class="btn small" href="#/alerts">See All</a></div>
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

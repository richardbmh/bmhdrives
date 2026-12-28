// Every drive on every host, at a glance: counts, what needs attention, then the full list.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, driveIcon } from '../icons.jsx';
import { Chassis } from '../bays.jsx';
import { JoinRequests } from '../joins.jsx';
import { HostLogo, HostIcon } from '../brands.jsx';
import { useApp, useLoad, Empty, GRADE, Seg, bytes, age, temp, ago, dateStr, daysUntil, toast, dateTime, Pill, osLine, Ago, Skeleton, BusyButton, countOf, intoGroups, GroupHead } from '../ui.jsx';
import { reducedMotion } from '../theme.js';
import { badPools, fullPools, poolTitle, busyPools, progressLine } from '../pools.js';

export function DriveCell({ d, brief, withType = brief }) {
  const tone = d.missing ? 'missing' : d.grade || '';
  return (
    <span class="drive-cell" title={[d.label || d.model, d.label ? d.model : null, d.device].filter(Boolean).join(' · ') || undefined}>
      <span class={`drive-ico ${tone}`}><Icon name={driveIcon(d.type)} size={18} /></span>
      <span><span class="main">{d.label || d.model || 'Unknown Drive'}</span><span class="sub">{(brief && d.label ? [d.model] : [d.label ? d.model : null, d.device, withType && (d.virtual ? 'Virtual' : KIND_NAME[d.type])]).filter(Boolean).join(' · ')}</span></span>
    </span>
  );
}

// What the drive is doing now. Its health is a column of its own.
const STATUS = (d, quiet) => (d.missing ? ['negative', 'Missing', 0] : quiet?.has(d.host_id) ? ['negative', 'Host Offline', 1] : d.error ? ['warning', 'Read Error', 2]
  : d.test_stuck ? ['warning', 'Test Stuck', 3] : d.test_running ? ['info', `Testing${d.test_remaining != null ? ` ${100 - d.test_remaining}%` : ''}`, 3] : d.asleep ? ['', 'Asleep', 4] : d.grade ? ['positive', 'Online', 5] : ['', 'Waiting', 6]);
const KIND_NAME = { hdd: 'Hard Drive', ssd: 'SSD', nvme: 'NVMe' };

export function LastTest({ t, supported }) {
  if (supported === false) return <span class="faint">No self-tests</span>;
  if (!t) return <span class="faint">Never</span>;
  const name = { short: 'Short', long: 'Long', conveyance: 'Conveyance', offline: 'Offline' }[t.kind] || 'Test';
  const tone = t.status === 'passed' ? 'positive' : t.status === 'failed' ? 'negative' : 'warning';
  // "Passed", and under it "Short, 20 hours ago".
  return <span class="last-test"><Pill tone={tone} icon={t.status === 'passed' ? 'check' : t.status === 'failed' ? 'alert' : 'close'}>{t.status === 'passed' ? 'Passed' : t.status === 'failed' ? 'Failed' : 'Stopped'}</Pill><span class="sub">{name}{t.finished_at ? <>, <Ago ts={t.finished_at} short /></> : null}</span></span>;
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
const RANK = (d) => ({ unhealthy: 1, replace_soon: 2, healthy: 4 }[d.grade] || 5);
const TEST_RANK = { failed: 0, aborted: 1, passed: 2 };
const SORTS = {
  drive: { label: 'Drive', key: (d) => String(d.label || d.model || '').toLowerCase(), dir: 1 },
  host: { label: 'Host', key: (d) => String(d.host_name || '').toLowerCase(), dir: 1 },
  type: { label: 'Type', key: (d) => KIND_NAME[d.type] || null, dir: 1 },
  status: { label: 'Status', key: (d) => STATUS(d)[2], dir: 1 },
  health: { label: 'Health', key: RANK, dir: 1 },
  test: { label: 'Last Self-Test', key: (d) => (d.last_test ? TEST_RANK[d.last_test.status] ?? 1 : null), dir: 1 },
  temp: { label: 'Temp', key: (d) => d.temp, dir: -1, right: true },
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

export function DriveTable({ drives, showHost = true, groups = null, why = null, quiet = null, hosts = null, pool = null }) {
  const { unit } = useApp();
  const go = (d) => { location.hash = `#/d/${d.id}`; };
  const [sort, setSort] = useState(readSort);
  const body = useRef();
  const first = useRef(null);
  // Rows glide to their new places when the order changes (record where they were, then animate
  // each one from there to where it lands).
  const onSort = (by) => {
    if (body.current && !reducedMotion()) first.current = new Map([...body.current.querySelectorAll('tr[data-id]')].map((tr) => [tr.dataset.id, tr.getBoundingClientRect().top]));
    const c = SORTS[by];
    const next = sort?.by !== by ? { by, dir: c.dir } : sort.dir === c.dir ? { by, dir: -c.dir } : null;
    setSort(next);
    try { next ? localStorage.setItem(SORT_KEY, JSON.stringify(next)) : localStorage.removeItem(SORT_KEY); } catch { /* private mode */ }
  };
  useLayoutEffect(() => {
    const f = first.current;
    first.current = null;
    if (!f || !body.current) return;
    for (const tr of body.current.querySelectorAll('tr[data-id]')) {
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
  const Row = (d) => (
    <tr class={`link ${flash?.has(d.id) ? 'changed' : ''}`} key={d.id} data-id={d.id} tabIndex={0} onClick={() => go(d)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(d); } }}>
      <td><DriveCell d={d} brief={showHost} withType /></td>
      {showHost && <td class="muted"><span class="host-name">{hosts?.get(d.host_id) && <HostIcon h={hosts.get(d.host_id)} size={14} />}{d.host_name}</span></td>}
      <td class="status-cell"><Pill tone={STATUS(d, quiet)[0]}>{STATUS(d, quiet)[1]}</Pill></td>
      <td class={why?.(d) || pool?.get(d.id) ? 'wrap' : ''}>{pool?.get(d.id) ? <><Pill tone="negative">{pool.get(d.id)}</Pill><span class="sub">{GRADE[d.grade] ? `The drive itself reads ${GRADE[d.grade].label.toLowerCase()}` : 'Not graded'}</span></> : d.virtual ? <span class="muted" title="A virtual machine's disk: its health comes from the drive behind it">Virtual Disk</span> : GRADE[d.grade] ? <Pill tone={GRADE[d.grade].tone}>{GRADE[d.grade].label}</Pill> : <span class="faint">Not Graded</span>}{why?.(d) ? <span class={`sub ${/^(Degraded|Faulted|Removed|Unavail|Offline)\b/.test(why(d)) ? 'neg-text' : ''}`}>{why(d)}</span> : d.model_rate?.level === 'high' && !d.missing ? <span class="sub" title={`Backblaze Drive Stats: ${d.model_rate.afr.toFixed(2)}% a year, ${d.model_rate.ratio} times their average`}>Model fails often</span> : null}</td>
      <td class="right num">{temp(d.temp, unit)}</td>
      <td class="right num">{bytes(d.capacity, 1)}</td>
      <td class="right num hide-lg">{age(d.power_on_hours)}</td>
      <td><LastTest t={d.last_test} supported={d.tests_supported} /></td>
      {!showHost && <td class="hide-sm"><Warranty d={d} /></td>}
    </tr>
  );
  return (
    <div class="table-wrap">
      <table class={`rows drives-table ${groups ? 'grouped' : ''}`} ref={body}>
        <thead><tr>
          <SortHead by="drive" sort={sort} onSort={onSort} />
          {showHost && <SortHead by="host" sort={sort} onSort={onSort} />}
          <SortHead by="status" sort={sort} onSort={onSort} />
          <SortHead by="health" sort={sort} onSort={onSort} />
          <SortHead by="temp" sort={sort} onSort={onSort} />
          <SortHead by="size" sort={sort} onSort={onSort} />
          <SortHead by="hours" sort={sort} onSort={onSort} class="hide-lg" />
          <SortHead by="test" sort={sort} onSort={onSort} />{!showHost && <th class="hide-sm">Warranty</th>}
        </tr></thead>
        {groups ? intoGroups(rows, groups).map((g) => <tbody key={g.id}><GroupHead g={g} cols={9} />{g.rows.map(Row)}</tbody>) : <tbody>{rows.map(Row)}</tbody>}
      </table>
    </div>
  );
}

export function EventRow({ e, brief }) {
  // On the dashboard, one line under the title: the first thing the message says, without where or what to do.
  const msg = brief ? String(e.message || '').split('\n').find((l) => l && !/^Location: /.test(l)) : e.message;
  return (
    <div class={`event-row${brief ? ' brief' : ''}`}>
      <span class={`dot ${e.level}`} />
      <div><strong>{e.title}</strong>{msg && <p>{msg}</p>}</div>
      <time>{ago(e.ts)}</time>
    </div>
  );
}

// How many drives are in each grade, as one bar. Pressing Needs Attention's part of the line shows them.
function HealthLine({ c, stuck = 0 }) {
  const n = (x) => `${(x / c.total) * 100}%`;
  // A stuck test isn't counted as running: it's said apart.
  const run = Math.max(0, (c.running || 0) - stuck);
  const tests = [run && `${run} self-test${run === 1 ? '' : 's'} running`, stuck && `${stuck} stuck`].filter(Boolean).join(', ');
  return (
    <section class="score-line" aria-label="Drive health">
      <div class="score-now"><strong class="num">{c.healthy}<small> of {c.total}</small></strong><span>Drives Healthy{tests ? <><br />{run ? tests : `${stuck} self-test${stuck === 1 ? '' : 's'} stuck`}</> : null}</span></div>
      <div class="score-bar parts" aria-hidden="true">
        <i class="g-a" style={{ width: n(c.healthy) }} />{c.replace_soon > 0 && <i class="g-c" style={{ width: n(c.replace_soon) }} />}{c.unhealthy > 0 && <i class="g-f" style={{ width: n(c.unhealthy) }} />}
      </div>
      {c.replace_soon + c.unhealthy + c.missing > 0 && <span class="score-after parts">{[[c.unhealthy, 'unhealthy', 'g-f'], [c.replace_soon, 'replace soon', 'g-c'], [c.missing, 'missing', '']].filter(([x]) => x).map(([x, l, g]) => <span key={l}><i class={g} />{x} {l}</span>)}</span>}
    </section>
  );
}

// What the drives draw, from Settings → General → Power's estimates, how many hard drives sleep, and the ones that
// never do (on hosts that leave sleeping drives asleep).
function PowerSummary({ drives }) {
  const { prefs } = useApp();
  const q = useLoad(() => api('api/power'), [], { every: 300000, live: ['drives'] });
  const p = q.data;
  if (!p || !p.drives.length) return null;
  const money = (v) => new Intl.NumberFormat(undefined, { style: 'currency', currency: p.currency || prefs?.powerCurrency || 'USD' }).format(v);
  const never = p.never_sleeps.map((id) => drives.find((d) => d.id === id)).filter(Boolean);
  const tiles = [
    ['Estimated Draw', `${fmtW(p.watts)} W`, `${p.drives.length} drive${p.drives.length === 1 ? '' : 's'}`],
    ['A Month', p.cost_month != null ? money(p.cost_month) : `${fmtW(p.kwh_month)} kWh`, p.cost_month != null ? `${fmtW(p.kwh_month)} kWh` : 'Set a price in Settings → General → Power'],
    p.hard_drives > 0 && ['Hard Drives Asleep', `${p.asleep_now} of ${p.hard_drives}`, p.watched ? 'At their last reading' : 'Not watched: drives are read awake'],
  ].filter(Boolean);
  return (
    <section class="power-summary">
      <div class="section-row"><h2>Power</h2></div>
      <div class={`facts even half-${Math.ceil(tiles.length / 2)}`} style={{ '--n': tiles.length, '--half': Math.ceil(tiles.length / 2) }}>
        {tiles.map(([k, v, sub]) => <div key={k}><span>{k}</span><strong>{v}</strong>{sub && <em>{sub}</em>}</div>)}
      </div>
      {never.length > 0 && <div class="reason info reasons"><Icon name="bolt" /><span>{never.length === 1 ? `${never[0].label || never[0].model} on ${never[0].host_name} hasn’t` : `${never.length} hard drives haven’t`} spun down in the last 7 days{never.length > 1 ? `: ${never.slice(0, 4).map((d) => d.label || d.model).join(', ')}${never.length > 4 ? ' and more' : ''}` : ''}. <a href={`#/d/${never[0].id}`}>See {never.length === 1 ? 'it' : 'the first'}</a></span></div>}
    </section>
  );
}
const fmtW = (v) => new Intl.NumberFormat(undefined, { maximumFractionDigits: v >= 100 ? 0 : 1 }).format(v || 0);

const DRIVE_FILTERS = ['all', 'attention', 'hdd', 'ssd', 'nvme'];
const driveParams = () => new URLSearchParams(location.hash.split('?')[1] || '');

export function Overview() {
  const { can } = useApp();
  const q = useLoad(() => api('api/overview'), [], { every: 60000, live: ['drives', 'tests', 'events', 'schedules'] });
  // In the address, so Back and a bookmark keep them: #/?show=ssd&q=patriot
  const [filter, setFilterState] = useState(() => DRIVE_FILTERS.includes(driveParams().get('show')) ? driveParams().get('show') : 'all');
  const [search, setSearchState] = useState(() => driveParams().get('q') || '');
  const keep = (f, q) => { const p = new URLSearchParams(); if (f !== 'all') p.set('show', f); if (q.trim()) p.set('q', q.trim()); const x = p.toString(); try { history.replaceState(null, '', x ? `#/?${x}` : '#/'); } catch { /* sandboxed */ } };
  const setFilter = (f) => { setFilterState(f); keep(f, search); };
  const setSearch = (v) => { setSearchState(v); keep(filter, v); };
  const searchRef = useRef();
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
  if (!o) return q.error ? <div class="empty"><strong>Couldn’t Load Drives</strong><span>{q.error}</span></div> : <Skeleton rows={8} action filters cols={6} />;
  const c = o.counts;
  const online = o.hosts.filter((h) => !h.offline && h.last_seen).length;
  const trending = (d) => d.trends?.find((t) => t.level === 'warning');
  // "Unhealthy in about 5 weeks at this pace": the nearest projected step to a worse grade.
  const ORDER = ['healthy', 'replace_soon', 'unhealthy'];
  const nextStep = (d) => (d.trends || []).filter((t) => t.eta_days != null && t.eta_days <= 365 && ORDER.indexOf(t.eta_grade) > ORDER.indexOf(d.grade)).sort((a, b) => a.eta_days - b.eta_days)[0];
  const attention = o.drives.filter((d) => !d.virtual && (d.missing || d.grade === 'unhealthy' || d.grade === 'replace_soon' || trending(d)))
    .sort((a, b) => (b.grade === 'unhealthy') - (a.grade === 'unhealthy') || b.missing - a.missing || (b.grade === 'replace_soon') - (a.grade === 'replace_soon'));
  const s = search.trim().toLowerCase();
  const list = o.drives.filter((d) => (filter === 'all' || (filter === 'attention' ? attention.includes(d) : !d.virtual && d.type === filter))
    && (!s || [d.label, d.model, d.serial, d.device, d.host_name, d.location].some((x) => String(x || '').toLowerCase().includes(s))));
  // Always offered, so the filter doesn't change shape with the drives you have. SSD is SATA and SAS SSDs: NVMe drives have their own,
  // and a virtual machine's disks show only under All.
  const types = ['hdd', 'ssd', 'nvme'];
  const KIND = { hdd: 'hard drives', ssd: 'SSDs', nvme: 'NVMe drives', attention: 'drives that need attention' };
  const reason = (d) => (d.missing ? 'Not in its host’s last report' : d.grade === 'healthy' ? trending(d)?.title && `Trending worse: ${trending(d).title.toLowerCase()}` : (d.reasons?.find((r) => r.level === d.grade) || d.reasons?.[0])?.text);
  const why = (d) => { if (!attention.includes(d)) return null; const n = !d.missing && nextStep(d); return [reason(d), n && `${n.eta_grade === 'unhealthy' ? 'Unhealthy' : 'Replace Soon'} in ${n.eta_text} at this rate`].filter(Boolean).join('. '); };
  const worst = attention[0];
  // A degraded pool or array comes first: it's a drive problem the drives' own grades can miss.
  const pools = badPools(o.hosts);
  const poolNote = pools.length ? `${poolTitle(pools[0].pool)} on ${pools[0].host.name} is ${String(pools[0].pool.health).toLowerCase()}${pools.length > 1 ? `, and ${countOf(pools.length - 1, 'other pool')} ${pools.length === 2 ? 'isn’t' : 'aren’t'} healthy` : ''}. ` : '';
  const full = fullPools(o.hosts).filter(({ pool }) => !pools.some((x) => x.pool === pool));
  const fullNote = full.length ? `${poolTitle(full[0].pool)} on ${full[0].host.name} is ${Math.round((full[0].pool.used / full[0].pool.size) * 100)}% full${full.length > 1 ? `, and ${countOf(full.length - 1, 'other pool')} ${full.length === 2 ? 'is' : 'are'} nearly full` : ''}. ` : '';
  // The pools have their own banners just below, so the first line is about the drives.
  const lede = !c.total ? poolNote + fullNote : (worst ? `${countOf(attention.length, 'drive')} need${attention.length === 1 ? 's' : ''} attention. Start with ${worst.label || worst.model} on ${worst.host_name}.` : pools.length || full.length ? 'The drives themselves are healthy.' : 'Every drive is healthy.');
  const rank = new Map(attention.map((d, i) => [d.id, i]));
  const ordered = [...list].sort((x, y) => (rank.get(x.id) ?? 999) - (rank.get(y.id) ?? 999));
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
          <p class="lede">{lede}{online < o.hosts.length && <span class="neg-text"> {countOf(o.hosts.length - online, 'host')} {o.hosts.length - online === 1 ? 'isn’t' : 'aren’t'} reporting.</span>}</p>
        </div>
        {o.drives.length > 0 && <div class="actions"><a class="btn" href="#/plan"><Icon name="calendar" size={16} />Replacement Plan</a>{can('operator') && <BusyButton class="btn" onClick={refresh}><Icon name="refresh" size={16} />Read All Now</BusyButton>}</div>}
      </div>
      {pools.map(({ host, pool }) => (
        <div class="reason unhealthy reasons" key={host.id + pool.name}><Icon name="alert" /><span>{poolTitle(pool)} on {host.name} is {String(pool.health).toLowerCase()}. <a href={`#/h/${host.id}`}>Open {host.name}</a></span></div>
      ))}
      {fullPools(o.hosts).filter(({ pool }) => !pools.some((x) => x.pool === pool)).map(({ host, pool }) => (
        <div class="reason replace_soon reasons" key={`full-${host.id}${pool.name}`}><Icon name="alert" /><span>{poolTitle(pool)} on {host.name} is {Math.round((pool.used / pool.size) * 100)}% full. <a href={`#/h/${host.id}`}>Open {host.name}</a></span></div>
      ))}
      {busyPools(o.hosts, { rebuildsOnly: true }).map(({ host, pool }) => (
        <div class="reason info reasons rebuild-note" key={`rb-${host.id}${pool.name}`}><Icon name="refresh" /><span>{poolTitle(pool)} on {host.name}: {progressLine(pool.rebuild).replace(/^./, (x) => x.toLowerCase())}. <a href={`#/h/${host.id}`}>Open {host.name}</a></span>{pool.rebuild.percent != null && <span class="progress"><i style={{ width: `${pool.rebuild.percent}%` }} /></span>}</div>
      ))}
      {c.total > 0 && <HealthLine c={c} stuck={o.drives.filter((d) => d.test_stuck).length} />}
      {o.drives.length > 0 && <div class="filters">
          <label class="search">
            <Icon name="search" size={16} />
            <input ref={searchRef} class="input" placeholder="Search Drives" aria-label="Search Drives" aria-keyshortcuts="/" value={search}
              onInput={(e) => setSearch(e.currentTarget.value)}
              onKeyDown={(e) => { if (e.key === 'Escape' && search) { e.preventDefault(); setSearch(''); } }} />
            {search ? <button type="button" class="clear" aria-label="Clear Search" onClick={() => { setSearch(''); searchRef.current?.focus(); }}><Icon name="close" size={14} /></button> : <kbd aria-hidden="true">/</kbd>}
          </label>
          <Seg value={filter} onChange={setFilter} label="Show" options={[{ value: 'all', label: 'All' }, { value: 'attention', label: 'Needs Attention' }, ...types.map((t) => ({ value: t, label: { hdd: 'HDD', ssd: 'SSD', nvme: 'NVMe' }[t] }))]} />
      </div>}
      <div class="panel">
        {!o.drives.length ? (
          <Empty icon="drive" title="No Drives Yet" action={can('admin') ? <a class="btn primary small" href="#/hosts/add"><Icon name="plus" size={16} />Add Host</a> : null}>
            {o.hosts.some((h) => h.local && h.error) ? o.hosts.find((h) => h.local).error : 'Add a host, or give this server access to its own drives.'}
          </Empty>
        ) : list.length ? <DriveTable drives={ordered} hosts={new Map(o.hosts.map((h) => [h.id, h]))} why={why} quiet={new Set(o.hosts.filter((h) => h.offline).map((h) => h.id))} groups={[['attention', 'Needs Attention', (d) => attention.includes(d)], ['healthy', 'Healthy', (d) => d.grade === 'healthy' && !d.virtual], ['virtual', 'Virtual Disks', (d) => d.virtual], ['waiting', 'Waiting For A Reading', () => true]]} /> : <Empty icon={filter === 'attention' && !s ? 'check' : 'search'} title={filter === 'attention' && !s ? 'All Healthy' : 'No Matches'}>{s ? 'No drives match this search.' : filter === 'attention' ? 'No drive needs attention.' : `No ${KIND[filter] || 'drives'} yet.`}</Empty>}
      </div>

      {o.drives.length > 0 && <PowerSummary drives={o.drives} />}

      <div class={o.recent.length > 0 && o.hosts.some((h) => h.layout) ? 'duo' : ''}>
      {o.hosts.some((h) => h.layout) && (
        <section>
          <div class="section-row"><h2>Bays</h2></div>
          <div class="enclosures">
            {o.hosts.filter((h) => h.layout).map((h) => {
              const mine = o.drives.filter((d) => d.host_id === h.id);
              const bad = mine.filter((d) => d.missing || d.grade === 'unhealthy' || d.grade === 'replace_soon').length;
              return (
                <a class="enclosure-card" key={h.id} href={`#/h/${h.id}`}>
                  <div class="enc-top"><strong class="host-name"><HostIcon h={h} size={16} />{h.name}</strong>{bad ? <span class="pill warning">{bad} Need Attention</span> : <span class="pill positive">Healthy</span>}</div>
                  <Chassis layout={h.layout} drives={mine} size="card" title={h.layout.model || null} />
                </a>
              );
            })}
          </div>
        </section>
      )}
      {o.recent.length > 0 && (
        <section>
          <div class="section-row"><h2>Recent Notifications</h2><a class="btn small quiet" href="#/alerts">See All</a></div>
          <div class="panel">{o.recent.slice(0, 6).map((e) => <EventRow key={e.id} e={e} brief />)}</div>
        </section>
      )}
      </div>
    </>
  );
}

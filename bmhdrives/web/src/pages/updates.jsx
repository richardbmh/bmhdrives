// Updates: every host's OS and package updates, the known vulnerabilities in what it runs, and updates
// run from here: one host, many in turn (Update All), or on a schedule (Automatic Updates). A host runs
// them only when allowed twice: on the machine itself (its agent's settings) and here. One host's
// updates are the Updates tab of its page (HostUpdates).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { HostLogo } from '../brands.jsx';
import { PostureHero, HostPosture, Precheck, GradeBadge } from './posture.jsx';
import { useApp, useLoad, Empty, Pill, Field, Text, Select, Seg, SwitchRow, Section, Modal, toast, ago, dateTime, osLine, Count, Skeleton, BusyButton, KindSeg, kindLabel, useSort, useConfirmPassword, CodeBlock } from '../ui.jsx';
import { hostCommand } from './agents.jsx';

export const UPDATE_STATE = {
  vulnerable: ['negative', 'shield', 'Vulnerable'],
  security: ['warning', 'shield', 'Security Updates Waiting'],
  reboot: ['warning', 'refresh', 'Restart Needed'],
  behind: ['', 'download', 'Updates Waiting'],
  current: ['positive', 'check', 'Up To Date'],
  waiting: ['', 'clock', 'Not Checked'],
  agent_old: ['', 'alert', 'Agent Too Old'],
  unsupported: ['', 'eye', 'Not Checked'],
};
export const UpdateState = ({ s }) => { const [tone, icon, label] = UPDATE_STATE[s.state] || UPDATE_STATE.unsupported; return <Pill tone={tone} icon={icon}>{label}</Pill>; };
const MANAGER = { apt: 'APT', dnf: 'DNF', yum: 'YUM', apk: 'APK', pacman: 'pacman', zypper: 'zypper', windows: 'Windows Update', softwareupdate: 'Software Update', truenas: 'TrueNAS', unraid: 'Unraid' };
const SEV = { critical: ['negative', 'Critical'], high: ['negative', 'High'], medium: ['warning', 'Medium'], low: ['', 'Low'] };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const virtLabel = (v) => (v?.kind === 'vm' || v?.kind === 'container' ? kindLabel(v.kind, v.type) : null);
const notChecked = (s) => (s.state === 'agent_old' ? 'Update the agent to check' : s.reason === 'container' ? 'The agent runs in a container' : s.reason === 'homeassistant' ? 'Updated by Home Assistant' : s.state === 'waiting' ? 'Checks soon after the agent starts' : 'Not checked');
export const autoLine = (a) => (a?.enabled ? `${a.mode === 'all' ? 'All' : 'Security'} updates ${a.frequency === 'daily' ? 'daily' : a.frequency === 'weekly' ? `on ${WEEKDAYS[a.weekday]}s` : a.monthday ? `on day ${a.monthday} monthly` : `on the first ${WEEKDAYS[a.weekday]} monthly`} at ${a.time}${a.reboot === 'if-needed' ? ', restarting if needed' : ''}` : null);

function VulnCell({ v }) {
  if (!v?.total) return <span class="faint">None known</span>;
  return (
    <span class="vuln-cell">
      {v.kev > 0 && <Pill tone="negative" icon="alert">{v.kev} Exploited</Pill>}
      {v.critical > 0 && <Pill tone="negative">{v.critical} Critical</Pill>}
      {v.high > 0 && <Pill tone="warning">{v.high} High</Pill>}
      {!v.kev && !v.critical && !v.high && <span class="muted">{v.total} lower</span>}
    </span>
  );
}

function Cell({ label, value, tone, on, active, hint, children }) {
  const go = on && value > 0;
  return (
    <div class={`${go ? 'go' : ''} ${active ? 'on' : ''}`} {...(go ? { role: 'button', tabIndex: 0, title: hint, 'aria-pressed': active, onClick: on, onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); on(); } } } : {})}>
      <span>{label}</span><strong class={value ? tone || '' : 'zero'}><Count value={value} /></strong>{children}
    </div>
  );
}

// Worst first: what needs doing now sorts to the top.
const STATE_RANK = { vulnerable: 0, security: 1, reboot: 2, behind: 3, current: 4, waiting: 5, agent_old: 6, unsupported: 7 };
const KIND_RANK = { machine: 0, vm: 1, container: 2 };
const COLS = {
  host: { label: 'Host', key: (h) => h.name.toLowerCase(), dir: 1 },
  status: { label: 'Status', key: (h) => STATE_RANK[h.state] ?? 9, dir: 1 },
  updates: { label: 'Updates', key: (h) => (h.pending == null ? null : h.security * 10000 + h.pending), dir: -1, right: true },
  vulns: { label: 'Vulnerabilities', key: (h) => (h.vulns?.total ? h.vulns.kev * 1e6 + h.vulns.critical * 1e4 + h.vulns.high * 100 + h.vulns.total / 1000 : 0), dir: -1 },
  type: { label: 'Type', key: (h) => (h.kind ? KIND_RANK[h.kind] * 100 + (h.virt?.type ? h.virt.type.charCodeAt(0) / 1000 : 0) : null), dir: 1 },
  score: { label: 'Score', key: (h) => (h.posture?.scored ? h.posture.score : null), dir: 1 },
  remote: { label: 'Remote Updates', key: (h) => remoteRank(h), dir: 1 },
};

// Whether this host takes updates from here: it has to be allowed on the machine and in BmhDrives.
const remoteRank = (h) => (h.auto?.enabled ? 0 : h.allowed_here && h.allowed_there ? 1 : h.allowed_here || h.allowed_there ? 2 : 3);
function RemoteCell({ h }) {
  const two = (main, sub, title, faint) => <span title={title}><span class={faint ? 'faint' : ''}>{main}</span>{sub && <span class="sub faint">{sub}</span>}</span>;
  if (h.state === 'agent_old') return two('—', 'Agent too old', null, true);
  if (h.manager && h.installs === false) return two('Report Only', h.manager === 'truenas' ? 'In TrueNAS' : h.manager === 'unraid' ? 'In Unraid' : null, h.why_not, true);
  if (h.auto?.enabled) return two(<><Icon name="clock" size={14} /> Automatic</>, `${h.auto.mode === 'all' ? 'All' : 'Security'}, ${h.auto.frequency}`, autoLine(h.auto));
  if (h.allowed_here && h.allowed_there) return two('Manual', h.allowed_modes?.length === 1 ? 'Security only' : null);
  if (h.allowed_here) return two('Host Must Allow', 'Command on its page', 'Allowed here, but not yet on the machine', true);
  return two('Off', null, null, true);
}

const usePassword = () => useConfirmPassword('Updates install as root, so BmhDrives asks again');

const STRIP_LABEL = { current: 'Up To Date', behind: 'Updates Waiting', security: 'Security Updates', vulnerable: 'Vulnerable', reboot: 'Restart Needed', unchecked: 'Not Checked' };
const FILTERS = { all: () => true, attention: (s) => ['vulnerable', 'security', 'reboot'].includes(s.state), behind: (s) => ['vulnerable', 'security', 'reboot', 'behind'].includes(s.state), current: (s) => s.state === 'current', unchecked: (s) => ['waiting', 'agent_old', 'unsupported'].includes(s.state), vulnerable: (s) => s.state === 'vulnerable', security: (s) => s.security > 0, reboot: (s) => s.reboot?.required, auto: (s) => s.auto?.enabled };

export function Updates() {
  const { can } = useApp();
  const q = useLoad(() => api('api/updates'), [], { every: 30000, live: ['updates', 'drives'] });
  const [filter, setFilter] = useState('all');
  const [kind, setKind] = useState(() => localStorage.getItem('bmhdrives.updatesKind') || 'all');
  const pickKind = (k) => { setKind(k); try { localStorage.setItem('bmhdrives.updatesKind', k); } catch { /* private mode */ } };
  const [search, setSearch] = useState('');
  const [dialog, setDialog] = useState(null); // { host } or { all: true }
  const { apply, Head } = useSort('bmhdrives.updatesSort', COLS);
  if (!q.data) return q.error ? <div class="empty"><strong>Couldn’t Load Updates</strong><span>{q.error}</span></div> : <Skeleton tiles={6} rows={6} />;
  const { hosts, counts } = q.data;
  const toggle = (f) => setFilter(filter === f ? 'all' : f);
  const shown = apply(hosts.filter(FILTERS[filter] || FILTERS.all).filter((h) => kind === 'all' || h.kind === kind).filter((h) => !search || `${h.name} ${h.os} ${h.hostname}`.toLowerCase().includes(search.toLowerCase())));
  const checkAll = async () => { try { const r = await api('api/updates/check', { method: 'POST' }); toast(`Asked ${r.asked} host${r.asked === 1 ? '' : 's'} to check for updates`); } catch (e) { toast(e.message, 'negative'); } };
  const go = (h) => { location.hash = `#/h/${h.id}/updates`; };
  const anyCan = hosts.some((h) => h.can_update && (h.pending || h.security));
  const nSec = hosts.filter((h) => h.security > 0).length;
  const nReboot = hosts.filter((h) => h.reboot?.required).length;
  const nUnchecked = hosts.filter(FILTERS.unchecked).length;
  return (
    <>
      <div class="title-row">
        <h1>Updates</h1>
        <div class="actions">
          {can('operator') && <BusyButton class="btn" onClick={checkAll}><Icon name="refresh" size={16} />Check All</BusyButton>}
          {can('admin') && <button class="btn primary" disabled={!anyCan} title={anyCan ? '' : 'No host can be updated from here now'} onClick={() => setDialog({ all: true })}><Icon name="download" size={16} />Update All…</button>}
        </div>
      </div>
      <PostureHero posture={q.data.posture} alerts={q.data.alerts} onInstall={(id) => { const h = hosts.find((x) => x.id === id); if (h) setDialog({ host: h }); }} />
      <div class="strip" style={{ '--n': nUnchecked ? 6 : 5 }}>
        <Cell label="Up To Date" value={counts.current} tone="healthy" on={() => toggle('current')} active={filter === 'current'} hint="Show hosts that are up to date" />
        <Cell label="Updates Waiting" value={counts.behind + counts.security + counts.vulnerable} on={() => toggle('behind')} active={filter === 'behind'} hint="Show hosts with updates waiting" />
        <Cell label="Security Updates" value={nSec} tone="replace_soon" on={() => toggle('security')} active={filter === 'security'} hint="Show hosts with security updates waiting" />
        <Cell label="Vulnerable" value={counts.vulnerable} tone="unhealthy" on={() => toggle('vulnerable')} active={filter === 'vulnerable'} hint="Show hosts with urgent vulnerabilities" />
        <Cell label="Restart Needed" value={nReboot} tone="replace_soon" on={() => toggle('reboot')} active={filter === 'reboot'} hint="Show hosts waiting for a restart" />
        {nUnchecked > 0 && <Cell label="Not Checked" value={nUnchecked} on={() => toggle('unchecked')} active={filter === 'unchecked'} hint="Show hosts that aren’t checked" />}
      </div>
      <div class="panel">
        <div class="panel-head">
          <div class="search"><Icon name="search" size={16} /><input class="input" type="search" placeholder="Search hosts" aria-label="Search hosts" value={search} onInput={(e) => setSearch(e.currentTarget.value)} /></div>
          {filter !== 'all' && <button class="btn small quiet" onClick={() => setFilter('all')}><Icon name="close" size={14} />{STRIP_LABEL[filter]}</button>}
          <span class="grow" />
          {new Set(hosts.map((h) => h.kind).filter(Boolean)).size > 1 && <KindSeg value={kind} onChange={pickKind} hosts={hosts} />}
        </div>
        {!hosts.length ? <Empty icon="download" title="No Hosts Yet" action={can('admin') ? <a class="btn" href="#/hosts/add">Add Host</a> : null}>Each host’s updates show here once it has the agent.</Empty>
          : !shown.length ? <Empty icon="search" title="No Hosts Match" /> : (
            <div class="table-wrap">
              <table class="rows updates-table">
                <thead><tr><Head by="host" /><Head by="score" /><Head by="status" /><Head by="updates" /><Head by="vulns" /><Head by="type" class="hide-md" /><Head by="remote" class="hide-sm" />{can('admin') && <th class="right"><span class="sr">Action</span></th>}</tr></thead>
                <tbody>
                  {shown.map((h) => (
                    <tr key={h.id} class="link" tabIndex={0} onClick={() => go(h)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && go(h)}>
                      <td><span class="drive-cell"><HostLogo h={h} /><span><span class="main">{h.name}</span><span class="sub">{[h.kind && h.kind !== 'machine' && kindLabel(h.kind, h.virt?.type), osLine(h), h.manager && MANAGER[h.manager]].filter(Boolean).join(' · ') || 'Not reported yet'}</span></span></span></td>
                      <td><GradeBadge p={h.posture} /></td>
                      <td>{h.run ? <Pill tone="warning" icon="refresh">{h.run.status === 'running' ? 'Updating' : 'Update Queued'}</Pill> : <UpdateState s={h} />}{h.checked_at && <span class={`sub ${h.stale ? 'warn-ink' : 'faint'}`}>Checked {ago(h.checked_at)}</span>}</td>
                      <td class="right num">{h.pending == null ? <span class="faint" title={notChecked(h)}>{h.state === 'agent_old' ? '—' : notChecked(h)}</span> : h.pending ? <><strong>{h.pending}</strong>{h.security ? <span class="sub warn-ink">{h.security} security</span> : null}</> : <span class="faint">0</span>}</td>
                      <td><VulnCell v={h.vulns} /></td>
                      <td class="hide-md muted">{kindLabel(h.kind, h.virt?.type) || <span class="faint">—</span>}</td>
                      <td class="hide-sm muted"><RemoteCell h={h} /></td>
                      {can('admin') && <td class="right">{h.can_update && (h.pending || h.reboot?.required) && !h.run ? <button class="btn small" onClick={(e) => { e.stopPropagation(); setDialog({ host: h }); }}>Install</button> : null}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </div>
      {!q.data.osv && <p class="faint" style={{ marginTop: 12 }}>osv.dev lookups are off in Settings, so only Windows Update and DNF name vulnerabilities.</p>}
      {dialog?.host && <UpdateDialog host={dialog.host} onClose={() => setDialog(null)} onDone={q.reload} />}
      {dialog?.all && <UpdateAllDialog onClose={() => setDialog(null)} onDone={q.reload} />}
    </>
  );
}

// ---- one host: the Updates tab of its page ------------------------------------------------------------------
export function HostUpdates({ id, host }) {
  const { can } = useApp();
  const q = useLoad(() => api(`api/hosts/${id}/updates`), [id], { every: 15000, live: ['updates'] });
  const [dialog, setDialog] = useState(false);
  const [run, setRun] = useState(null);
  if (q.error && !q.data) return <Empty icon="alert" title="Couldn’t Load Updates">{q.error}</Empty>;
  if (!q.data) return <Skeleton tiles={4} rows={4} title={false} />;
  const d = q.data; const s = d.summary;
  const check = async () => { try { await api(`api/hosts/${s.id}/updates/check`, { method: 'POST' }); toast('Checking for updates now'); } catch (e) { toast(e.message, 'negative'); } };
  const active = s.run;
  const grade = d.posture?.scored ? ({ A: 'good', B: 'good', C: 'fair', D: 'poor', F: 'bad' })[d.posture.grade] : 'none';
  return (
    <>
      <div class="section-row tab-head">
        <div class="tab-meta">
          {active ? <Pill tone="warning" icon="refresh">{active.status === 'running' ? 'Updating' : 'Update Queued'}</Pill> : <UpdateState s={s} />}
          <span class={s.stale ? 'warn-ink' : 'muted'}>{[s.manager && MANAGER[s.manager], d.packages?.count && `${d.packages.count.toLocaleString()} packages`, s.checked_at ? `checked ${ago(s.checked_at)}${s.stale ? ': is the agent running?' : ''}` : notChecked(s)].filter(Boolean).join(' · ')}</span>
        </div>
        <div class="actions">
          {can('operator') && s.state !== 'agent_old' && <BusyButton class="btn" onClick={check}><Icon name="refresh" size={16} />Check Now</BusyButton>}
          {can('admin') && <button class="btn primary" disabled={!s.can_update || Boolean(active)} title={s.why_not || ''} onClick={() => setDialog(true)}><Icon name="download" size={16} />Install Updates…</button>}
        </div>
      </div>
      {s.error && <div class="reason replace_soon reasons"><Icon name="alert" /><span>{s.error}</span></div>}
      {active && <button type="button" class="notice warning run-notice" onClick={() => setRun(active.id)}><Icon name="refresh" size={15} />{active.status === 'running' ? 'Updating now.' : active.status === 'waiting' ? 'Waiting its turn in Update All.' : 'Waiting for the host to pick it up.'} <u>Show Output</u></button>}
      {s.pending != null && (
        <div class="strip" style={{ '--n': 4 }}>
          <div><span>Security Score</span><strong class={`grade-ink tone-${grade}`}>{d.posture?.scored ? d.posture.score : '—'}</strong><em>{d.posture?.scored ? `Grade ${d.posture.grade}${d.posture.gain ? `, +${d.posture.gain} with updates` : ''}` : 'Not scored yet'}</em></div>
          <div><span>Updates Waiting</span><strong class={s.pending ? '' : 'zero'}>{s.pending}</strong>{s.security ? <em class="warn-ink">{s.security} security{s.security_since && Date.now() - s.security_since > 86400000 ? `, for ${ago(s.security_since).replace(/ ago$/, '')}` : ''}</em> : null}</div>
          <div><span>Urgent Vulnerabilities</span><strong class={s.vulns.urgent ? 'unhealthy' : 'zero'}>{s.vulns.urgent}</strong><em>{s.vulns.total ? `${s.vulns.total} known${s.vulns.kev ? `, ${s.vulns.kev} exploited` : ''}` : 'None known'}</em></div>
          <div><span>Restart</span><strong style={{ fontSize: 18 }} class={s.reboot?.required ? 'replace_soon' : ''}>{s.reboot?.required ? 'Needed' : 'Not Needed'}</strong>{s.reboot?.reason ? <em title={s.reboot.reason}>{s.reboot.reason}</em> : null}</div>
        </div>
      )}
      <HostPosture posture={d.posture} />
      <Pending d={d} />
      <Vulns d={d} />
      <Runs runs={d.runs} onOpen={setRun} />
      {can('admin') && <Policy s={s} host={host} policy={d.policy} onChange={q.reload} />}
      {dialog && <UpdateDialog host={s} pending={d.pending} onClose={() => setDialog(false)} onDone={q.reload} />}
      {run && <RunLog id={run} onClose={() => setRun(null)} />}
    </>
  );
}

function Pending({ d }) {
  const [only, setOnly] = useState(false);
  const [more, setMore] = useState(false);
  const list = d.pending.filter((p) => !only || p.security).sort((a, b) => Number(b.security) - Number(a.security) || a.name.localeCompare(b.name));
  const shown = more ? list : list.slice(0, 25);
  return (
    <>
      <div class="section-row"><h2>Updates Waiting</h2>{d.summary.security > 0 && <Seg value={only ? 'sec' : 'all'} onChange={(v) => setOnly(v === 'sec')} label="Show" options={[{ value: 'all', label: `All ${d.pending.length}` }, { value: 'sec', label: `Security ${d.summary.security}` }]} />}</div>
      <div class="panel">
        {!d.pending.length ? <Empty icon="check" title={d.summary.checked_at ? 'Up To Date' : 'Not Checked'}>{d.summary.checked_at ? null : notChecked(d.summary)}</Empty> : (
          <div class="table-wrap">
            <table class="rows">
              <thead><tr><th>Package</th><th>Installed</th><th>New</th><th class="hide-sm">From</th><th /></tr></thead>
              <tbody>
                {shown.map((p) => (
                  <tr key={`${p.name}|${p.to}`}>
                    <td class="mono wrap">{p.name}{p.restart ? <span class="sub">Needs a restart</span> : null}</td>
                    <td class="mono muted">{p.from || (d.summary.manager === 'apt' ? <span class="faint">New</span> : '—')}</td>
                    <td class="mono">{p.to || '—'}</td>
                    <td class="hide-sm muted wrap">{p.repo || '—'}</td>
                    <td class="right">{p.security && <Pill tone="warning" icon="shield">{p.severity ? SEV[p.severity]?.[1] || 'Security' : 'Security'}</Pill>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length > shown.length && <button class="btn quiet small more" onClick={() => setMore(true)}>Show {list.length - shown.length} More</button>}
          </div>
        )}
      </div>
    </>
  );
}

const vulnLink = (v) => {
  const cve = v.aliases?.find((a) => /^CVE-/.test(a)) || (/^CVE-/.test(v.vuln_id) ? v.vuln_id : null);
  return v.source === 'osv' ? `https://osv.dev/vulnerability/${encodeURIComponent(v.vuln_id)}` : cve ? `https://www.cve.org/CVERecord?id=${encodeURIComponent(cve)}` : null;
};

function Vulns({ d }) {
  const [show, setShow] = useState(d.summary.vulns.fixable ? 'fix' : 'nofix');
  const [more, setMore] = useState(false);
  const s = d.summary;
  const list = d.vulns.filter((v) => (show === 'fix' ? v.fixed : show === 'nofix' ? !v.fixed : show === 'kev' ? v.kev : true));
  const shown = more ? list.slice(0, 1000) : list.slice(0, 25);
  return (
    <>
      <div class="section-row"><h2>Known Vulnerabilities</h2>{d.vulns_total > 0 && <Seg value={show} onChange={(v) => { setShow(v); setMore(false); }} label="Show" options={[{ value: 'fix', label: `Fix Available ${s.vulns.fixable}` }, ...(s.vulns.total - s.vulns.fixable ? [{ value: 'nofix', label: `No Fix Yet ${s.vulns.total - s.vulns.fixable}` }] : []), ...(s.vulns.kev ? [{ value: 'kev', label: `Exploited ${s.vulns.kev}` }] : []), ...(s.vulns.fixable && s.vulns.fixable < s.vulns.total ? [{ value: 'all', label: `All ${s.vulns.total}` }] : [])]} />}</div>
      <div class="panel">
        {s.vulns_error && <div class="notice warning" style={{ marginBottom: 12 }}>The last lookup on osv.dev failed: {s.vulns_error}</div>}
        {!d.vulns_total ? <Empty icon="shield" title="None Known">{d.ecosystem || ['windows', 'dnf'].includes(s.manager) ? (s.vulns_at ? `Looked up ${ago(s.vulns_at)}.` : null) : 'No vulnerability data for this system, only its security updates.'}</Empty>
          : !list.length ? <Empty icon="check" title={show === 'fix' ? 'No Fixes Out Yet' : 'None'} /> : (
            <div class="table-wrap">
              <table class="rows">
                <thead><tr><th>Vulnerability</th><th>Severity</th><th>Package</th><th class="hide-sm">Installed</th><th>Fix</th></tr></thead>
                <tbody>
                  {shown.map((v) => {
                    const href = vulnLink(v);
                    const name = v.aliases?.find((a) => /^CVE-/.test(a)) || v.vuln_id;
                    return (
                      <tr key={`${v.vuln_id}|${v.package}`}>
                        <td class="wrap"><span class="main mono">{href ? <a href={href} target="_blank" rel="noreferrer">{name}</a> : name}</span>{v.summary && <span class="sub">{v.summary}</span>}</td>
                        <td><span class="vuln-cell">{v.kev && <Pill tone="negative" icon="alert">Exploited</Pill>}{v.severity ? <Pill tone={SEV[v.severity][0]}>{SEV[v.severity][1]}{v.score ? ` ${v.score.toFixed(1)}` : ''}</Pill> : <span class="faint">Unrated</span>}</span></td>
                        <td class="mono wrap">{v.package}</td>
                        <td class="hide-sm mono muted wrap">{v.version || '—'}</td>
                        <td class="wrap">{v.fixed ? <><span class="mono">{v.fixed}</span><span class="sub">{v.fix_pending ? 'In the updates waiting' : 'Not offered here yet'}</span></> : <span class="faint">No fix yet</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              {list.length > shown.length && <button class="btn quiet small more" onClick={() => setMore(true)}>Show {Math.min(1000, list.length) - shown.length} More</button>}
            </div>
          )}
        {d.vulns_total > 0 && <p class="faint small-note">From {s.manager === 'windows' ? 'Windows Update' : ['dnf', 'yum'].includes(s.manager) ? 'the system’s advisories' : 'osv.dev'}{s.vulns.kev || d.vulns.some((v) => v.kev) ? ' and CISA’s exploited list' : ''}.</p>}
      </div>
    </>
  );
}

const RUN_STATE = { waiting: ['', 'Waiting'], queued: ['warning', 'Queued'], running: ['warning', 'Running'], done: ['positive', 'Installed'], failed: ['negative', 'Failed'], cancelled: ['', 'Cancelled'] };
const SOURCE = { manual: 'By hand', auto: 'Automatic', batch: 'Update All' };
function Runs({ runs, onOpen }) {
  if (!runs.length) return null;
  return (
    <>
      <div class="section-row"><h2>Update History</h2></div>
      <div class="panel">
        {!runs.length ? <Empty icon="clock" title="No Updates Run Yet" /> : (
          <div class="table-wrap">
            <table class="rows">
              <thead><tr><th>Started</th><th>Updates</th><th>Result</th><th class="hide-sm">By</th><th class="right hide-sm">Left After</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} class="link" tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.id)}>
                    <td class="muted">{dateTime(r.started_at || r.created_at)}</td>
                    <td>{r.mode === 'all' ? 'All' : 'Security'}{r.reboot === 'if-needed' ? <span class="sub">Restart if needed</span> : null}</td>
                    <td><Pill tone={RUN_STATE[r.status]?.[0]}>{RUN_STATE[r.status]?.[1] || r.status}</Pill>{r.message && <span class="sub wrap">{r.message}</span>}</td>
                    <td class="hide-sm muted">{SOURCE[r.source] || r.source}{r.requested_by && r.source !== 'auto' ? `, ${r.requested_by}` : ''}</td>
                    <td class="right num hide-sm">{r.after_pending ?? '—'}</td>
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

export function RunLog({ id, onClose }) {
  const q = useLoad(() => api(`api/update-runs/${id}`), [id], { every: 2000, live: ['updates'] });
  const pre = useRef();
  const r = q.data?.run;
  useEffect(() => { if (pre.current && r?.status === 'running') pre.current.scrollTop = pre.current.scrollHeight; }, [r?.log]);
  const cancel = async () => { try { await api(`api/update-runs/${id}/cancel`, { method: 'POST' }); toast('Update cancelled'); q.reload(); } catch (e) { toast(e.message, 'negative'); } };
  return (
    <Modal title={r ? `${r.mode === 'all' ? 'All Updates' : 'Security Updates'} on ${r.host_name}` : 'Update'} onClose={onClose} wide
      foot={<>{r && ['waiting', 'queued'].includes(r.status) && <BusyButton class="btn danger" onClick={cancel}>Cancel Update</BusyButton>}<span class="grow" /><button class="btn" onClick={onClose}>Close</button></>}>
      {!r ? <Skeleton tiles={0} rows={3} title={false} /> : (
        <>
          <div class="run-meta">
            <Pill tone={RUN_STATE[r.status]?.[0]}>{RUN_STATE[r.status]?.[1]}</Pill>
            <span class="muted">{SOURCE[r.source] || r.source}{r.requested_by && r.source !== 'auto' ? ` by ${r.requested_by}` : ''} · {dateTime(r.created_at)}{r.finished_at ? ` · took ${Math.max(1, Math.round(((r.finished_at - (r.started_at || r.created_at)) / 60000)))} min` : ''}</span>
          </div>
          {r.message && <p class="muted" style={{ margin: '0 0 10px' }}>{r.message}</p>}
          {r.before_pending != null && r.after_pending != null && <p class="muted" style={{ margin: '0 0 10px' }}>Waiting before: {r.before_pending} ({r.before_security} security). After: {r.after_pending} ({r.after_security ?? 0} security).</p>}
          {r.precheck && <p class="muted" style={{ margin: '0 0 10px' }}><Icon name="shield" size={13} /> Checked before installing: {r.precheck.fixes.total ? `fixes ${r.precheck.fixes.total} known vulnerabilit${r.precheck.fixes.total === 1 ? 'y' : 'ies'}` : 'fixes no known vulnerability'}; {r.precheck.scanned ? (r.precheck.remaining.length ? `the new versions have ${r.precheck.remaining.length} known (${r.precheck.introduced.filter((v) => v.kev).length} exploited, new)` : 'the new versions have no known vulnerabilities') : 'the new versions weren’t checked'}.</p>}
          <pre class="run-log" ref={pre}>{r.log || (r.status === 'waiting' ? 'Waiting for its turn…' : r.status === 'queued' ? 'Waiting for the host to pick it up…' : r.status === 'cancelled' ? 'It didn’t start.' : 'No output yet…')}</pre>
        </>
      )}
    </Modal>
  );
}

// ---- update one host ---------------------------------------------------------------------------------------
export function UpdateDialog({ host: s, pending, onClose, onDone }) {
  const [mode, setMode] = useState(s.modes.includes('security') && s.security ? 'security' : s.modes.includes('all') ? 'all' : 'security');
  const [reboot, setReboot] = useState(false);
  const [confirm, setConfirm] = useState('');
  const pw = usePassword();
  const modes = s.modes.filter((m) => !s.allowed_modes || s.allowed_modes.includes(m));
  const list = (pending || []).filter((p) => mode === 'all' || p.security);
  const count = mode === 'all' ? s.pending : s.security;
  const restarts = reboot && s.reboots !== false && !s.guests;
  const what = `${count != null ? `${count} ${mode === 'all' ? '' : 'security '}update${count === 1 ? '' : 's'}` : mode === 'all' ? 'All waiting updates' : 'The waiting security updates'} install on ${s.name} now, from its own repositories${s.manager === 'apt' && mode === 'all' ? ', keeping its configuration files' : ''}. ${restarts ? 'It restarts a minute later only if they need it.' : `It isn’t restarted${s.reboot?.required || reboot ? ', even if they need it' : ''}.`} Once started, updates can’t be stopped.`;
  const start = async () => {
    try {
      await api(`api/hosts/${s.id}/os-update`, { method: 'POST', body: { mode, reboot: reboot ? 'if-needed' : 'never', confirm, password: pw.password } });
      toast(`Updating ${s.name}`, 'positive');
      onDone?.(); onClose();
    } catch (e) { pw.clear(); toast(e.message, 'negative'); }
  };
  return (
    <Modal title={`Update ${s.name}`} onClose={onClose}
      foot={<><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" disabled={confirm.trim() !== s.name || !pw.ok} onClick={start}>{count ? `Install ${count} Update${count === 1 ? '' : 's'} Now` : 'Install Now'}</BusyButton></>}>
      <div class="form-stack">
        {modes.length > 1 && <div class="field"><span class="label">Install</span>
          <Seg value={mode} onChange={setMode} label="Install" options={[...(modes.includes('security') ? [{ value: 'security', label: `Security Updates${s.security != null ? ` (${s.security})` : ''}` }] : []), ...(modes.includes('all') ? [{ value: 'all', label: `All Updates${s.pending != null ? ` (${s.pending})` : ''}` }] : [])]} />
        </div>}
        {s.allowed_modes?.length === 1 && s.modes.includes('all') && <p class="muted" style={{ margin: 0 }}>This machine allows security updates only.</p>}
        {list.length > 0 && <ul class="pkg-preview">{list.slice(0, 10).map((p) => <li key={p.name}><span class="mono">{p.name}</span> <span class="faint">{p.to}</span></li>)}{list.length > 10 && <li class="faint">and {list.length - 10} more</li>}</ul>}
        {s.reboots === false ? <p class="muted" style={{ margin: 0 }}>This machine never restarts from BmhDrives{s.reboot?.required ? ': restart it yourself afterwards' : ''}.</p> : <SwitchRow title="Restart If Needed" desc={s.guests ? `Not while its ${s.guests} VM${s.guests === 1 ? '' : 's'} or container${s.guests === 1 ? '' : 's'} run.` : null} checked={reboot} onChange={setReboot} />}
        {count > 0 && <Precheck hostId={s.id} mode={mode} />}
        <div class="notice">{what}</div>
        <Field label={<>Type <strong>{s.name}</strong> to confirm</>}>{(id) => <Text id={id} value={confirm} onInput={setConfirm} autoComplete="off" />}</Field>
        {pw.field}
      </div>
    </Modal>
  );
}

// ---- Update All ----------------------------------------------------------------------------------------------
export function UpdateAllDialog({ onClose, onDone }) {
  const [mode, setMode] = useState('security');
  const [reboot, setReboot] = useState(false);
  const [parallel, setParallel] = useState('1');
  const [stop, setStop] = useState(true);
  const [picked, setPicked] = useState(null);
  const [confirm, setConfirm] = useState('');
  const pw = usePassword();
  const plan = useLoad(() => api(`api/updates/plan?mode=${mode}`), [mode]);
  useEffect(() => { setPicked(null); setConfirm(''); }, [mode]);
  const ready = plan.data?.ready || [];
  const chosen = picked || new Set(ready.map((h) => h.id));
  const n = ready.filter((h) => chosen.has(h.id)).length;
  const flip = (id) => { const s = new Set(chosen); if (s.has(id)) s.delete(id); else s.add(id); setPicked(s); setConfirm(''); };
  const start = async () => {
    try {
      const r = await api('api/updates/run', { method: 'POST', body: { mode, reboot: reboot ? 'if-needed' : 'never', hosts: ready.filter((h) => chosen.has(h.id)).map((h) => h.id), parallel: Number(parallel), stop_on_failure: stop, confirm, password: pw.password } });
      toast(`Updating ${r.hosts.length} host${r.hosts.length === 1 ? '' : 's'}, ${r.started} at a time`, 'positive');
      onDone?.(); onClose();
    } catch (e) { pw.clear(); toast(e.message, 'negative'); }
  };
  const guests = ready.filter((h) => chosen.has(h.id) && h.guests).length;
  const at = Number(parallel);
  const what = n ? `${mode === 'all' ? 'All waiting updates' : 'Security updates'} install on ${n} host${n === 1 ? '' : 's'}, ${at === 1 ? 'one at a time' : `${at} at a time`}, after a check of the new versions. ${reboot ? `Each restarts only if its updates need it${guests ? `, except ${guests} Proxmox host${guests === 1 ? '' : 's'} with running guests` : ''}.` : 'None restarts.'}` : '';
  return (
    <Modal title="Update All" onClose={onClose} wide
      foot={<><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" disabled={!n || confirm.trim() !== String(n) || !pw.ok} onClick={start}>{n ? `Install On ${n} Host${n === 1 ? '' : 's'} Now` : 'Choose Hosts'}</BusyButton></>}>
      <div class="form-stack">
        <div class="field"><span class="label">Install</span><Seg value={mode} onChange={setMode} label="Install" options={[{ value: 'security', label: 'Security Updates' }, { value: 'all', label: 'All Updates' }]} /></div>
        {!plan.data ? <Skeleton tiles={0} rows={3} title={false} /> : (
          <>
            {new Set(ready.map((h) => h.kind).filter(Boolean)).size > 1 && (
              <div class="toolbar"><span class="muted">Select</span>
                <button type="button" class="btn small quiet" onClick={() => { setPicked(new Set(ready.map((h) => h.id))); setConfirm(''); }}>All</button>
                {['machine', 'vm', 'container'].filter((k) => ready.some((h) => h.kind === k)).map((k) => <button type="button" key={k} class="btn small quiet" onClick={() => { setPicked(new Set(ready.filter((h) => h.kind === k).map((h) => h.id))); setConfirm(''); }}>{k === 'machine' ? 'Machines' : k === 'vm' ? 'VMs' : 'Containers'} Only</button>)}
              </div>
            )}
            {!ready.length ? <div class="notice">No host can take {mode === 'security' ? 'security updates' : 'updates'} now.</div> : (
              <ul class="pick-list">
                {ready.map((h) => (
                  <li key={h.id}><label><input type="checkbox" checked={chosen.has(h.id)} onChange={() => flip(h.id)} /><HostLogo h={h} /><span class="grow">{h.name}{h.kind && h.kind !== 'machine' ? <span class="faint"> · {kindLabel(h.kind)}</span> : null}</span><span class="muted">{mode === 'security' ? `${h.security} security` : `${h.pending} updates`}{h.fixes ? `, fixes ${h.fixes} known` : ''}</span></label></li>
                ))}
              </ul>
            )}
            {plan.data.skipped.length > 0 && (
              <details class="skipped"><summary>{plan.data.skipped.length} host{plan.data.skipped.length === 1 ? '' : 's'} left out</summary>
                <ul>{plan.data.skipped.map((h) => <li key={h.id}><strong>{h.name}</strong> <span class="muted">{h.reason}</span></li>)}</ul>
              </details>
            )}
          </>
        )}
        <div class="form-grid">
          <Field label="At A Time" help="One is safest">{(id) => <Select id={id} value={parallel} onChange={setParallel} options={[['1', 'One host at a time'], ['2', 'Two at a time'], ['3', 'Three at a time'], ['5', 'Five at a time']].map(([value, label]) => ({ value, label }))} />}</Field>
        </div>
        <SwitchRow title="Stop At The First Failure" checked={stop} onChange={setStop} />
        <SwitchRow title="Restart If Needed" checked={reboot} onChange={setReboot} />
        {n > 0 && <div class="notice">{what}</div>}
        {n > 0 && <Field label={<>Type <strong>{n}</strong> to confirm</>}>{(id) => <Text id={id} value={confirm} onInput={setConfirm} autoComplete="off" inputMode="numeric" />}</Field>}
        {n > 0 && pw.field}
      </div>
    </Modal>
  );
}

// ---- the host's remote updates: allowed from here, and automatic updates ----------------------------------------
// A machine opts in on its own (its agent's settings). Where it hasn't, the command that opts it in is right here.
function AllowOnHost({ s, host }) {
  const t = useLoad(() => api('api/enroll'), []);
  const cmd = host && t.data ? hostCommand(host, t.data.tls, { BMHDRIVES_UPDATES: 'allow' }) : null;
  return (
    <div class="allow-host">
      <strong><Icon name="lock" size={15} />{s.name} hasn’t allowed it yet</strong>
      {cmd ? <><p class="muted">{cmd.where}</p><CodeBlock code={cmd.code} /><p class="faint">It keeps the agent’s settings and restarts it.{cmd.code.includes('sudo ') ? ' Already root? Leave out sudo.' : ''}</p></>
        : <p class="muted">Set <code>BMHDRIVES_UPDATES=allow</code> in the agent’s settings on {s.name}, then restart it.</p>}
    </div>
  );
}

const Block = ({ title, children }) => <><div class="section-row"><h2>{title}</h2></div><div class="panel policy">{children}</div></>;

function Policy({ s, host, policy, onChange }) {
  const [allow, setAllow] = useState(policy.allow);
  const [a, setA] = useState(policy.auto);
  useEffect(() => { setAllow(policy.allow); setA(policy.auto); }, [JSON.stringify(policy)]);
  const set = (k) => (v) => setA({ ...a, [k]: v });
  const dirty = allow !== policy.allow || JSON.stringify(a) !== JSON.stringify(policy.auto);
  const pw = usePassword();
  const on = allow && a.enabled; const old = policy.auto;
  // Same test as the server: turning remote installs on, or a schedule on or wider, asks for the password.
  const wider = (allow && !policy.allow) || (on && (!old.enabled || (a.mode === 'all' && old.mode !== 'all') || (a.reboot === 'if-needed' && old.reboot !== 'if-needed')));
  const save = async () => {
    try { await api(`api/hosts/${s.id}/update-policy`, { method: 'PUT', body: { allow, auto: { ...a, enabled: on }, password: wider ? pw.password : undefined } }); pw.clear(); toast('Saved', 'positive'); onChange(); } catch (e) { pw.clear(); toast(e.message, 'negative'); }
  };
  const monthly = a.frequency === 'monthly';
  if (s.manager && !s.installs) return <Block title="Remote Updates"><p class="muted" style={{ margin: 0 }}>{s.why_not || 'This system can’t take updates from BmhDrives.'}</p></Block>;
  return (
    <Block title="Remote Updates">
      <SwitchRow title="Install From BmhDrives" desc={s.allowed_modes?.length === 1 ? 'Security updates only, as the machine allows.' : null} checked={allow} onChange={setAllow} />
      {!s.allowed_there && s.state !== 'agent_old' && <AllowOnHost s={s} host={host} />}
      {allow && <SwitchRow title="Automatic Updates" desc={a.enabled ? `${autoLine(a)}.` : null} checked={a.enabled} onChange={set('enabled')} />}
      {allow && a.enabled && (
        <>
          <div class="field"><span class="label">Install</span><Seg value={a.mode} onChange={set('mode')} label="Install" options={[...(s.modes.includes('security') || !s.modes.length ? [{ value: 'security', label: 'Security Updates' }] : []), ...(s.allowed_modes?.length === 1 ? [] : [{ value: 'all', label: 'All Updates' }])]} /></div>
          <div class="form-grid">
            <Field label="How Often">{(id) => <Select id={id} value={a.frequency} onChange={set('frequency')} options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }]} />}</Field>
            {a.frequency !== 'daily' && !(monthly && a.monthday) && <Field label={monthly ? 'On The First' : 'On'}>{(id) => <Select id={id} value={String(a.weekday)} onChange={(v) => set('weekday')(Number(v))} options={WEEKDAYS.map((w, i) => ({ value: String(i), label: w }))} />}</Field>}
            {monthly && <Field label="Day Of The Month">{(id) => <Select id={id} value={a.monthday ? String(a.monthday) : ''} onChange={(v) => set('monthday')(v ? Number(v) : null)} options={[{ value: '', label: 'First weekday' }, ...Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))]} />}</Field>}
            <Field label="At (Server Time)">{(id) => <Text id={id} type="time" value={a.time} onInput={set('time')} />}</Field>
          </div>
          {s.reboots !== false && <SwitchRow title="Restart If Needed" desc={s.guests != null ? 'Not while VMs or containers run.' : null} checked={a.reboot === 'if-needed'} onChange={(v) => set('reboot')(v ? 'if-needed' : 'never')} />}
          {policy.next_auto && !dirty && <p class="muted" style={{ margin: 0 }}>Next: {dateTime(policy.next_auto)}.{policy.last_auto ? ` Last: ${dateTime(policy.last_auto)}, ${String(policy.last_auto_result || '').toLowerCase()}.` : ''}</p>}
        </>
      )}
      {dirty && wider && pw.field}
      {dirty && <BusyButton class="btn primary" style={{ justifySelf: 'start' }} disabled={wider && !pw.ok} onClick={save}>Save</BusyButton>}
    </Block>
  );
}

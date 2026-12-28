// Updates: every host's OS and package updates, the known vulnerabilities in what it runs, and updates
// run from here: one host, many in turn (Update All), or on a schedule (Automatic Updates). A host runs
// them only when allowed twice: on the machine itself (its agent's settings) and here. One host's
// updates are the Updates tab of its page (HostUpdates).
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, deviceIcon } from '../icons.jsx';
import { HostLogo, HostIcon } from '../brands.jsx';
import { ScoreLine, Grade, HostPosture, Precheck, GradeBadge } from './posture.jsx';
import { useApp, useLoad, Empty, Pill, Field, Text, Select, Seg, SwitchRow, Section, Modal, toast, ago, dateTime, osLine, Skeleton, BusyButton, KindSeg, kindLabel, useConfirmPassword, CodeBlock, Popover, GroupHead, clockStr, timeStr } from '../ui.jsx';
import { hostCommand, older } from './agents.jsx';
import { groupHosts, selfUpdating, headline, matches, isFiltering, readFilters, filtersHash, NO_FILTERS, readyCount, readyMode, readRunLog, runStep, logHeading, cleanLogLine } from '../updates-logic.js';

export const UPDATE_STATE = {
  vulnerable: ['negative', 'shield', 'Vulnerable'],
  security: ['warning', 'shield', 'Security Updates Waiting'],
  reboot: ['warning', 'refresh', 'Restart Needed'],
  behind: ['', 'download', 'Updates Waiting'],
  current: ['positive', 'check', 'Up To Date'],
  waiting: ['', 'clock', 'Not Checked'],
  agent_old: ['', 'alert', 'Agent Too Old'],
  unsupported: ['', 'eye', 'Not Checked'],
  failed: ['warning', 'alert', 'Check Failed'],
};
// A host that installs its own updates (Home Assistant, TrueNAS with no way in) isn't unchecked: it updates itself.
export const UpdateState = ({ s }) => { const [tone, icon, label] = selfUpdating(s) ? ['', 'lock', 'Updates Itself'] : UPDATE_STATE[s.state] || UPDATE_STATE.unsupported; return <Pill tone={tone} icon={icon}>{label}</Pill>; };
const MANAGER = { apt: 'APT', dnf: 'DNF', yum: 'YUM', apk: 'APK', pacman: 'pacman', zypper: 'zypper', windows: 'Windows Update', softwareupdate: 'Software Update', truenas: 'TrueNAS', unraid: 'Unraid', homeassistant: 'Home Assistant' };
const SEV = { critical: ['negative', 'Critical'], high: ['negative', 'High'], medium: ['warning', 'Medium'], low: ['', 'Low'] };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const virtLabel = (v) => (v?.kind === 'vm' || v?.kind === 'container' ? kindLabel(v.kind, v.type) : null);
const localSetup = (s) => s.local && s.state === 'unsupported';
const notChecked = (s) => (localSetup(s) ? 'Add the updates agent on this machine' : s.state === 'agent_old' ? 'Update the agent to check' : s.reason === 'container' ? 'The agent runs in a container' : s.reason === 'homeassistant' ? 'Updated by Home Assistant' : s.reason === 'truenas_api' ? 'Updated in TrueNAS' : s.state === 'waiting' ? 'Checks soon after the agent starts' : 'Not checked');
export const autoLine = (a) => (a?.enabled ? `${a.mode === 'all' ? 'All' : 'Security'} updates ${a.frequency === 'daily' ? 'daily' : a.frequency === 'weekly' ? `on ${WEEKDAYS[a.weekday]}s` : a.monthday ? `on day ${a.monthday} monthly` : `on the first ${WEEKDAYS[a.weekday]} monthly`} at ${clockStr(a.time)}${a.reboot === 'if-needed' ? ', restarting if needed' : ''}` : null);

// "1 exploited, 2 high": the urgent ones, worst first.
const vulnLine = (v) => [v?.kev && `${v.kev} exploited`, v?.critical && `${v.critical} critical`, v?.high && `${v.high} high`].filter(Boolean).join(', ');
// The same count as the host's Updates tab: exploited, or critical and high with a fix out.
const urgentLine = (v) => (v?.urgent ? `${v.urgent} urgent vulnerabilit${v.urgent === 1 ? 'y' : 'ies'}` : null);
const updatesLine = (h) => (h.pending == null ? null : !h.pending ? 'nothing waiting' : `${h.pending} update${h.pending === 1 ? '' : 's'} (${h.security ? `${h.security} for security` : 'none for security'})`);
// A run that had nothing to install and was asked to restart: it's a restart, and is called one.
const restartRun = (r) => r.before_pending === 0 && r.reboot === 'if-needed';
const unchecked = (h) => ['waiting', 'agent_old', 'unsupported', 'failed'].includes(h.state);

// What's waiting on a host: the most serious thing first, then the rest in grey.
function waitingFor(h) {
  const restart = h.reboot?.required ? 'restart needed' : null;
  const join = (...x) => x.filter(Boolean).join(', ');
  if (h.state === 'failed') return ['The check failed', !h.error ? 'Check again' : /Pull the new agent image/.test(h.error) ? 'Pull the new agent image once' : h.error.replace(/^[^:]*:\s*/, '').slice(0, 80), true];
  if (selfUpdating(h)) return ['Updates itself', `In ${h.manager === 'homeassistant' || h.reason === 'homeassistant' ? 'Home Assistant' : 'TrueNAS'}`];
  if (unchecked(h)) return [h.state === 'agent_old' ? 'Agent too old to check' : 'Not checked', h.state === 'agent_old' ? 'Update the agent first' : notChecked(h)];
  // The counts the order goes by: exploited, then critical.
  if (h.state === 'vulnerable') return [urgentLine(h.vulns) || 'Vulnerable', join(h.vulns.kev && `${h.vulns.kev} exploited`, h.vulns.critical && `${h.vulns.critical} critical`, updatesLine(h), restart), h.vulns.kev > 0 || h.vulns.critical_fix > 0];
  if (h.pending) return [`${h.pending} update${h.pending === 1 ? '' : 's'}`, join(h.security ? `${h.security} for security` : 'None for security', restart)];
  return h.reboot?.required ? ['Restart needed', 'Updates are installed'] : ['Up to date', h.checked_at ? `Checked ${ago(h.checked_at)}` : null];
}

// Why a host has no Install button, in a few words.
const whyNot = (h) => (h.state === 'agent_old' ? 'Update Agent' : unchecked(h) || !(h.pending || h.reboot?.required) ? null
  : h.manager && h.installs === false ? `Install In ${MANAGER[h.manager] || 'Its Own App'}` : h.allowed_here && !h.allowed_there ? 'Allow On Host' : 'Remote Updates Off');
const remoteLine = (h) => (h.auto?.enabled ? autoLine(h.auto) : h.manager && h.installs === false ? `Report only: install in ${MANAGER[h.manager] || 'its own app'}` : h.allowed_here && h.allowed_there ? `Manual${h.allowed_modes?.length === 1 ? ', security only' : ''}` : h.allowed_here ? 'Off until the host allows it' : 'Off');

const usePassword = (on = true) => useConfirmPassword('Updates install as root, so BmhDrives asks for your password to allow them or schedule more', on);

export function Updates() {
  const { can } = useApp();
  const q = useLoad(() => api('api/updates'), [], { every: 30000, live: ['updates', 'drives'] });
  const [run, setRun] = useState(null);
  // The filters live in the address (replaced, not added to the history), so a filtered list can be kept.
  const [f, setF] = useState(() => readFilters(location.hash));
  const setFilters = (next) => { const v = { ...f, ...next }; setF(v); try { history.replaceState(null, '', filtersHash(v)); } catch { /* sandboxed */ } };
  useEffect(() => { const on = () => { if (location.hash.split('?')[0] === '#/updates') setF(readFilters(location.hash)); }; addEventListener('hashchange', on); return () => removeEventListener('hashchange', on); }, []);
  const { kind, grades, search } = f;
  const [peek, setPeek] = useState(null); // { id, at }: the quick look open from a row's button
  const [showCurrent, setShowCurrent] = useState(false);
  const [dialog, setDialog] = useState(null); // { host } or { all: true }
  if (!q.data) return q.error ? <div class="empty"><strong>Couldn’t Load Updates</strong><span>{q.error}</span></div> : <Skeleton rows={6} action filters tiles={1} cols={3} />;
  const { hosts } = q.data;
  const filtering = isFiltering(f);
  const clear = () => setFilters(NO_FILTERS);
  const shown = hosts.filter((h) => matches(h, f));
  const groups = groupHosts(shown);
  const checkAll = async () => { try { const r = await api('api/updates/check', { method: 'POST' }); toast(`Asked ${r.asked} host${r.asked === 1 ? '' : 's'} to check for updates`); } catch (e) { toast(e.message, 'negative'); } };
  const ready = readyCount(hosts);
  const sel = peek && hosts.find((h) => h.id === peek.id);
  const go = (h) => { location.hash = `#/updates/${h.id}`; };
  const canInstall = (h) => can('admin') && h.can_update && (h.pending || (h.reboot?.required && h.reboots !== false)) && !h.run;
  return (
    <>
      <div class="title-row">
        <div><h1>Updates</h1><p class="lede">{headline(hosts)}{q.data.quiet_until ? <> <span class="quiet-note">Quiet until {timeStr(q.data.quiet_until)}: scheduled updates wait.</span></> : null}</p></div>
        <div class="actions">
          {can('operator') && hosts.length > 0 && <BusyButton min={2000} class="btn" onClick={checkAll}><Icon name="refresh" size={16} />Check Again</BusyButton>}
          {can('admin') && hosts.some((h) => h.can_update) && <button class="btn" onClick={() => setDialog({ auto: true })}><Icon name="clock" size={16} />Automatic Updates</button>}
          {can('admin') && ready > 0 && <button class="btn primary" onClick={() => setDialog({ all: true })}>Install {readyMode(hosts) === 'security' ? 'Security Updates' : 'Updates'} On {ready} Host{ready === 1 ? '' : 's'}…</button>}
        </div>
      </div>
      {hosts.length > 0 && <ScoreLine posture={q.data.posture} />}
      {!hosts.length ? <Empty icon="download" title="No Hosts Yet" action={can('admin') ? <a class="btn" href="#/hosts/add">Add Host</a> : null}>Each host’s updates show here once it has the agent.</Empty> : (
        <>
          <div class="filters">
            <label class="search"><Icon name="search" size={16} /><input class="input" type="search" placeholder="Search Hosts" aria-label="Search Hosts" value={search} onInput={(e) => setFilters({ search: e.currentTarget.value })} /></label>
            {new Set(hosts.map((h) => h.kind).filter(Boolean)).size > 1 && <KindSeg value={kind} onChange={(k) => setFilters({ kind: k })} hosts={hosts} />}
            <div class="grade-filter" role="group" aria-label="Grade"><span>Grade</span>{['A', 'B', 'C', 'D', 'F'].map((g) => <button key={g} type="button" class={`grade g-${g.toLowerCase()}`} aria-label={`Grade ${g}`} aria-pressed={grades.includes(g)} onClick={() => setFilters({ grades: grades.includes(g) ? grades.filter((x) => x !== g) : [...grades, g] })}>{g}</button>)}</div>
          </div>
          {!shown.length ? <Empty icon="search" title="No Hosts Match" action={<button class="btn small" onClick={clear}>Clear Filters</button>} /> : (
            <div class="table-wrap">
              <table class="rows grouped updates-table">
                <thead class="sr"><tr><th>Host</th><th>Grade</th><th>What’s Waiting</th><th>Action</th></tr></thead>
                {groups.map((g) => {
                  const folds = g.id === 'current' && !filtering;
                  return (
                    <tbody key={g.id}>
                      <GroupHead g={g} cols={4} open={showCurrent} onToggle={folds ? () => setShowCurrent(!showCurrent) : null} />
                      {(!folds || showCurrent) && g.rows.map((h) => {
                        const [what, more, bad] = waitingFor(h);
                        const note = whyNot(h);
                        return (
                          <tr key={h.id} class={`link ${peek?.id === h.id ? 'on' : ''}`} tabIndex={0} aria-label={`${h.name}: ${what}`} onClick={() => go(h)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && go(h)}>
                            <td><span class="drive-cell"><HostIcon h={h} /><span><span class="main">{h.name}{h.local ? <span class="faint"> · This Server</span> : ''}</span><span class="sub">{osLine(h) || 'Not reported yet'}</span></span></span></td>
                            <td><GradeBadge p={h.posture} after /></td>
                            <td class="wrap"><span class={bad ? 'neg-text' : ''}>{what}</span>{more && <span class="sub">{more}</span>}</td>
                            <td class="right"><span class="row-end">{localSetup(h) && can('admin') ? <button class="btn small" onClick={(e) => { e.stopPropagation(); setDialog({ setup: h }); }}>Set Up Updates</button> : h.run ? <Pill tone="info">{h.run.status === 'running' ? 'Updating' : 'Update Queued'}</Pill> : canInstall(h) ? <button class="btn small" onClick={(e) => { e.stopPropagation(); setDialog({ host: h }); }}>{h.pending ? 'Install' : 'Restart'}</button> : note ? <span class="muted">{note}</span> : null}
                              <button type="button" class="btn quiet small icon-only" aria-label={`Quick look at ${h.name}`} title="Quick Look" aria-expanded={peek?.id === h.id} onClick={(e) => { e.stopPropagation(); setPeek(peek?.id === h.id ? null : { id: h.id, at: e.currentTarget.getBoundingClientRect() }); }} onKeyDown={(e) => e.stopPropagation()}><Icon name="eye" size={16} /></button></span></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  );
                })}
              </table>
            </div>
          )}
        </>
      )}
      {q.data.hidden?.length > 0 && <HiddenHosts list={q.data.hidden} admin={can('admin')} onChange={q.reload} />}
      {!q.data.osv && <p class="faint" style={{ marginTop: 12 }}>osv.dev lookups are off in Settings, so only Windows Update and DNF name vulnerabilities.</p>}
      {sel && !dialog && (
        <Popover anchor={peek.at} title={sel.name} onClose={() => setPeek(null)}>
          <header class="pop-head"><HostIcon h={sel} size={22} /><div><strong>{sel.name}</strong><span class="sub">{[osLine(sel), sel.kind && sel.kind !== 'machine' && kindLabel(sel.kind, sel.virt?.type)].filter(Boolean).join(', ')}</span></div></header>
          <dl class="kv">
            <dt>Score</dt><dd><GradeBadge p={sel.posture} after /></dd>
            <dt>Vulnerabilities</dt><dd class={sel.vulns?.urgent ? 'neg-text' : ''}>{unchecked(sel) ? 'Not checked' : !sel.vulns?.total ? 'None known' : `${sel.vulns.urgent ? `${sel.vulns.urgent} urgent, ` : ''}${sel.vulns.total.toLocaleString()} known${sel.vulns.fixable ? '' : ', no fixes yet'}${vulnLine(sel.vulns) ? ` (${vulnLine(sel.vulns)})` : ''}`}</dd>
            <dt>Updates</dt><dd>{(updatesLine(sel) || 'not checked').replace(/^./, (c) => c.toUpperCase())}</dd>
            {sel.reboot?.required && <><dt>Restart</dt><dd>Needed{sel.reboot.reason ? <span class="sub muted">{sel.reboot.reason}</span> : null}</dd></>}
            {sel.manager && <><dt>Installed With</dt><dd>{MANAGER[sel.manager] || sel.manager}</dd></>}
            <dt>Remote Updates</dt><dd>{unchecked(sel) ? '—' : remoteLine(sel)}</dd>
            <dt>Last Checked</dt><dd>{sel.checked_at ? ago(sel.checked_at) : 'Never'}</dd>
          </dl>
          <div class="pop-actions">{canInstall(sel) && <button class="btn primary small" onClick={() => { setPeek(null); setDialog({ host: sel }); }}>Install Updates…</button>}
          <a class="btn small" href={`#/updates/${sel.id}`}>Open Updates</a></div>
          {!canInstall(sel) && sel.why_not && (sel.pending || sel.state === 'agent_old') ? <p class="muted">{sel.why_not}</p> : null}
        </Popover>
      )}
      {dialog?.host && <UpdateDialog host={dialog.host} onClose={() => setDialog(null)} onDone={q.reload} onStarted={setRun} />}
      {run && <RunLog id={run} onClose={() => setRun(null)} />}
      {dialog?.all && <UpdateAllDialog initialMode={readyMode(hosts)} onClose={() => setDialog(null)} onDone={q.reload} />}
      {dialog?.auto && <AutoAllDialog hosts={hosts} onClose={() => setDialog(null)} onDone={q.reload} />}
      {dialog?.setup && <SetUpDialog host={dialog.setup} onClose={() => setDialog(null)} onDone={q.reload} />}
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
  return (
    <>
      <div class="section-row tab-head">
        <div class="tab-meta">
          {active ? <Pill tone="warning" icon="refresh">{active.status === 'running' ? 'Updating' : 'Update Queued'}</Pill> : <UpdateState s={s} />}
          <span class={s.stale ? 'warn-ink' : 'muted'}>{[s.manager && MANAGER[s.manager], d.packages?.count && `${d.packages.count.toLocaleString()} packages`, selfUpdating(s) ? null : s.checked_at ? `checked ${ago(s.checked_at)}${s.stale ? ': is the agent running?' : ''}` : notChecked(s)].filter(Boolean).join(' · ')}</span>
        </div>
        <div class="actions">
          {can('operator') && s.state !== 'agent_old' && !localSetup(s) && <BusyButton min={2000} class="btn" onClick={check}><Icon name="refresh" size={16} />Check Now</BusyButton>}
          {can('admin') && s.installs !== false && (s.pending || (s.reboot?.required && s.reboots !== false)) && <button class="btn primary" disabled={!s.can_update || Boolean(active) || !(s.pending || (s.reboot?.required && s.reboots !== false))} title={s.why_not || (!s.pending && !s.reboot?.required ? 'Nothing is waiting' : '')} onClick={() => setDialog(true)}><Icon name={!s.pending && s.reboot?.required ? 'refresh' : 'download'} size={16} />{!s.pending && s.reboot?.required && s.reboots !== false ? 'Restart…' : 'Install Updates…'}</button>}
        </div>
      </div>
      {s.error && <div class="reason replace_soon reasons"><Icon name="alert" /><span>{s.error}</span></div>}
      {/* A greyed-out button says nothing on a phone: say why it can't install, and where to change that. */}
      {can('admin') && !active && !s.can_update && s.why_not && (s.pending > 0 || s.reboot?.required) && (
        <div class="notice row-notice" style={{ marginBottom: 'var(--gap)' }}>
          <Icon name="lock" size={15} /><span class="grow">{s.why_not.replace(/ on its Updates tab/, '')}</span>
          {/Remote Updates/.test(s.why_not) ? <button type="button" class="btn small" onClick={() => document.getElementById('remote-updates')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>Go To Remote Updates</button> : null}
        </div>
      )}
      {active && <button type="button" class="notice warning run-notice" onClick={() => setRun(active.id)}><Icon name="refresh" size={15} />{active.status === 'running' ? 'Updating now.' : active.status === 'waiting' ? 'Waiting its turn in Update All.' : 'Waiting for the host to pick it up.'} <u>Show Output</u></button>}
      {s.pending != null && (
        <div class="strip" style={{ '--n': 4 }}>
          <div><span>Security Score</span><strong class="with-grade">{d.posture?.scored ? <>{d.posture.score}<Grade g={d.posture.grade} /></> : '—'}</strong><em>{d.posture?.scored ? (d.posture.gain ? `${d.posture.after} ${s.pending ? 'with the updates in' : 'after a restart'}` : null) : 'Not scored yet'}</em></div>
          <div><span>Updates Waiting</span><strong class={s.pending ? '' : 'zero'}>{s.pending}</strong>{s.security ? <em>{s.security} security{s.security_since && Date.now() - s.security_since > 86400000 ? `, for ${ago(s.security_since).replace(/ ago$/, '')}` : ''}</em> : null}</div>
          <div><span>Urgent Vulnerabilities</span><strong class={s.vulns.urgent ? 'unhealthy' : 'zero'}>{s.vulns.urgent}</strong><em>{s.vulns.total ? `${s.vulns.total.toLocaleString()} known${s.vulns.kev ? `, ${s.vulns.kev} exploited` : ''}${s.vulns.fixable ? '' : ', no fixes yet'}` : 'None known'}</em></div>
          <div><span>Restart</span><strong>{s.reboot?.required ? 'Needed' : 'Not Needed'}</strong>{s.reboot?.reason ? <em title={s.reboot.full || s.reboot.reason}>{s.reboot.reason}</em> : s.reboot?.boots_older ? <em>Restarted on its kernel {s.reboot.boots_older.running}</em> : null}</div>
        </div>
      )}
      {s.reboot?.boots_older && <BootsOlder h={s} b={s.reboot.boots_older} />}
      <HostPosture posture={d.posture} vulns={d.vulns} link={vulnLink} pending={s.pending} />
      <Pending d={d} />
      {s.manager !== 'homeassistant' && <Vulns d={d} />}
      <Runs runs={d.runs} onOpen={setRun} />
      {can('admin') && <Policy s={s} host={host} policy={d.policy} onChange={q.reload} />}
      {can('admin') && <ShowOnUpdates id={s.id} hidden={Boolean(d.policy?.hidden)} onChange={q.reload} />}
      {dialog && <UpdateDialog host={s} pending={d.pending} onClose={() => setDialog(false)} onDone={q.reload} onStarted={setRun} />}
      {run && <RunLog id={run} onClose={() => setRun(null)} />}
    </>
  );
}

// Restarted since a newer kernel came, but still on the older one: that's what it boots. Saying it
// plainly, with the command that changes it, so another restart isn't tried for nothing.
function BootsOlder({ h, b }) {
  const pinned = b.reason === 'pinned';
  return (
    <div class="notice row-notice boots-older" style={{ marginBottom: 'var(--gap)' }}>
      <Icon name="refresh" size={15} />
      <span class="grow">{h.name} has restarted, but it boots kernel {b.running}. Kernel {b.newest} is installed, and {pinned ? `${b.running} is pinned with proxmox-boot-tool, so another restart starts the same kernel` : 'it isn’t the boot loader’s default, so another restart starts the same kernel'}. BmhDrives doesn’t count this as a restart waiting.
        {h.platform === 'proxmox' ? <> To boot {b.newest}, run on {h.name}: <code>{pinned ? 'proxmox-boot-tool kernel unpin' : 'proxmox-boot-tool kernel list'}</code>{pinned ? ', then restart.' : ' to see what it boots.'}</> : null}</span>
    </div>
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
        {!d.pending.length ? (selfUpdating(d.summary) ? <Empty icon="lock" title={`Waiting Updates Are In ${d.summary.manager === 'homeassistant' || d.summary.reason === 'homeassistant' ? 'Home Assistant' : 'TrueNAS'}`}>{d.summary.manager === 'homeassistant' || d.summary.reason === 'homeassistant' ? 'BmhDrives can’t see them from here. Open Settings in Home Assistant to install them.' : 'This agent can’t ask TrueNAS what’s waiting. Open System → Update in TrueNAS to install them.'}</Empty> : d.summary.state === 'failed' ? <Empty icon="alert" title="Not Known">The last check failed, so what’s waiting isn’t known. Check Now tries again.</Empty> : <Empty icon="check" title={d.summary.checked_at ? 'Up To Date' : 'Not Checked'}>{d.summary.checked_at ? null : notChecked(d.summary)}</Empty>) : (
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
        {s.vulns_hidden > 0 && <p class="muted" style={{ margin: '0 0 12px' }}>{s.vulns_hidden.toLocaleString()} more that Debian rates unimportant for this release aren’t listed or counted. Any of them on the list of exploited vulnerabilities still is.</p>}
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
const SOURCE = { manual: 'Manual', auto: 'Scheduled', batch: 'Update All' };
function Runs({ runs, onOpen }) {
  if (!runs.length) return null;
  return (
    <>
      <div class="section-row"><h2>Update History</h2></div>
      <div class="panel">
        {!runs.length ? <Empty icon="clock" title="No Updates Run Yet" /> : (
          <div class="table-wrap">
            <table class="rows">
              <thead><tr><th>Started</th><th>Updates</th><th>Result</th><th class="hide-sm">By</th><th class="right hide-sm">Updates Left</th></tr></thead>
              <tbody>
                {runs.map((r) => (
                  <tr key={r.id} class="link" tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.id)}>
                    <td class="muted">{dateTime(r.started_at || r.created_at)}</td>
                    <td>{restartRun(r) ? 'Restart' : <>{r.mode === 'all' ? 'All' : 'Security'}{r.reboot === 'if-needed' ? <span class="sub">Restart if needed</span> : null}</>}</td>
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

const CVE = (v) => v.aliases?.find((a) => /^CVE-/.test(a)) || v.id;

const STEPS = ['Waiting', 'Checking', 'Downloading', 'Installing', 'Finished'];
// A restart's own steps: sent to the host, restarting, back up (its agent reporting since it started again).
const RESTART_STEPS = ['Sent', 'Restarting', 'Back Up'];
export function restartStep(r) {
  if (['waiting', 'queued'].includes(r.status)) return 0;
  if (r.status !== 'done') return 1;
  return r.host_back || r.reboot_required === 0 ? 3 : 1;
}
// The output as written, with the agent's own markers as headings and the lines that warn or fail marked.
function LogLines({ log }) {
  return String(log).split('\n').map(cleanLogLine).map((l, i) => {
    const h = logHeading(l);
    if (h) return <div key={i} class="log-head"><strong>{h.what}</strong>{h.at && <span class="muted"> · {timeStr(h.at)}</span>}<div class="log-cmd">{h.cmd}</div></div>;
    const bad = /^(?:E:|Err:)|^(?:error|fatal|failed)\b/i.test(l.trim()) ? 'log-bad' : /^W:|^warning\b/i.test(l.trim()) ? 'log-warn' : '';
    return <div key={i} class={bad}>{l || '\u00a0'}</div>;
  });
}

// The security check that ran before the install, as a card: what the updates fix, and what the new
// versions still carry, with each vulnerability by its CVE, package and severity.
function SecurityCheck({ p }) {
  const fixed = p.fixed || [];
  const left = p.scanned ? p.remaining || [] : [];
  const bad = left.some((v) => v.kev) || (p.introduced || []).length > 0;
  const row = (v, i) => <li key={i}><span class="mono">{CVE(v)}</span><span>{v.package}{v.version ? ` ${v.version}` : ''}</span>{v.severity && <Pill tone={/critical|high/i.test(v.severity) ? 'negative' : /medium|moderate/i.test(v.severity) ? 'warning' : ''}>{SEV[String(v.severity).toLowerCase()]?.[1] || String(v.severity).replace(/^./, (c) => c.toUpperCase())}</Pill>}{v.kev && <Pill tone="negative">Exploited</Pill>}</li>;
  return (
    <section class={`sec-check ${bad ? 'warn' : 'ok'}`} aria-label="Security check before installing">
      <div class="sec-head"><Icon name="shield" size={16} /><strong>Security Check Before Installing</strong><span class="muted">{p.ecosystem ? `osv.dev, ${p.ecosystem}` : 'osv.dev'}{p.at ? ` · ${timeStr(p.at)}` : ''}</span></div>
      <div class="run-figures">
        <div><span class="muted">Packages checked</span><strong>{p.packages}</strong><span class="muted">{(p.checked || []).filter((x) => x.security).length} for security</span></div>
        <div><span class="muted">Fixed by this update</span><strong>{p.fixes.total}</strong><span class="muted">{p.fixes.kev ? `${p.fixes.kev} exploited` : 'known vulnerabilities'}</span></div>
        <div><span class="muted">Left after it</span><strong>{p.scanned ? left.length : '—'}</strong><span class="muted">{p.scanned ? ((p.introduced || []).length ? `${p.introduced.length} new with it` : left.length ? 'no fix out yet' : 'none known') : (p.reason || 'not checked')}</span></div>
      </div>
      {fixed.length > 0 && <div class="sec-list"><span class="label">Fixed</span><ul>{fixed.slice(0, 8).map(row)}</ul></div>}
      {left.length > 0 && <div class="sec-list"><span class="label">Still there</span><ul>{left.slice(0, 8).map(row)}</ul>{left.length > 8 && <span class="muted">and {left.length - 8} more</span>}</div>}
      {p.scanned && !left.length && <p class="good-ink">The new versions have no known vulnerabilities.</p>}
    </section>
  );
}

export function RunLog({ id, onClose }) {
  const q = useLoad(() => api(`api/update-runs/${id}`), [id], { every: 2000, live: ['updates'] });
  const pre = useRef();
  const [allPkgs, setAllPkgs] = useState(false);
  const r = q.data?.run;
  const running = r && ['running', 'waiting', 'queued'].includes(r.status);
  useEffect(() => { if (pre.current && r?.status === 'running') pre.current.scrollTop = pre.current.scrollHeight; }, [r?.log]);
  const cancel = async () => { try { await api(`api/update-runs/${id}/cancel`, { method: 'POST' }); toast('Update cancelled'); q.reload(); } catch (e) { toast(e.message, 'negative'); } };
  const read = r ? readRunLog(r.log) : null;
  const step = r ? runStep(r.status, r.log) : 0;
  const failedAt = r?.status === 'failed' ? Math.max(1, runStep('running', r.log)) : null;
  const pkgs = read?.packages || [];
  const shown = allPkgs ? pkgs : pkgs.slice(0, 8);
  const took = r?.finished_at ? Math.max(1, Math.round((r.finished_at - (r.started_at || r.created_at)) / 60000)) : null;
  return (
    <Modal title={r ? (restartRun(r) ? `Restart ${r.host_name}` : `${r.mode === 'all' ? 'All Updates' : 'Security Updates'} On ${r.host_name}`) : 'Update'} onClose={onClose} wide
      foot={<>{r && ['waiting', 'queued'].includes(r.status) && <BusyButton class="btn danger" onClick={cancel}>Cancel Update</BusyButton>}<span class="grow" /><button class="btn" onClick={onClose}>Close</button></>}>
      {!r ? <Skeleton tiles={0} rows={3} title={false} /> : (
        <div class="run-view">
          <div class="run-meta">
            <Pill tone={RUN_STATE[r.status]?.[0]}>{RUN_STATE[r.status]?.[1]}</Pill>
            <span class="muted">{SOURCE[r.source] || r.source}{r.requested_by && r.source !== 'auto' ? ` by ${r.requested_by}` : ''} · {dateTime(r.created_at)}{took ? ` · took ${took} min` : ''}</span>
          </div>
          {r.precheck && r.precheck.packages > 0 && <SecurityCheck p={r.precheck} />}
          {r.status !== 'cancelled' && restartRun(r) && (
            <ol class="run-steps three" aria-label="Steps">
              {RESTART_STEPS.map((name, i) => {
                const n = restartStep(r);
                const state = r.status === 'failed' && i === 1 ? 'failed' : n > i ? 'done' : n === i ? 'now' : 'later';
                return <li key={name} class={state}><span class="dot">{state === 'done' ? <Icon name="check" size={12} /> : state === 'failed' ? <Icon name="close" size={12} /> : state === 'now' ? <span class="spin" /> : null}</span>{name === 'Back Up' && r.status === 'done' && r.reboot_required === 0 && !r.host_back ? 'Not Needed' : name}</li>;
              })}
            </ol>
          )}
          {r.status !== 'cancelled' && !restartRun(r) && (
            <ol class="run-steps" aria-label="Steps">
              {STEPS.slice(1).map((name, i) => {
                const n = i + 1;
                const state = failedAt === n ? 'failed' : step > n || (step === 4 && n === 4) ? 'done' : step === n && running ? 'now' : 'later';
                return <li key={name} class={state}><span class="dot">{state === 'done' ? <Icon name="check" size={12} /> : state === 'failed' ? <Icon name="close" size={12} /> : state === 'now' ? <span class="spin" /> : null}</span>{name === 'Finished' && r.status === 'failed' ? 'Failed' : name}</li>;
              })}
            </ol>
          )}
          <div class="run-summary">
            {r.message && <p>{r.message}</p>}
            {r.snapshot && (
              <div class="snapshot-note">
                <p><Icon name="check" size={14} />Snapshot taken before installing: <span class="mono">{r.snapshot}</span></p>
                <p class="muted">To roll back, start {r.host_name} into a rescue shell (never roll back the running system), import the pool, run this, then restart it. On Proxmox this also takes /etc/pve back, and after a kernel update run proxmox-boot-tool refresh once it’s up.</p>
                <CodeBlock code={`zfs rollback -r ${r.snapshot}`} />
              </div>
            )}
            {r.before_pending != null && r.after_pending != null && (
              <div class="run-figures">
                <div><span class="muted">Waiting before</span><strong>{r.before_pending}</strong><span class="muted">{r.before_security} for security</span></div>
                <div><span class="muted">Waiting after</span><strong>{r.after_pending}</strong><span class="muted">{r.after_security ?? 0} for security</span></div>
                {pkgs.length > 0 && <div><span class="muted">Packages changed</span><strong>{pkgs.length}</strong><span class="muted">{r.status === 'running' ? 'so far' : 'in this run'}</span></div>}
              </div>
            )}
          </div>
          {read.problems.length > 0 && (
            <div class={`run-problems ${r.status === 'failed' ? 'bad' : ''}`}>
              <strong>{r.status === 'failed' ? 'Why it stopped' : 'Warnings'}</strong>
              <ul>{read.problems.slice(0, 6).map((l, i) => <li key={i}>{l}</li>)}</ul>
            </div>
          )}
          {pkgs.length > 0 && (
            <div class="run-pkgs">
              <table class="rows compact">
                <thead><tr><th>Package</th>{pkgs.some((p) => p.from) && <th>From</th>}<th>{pkgs.some((p) => p.from) ? 'To' : 'Version'}</th></tr></thead>
                <tbody>{shown.map((p) => <tr key={p.name}><td><strong>{p.name}</strong></td>{pkgs.some((x) => x.from) && <td class="muted mono">{p.from || '—'}</td>}<td class="mono">{p.to || '—'}</td></tr>)}</tbody>
              </table>
              {pkgs.length > shown.length && <button type="button" class="btn small quiet" onClick={() => setAllPkgs(true)}>Show All {pkgs.length}</button>}
            </div>
          )}
          <details class="run-details" open>
            <summary>Output From {r.host_name}</summary>
            <div class="run-log" ref={pre} role="log">{r.log ? <LogLines log={r.log} /> : (r.status === 'waiting' ? 'Waiting for its turn…' : r.status === 'queued' ? 'Waiting for the host to pick it up…' : r.status === 'cancelled' ? 'It didn’t start.' : 'No output yet…')}</div>
          </details>
        </div>
      )}
    </Modal>
  );
}

// ---- update one host ---------------------------------------------------------------------------------------
export function UpdateDialog({ host: s, pending: given, onClose, onDone, onStarted }) {
  // From the Updates list the packages aren't loaded yet: fetch them, so the dialog lists them as on the host's tab.
  const fetched = useLoad(() => (given ? Promise.resolve(null) : api(`api/hosts/${s.id}/updates`)), [s.id]);
  const pending = given || fetched.data?.pending;
  // Nothing waiting but a restart owed: the dialog restarts the host (a run of all updates, which finds none).
  const restartOnly = !s.pending && Boolean(s.reboot?.required) && s.reboots !== false;
  const [mode, setMode] = useState(restartOnly ? (s.modes.includes('all') && (!s.allowed_modes || s.allowed_modes.includes('all')) ? 'all' : 'security') : s.modes.includes('security') && s.security ? 'security' : s.modes.includes('all') ? 'all' : 'security');
  const [reboot, setReboot] = useState(restartOnly);
  // Take a Snapshot First: only where one can be taken (a ZFS system disk, not a container). Starts as Settings says.
  const [snap, setSnap] = useState(Boolean(s.snapshot && s.snapshot_default));
  const canSnap = Boolean(s.snapshot) && !restartOnly;
  const [confirm, setConfirm] = useState('');
  // Security Updates (0) isn't a choice when other updates are waiting.
  const modes = s.modes.filter((m) => (!s.allowed_modes || s.allowed_modes.includes(m)) && !(m === 'security' && s.security === 0 && s.pending > 0 && s.modes.includes('all')));
  const list = (pending || []).filter((p) => mode === 'all' || p.security);
  const count = mode === 'all' ? s.pending : s.security;
  const restarts = reboot && s.reboots !== false;
  const guests = s.guests ? ` Its ${s.guests} VM${s.guests === 1 ? '' : 's'} and container${s.guests === 1 ? '' : 's'} stop for the restart and start again if they’re set to start at boot.` : '';
  const installsFirst = restartOnly && older(s.agent_version, '1.0.7');
  const why = s.reboot?.full || s.reboot?.reason;
  const what = restartOnly ? `${s.name} has no updates waiting, but it needs a restart${why ? `: ${String(why).replace(/^./, (c) => c.toLowerCase()).replace(/\.?$/, '.')}` : '.'} It restarts a minute after you confirm.${guests}${installsFirst ? ` Its agent (${s.agent_version}) runs the package manager first and installs anything that has come out since the last check. From agent 1.0.7 a restart installs nothing.` : ' Nothing installs.'}` : `${count != null ? `${count} ${mode === 'all' ? '' : 'security '}update${count === 1 ? '' : 's'}` : mode === 'all' ? 'All waiting updates' : 'The waiting security updates'} install on ${s.name} now, from its own repositories${s.manager === 'apt' && mode === 'all' ? ', keeping its configuration files' : ''}. ${restarts ? `It restarts a minute later if they need it.${guests}` : `It isn’t restarted${s.reboot?.required ? ', even though it needs one' : ', even if they need it'}.`}${canSnap && snap ? ` A ZFS snapshot of ${s.snapshot} is taken first, so you can roll back.` : ''} Once started, updates can’t be stopped.`;
  // Held back by Hold Updates: what holds it, and Install Anyway.
  const [held, setHeld] = useState(null);
  const start = async () => {
    try {
      const out = await api(`api/hosts/${s.id}/os-update`, { method: 'POST', body: { mode, reboot: reboot ? 'if-needed' : 'never', confirm, anyway: Boolean(held), ...(canSnap ? { snapshot: snap } : {}) } });
      toast(restartOnly ? `Restarting ${s.name}` : `Updating ${s.name}`, 'positive');
      onDone?.(); onClose();
      // Its window opens at once, so the check and the host's output can be followed as they come.
      if (out?.run?.id) onStarted?.(out.run.id);
    } catch (e) {
      if (e.data?.held) { setHeld(e.data.held); onDone?.(); return; }
      toast(e.message, 'negative');
    }
  };
  return (
    <Modal title={restartOnly ? `Restart ${s.name}` : `Update ${s.name}`} onClose={onClose}
      foot={<><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" disabled={confirm.trim() !== s.name || (!count && !restartOnly && !(reboot && s.reboot?.required))} onClick={start}>{held ? 'Install Anyway' : restartOnly ? 'Restart Now' : count ? `Install ${count} Update${count === 1 ? '' : 's'} Now` : reboot && s.reboot?.required ? 'Restart Now' : 'Nothing To Install'}</BusyButton></>}>
      <div class="form-stack">
        {!restartOnly && modes.length > 1 && <div class="field"><span class="label">Install</span>
          <Seg value={mode} onChange={setMode} label="Install" options={[...(modes.includes('security') ? [{ value: 'security', label: `Security Updates${s.security != null ? ` (${s.security})` : ''}` }] : []), ...(modes.includes('all') ? [{ value: 'all', label: `All Updates${s.pending != null ? ` (${s.pending})` : ''}` }] : [])]} />
        </div>}
        {s.allowed_modes?.length === 1 && s.modes.includes('all') && <p class="muted" style={{ margin: 0 }}>This machine allows security updates only.</p>}
        {list.length > 0 && <ul class="pkg-preview">{list.slice(0, 10).map((p) => <li key={p.name}><span class="mono">{p.name}</span> <span class="faint">{p.to}</span></li>)}{list.length > 10 && <li class="faint">and {list.length - 10} more</li>}</ul>}
        {restartOnly ? null : s.reboots === false ? <p class="muted" style={{ margin: 0 }}>This machine never restarts from BmhDrives{s.reboot?.required ? ': restart it yourself afterwards' : ''}.</p> : <SwitchRow title="Restart If Needed" desc={s.guests ? `Its ${s.guests} VM${s.guests === 1 ? '' : 's'} and container${s.guests === 1 ? '' : 's'} stop for the restart.` : null} checked={reboot} onChange={setReboot} />}
        {canSnap && <SwitchRow title="Take a Snapshot First" desc={`A ZFS snapshot of ${s.snapshot}, so a bad update can be rolled back. BmhDrives keeps its 3 newest.`} checked={snap} onChange={setSnap} />}
        {count > 0 && <Precheck hostId={s.id} mode={mode} />}
        {held ? (
          <div class="notice negative held-notice">
            <strong>Held back: the new versions carry {held.length === 1 ? 'a vulnerability' : `${held.length} vulnerabilities`} that Hold Updates stops for.</strong>
            <ul>{held.map((v) => <li key={`${v.id}${v.package}`}>{v.id} in {v.package}{v.kev ? ', exploited' : v.severity ? `, ${v.severity}` : ''}</li>)}</ul>
            Nothing was installed. Install Anyway installs them all the same.
          </div>
        ) : <div class="notice">{what}</div>}
        <Field label={<>Type <strong>{s.name}</strong> to confirm</>}>{(id) => <Text id={id} value={confirm} onInput={setConfirm} autoComplete="off" />}</Field>
      </div>
    </Modal>
  );
}

// ---- Automatic Updates on many hosts ------------------------------------------------------------------------
// One schedule for the chosen hosts, from a preset or set by hand. Each host keeps its own afterwards.
const AUTO_PRESETS = [
  { value: 'nightly', label: 'Security, Every Night', auto: { mode: 'security', frequency: 'daily', time: '03:00', reboot: 'never' } },
  { value: 'nightly-restart', label: 'Security, Every Night, Restart If Needed', auto: { mode: 'security', frequency: 'daily', time: '03:00', reboot: 'if-needed' } },
  { value: 'weekly', label: 'All, Every Sunday, Restart If Needed', auto: { mode: 'all', frequency: 'weekly', weekday: 0, time: '03:00', reboot: 'if-needed' } },
  { value: 'custom', label: 'Custom' },
  { value: 'off', label: 'Turn Off' },
];
export function AutoAllDialog({ hosts, onClose, onDone }) {
  const able = hosts.filter((h) => h.can_update);
  const unable = hosts.filter((h) => !h.can_update && !h.local);
  const [preset, setPreset] = useState('nightly');
  const [a, setA] = useState({ mode: 'security', frequency: 'daily', weekday: 0, monthday: null, time: '03:00', reboot: 'never' });
  const [picked, setPicked] = useState(() => new Set(able.map((h) => h.id)));
  const on = preset !== 'off';
  const auto = preset === 'custom' ? a : preset === 'off' ? null : { weekday: 0, monthday: null, ...AUTO_PRESETS.find((p) => p.value === preset).auto };
  const pw = usePassword(on);
  const set = (k) => (v) => setA({ ...a, [k]: v });
  const flip = (id) => { const x = new Set(picked); if (x.has(id)) x.delete(id); else x.add(id); setPicked(x); };
  const ids = able.filter((h) => picked.has(h.id)).map((h) => h.id);
  const when = auto ? `${auto.mode === 'all' ? 'All updates' : 'Security updates'} install ${auto.frequency === 'daily' ? 'every day' : auto.frequency === 'weekly' ? `every ${WEEKDAYS[auto.weekday]}` : `every month${auto.monthday ? ` on the ${auto.monthday}` : ' on the first weekday'}`} at ${clockStr(auto.time)} server time${auto.reboot === 'if-needed' ? ', restarting a host only if its updates need it' : ', with no restarts'}. Hold Updates in Settings still stops an install whose new versions carry vulnerabilities.` : 'Automatic updates turn off on the chosen hosts. Nothing else changes.';
  const save = async () => {
    try {
      const r = await api('api/updates/automatic', { method: 'PUT', body: { ids, auto: on ? { ...auto, enabled: true } : { enabled: false }, password: pw.password } });
      toast(`${on ? 'Scheduled' : 'Turned off'} automatic updates on ${r.set.length} host${r.set.length === 1 ? '' : 's'}${r.skipped.length ? `. ${r.skipped.length} couldn’t: ${r.skipped.map((x) => x.name).join(', ')}` : ''}`, r.skipped.length ? 'warning' : 'positive');
      onDone?.(); onClose();
    } catch (e) { pw.clear(); toast(e.message, 'negative'); }
  };
  return (
    <Modal title="Automatic Updates" onClose={onClose} wide
      foot={<><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" disabled={!ids.length || !pw.ok} onClick={save}>{on ? `Schedule On ${ids.length} Host${ids.length === 1 ? '' : 's'}` : `Turn Off On ${ids.length} Host${ids.length === 1 ? '' : 's'}`}</BusyButton></>}>
      <div class="form-stack">
        <div class="field"><span class="label">Schedule</span>
          <div class="preset-list" role="radiogroup" aria-label="Schedule">
            {AUTO_PRESETS.map((p) => <label key={p.value} class={`preset ${preset === p.value ? 'on' : ''}`}><input type="radio" name="auto-preset" checked={preset === p.value} onChange={() => setPreset(p.value)} />{p.label}</label>)}
          </div>
        </div>
        {preset === 'custom' && (
          <>
            <div class="field"><span class="label">Install</span><Seg value={a.mode} onChange={set('mode')} label="Install" options={[{ value: 'security', label: 'Security Updates' }, { value: 'all', label: 'All Updates' }]} /></div>
            <div class="form-grid">
              <Field label="How Often">{(id) => <Select id={id} value={a.frequency} onChange={set('frequency')} options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }]} />}</Field>
              {a.frequency === 'weekly' && <Field label="On">{(id) => <Select id={id} value={String(a.weekday)} onChange={(v) => set('weekday')(Number(v))} options={WEEKDAYS.map((w, i) => ({ value: String(i), label: w }))} />}</Field>}
              {a.frequency === 'monthly' && <Field label="Day Of The Month">{(id) => <Select id={id} value={a.monthday ? String(a.monthday) : ''} onChange={(v) => set('monthday')(v ? Number(v) : null)} options={[{ value: '', label: 'First weekday' }, ...Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))]} />}</Field>}
              <Field label="At (Server Time)">{(id) => <Text id={id} type="time" value={a.time} onInput={(v) => v && set('time')(v)} />}</Field>
            </div>
            <SwitchRow title="Restart If Needed" desc="VMs and containers on a host stop for its restart." checked={a.reboot === 'if-needed'} onChange={(v) => set('reboot')(v ? 'if-needed' : 'never')} />
          </>
        )}
        <div class="notice">{when}</div>
        <div class="field"><span class="label">Hosts ({ids.length} of {able.length})</span>
          <div class="host-picks">
            {able.map((h) => <label key={h.id} class="pick-row"><input type="checkbox" checked={picked.has(h.id)} onChange={() => flip(h.id)} /><span><span>{h.name}</span>{h.auto?.enabled && <span class="faint">Now: {autoLine(h.auto)}</span>}</span></label>)}
          </div>
          {unable.length > 0 && <details class="muted"><summary>{unable.length} host{unable.length === 1 ? '' : 's'} can’t take updates from here</summary><ul>{unable.map((h) => <li key={h.id}>{h.name}: {h.why_not || 'Not checked yet.'}</li>)}</ul></details>}
        </div>
        {on && pw.field}
      </div>
    </Modal>
  );
}

// ---- Update All ----------------------------------------------------------------------------------------------
export function UpdateAllDialog({ initialMode = 'security', onClose, onDone }) {
  // Opens on what the button named: security updates, or all of them when no host has a security update.
  const [mode, setMode] = useState(initialMode === 'all' ? 'all' : 'security');
  const [reboot, setReboot] = useState(false);
  const [parallel, setParallel] = useState('1');
  const [stop, setStop] = useState(true);
  const [first, setFirst] = useState(false);
  const [firstHost, setFirstHost] = useState('');
  const [wait, setWait] = useState('2');
  const [picked, setPicked] = useState(null);
  const [confirm, setConfirm] = useState('');
  const plan = useLoad(() => api(`api/updates/plan?mode=${mode}`), [mode]);
  useEffect(() => { setPicked(null); setConfirm(''); }, [mode]);
  const ready = plan.data?.ready || [];
  const chosen = picked || new Set(ready.map((h) => h.id));
  const n = ready.filter((h) => chosen.has(h.id)).length;
  const flip = (id) => { const s = new Set(chosen); if (s.has(id)) s.delete(id); else s.add(id); setPicked(s); setConfirm(''); };
  const start = async () => {
    try {
      const r = await api('api/updates/run', { method: 'POST', body: { mode, reboot: reboot ? 'if-needed' : 'never', hosts: ready.filter((h) => chosen.has(h.id)).map((h) => h.id), parallel: Number(parallel), stop_on_failure: stop, confirm, ...(testing ? { first: test.id, wait_hours: Number(wait) } : {}) } });
      toast(r.first ? `Updating ${r.first} first` : `Updating ${r.hosts.length} host${r.hosts.length === 1 ? '' : 's'}, ${r.started} at a time`, 'positive');
      onDone?.(); onClose();
    } catch (e) { toast(e.message, 'negative'); }
  };
  const guests = ready.filter((h) => chosen.has(h.id) && h.guests).length;
  const at = Number(parallel);
  // Test One Host First: the host chosen, or the one with the fewest updates waiting.
  const pool = ready.filter((h) => chosen.has(h.id));
  const test = pool.find((h) => h.id === firstHost) || [...pool].sort((a, b) => (a.pending ?? 0) - (b.pending ?? 0))[0];
  const testing = first && n > 1 && test;
  const waitWord = (w) => (w === '24' ? 'a day' : `${w} hour${w === '1' ? '' : 's'}`);
  const what = n ? `${testing ? `${test.name} updates first. ${wait === '0' ? 'Once it installs and reports again' : `If it installs and is still reporting after ${waitWord(wait)}`}, the other ${n - 1} host${n - 1 === 1 ? '' : 's'} update` : `${mode === 'all' ? 'All waiting updates' : 'Security updates'} install on ${n} host${n === 1 ? '' : 's'}`}${n > 1 ? `, ${at === 1 ? 'one at a time' : `${at} at a time`}` : ''}, after a check of the new versions. ${reboot ? `Each restarts only if its updates need it${guests ? `, except ${guests} Proxmox host${guests === 1 ? '' : 's'} with running guests` : ''}.` : 'None restarts.'}` : '';
  return (
    <Modal title="Update All" onClose={onClose} wide
      foot={<><span class="grow" /><button class="btn" onClick={onClose}>Cancel</button><BusyButton class="btn primary" disabled={!n || confirm.trim() !== String(n)} onClick={start}>{n ? `Install On ${n} Host${n === 1 ? '' : 's'} Now` : 'Choose Hosts'}</BusyButton></>}>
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
                  <li key={h.id}><label><input type="checkbox" checked={chosen.has(h.id)} onChange={() => flip(h.id)} /><HostLogo h={h} /><span class="grow">{h.name}{h.kind ? <span class="faint"> · {kindLabel(h.kind)}</span> : null}</span><span class="muted">{mode === 'security' ? `${h.security} security update${h.security === 1 ? '' : 's'}` : `${h.pending} update${h.pending === 1 ? '' : 's'}`}{h.fixes ? `, fixes ${h.fixes} known` : ''}</span></label></li>
                ))}
              </ul>
            )}
            {plan.data.skipped.length > 0 && (
              <details class="skipped"><summary><Icon name="chevron" size={13} />{plan.data.skipped.length} host{plan.data.skipped.length === 1 ? '' : 's'} left out: {plan.data.skipped.slice(0, 3).map((h) => h.name).join(', ')}{plan.data.skipped.length > 3 ? ` and ${plan.data.skipped.length - 3} more` : ''}. <u>Why</u></summary>
                <ul>{plan.data.skipped.map((h) => <li key={h.id}><strong>{h.name}</strong> <span class="muted">{h.reason}</span></li>)}</ul>
              </details>
            )}
          </>
        )}
        {n > 1 && <div class="form-grid">
          <Field label="At A Time" help="One is safest">{(id) => <Select id={id} value={parallel} onChange={setParallel} options={[['1', 'One host at a time'], ['2', 'Two at a time'], ['3', 'Three at a time'], ['5', 'Five at a time']].map(([value, label]) => ({ value, label }))} />}</Field>
        </div>}
        {n > 1 && <SwitchRow title="Test One Host First" desc="Update one host, wait, and do the rest only if it came back well." checked={first} onChange={setFirst} />}
        {testing && (
          <div class="form-grid">
            <Field label="Test On">{(id) => <Select id={id} value={test.id} onChange={setFirstHost} options={pool.map((h) => ({ value: h.id, label: h.name }))} />}</Field>
            <Field label="Then Wait" help="Quiet times can make it longer">{(id) => <Select id={id} value={wait} onChange={setWait} options={[['0', 'Until it reports again'], ['1', '1 hour'], ['2', '2 hours'], ['4', '4 hours'], ['8', '8 hours'], ['24', 'A day']].map(([value, label]) => ({ value, label }))} />}</Field>
          </div>
        )}
        {n > 1 && <SwitchRow title="Stop At The First Failure" checked={stop} onChange={setStop} />}
        <SwitchRow title="Restart If Needed" checked={reboot} onChange={setReboot} />
        {n > 0 && <div class="notice">{what}</div>}
        {n > 0 && <Field label={<>Type <strong>{n}</strong> to confirm</>}>{(id) => <Text id={id} value={confirm} onInput={setConfirm} autoComplete="off" inputMode="numeric" />}</Field>}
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

// The Home Assistant app's side of the yes: an option in its Configuration tab.
const AllowInApp = () => (
  <div class="allow-host">
    <strong><Icon name="lock" size={15} />The BmhDrives app hasn’t allowed it yet</strong>
    <p class="muted">In Home Assistant, open Settings → Apps → BmhDrives → Configuration, turn on Allow Updates and select Save. The app restarts.</p>
  </div>
);

const Block = ({ title, id, children }) => <><div class="section-row" id={id}><h2>{title}</h2></div><div class="panel policy">{children}</div></>;

function Policy({ s, host, policy, onChange }) {
  const [setup, setSetup] = useState(false);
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
  if (localSetup(s)) return <Block title="Updates For This Machine"><p class="muted" style={{ margin: 0 }}>BmhDrives runs in a container or service here, so this machine needs the updates agent. BmhDrives can install it for you.</p><button class="btn" style={{ justifySelf: 'start' }} onClick={() => setSetup(true)}><Icon name="download" size={16} />Set Up Updates</button>{setup && <SetUpDialog host={s} onClose={() => setSetup(false)} onDone={onChange} />}</Block>;
  // A host that updates itself already says so in the box above: once is enough.
  if (selfUpdating(s)) return null;
  if (s.manager && !s.installs) return <Block title="Remote Updates"><p class="muted" style={{ margin: 0 }}>{s.why_not || 'This system can’t take updates from BmhDrives.'}</p></Block>;
  return (
    <Block title="Remote Updates" id="remote-updates">
      <SwitchRow title="Install From BmhDrives" desc={s.allowed_modes?.length === 1 && s.allowed_modes[0] === 'security' ? 'Security updates only, as the machine allows.' : null} checked={allow} onChange={setAllow} />
      {!s.allowed_there && s.state !== 'agent_old' && (s.local ? <AllowInApp /> : <AllowOnHost s={s} host={host} />)}
      {allow && !s.local && <SwitchRow title="Automatic Updates" desc={a.enabled ? `${autoLine(a)}.` : null} checked={a.enabled} onChange={set('enabled')} />}
      {allow && a.enabled && (
        <>
          <div class="field"><span class="label">Install</span><Seg value={a.mode} onChange={set('mode')} label="Install" options={[...(s.modes.includes('security') || !s.modes.length ? [{ value: 'security', label: 'Security Updates' }] : []), ...(s.allowed_modes?.length === 1 ? [] : [{ value: 'all', label: 'All Updates' }])]} /></div>
          <div class="form-grid">
            <Field label="How Often">{(id) => <Select id={id} value={a.frequency} onChange={set('frequency')} options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }]} />}</Field>
            {a.frequency !== 'daily' && !(monthly && a.monthday) && <Field label={monthly ? 'On The First' : 'On'}>{(id) => <Select id={id} value={String(a.weekday)} onChange={(v) => set('weekday')(Number(v))} options={WEEKDAYS.map((w, i) => ({ value: String(i), label: w }))} />}</Field>}
            {monthly && <Field label="Day Of The Month">{(id) => <Select id={id} value={a.monthday ? String(a.monthday) : ''} onChange={(v) => set('monthday')(v ? Number(v) : null)} options={[{ value: '', label: 'First weekday' }, ...Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))]} />}</Field>}
            <Field label="At (Server Time)">{(id) => <Text id={id} type="time" value={a.time} onInput={set('time')} />}</Field>
          </div>
          {s.reboots !== false && <SwitchRow title="Restart If Needed" desc={s.guests != null ? 'VMs and containers stop for the restart.' : null} checked={a.reboot === 'if-needed'} onChange={(v) => set('reboot')(v ? 'if-needed' : 'never')} />}
          {policy.next_auto && !dirty && <p class="muted" style={{ margin: 0 }}>Next: {dateTime(policy.next_auto)}.{policy.last_auto ? ` Last: ${dateTime(policy.last_auto)}, ${String(policy.last_auto_result || '').toLowerCase()}.` : ''}</p>}
        </>
      )}
      {dirty && wider && pw.field}
      {dirty && <BusyButton class="btn primary" style={{ justifySelf: 'start' }} disabled={wider && !pw.ok} onClick={save}>Save</BusyButton>}
    </Block>
  );
}

// This server's own machine, when it isn't Home Assistant: one yes and BmhDrives installs the updates
// agent there itself (as root on the machine), or, where it can't, gives the one command to run there.
function SetUpDialog({ host, onClose, onDone }) {
  const q = useLoad(() => api('api/this-server/updates-setup'), []);
  const [st, setSt] = useState(null);
  const [cmd, setCmd] = useState(null);
  const pw = useConfirmPassword('This installs a service on the machine as root, so BmhDrives asks again');
  const s = st || q.data?.setup;
  const running = s?.status === 'running';
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(async () => { try { const r = await api('api/this-server/updates-setup'); setSt(r.setup); if (r.setup.status !== 'running') onDone?.(); } catch { /* keep trying */ } }, 2000);
    return () => clearInterval(t);
  }, [running]);
  const go = async () => {
    try { const r = await api('api/this-server/updates-setup', { method: 'POST', body: { password: pw.password } }); pw.clear(); setSt(r.setup); if (!r.started) setCmd(r.command); }
    catch (e) { pw.clear(); toast(e.message, 'negative'); }
  };
  const done = s?.status === 'done'; const failed = s?.status === 'error';
  const started = running || done || failed;
  return (
    <Modal title={`Set Up Updates On ${host.name}`} onClose={onClose} wide={started || Boolean(cmd)}
      foot={<><span class="grow" /><button class="btn" onClick={onClose}>{started || cmd ? 'Close' : 'Cancel'}</button>{!started && !cmd && s && <BusyButton class="btn primary" disabled={!pw.ok} onClick={go}>{s.can ? 'Install Now' : 'Show The Command'}</BusyButton>}</>}>
      {!s ? <Skeleton rows={2} title={false} /> : started ? (
        <>
          <p class={failed ? 'neg-text' : done ? 'good-ink' : 'muted'} style={{ marginTop: 0 }}>{done ? 'Installed. The agent checks this machine’s updates now, and its row takes this one’s place in a minute.' : failed ? 'The install didn’t finish. Its output is below.' : 'Installing the updates agent on this machine…'}</p>
          <pre class="run-log">{s.log || 'Starting…'}</pre>
        </>
      ) : cmd ? (
        <>
          <p class="muted" style={{ marginTop: 0 }}>Run this as root on {host.name}. It joins by itself, with nothing to approve:</p>
          <CodeBlock code={cmd} />
        </>
      ) : (
        <>
          <p style={{ marginTop: 0 }}>{s.can
            ? <>BmhDrives installs its updates agent on {host.name}, as root: it downloads Node.js 22 if the machine has none, adds the <code>bmhdrives-agent</code> service and allows updates from BmhDrives. It reads no drives (the server does that), and installing updates still asks you each time.</>
            : <>{s.reason} BmhDrives makes the command, with a key, so the agent joins by itself.</>}</p>
          {pw.field}
        </>
      )}
    </Modal>
  );
}

// Hosts whose updates come from somewhere else (Home Assistant's agent app, a NAS) can be left off the
// Updates page and its score. They're listed here, and brought back from here or their own Updates tab.
const setHidden = async (id, hidden, onChange) => {
  try { await api(`api/hosts/${id}/updates-hidden`, { method: 'PUT', body: { hidden } }); toast(hidden ? 'Left off the Updates page' : 'Back on the Updates page', 'positive'); onChange?.(); } catch (e) { toast(e.message, 'negative'); }
};
function HiddenHosts({ list, admin, onChange }) {
  return (
    <p class="muted hidden-hosts">
      Left off this page: {list.map((h, i) => <span key={h.id}>{i ? ', ' : ''}<a href={`#/updates/${h.id}`}>{h.name}</a></span>)}.
      {admin && list.length === 1 && <> <button type="button" class="btn small quiet" onClick={() => setHidden(list[0].id, false, onChange)}>Show Again</button></>}
    </p>
  );
}
function ShowOnUpdates({ id, hidden, onChange }) {
  return (
    <div class="panel policy" style={{ marginTop: 'var(--gap)' }}>
      <SwitchRow title="Show On The Updates Page" desc={hidden ? 'Left off the list and the security score. Its updates still show here, on its own page.' : 'Turn off for a host whose updates come from somewhere else.'} checked={!hidden} onChange={(v) => setHidden(id, !v, onChange)} />
    </div>
  );
}

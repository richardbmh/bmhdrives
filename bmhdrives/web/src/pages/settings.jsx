// Settings, in tabs: Appearance (everyone), then General, Connections and Backups (admin). Notifications, Users
// and About are pages of their own, shown as tabs here too.
import { useState } from 'preact/hooks';
import { api, download } from '../api.js';
import { Icon } from '../icons.jsx';
import { HttpsSection } from './agents.jsx';
import { THEMES, DEFAULT_THEME } from '../themes.js';
import { chooseTheme, storedTheme, themeFor } from '../theme.js';
import { useApp, useLoad, Section, Field, Text, Num, Select, SwitchRow, Seg, Pill, Modal, toast, confirmAsk, ago, Copy, bytes, dateTime, Skeleton, BusyButton, useConfirmPassword, useIndicator, clockStr, dateStr, fmt } from '../ui.jsx';

export function SettingsFrame({ at, children }) {
  const { can } = useApp();
  const ref = useIndicator(at);
  const tabs = [['appearance', 'Appearance', '#/settings'],
    ...(can('admin') ? [['general', 'General', '#/settings/general'], ['connections', 'Connections', '#/settings/connections'], ['backups', 'Backups', '#/settings/backups']] : []),
    ['alerts', 'Notifications', '#/alerts'], ...(can('admin') ? [['users', 'Users', '#/users']] : []), ['about', 'About', '#/about']];
  return (
    <>
      <div class="title-row"><h1>Settings</h1></div>
      <nav class="tabs" aria-label="Settings" ref={ref}>{tabs.map(([k, label, href]) => <a key={k} href={href} aria-current={at === k ? 'page' : undefined}>{label}</a>)}</nav>
      <div class="settings-body">{children}</div>
    </>
  );
}

export function Settings({ tab }) {
  const { reloadMeta } = useApp();
  const q = useLoad(() => api('api/settings'), []);
  if (!q.data) return <Skeleton form rows={6} title={false} />;
  if (tab === 'backups') return <Backups />;
  if (tab === 'connections') return <><HttpsSection /><HomeAssistant s={q.data} onSaved={q.reload} /><ApiKeys /><Scrutiny /></>;
  return <Prefs s={q.data} onSaved={() => { q.reload(); reloadMeta(); }} />;
}

// A theme as a small picture of the app, drawn with that theme's own colours.
const ThemeCard = ({ t, on, onPick }) => (
  <label class={`theme-card ${on ? 'on' : ''}`}>
    <input class="sr-only" type="radio" name="theme" value={t.id} checked={on} onChange={() => onPick(t.id)} />
    <span class={`theme-pic theme-${t.id}`} aria-hidden="true">
      <span class="tp-side"><i /><b /><s /><s /></span>
      <span class="tp-main"><span class="tp-top"><b /><i /></span>{['f', 'c', 'a'].map((g) => <span class="tp-row" key={g}><i style={{ background: `var(--grade-${g})` }} /><b /></span>)}</span>
    </span>
    <span class="theme-name">{t.name}{on && <Icon name="check" size={18} />}</span>
    <span class="theme-note">{t.note}</span>
  </label>
);

export function Appearance() {
  const { user, setUser } = useApp();
  const pref = user.theme || storedTheme() || DEFAULT_THEME;
  const save = async (theme) => {
    chooseTheme(theme, { animate: true });
    setUser({ ...user, theme });
    try { await api('api/me', { method: 'PUT', body: { theme } }); } catch { toast('Couldn’t save your theme. Try again.', 'negative'); }
  };
  const shown = themeFor(pref).id;
  return (
    <>
      <div class="section-row"><div><h2 id="theme-title">Theme</h2><p class="muted">Changes right away, and only for your account.</p></div></div>
      <div class="theme-grid" role="radiogroup" aria-labelledby="theme-title">{THEMES.map((t) => <ThemeCard key={t.id} t={t} on={shown === t.id} onPick={save} />)}</div>
      <div class="theme-auto"><SwitchRow title="Match This Device" desc="Petrol when your device is dark, Daylight when it’s light" checked={pref === 'system'} onChange={(on) => save(on ? 'system' : shown)} /></div>
    </>
  );
}

// When every host checks for updates: a few presets, or every so many hours, or at set times (server time).
const listOf = (x) => (x.length <= 1 ? x.join('') : `${x.slice(0, -1).join(', ')} and ${x[x.length - 1]}`);
const CHECK_PRESETS = [
  { value: 'hourly', label: 'Every Hour', hours: 1, times: [] },
  { value: 'six', label: 'Every 6 Hours', hours: 6, times: [] },
  { value: 'twice', label: 'Twice A Day', hours: 12, times: ['06:00', '18:00'] },
  { value: 'daily', label: 'Every Day', hours: 24, times: ['03:00'] },
];
const presetOf = (f) => CHECK_PRESETS.find((p) => (f.updatesCheckTimes?.length ? JSON.stringify(p.times) === JSON.stringify(f.updatesCheckTimes) : !p.times.length && p.hours === f.updatesCheckHours))?.value || 'custom';
function CheckSchedule({ f, setF, next }) {
  const [custom, setCustom] = useState(presetOf(f) === 'custom');
  const preset = custom ? 'custom' : presetOf(f);
  const times = f.updatesCheckTimes || [];
  const pick = (v) => {
    if (v === 'custom') { setCustom(true); return; }
    setCustom(false);
    const p = CHECK_PRESETS.find((x) => x.value === v);
    setF({ ...f, updatesCheckHours: p.times.length ? f.updatesCheckHours : p.hours, updatesCheckTimes: p.times });
  };
  const setTimes = (list) => setF({ ...f, updatesCheckTimes: list });
  return (
    <div class="field check-schedule">
      <span class="label">Check Every Host For Updates</span>
      <Seg value={preset} onChange={pick} label="Check every host for updates" options={[...CHECK_PRESETS.map(({ value, label }) => ({ value, label })), { value: 'custom', label: 'Custom' }]} />
      {preset === 'custom' && (
        <>
          <Seg value={times.length ? 'times' : 'every'} onChange={(v) => setTimes(v === 'times' ? ['03:00'] : [])} label="How" options={[{ value: 'every', label: 'Every Few Hours' }, { value: 'times', label: 'At Set Times' }]} />
          {!times.length ? (
            <div class="form-grid"><Field label="Every" help="1 to 168 hours">{(id) => <Num id={id} value={f.updatesCheckHours} onInput={(v) => setF({ ...f, updatesCheckHours: v })} unit="hours" />}</Field></div>
          ) : (
            <div class="time-list">
              {times.map((t, i) => (
                <span class="time-item" key={i}>
                  <input class="input" type="time" aria-label={`Check time ${i + 1}`} value={t} onInput={(e) => { const v = e.currentTarget.value; if (v) setTimes(times.map((x, j) => (j === i ? v : x))); }} />
                  {times.length > 1 && <button type="button" class="btn quiet small icon-only" aria-label={`Remove ${t}`} onClick={() => setTimes(times.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>}
                </span>
              ))}
              {times.length < 8 && <button type="button" class="btn small" onClick={() => setTimes([...times, '12:00'])}><Icon name="plus" size={14} />Add Time</button>}
            </div>
          )}
        </>
      )}
      <span class="help">{times.length ? `At ${listOf(times.map(clockStr))} server time, BmhDrives asks every host to check.${next ? ` Next: ${dateTime(next)}.` : ''}` : `Each host checks on its own every ${f.updatesCheckHours === 1 ? 'hour' : `${f.updatesCheckHours} hours`}.`} Check Again on Updates asks them all now.</span>
    </div>
  );
}

// Quiet Times: when no host installs updates or restarts on its own (server time).
const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DAY_SETS = { every: [0, 1, 2, 3, 4, 5, 6], weekdays: [1, 2, 3, 4, 5], weekends: [0, 6] };
const daysOf = (days) => Object.keys(DAY_SETS).find((k) => DAY_SETS[k].join() === [...days].sort().join()) || 'custom';
export const quietLine = (w) => {
  const set = daysOf(w.days);
  const when = set === 'every' ? 'Every day' : set === 'weekdays' ? 'Weekdays' : set === 'weekends' ? 'Weekends' : [1, 2, 3, 4, 5, 6, 0].filter((d) => w.days.includes(d)).map((d) => DAY_SHORT[d]).join(', ');
  return w.from === w.to ? `${when}, all day` : `${when}, ${clockStr(w.from)} to ${clockStr(w.to)}`;
};
function QuietTimes({ f, setF, until }) {
  const list = f.quietTimes || [];
  const setList = (l) => setF({ ...f, quietTimes: l });
  const setOne = (i, w) => setList(list.map((x, j) => (j === i ? w : x)));
  return (
    <div class="field quiet-times">
      <span class="label">Quiet Times</span>
      {list.map((w, i) => {
        const set = daysOf(w.days);
        return (
          <div class="quiet-row" key={i}>
            <Seg value={set} onChange={(v) => setOne(i, { ...w, days: v === 'custom' ? w.days : DAY_SETS[v] })} label={`Quiet time ${i + 1} days`} options={[{ value: 'every', label: 'Every Day' }, { value: 'weekdays', label: 'Weekdays' }, { value: 'weekends', label: 'Weekends' }, { value: 'custom', label: 'Choose' }]} />
            {set === 'custom' && (
              <div class="day-picks" role="group" aria-label="Days">
                {[1, 2, 3, 4, 5, 6, 0].map((d) => <button type="button" key={d} class="btn small" aria-pressed={w.days.includes(d)} onClick={() => { const days = w.days.includes(d) ? w.days.filter((x) => x !== d) : [...w.days, d]; if (days.length) setOne(i, { ...w, days }); }}>{DAY_SHORT[d]}</button>)}
              </div>
            )}
            <span class="time-span">
              <input class="input" type="time" aria-label="From" value={w.from} onInput={(e) => e.currentTarget.value && setOne(i, { ...w, from: e.currentTarget.value })} />
              <span class="muted">to</span>
              <input class="input" type="time" aria-label="To" value={w.to} onInput={(e) => e.currentTarget.value && setOne(i, { ...w, to: e.currentTarget.value })} />
              <button type="button" class="btn quiet small icon-only" aria-label="Remove this quiet time" onClick={() => setList(list.filter((_, j) => j !== i))}><Icon name="close" size={14} /></button>
            </span>
          </div>
        );
      })}
      {list.length < 6 && <button type="button" class="btn small" style={{ justifySelf: 'start' }} onClick={() => setList([...list, { days: DAY_SETS.every, from: '22:00', to: '07:00' }])}><Icon name="plus" size={14} />Add Quiet Time</button>}
      <span class="help">{list.length ? 'Scheduled updates, and the rest of an Update All that tests one host first, wait until it ends. An install you start manually still runs.' : 'Times when no host installs updates or restarts on its own, such as work hours or the evening.'}{until ? ` Quiet now, until ${dateTime(until)}.` : ''}</span>
    </div>
  );
}

// The weekly summary: one notification on drive health, vulnerabilities, updates and what to replace.
function WeeklySummary({ f, set, next }) {
  const send = async () => { try { const r = await api('api/summary/send', { method: 'POST' }); toast(`Sent “${r.title}”`, 'positive'); } catch (e) { toast(e.message, 'negative'); } };
  return (
    <Section title="Weekly Summary" desc="One notification a week: drive health, vulnerabilities, what installed and which drives to replace.">
      <SwitchRow title="Send A Weekly Summary" desc="To the channels in Notifications that send The Weekly Summary." checked={f.weeklySummary} onChange={set('weeklySummary')} />
      {f.weeklySummary && (
        <div class="form-grid">
          <Field label="Day">{(id) => <Select id={id} value={String(f.weeklyDay)} onChange={(v) => set('weeklyDay')(Number(v))} options={['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => ({ value: String(i), label: d }))} />}</Field>
          <Field label="Time" help={next ? `Next: ${dateTime(next)}` : 'Server time'}>{(id) => <input id={id} class="input" type="time" value={f.weeklyTime} onInput={(e) => e.currentTarget.value && set('weeklyTime')(e.currentTarget.value)} />}</Field>
        </div>
      )}
      <BusyButton class="btn small" style={{ justifySelf: 'start' }} onClick={send}><Icon name="bell" size={15} />Send One Now</BusyButton>
    </Section>
  );
}

// Hold Updates: an install stops, and you're told, when the new versions carry vulnerabilities.
function HoldUpdates({ f, set }) {
  return (
    <>
      <div class="form-grid">
        <Field label="Hold Updates That Bring" help="A held update doesn’t install, and you get a notification saying why. You can still choose Install Anyway.">{(id) => (
          <Select id={id} value={f.updatesHold} onChange={(v) => set('updatesHold')(v || 'off')} options={[
            { value: 'exploited', label: 'A known exploited vulnerability' },
            { value: 'critical', label: 'An exploited or critical one' },
            { value: 'high', label: 'An exploited, critical or high one' },
            { value: 'off', label: 'Never hold' },
          ]} />
        )}</Field>
      </div>
      {f.updatesHold !== 'off' && <SwitchRow title="Also Hold For Ones Already Installed" desc={f.updatesHoldAll ? 'Holds even when the update doesn’t add the vulnerability. On Debian this can hold most updates, since many have no fix yet.' : 'Holds only for vulnerabilities that the update adds.'} checked={f.updatesHoldAll} onChange={set('updatesHoldAll')} />}
    </>
  );
}

function Prefs({ s, onSaved }) {
  const [f, setF] = useState({ ...s.prefs });
  const set = (k) => (v) => setF({ ...f, [k]: v });
  // Send only what changed here, so settings saved elsewhere (Daily Backups) keep their value.
  const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== s.prefs[k]));
  const dirty = Object.keys(changed).length > 0;
  const save = async () => {
    try { await api('api/settings/prefs', { method: 'PUT', body: changed }); toast('Settings saved', 'positive'); onSaved(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <>
      <Section title="Health Rules" desc="Past these, a drive is Replace Soon. A failed SMART check or self-test always counts.">
        <div class="field"><span class="label">Temperature Unit</span><Seg value={f.tempUnit} onChange={set('tempUnit')} label="Temperature Unit" options={[{ value: 'C', label: '°C' }, { value: 'F', label: '°F' }]} /></div>
        <div class="form-grid">
          <Field label="Hard Drive Heat Limit" help="Most are rated to 55–60°C">{(id) => <Num id={id} value={f.tempLimitHdd} onInput={set('tempLimitHdd')} unit="°C" />}</Field>
          <Field label="SSD Heat Limit" help="Most slow down above 70°C">{(id) => <Num id={id} value={f.tempLimitSsd} onInput={set('tempLimitSsd')} unit="°C" />}</Field>
          <Field label="SSD Life Used Limit">{(id) => <Num id={id} value={f.nvmeWearPct} onInput={set('nvmeWearPct')} unit="%" />}</Field>
          <Field label="Age Limit" help="Power-on time. 0: off">{(id) => <Num id={id} value={f.maxAgeYears} onInput={set('maxAgeYears')} unit="years" />}</Field>
          <Field label="Warranty Reminder" help="Before a warranty ends. 0: off">{(id) => <Num id={id} value={f.warrantyWarnDays} onInput={set('warrantyWarnDays')} unit="days" />}</Field>
        </div>
      </Section>
      <Section title="Readings" desc="Each host can change these on its Settings tab.">
        <div class="form-grid">
          <Field label="Read Every">{(id) => <Num id={id} value={f.intervalMin} onInput={set('intervalMin')} unit="min" />}</Field>
          <Field label="Host Not Reporting After" help="0: three missed readings">{(id) => <Num id={id} value={f.offlineAfterMin} onInput={set('offlineAfterMin')} unit="min" />}</Field>
        </div>
        <SwitchRow title="Leave Sleeping Drives Asleep" desc="Read them when they next wake. Saves wear." checked={f.standby} onChange={set('standby')} />
        {f.standby && <>
          <SwitchRow title="Wake Sleeping Drives" desc="When off, a sleeping drive is read the next time it spins. When on, it’s woken every few hours to be read." checked={f.wakeHours !== 0} onChange={(v) => setF({ ...f, wakeHours: v ? 24 : 0 })} />
          <div class="form-grid">
            <Field label="Look For New Drives Every" help="Looking can wake drives">{(id) => <Num id={id} value={f.scanHours} onInput={set('scanHours')} unit="hours" />}</Field>
            {f.wakeHours !== 0 && <Field label="Wake Sleeping Drives Every">{(id) => <Num id={id} value={f.wakeHours} onInput={set('wakeHours')} unit="hours" />}</Field>}
          </div>
        </>}
      </Section>
      <Section title="Updates">
        <SwitchRow title="Look Up Vulnerabilities On osv.dev" desc="Sends package names and versions, never host names, to Google’s open database." checked={f.osvLookups} onChange={set('osvLookups')} />
        <SwitchRow title="Mark Exploited Vulnerabilities" desc="From CISA’s daily list. Those hosts show as Vulnerable." checked={f.kevLookups} onChange={set('kevLookups')} />
        <CheckSchedule f={f} setF={setF} next={dirty ? null : s.next_check} />
        <HoldUpdates f={f} set={set} />
        <SwitchRow title="Snapshot Before Updating" desc="On a host whose system disk is on ZFS, such as Proxmox, BmhDrives takes a snapshot just before installing, so a bad update can be rolled back. It keeps its 3 newest." checked={f.updatesSnapshot} onChange={set('updatesSnapshot')} />
        <QuietTimes f={f} setF={setF} until={s.quiet_until} />
        <div class="form-grid">
          <Field label="Flag A Check Older Than">{(id) => <Num id={id} value={f.updatesStaleDays} onInput={set('updatesStaleDays')} unit="days" />}</Field>
          <Field label="Security Updates Reminder" help="After they wait this long. 0: off">{(id) => <Num id={id} value={f.securityWarnDays} onInput={set('securityWarnDays')} unit="days" />}</Field>
        </div>
      </Section>
      <WeeklySummary f={f} set={set} next={dirty ? null : s.next_summary} />
      <Section title="Keep History" desc="0 keeps it forever.">
        <div class="form-grid">
          <Field label="Attribute History">{(id) => <Num id={id} value={f.readingsDays} onInput={set('readingsDays')} unit="days" />}</Field>
          <Field label="Temperatures">{(id) => <Num id={id} value={f.tempsDays} onInput={set('tempsDays')} unit="days" />}</Field>
          <Field label="Activity Log">{(id) => <Num id={id} value={f.auditDays} onInput={set('auditDays')} unit="days" />}</Field>
        </div>
      </Section>
      {dirty && <div class="savebar"><span>{Object.keys(changed).length} unsaved change{Object.keys(changed).length === 1 ? '' : 's'}</span><button class="btn quiet" onClick={() => setF({ ...s.prefs })}>Undo</button><BusyButton class="btn primary" onClick={save}>Save Settings</BusyButton></div>}
    </>
  );
}

function HomeAssistant({ s, onSaved }) {
  const [f, setF] = useState({ url: s.ha.url, token: '' });
  if (s.addon) return (
    <Section title="Home Assistant" desc="BmhDrives runs as a Home Assistant app.">
      <p class="muted" style={{ margin: 0 }}>Connected. Find it in Home Assistant under <strong>Settings → Devices & Services</strong>. Home Assistant channels need no setup.</p>
    </Section>
  );
  const save = async (clear) => {
    try { await api('api/settings/ha', { method: 'PUT', body: clear ? { url: f.url, clear_token: true } : f }); toast('Home Assistant connection saved', 'positive'); setF({ ...f, token: '' }); onSaved(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <Section title="Home Assistant" desc="For Home Assistant notifications. To show drives there, add the integration with an API key.">
      <div class="form-grid">
        <Field label="Address">{(id) => <Text id={id} value={f.url} onInput={(v) => setF({ ...f, url: v })} placeholder="http://homeassistant.local:8123" />}</Field>
        <Field label="Long-Lived Access Token" help={s.ha.token_set ? 'Saved. Enter it again to change it or the address.' : 'Home Assistant: your profile → Security → Create Token'}>{(id) => <Text id={id} type="password" value={f.token} onInput={(v) => setF({ ...f, token: v })} autoComplete="off" />}</Field>
      </div>
      <div class="toolbar">
        <button class="btn primary" onClick={() => save(false)}>Save</button>
        {s.ha.token_set && <button class="btn" onClick={() => save(true)}>Remove Token</button>}
      </div>
    </Section>
  );
}

function ApiKeys() {
  const q = useLoad(() => api('api/keys'), []);
  const [make, setMake] = useState(false);
  const [shown, setShown] = useState(null);
  const [f, setF] = useState({ name: '', scope: 'control' });
  const pw = useConfirmPassword('A key works without signing in, so BmhDrives asks again');
  const keys = q.data?.keys || [];
  const create = async () => {
    try { const out = await api('api/keys', { method: 'POST', body: { ...f, confirm_password: pw.password || undefined } }); pw.clear(); setShown(out.key); setMake(false); setF({ name: '', scope: 'control' }); q.reload(); } catch (e) { pw.clear(); toast(e.message, 'negative'); }
  };
  const revoke = async (k) => {
    if (!(await confirmAsk(`Revoke “${k.name}”?\n\nAnything using this key stops working.`, { title: 'Revoke API Key?', yes: 'Revoke', danger: true }))) return;
    try { await api(`api/keys/${k.id}`, { method: 'DELETE' }); toast('API key revoked'); q.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <Section title="API Keys" desc="For the Home Assistant integration and scripts.">
      {!keys.length ? null : (
        <table class="rows">
          <thead><tr><th>Name</th><th>Access</th><th>Last Used</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>{keys.map((k) => (
            <tr key={k.id}>
              <td><span class="main">{k.name}</span><span class="sub mono">{k.prefix}…</span></td>
              <td><Pill tone={k.scope === 'control' ? 'warning' : ''}>{k.scope === 'control' ? 'View And Run Self-Tests' : 'View Only'}</Pill></td>
              <td class="muted">{k.revoked ? <Pill tone="negative">Revoked</Pill> : k.last_used_at ? ago(k.last_used_at) : 'Never'}</td>
              <td class="right">{!k.revoked && <button class="btn small danger" onClick={() => revoke(k)}>Revoke</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <button class="btn small" style={{ justifySelf: 'start' }} onClick={() => setMake(true)}><Icon name="key" size={16} />Create API Key</button>
      {make && (
        <Modal title="Create API Key" onClose={() => setMake(false)} foot={<><button class="btn" onClick={() => setMake(false)}>Cancel</button><button class="btn primary" disabled={!f.name || !pw.ok} onClick={create}>Create API Key</button></>}>
          <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={(x) => setF({ ...f, name: x })} placeholder="Home Assistant" />}</Field>
          <Field label="Access" help={f.scope === 'control' ? 'Needed for Home Assistant buttons and switches' : 'Drives, hosts and notifications'}>
            {(id) => <Select id={id} value={f.scope} onChange={(x) => setF({ ...f, scope: x })} options={[{ value: 'control', label: 'View And Run Self-Tests' }, { value: 'read', label: 'View Only' }]} />}
          </Field>
          {pw.field}
        </Modal>
      )}
      {shown && (
        <Modal title="Copy Your API Key" onClose={() => setShown(null)} foot={<button class="btn primary" onClick={() => setShown(null)}>Done</button>}>
          <p class="muted" style={{ margin: 0 }}>This key is shown only once. Store it like a password.</p>
          <div class="toolbar"><span class="secret" style={{ flex: 1 }}>{shown}</span><Copy text={shown} /></div>
        </Modal>
      )}
    </Section>
  );
}

// ---- import from Scrutiny -----------------------------------------------------------------------------
// Scrutiny's drives, matched to these by serial number; the matched ones' history comes in.
function Scrutiny() {
  const st = useLoad(() => api('api/scrutiny'), []);
  const [url, setUrl] = useState(null);
  const [found, setFound] = useState(null);
  const [pick, setPick] = useState(new Set());
  const [done, setDone] = useState(null);
  const addr = url ?? st.data?.url ?? '';
  const find = async () => {
    setDone(null);
    try { const r = await api('api/scrutiny/preview', { method: 'POST', body: { url: addr } }); setFound(r); setPick(new Set(r.drives.filter((d) => d.match).map((d) => d.id))); }
    catch (e) { setFound(null); toast(e.message, 'negative'); }
  };
  const run = async () => {
    try {
      const r = await api('api/scrutiny/import', { method: 'POST', body: { url: found.url, ids: [...pick] } });
      setDone(r); setFound(null); st.reload();
      const n = r.results.filter((x) => x.readings || x.temps).length;
      toast(n ? `History imported for ${n} drive${n === 1 ? '' : 's'}` : 'Nothing new to import', n ? 'positive' : '');
    } catch (e) { toast(e.message, 'negative'); }
  };
  const remove = async () => {
    if (!(await confirmAsk('Take out the history imported from Scrutiny? What BmhDrives read itself stays. You can import it again.', { title: 'Remove Imported History?', yes: 'Remove', danger: true }))) return;
    try { await api('api/scrutiny/import', { method: 'DELETE' }); toast('Imported history removed'); setDone(null); st.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  const matched = found?.drives.filter((d) => d.match) || [];
  const s = st.data;
  return (
    <Section title="Import From Scrutiny" desc="Brings in each drive’s history from before BmhDrives read it: attributes, power-on time and temperatures. Drives are matched by serial number.">
      <div class="toolbar" style={{ alignItems: 'end' }}>
        <Field label="Scrutiny’s Address" class="grow">{(id) => <Text id={id} value={addr} onInput={setUrl} placeholder="http://192.168.1.20:8080" />}</Field>
        <BusyButton class="btn" disabled={!addr} onClick={find}><Icon name="search" size={16} />Find Drives</BusyButton>
      </div>
      {found && (found.drives.length ? <>
        <div class="table-wrap"><table class="rows">
          <thead><tr><th><span class="sr-only">Import</span></th><th>In Scrutiny</th><th>In BmhDrives</th><th class="hide-sm">Last Read</th></tr></thead>
          <tbody>{found.drives.map((d) => (
            <tr key={d.id}>
              <td>{d.match && <input type="checkbox" aria-label={`Import ${d.model || d.serial}`} checked={pick.has(d.id)} onChange={() => { const n = new Set(pick); if (n.has(d.id)) n.delete(d.id); else n.add(d.id); setPick(n); }} />}</td>
              <td><span class="main">{d.model || 'Drive'}</span><span class="sub mono">{d.serial || d.id}</span></td>
              <td>{d.match ? <><span class="main">{d.match.name}</span><span class="sub">{d.match.host_name}</span></> : <span class="muted">No drive with this serial</span>}</td>
              <td class="muted hide-sm">{d.last_read ? dateStr(d.last_read) : '—'}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <div class="toolbar">
          <BusyButton class="btn primary" disabled={!pick.size} onClick={run}><Icon name="download" size={16} />Import History{pick.size ? ` For ${pick.size} Drive${pick.size === 1 ? '' : 's'}` : ''}</BusyButton>
          {!matched.length && <span class="muted">None of these drives is in BmhDrives yet. Add their hosts first.</span>}
        </div>
      </> : <p class="muted" style={{ margin: 0 }}>Scrutiny has no drives.</p>)}
      {done && done.results.length > 0 && <ul class="plain-list">{done.results.map((r) => <li key={r.scrutiny_id}><strong>{r.name}</strong> on {r.host_name}: {r.readings || r.temps ? `${fmt(r.readings)} reading${r.readings === 1 ? '' : 's'} and ${fmt(r.temps)} temperature${r.temps === 1 ? '' : 's'}, ${dateStr(r.from)} to ${dateStr(r.to)}` : r.note}</li>)}</ul>}
      {s?.readings > 0 && <div class="toolbar">
        <span class="muted">Imported: {fmt(s.readings)} reading{s.readings === 1 ? '' : 's'} for {s.drives} drive{s.drives === 1 ? '' : 's'}, back to {dateStr(s.since)}.</span>
        <button class="btn small danger" onClick={remove}><Icon name="trash" size={15} />Remove Imported History</button>
      </div>}
    </Section>
  );
}

// ---- backup and restore ----------------------------------------------------------------------------
const REASON = { daily: 'Daily', manual: 'Saved', 'before-restore': 'Before Restore' };

function Backups() {
  const q = useLoad(() => api('api/backups'), []);
  const [keep, setKeep] = useState(null);
  const [dl, setDl] = useState(false);
  const [restore, setRestore] = useState(null); // 'file' or a saved backup
  const [done, setDone] = useState(null);
  const [bpw, setBpw] = useState(''); // a new password for saved backups
  const [clearing, setClearing] = useState(false);
  const me = useConfirmPassword('Changing this password asks for yours again', Boolean(bpw) || clearing);
  if (!q.data) return <Skeleton rows={4} title={false} cols={3} />;
  const list = q.data.backups;
  const k = keep ?? q.data.keep;
  const saveKeep = async () => { try { await api('api/settings/prefs', { method: 'PUT', body: { backupKeep: k } }); toast('Saved', 'positive'); q.reload(); } catch (e) { toast(e.message, 'negative'); } };
  const savePw = async (clear) => {
    try { await api('api/settings/backup-password', { method: 'PUT', body: { password: clear ? '' : bpw, confirm_password: me.password || undefined } }); setBpw(''); setClearing(false); me.clear(); toast(clear ? 'Saved backups no longer have a password' : 'Saved backups now have a password', 'positive'); q.reload(); } catch (e) { me.clear(); toast(e.message, 'negative'); }
  };
  const saveNow = async () => { try { await api('api/backups', { method: 'POST' }); toast('Backup saved on this server', 'positive'); q.reload(); } catch (e) { toast(e.message, 'negative'); } };
  const get = async (b) => { try { await download(`api/backups/${encodeURIComponent(b.name)}`, b.name); } catch (e) { toast(e.message, 'negative'); } };
  const del = async (b) => {
    if (!(await confirmAsk(`Delete the backup from ${dateTime(b.created_at)}? This can’t be undone.`, { title: 'Delete Backup?', yes: 'Delete', danger: true }))) return;
    try { await api(`api/backups/${encodeURIComponent(b.name)}`, { method: 'DELETE' }); toast('Backup deleted'); q.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <Section title="Backups" desc="Every setting, host, drive, user and channel. With a password, also the HTTPS key and saved secrets.">
      <div class="toolbar">
        <button class="btn primary" onClick={() => setDl(true)}><Icon name="download" size={16} />Download Backup</button>
        <BusyButton class="btn" onClick={saveNow}><Icon name="archive" size={15} />Save On Server</BusyButton>
        <button class="btn" onClick={() => setRestore('file')}><Icon name="upload" size={16} />Restore From File</button>
      </div>
      {q.data.addon && <p class="muted" style={{ margin: 0 }}>Home Assistant backups include BmhDrives too.</p>}
      <div class="form-grid">
        <Field label="Keep Daily Backups" help="Saved each night at 1 AM, on this server. 0: off">{(id) => <Num id={id} value={k} onInput={setKeep} unit="days" />}</Field>
        <Field label="Password For Saved Backups" help={q.data.password_set ? 'Set: saved backups hold everything, encrypted' : 'Optional. Without one, secrets are left out'}>{(id) => <Text id={id} type="password" value={bpw} onInput={setBpw} autoComplete="new-password" placeholder={q.data.password_set ? '••••••••' : ''} />}</Field>
      </div>
      {(bpw || clearing) && me.field}
      {(k !== q.data.keep || bpw || q.data.password_set) && (
        <div class="toolbar">
          {(k !== q.data.keep || bpw) && <BusyButton class="btn small primary" disabled={(bpw.length > 0 && bpw.length < 8) || (Boolean(bpw) && !me.ok)} onClick={async () => { if (k !== q.data.keep) await saveKeep(); if (bpw) await savePw(false); }}>Save</BusyButton>}
          {q.data.password_set && !bpw && !clearing && <button class="btn small quiet" onClick={() => setClearing(true)}>Remove Password…</button>}
          {clearing && <><BusyButton class="btn small" disabled={!me.ok} onClick={() => savePw(true)}>Remove Password</BusyButton><button class="btn small quiet" onClick={() => { setClearing(false); me.clear(); }}>Cancel</button></>}
        </div>
      )}
      {list.length > 0 && <p class="faint" style={{ margin: 0 }}>Saved backups share this server’s disk: download one now and then.</p>}
      {!list.length ? <p class="faint" style={{ margin: 0 }}>No saved backups yet.</p> : (
        <table class="rows">
          <thead><tr><th>Made</th><th>Kind</th><th class="right hide-sm">Size</th><th class="hide-sm">Contents</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>{list.map((b) => (
            <tr key={b.name}>
              <td><span class="main">{dateTime(b.created_at)}</span><span class="sub">{ago(b.created_at)}{b.app_version ? ` · BmhDrives ${b.app_version}` : ''}</span></td>
              <td><Pill tone={b.reason === 'before-restore' ? 'info' : ''}>{REASON[b.reason]}</Pill></td>
              <td class="right num hide-sm">{bytes(b.size, 1)}</td>
              <td class="muted hide-sm">{b.counts ? `${b.counts.hosts} hosts, ${b.counts.drives} drives` : '—'}</td>
              <td class="right row-actions">
                <button class="btn small quiet icon-only" onClick={() => get(b)} aria-label={`Download backup from ${dateTime(b.created_at)}`} title="Download"><Icon name="download" size={15} /></button>
                <button class="btn small" onClick={() => setRestore(b)}>Restore</button>
                <button class="btn small quiet icon-only" onClick={() => del(b)} aria-label={`Delete backup from ${dateTime(b.created_at)}`}><Icon name="trash" size={15} /></button>
              </td>
            </tr>
          ))}</tbody>
        </table>
      )}
      {dl && <DownloadBackup onClose={() => setDl(false)} />}
      {restore && <RestoreBackup from={restore} onClose={() => setRestore(null)} onDone={(r) => { setRestore(null); setDone(r); }} />}
      {done && (
        <Modal title="Backup Restored" onClose={() => location.reload()} foot={<button class="btn primary" onClick={() => location.reload()}>Reload BmhDrives</button>}>
          <p style={{ margin: 0 }}>BmhDrives now has the data from {dateTime(done.created_at)}{done.counts ? `: ${done.counts.hosts} hosts, ${done.counts.drives} drives` : ''}.</p>
          <p class="muted" style={{ margin: 0 }}>Sign in with an account from the backup if you’re asked to. The data from before the restore is saved as a Before Restore backup.</p>
          {done.key_restored && <div class="notice warning">The HTTPS key from the backup is back in use. Reinstall any agent set up after this backup.</div>}
          {!done.secrets && <div class="notice warning"><strong>This backup had no password, so its secrets weren’t in it.</strong><ul style={{ margin: '6px 0 0', paddingLeft: 18 }}><li>Accounts that already existed here keep their password. Others need a new one from an administrator.</li><li>Enter your channels’ tokens, passwords and webhooks again in Settings → Notifications, and the Home Assistant token in Settings → Connections.</li><li>Copy the install command again from Add Host: the setup token is new. Agents already set up keep working.</li></ul></div>}
        </Modal>
      )}
    </Section>
  );
}

function DownloadBackup({ onClose }) {
  const me = useConfirmPassword('A backup holds every account, so BmhDrives asks again');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try { await download('api/backups/download', 'bmhdrives.bmhbak', { method: 'POST', body: { password: pw, confirm_password: me.password || undefined } }); toast('Backup downloaded', 'positive'); onClose(); }
    catch (e) { me.clear(); setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Download Backup" onClose={onClose} foot={<>
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || (pw.length > 0 && pw.length < 8) || !me.ok} onClick={go}>{busy ? 'Making Backup…' : 'Download Backup'}</button>
    </>}>
      <Field label="Password (Optional)" help="At least 8 characters, and it can’t be recovered. Without one, the HTTPS key and saved secrets are left out">
        {(id) => <Text id={id} type="password" value={pw} onInput={setPw} autoComplete="new-password" />}
      </Field>
      {me.field}
    </Modal>
  );
}

function RestoreBackup({ from, onClose, onDone }) {
  const [file, setFile] = useState(null);
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const saved = from !== 'file';
  const me = useConfirmPassword('Restoring replaces every account and setting, so BmhDrives asks for your password again');
  const go = async () => {
    if (!(await confirmAsk('Replace everything in BmhDrives with this backup? The current data is saved first as a Before Restore backup.', { title: 'Restore This Backup?', yes: 'Restore', danger: true }))) return;
    setBusy(true); setErr('');
    try {
      const r = saved
        ? await api(`api/backups/${encodeURIComponent(from.name)}/restore`, { method: 'POST', body: { password: pw } })
        : await api('api/restore', { method: 'POST', raw: file, headers: { 'Content-Type': 'application/octet-stream', ...(pw ? { 'X-Backup-Password': encodeURIComponent(pw) } : {}), ...(me.password ? { 'X-Confirm-Password': encodeURIComponent(me.password) } : {}) } });
      onDone(r);
    } catch (e) { me.clear(); setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Restore Backup" onClose={busy ? () => {} : onClose} foot={<>
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" disabled={busy} onClick={onClose}>Cancel</button>
      <button class="btn danger" disabled={busy || (!saved && !file) || !me.ok} onClick={go}>{busy ? 'Restoring…' : 'Restore Backup'}</button>
    </>}>
      <div class="notice warning">Restoring replaces every setting, host, drive, user and its history with the backup’s. The current data is saved first.</div>
      {saved ? <p style={{ margin: 0 }}>Backup from <strong>{dateTime(from.created_at)}</strong>{from.counts ? `: ${from.counts.hosts} hosts, ${from.counts.drives} drives` : ''}.</p>
        : <Field label="Backup File" help="A .bmhbak file downloaded from BmhDrives">{(id) => <input id={id} class="input" type="file" accept=".bmhbak" onChange={(e) => setFile(e.currentTarget.files[0] || null)} />}</Field>}
      {(!saved || from.encrypted) && <Field label={saved ? 'Backup Password' : 'Backup Password (If It Has One)'}>{(id) => <Text id={id} type="password" value={pw} onInput={setPw} autoComplete="off" />}</Field>}
      {me.field}
    </Modal>
  );
}

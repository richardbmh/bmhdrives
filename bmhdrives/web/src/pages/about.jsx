// About: what BmhDrives does to drives, the settings that are kindest to them (checked against this
// server's own settings), and where to support the project.
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useState } from 'preact/hooks';
import { useApp, useLoad, Section, Pill, SwitchRow, BusyButton, toast, ago, dateStr } from '../ui.jsx';

// The Buy Me a Coffee page. Empty hides the link.
export const SUPPORT_URL = 'https://buymeacoffee.com/richardbmh';

// What each action costs the drive.
const EFFECTS = [
  ['Reading SMART data', 'None', '', 'Asks the drive for its own health report. Nothing is written.'],
  ['Listing drives', 'Can wake a drive', 'info', 'Some drives spin up when listed, so it happens only as often as Look For New Drives Every.'],
  ['Waking a sleeping drive', 'One spin-up', 'info', 'Each spin-up wears a hard drive. By default a sleeping drive is read the next time it spins.'],
  ['Short self-test', 'Light', '', 'About 2 minutes of reading inside the drive.'],
  ['Long self-test', 'Heavy', 'warning', 'Reads the whole drive for hours, adding heat and wear. Every 3 to 4 months is enough.'],
];

const NEVER = [
  'Write to a drive or change its data',
  'Change drive settings: power, cache or firmware',
  'Run a self-test unless you start one or a schedule does',
  'Start a long self-test on an Unhealthy drive without asking first',
  'Wake a sleeping hard drive for a schedule, unless that schedule is set to',
];

export function About() {
  const { prefs, can, meta } = useApp();
  const sch = useLoad(() => api('api/schedules'), []);
  const schedules = sch.data?.schedules || [];
  const on = (kind, freq) => schedules.some((s) => s.enabled && s.kind === kind && (!freq || s.frequency === freq));
  const months = (s) => (s.frequency === 'monthly' ? s.every_months || 1 : s.frequency === 'weekly' ? 0.25 : 0.03);
  const longs = schedules.filter((s) => s.enabled && s.kind === 'long');
  const longEvery = longs.length ? Math.min(...longs.map(months)) : null;
  const shortDaily = schedules.some((s) => s.enabled && s.kind === 'short' && s.frequency === 'daily');
  const waking = schedules.filter((s) => s.enabled && s.wake_drives).length;
  const p = prefs || {};
  const rows = [
    ['Read Every', '15–60 minutes', p.intervalMin != null ? `${p.intervalMin} minutes` : '—', p.intervalMin >= 10],
    ['Leave Sleeping Drives Asleep', 'On', p.standby ? 'On' : 'Off', Boolean(p.standby)],
    ['Use HTTPS For The Web App', 'On (or a reverse proxy with HTTPS)', p.webHttpsOnly ? 'On' : 'Off', Boolean(p.webHttpsOnly) || location.protocol === 'https:'],
    ['Look For New Drives Every', '6 hours or more', p.standby ? `${p.scanHours} hours` : 'Every reading', p.standby && p.scanHours >= 6],
    ['Wake Sleeping Drives', 'Off (read only while spinning), or every 24 hours', p.standby ? (p.wakeHours ? `Every ${p.wakeHours} hours` : 'Off (only while spinning)') : 'Every reading', p.standby && (p.wakeHours === 0 || p.wakeHours >= 24)],
    ['Schedules That Wake Sleeping Drives', 'None', waking ? `${waking} schedule${waking === 1 ? '' : 's'}` : 'None', Boolean(p.standby) && !waking],
    ['Short Self-Test', 'Weekly or monthly', on('short') ? (shortDaily ? 'Daily' : on('short', 'weekly') ? 'Weekly' : 'Monthly') : 'Not scheduled', on('short') && !shortDaily],
    ['Long Self-Test', 'Every 3–4 months', longEvery == null ? 'Not scheduled' : longEvery >= 1 ? (longEvery === 1 ? 'Monthly' : `Every ${longEvery} months`) : 'More than monthly', longEvery != null && longEvery >= 3 && longEvery <= 4],
    ['Hard Drive Heat Limit', '55°C', `${p.tempLimitHdd}°C`, p.tempLimitHdd <= 55],
    ['SSD Heat Limit', '70°C', `${p.tempLimitSsd}°C`, p.tempLimitSsd <= 70],
    ['SSD Life Used Limit', '90%', `${p.nvmeWearPct}%`, p.nvmeWearPct <= 90],
  ];
  // Until the schedules have loaded, their two rows say so rather than "Not scheduled".
  const loaded = Boolean(sch.data);
  if (!loaded) for (const r of rows) if (/Self-Test$/.test(r[0])) { r[2] = 'Checking…'; r[3] = null; }
  const good = rows.filter((r) => r[3]).length;
  const [showAll, setShowAll] = useState(false);
  return (
    <>
      <Section title="Effect On Your Drives" desc="BmhDrives watches your drives and adds as little wear as it can.">
        <div class="table-wrap">
          <table class="rows">
            <thead><tr><th>Action</th><th>Wear</th><th class="hide-sm">Why</th></tr></thead>
            <tbody>{EFFECTS.map(([a, w, tone, why]) => (
              <tr key={a}><td><span class="main">{a}</span></td><td><Pill tone={tone}>{w}</Pill></td><td class="muted wrap hide-sm">{why}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <div>
          <strong>BmhDrives never:</strong>
          <ul class="plain-list">{NEVER.map((n) => <li key={n}><Icon name="check" size={15} />{n}</li>)}</ul>
        </div>
      </Section>

      <Section title="Recommended Settings" desc={loaded ? (good === rows.length ? `All ${rows.length} of your settings match the recommendations.` : `${rows.length - good} of ${rows.length} settings differ from the recommendations.`) : 'Checking your settings…'}>
        {/* All matching: one line, with the table a click away. Some differ: only those show, the rest a click away. */}
        {loaded && !showAll && good > 0 && <button type="button" class="btn small quiet" style={{ justifySelf: 'start' }} onClick={() => setShowAll(true)}>{good === rows.length ? 'Show All' : `Show All ${rows.length}`}</button>}
        {(showAll || !loaded || good < rows.length) && <div class="table-wrap">
          <table class="rows rec">
            <thead><tr><th>Setting</th><th>Recommended</th><th>Yours</th><th class="right">Status</th></tr></thead>
            <tbody>{rows.filter((r) => showAll || !loaded || !r[3]).map(([k, rec, yours, ok]) => (
              <tr key={k}><td class="wrap"><span class="main">{k}</span></td><td class="muted wrap">{rec}</td><td class="wrap">{yours}</td>
                <td class="right">{ok == null ? null : ok ? <Pill tone="positive" icon="check">Recommended</Pill> : <Pill tone="warning" icon="alert">Review</Pill>}</td></tr>
            ))}</tbody>
          </table>
        </div>}
        {loaded && !on('short') && can('operator') && <a class="btn small" style={{ justifySelf: 'start' }} href="#/schedules">Add Recommended Schedules</a>}
        {can('admin') && <a class="btn small" href="#/settings/general"><Icon name="cog" size={16} />Open Settings</a>}
      </Section>

      <Section title="BmhDrives" desc={`Version ${meta?.version || __VERSION__}`}>
        {can('admin') && <Release />}
        <p class="muted" style={{ margin: 0 }}>Attribute meanings and failure rates come from Scrutiny and Backblaze’s public drive data. Logos are from Simple Icons.</p>
        {SUPPORT_URL && <a class="btn primary" style={{ justifySelf: 'start' }} href={SUPPORT_URL} target="_blank" rel="noopener noreferrer"><Icon name="heart" size={16} />Buy Me A Coffee</a>}
      </Section>
    </>
  );
}

// Is a newer BmhDrives out? The server asks GitHub twice a day; Check For Updates asks now.
function Release() {
  const { meta, reloadMeta } = useApp();
  const [r, setR] = useState(meta?.release || null);
  const check = async () => {
    try {
      const out = await api('api/release/check', { method: 'POST' });
      setR(out); reloadMeta();
      toast(out.error ? out.error : out.available ? `BmhDrives ${out.latest} is available` : 'You have the latest version', out.error ? 'negative' : 'positive');
    } catch (e) { toast(e.message, 'negative'); }
  };
  const turn = async (on) => {
    try { await api('api/settings/prefs', { method: 'PUT', body: { releaseCheck: on } }); setR({ ...r, enabled: on, available: on && r?.available }); reloadMeta(); } catch (e) { toast(e.message, 'negative'); }
  };
  if (!r) return null;
  const line = r.available ? `BmhDrives ${r.latest} is available${r.published_at ? `, released ${dateStr(r.published_at)}` : ''}.`
    : r.latest ? 'This is the latest version.' : r.error || 'Not checked yet.';
  return (
    <>
      <div class={`release-row${r.available ? ' new' : ''}`}>
        <div><strong>{r.available ? <Pill tone="info" icon="download">Update Available</Pill> : r.latest ? <Pill tone="positive" icon="check">Up To Date</Pill> : <Pill>Not Checked</Pill>}</strong>
          <span>{line}{r.checked_at ? ` Checked ${ago(r.checked_at)}.` : ''}</span></div>
        <div class="toolbar">
          {r.available && <a class="btn small" href={r.url} target="_blank" rel="noopener noreferrer">What’s New</a>}
          <BusyButton min={2000} class="btn small" onClick={check}><Icon name="refresh" size={15} />Check For Updates</BusyButton>
        </div>
      </div>
      <SwitchRow title="Check For New Versions" desc="Asks GitHub twice a day, and tells administrators when one is out. Nothing installs by itself." checked={r.enabled} onChange={turn} />
    </>
  );
}

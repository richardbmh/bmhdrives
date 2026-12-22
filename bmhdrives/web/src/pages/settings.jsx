// Settings (admin): health rules, readings, retention, Home Assistant connection, API keys.
import { useState } from 'preact/hooks';
import { api, download } from '../api.js';
import { Icon } from '../icons.jsx';
import { useApp, useLoad, Section, Field, Text, Num, Select, SwitchRow, Seg, Pill, Modal, toast, confirmAsk, ago, Copy, bytes, dateTime, Skeleton, BusyButton, useConfirmPassword } from '../ui.jsx';

export function Settings() {
  const { reloadMeta } = useApp();
  const q = useLoad(() => api('api/settings'), []);
  if (!q.data) return <Skeleton tiles={0} rows={5} />;
  return (
    <>
      <div class="title-row"><div><h1>Settings</h1><p>BmhDrives {q.data.version}</p></div></div>
      <Prefs s={q.data} onSaved={() => { q.reload(); reloadMeta(); }} />
      <HomeAssistant s={q.data} onSaved={q.reload} />
      <ApiKeys />
      <Backups />
    </>
  );
}

function Prefs({ s, onSaved }) {
  const [f, setF] = useState({ ...s.prefs });
  const set = (k) => (v) => setF({ ...f, [k]: v });
  // Send only what changed here, so settings saved elsewhere (Daily Backups) keep their value.
  const save = async () => {
    const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== s.prefs[k]));
    try { await api('api/settings/prefs', { method: 'PUT', body: changed }); toast('Settings saved', 'positive'); onSaved(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <>
      <Section title="Health Rules" desc="Limits that make a drive Replace Soon. A failed SMART check or self-test always counts.">
        <div class="field"><span class="label">Temperature Unit</span><Seg value={f.tempUnit} onChange={set('tempUnit')} label="Temperature Unit" options={[{ value: 'C', label: '°C' }, { value: 'F', label: '°F' }]} /></div>
        <div class="form-grid">
          <Field label="Hard Drive Heat Limit" help="Most hard drives are rated to 55–60°C">{(id) => <Num id={id} value={f.tempLimitHdd} onInput={set('tempLimitHdd')} unit="°C" />}</Field>
          <Field label="SSD Heat Limit" help="Most SSDs slow down above 70°C">{(id) => <Num id={id} value={f.tempLimitSsd} onInput={set('tempLimitSsd')} unit="°C" />}</Field>
          <Field label="SSD Life Used Limit" help="Share of its rated writes the SSD has used">{(id) => <Num id={id} value={f.nvmeWearPct} onInput={set('nvmeWearPct')} unit="%" />}</Field>
          <Field label="Age Limit" help="Power-on time. 0 turns it off">{(id) => <Num id={id} value={f.maxAgeYears} onInput={set('maxAgeYears')} unit="years" />}</Field>
          <Field label="Warranty Reminder" help="Notify this many days before a warranty ends. 0 turns it off">{(id) => <Num id={id} value={f.warrantyWarnDays} onInput={set('warrantyWarnDays')} unit="days" />}</Field>
        </div>
      </Section>
      <Section title="Readings" desc="Defaults for every host. Each host can override them.">
        <div class="form-grid">
          <Field label="Read Every">{(id) => <Num id={id} value={f.intervalMin} onInput={set('intervalMin')} unit="min" />}</Field>
          <Field label="Host Not Reporting After" help="0 = after three missed readings">{(id) => <Num id={id} value={f.offlineAfterMin} onInput={set('offlineAfterMin')} unit="min" />}</Field>
        </div>
        <SwitchRow title="Leave Sleeping Drives Asleep" desc="Skips a sleeping drive and reads it when it next wakes. Saves wear." checked={f.standby} onChange={set('standby')} />
        {f.standby && <>
          <SwitchRow title="Read Hard Drives Only While Spinning" desc="On by default: a sleeping drive is never woken; it’s read the next time it spins. Off: wake it every few hours so it’s still checked." checked={f.wakeHours === 0} onChange={(v) => setF({ ...f, wakeHours: v ? 0 : 24 })} />
          <div class="form-grid">
            <Field label="Look For New Drives Every" help="Listing drives can wake them. Read Now always looks.">{(id) => <Num id={id} value={f.scanHours} onInput={set('scanHours')} unit="hours" />}</Field>
            {f.wakeHours !== 0 && <Field label="Wake A Sleeping Drive Every" help="So an always-asleep drive is still checked">{(id) => <Num id={id} value={f.wakeHours} onInput={set('wakeHours')} unit="hours" />}</Field>}
          </div>
        </>}
      </Section>
      <Section title="Updates" desc="How hosts check for OS and package updates, and where vulnerabilities come from.">
        <SwitchRow title="Look Up Vulnerabilities On osv.dev" desc="Sends the names and versions of installed packages (Debian, Ubuntu, Alpine) to osv.dev, Google’s open vulnerability database. Never host names. Off: only CVEs the package manager names (Windows Update, DNF) show." checked={f.osvLookups} onChange={set('osvLookups')} />
        <SwitchRow title="Mark Known Exploited Vulnerabilities" desc="Fetches CISA’s list of vulnerabilities attackers use, once a day, and marks them. Those hosts show as Vulnerable." checked={f.kevLookups} onChange={set('kevLookups')} />
        <div class="form-grid">
          <Field label="Check For Updates Every" help="Each agent checks with the system’s own tools">{(id) => <Num id={id} value={f.updatesCheckHours} onInput={set('updatesCheckHours')} unit="hours" />}</Field>
          <Field label="Check Out Of Date After" help="A host that hasn’t checked this long is flagged">{(id) => <Num id={id} value={f.updatesStaleDays} onInput={set('updatesStaleDays')} unit="days" />}</Field>
          <Field label="Security Updates Reminder" help="Notify when security updates have waited this long. 0 turns it off">{(id) => <Num id={id} value={f.securityWarnDays} onInput={set('securityWarnDays')} unit="days" />}</Field>
        </div>
      </Section>
      <Section title="Keep History" desc="Older history is deleted each night. 0 keeps it forever.">
        <div class="form-grid">
          <Field label="Attribute History">{(id) => <Num id={id} value={f.readingsDays} onInput={set('readingsDays')} unit="days" />}</Field>
          <Field label="Temperatures">{(id) => <Num id={id} value={f.tempsDays} onInput={set('tempsDays')} unit="days" />}</Field>
          <Field label="Activity Log">{(id) => <Num id={id} value={f.auditDays} onInput={set('auditDays')} unit="days" />}</Field>
        </div>
        <BusyButton class="btn primary" style={{ justifySelf: 'start' }} onClick={save}>Save Settings</BusyButton>
      </Section>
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
    <Section title="Home Assistant" desc="Needed for Home Assistant channels. To show drives in Home Assistant, add the BmhDrives integration with an API key.">
      <div class="form-grid">
        <Field label="Address">{(id) => <Text id={id} value={f.url} onInput={(v) => setF({ ...f, url: v })} placeholder="http://homeassistant.local:8123" />}</Field>
        <Field label="Long-Lived Access Token" help={s.ha.token_set ? 'A token is saved. Enter a new one to replace it, or enter it again to change the address.' : 'Your profile in Home Assistant → Security → Create Token'}>{(id) => <Text id={id} type="password" value={f.token} onInput={(v) => setF({ ...f, token: v })} autoComplete="off" />}</Field>
      </div>
      <div class="toolbar">
        <button class="btn primary" onClick={() => save(false)}>Save Connection</button>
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
  const pw = useConfirmPassword('A key works without signing in, so making one asks for your password again');
  const keys = q.data?.keys || [];
  const create = async () => {
    try { const out = await api('api/keys', { method: 'POST', body: { ...f, confirm_password: pw.password || undefined } }); pw.clear(); setShown(out.key); setMake(false); setF({ name: '', scope: 'control' }); q.reload(); } catch (e) { pw.clear(); toast(e.message, 'negative'); }
  };
  const revoke = async (k) => {
    if (!confirmAsk(`Revoke “${k.name}”?\n\nAnything using this key stops working.`)) return;
    try { await api(`api/keys/${k.id}`, { method: 'DELETE' }); toast('API key revoked'); q.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <Section title="API Keys" desc="Lets the Home Assistant integration and scripts use BmhDrives. Agents use Agent Keys instead.">
      {!keys.length ? <p class="faint" style={{ margin: 0 }}>No API keys yet. Create one to connect Home Assistant.</p> : (
        <table class="rows">
          <thead><tr><th>Name</th><th>Access</th><th>Last Used</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>{keys.map((k) => (
            <tr key={k.id}>
              <td><span class="main">{k.name}</span><span class="sub mono">{k.prefix}…</span></td>
              <td><Pill tone={k.scope === 'control' ? 'warning' : ''}>{k.scope === 'control' ? 'View And Run Self-Tests' : 'View Only'}</Pill></td>
              <td class="muted">{k.revoked ? <Pill tone="negative">Revoked</Pill> : k.last_used_at ? ago(k.last_used_at) : 'Never'}</td>
              <td class="right">{!k.revoked && <button class="btn small danger" onClick={() => revoke(k)}>Revoke API Key</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <button class="btn small" style={{ justifySelf: 'start' }} onClick={() => setMake(true)}><Icon name="key" size={16} />Create API Key</button>
      {make && (
        <Modal title="Create API Key" onClose={() => setMake(false)} foot={<><button class="btn" onClick={() => setMake(false)}>Cancel</button><button class="btn primary" disabled={!f.name || !pw.ok} onClick={create}>Create API Key</button></>}>
          <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={(x) => setF({ ...f, name: x })} placeholder="Home Assistant" />}</Field>
          <Field label="Access" help={f.scope === 'control' ? 'Views everything, runs and stops self-tests, turns schedules on and off. Needed for Home Assistant buttons and switches.' : 'Views drives, hosts and notifications only.'}>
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

// ---- backup and restore ----------------------------------------------------------------------------
const REASON = { daily: 'Daily', manual: 'Saved', 'before-restore': 'Before Restore' };

function Backups() {
  const q = useLoad(() => api('api/backups'), []);
  const [keep, setKeep] = useState(null);
  const [dl, setDl] = useState(false);
  const [restore, setRestore] = useState(null); // 'file' or a saved backup
  const [done, setDone] = useState(null);
  const [bpw, setBpw] = useState(''); // a new password for saved backups
  if (!q.data) return null;
  const list = q.data.backups;
  const k = keep ?? q.data.keep;
  const saveKeep = async () => { try { await api('api/settings/prefs', { method: 'PUT', body: { backupKeep: k } }); toast('Daily backups saved', 'positive'); q.reload(); } catch (e) { toast(e.message, 'negative'); } };
  const savePw = async (clear) => {
    try { await api('api/settings/backup-password', { method: 'PUT', body: { password: clear ? '' : bpw } }); setBpw(''); toast(clear ? 'Saved backups no longer have a password' : 'Saved backups now have a password', 'positive'); q.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  const saveNow = async () => { try { await api('api/backups', { method: 'POST' }); toast('Backup saved on this server', 'positive'); q.reload(); } catch (e) { toast(e.message, 'negative'); } };
  const get = async (b) => { try { await download(`api/backups/${encodeURIComponent(b.name)}`, b.name); } catch (e) { toast(e.message, 'negative'); } };
  const del = async (b) => {
    if (!confirmAsk(`Delete the backup from ${dateTime(b.created_at)}? This can’t be undone.`)) return;
    try { await api(`api/backups/${encodeURIComponent(b.name)}`, { method: 'DELETE' }); toast('Backup deleted'); q.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <Section title="Backup And Restore" desc="A backup holds every setting, host, drive and its history, user and channel. With a password, also this server’s HTTPS key and saved tokens.">
      <div class="toolbar">
        <button class="btn primary" onClick={() => setDl(true)}><Icon name="download" size={16} />Download Backup</button>
        <button class="btn" onClick={() => setRestore('file')}><Icon name="upload" size={16} />Restore From File</button>
      </div>
      {q.data.addon && <p class="muted" style={{ margin: 0 }}>Home Assistant backups include BmhDrives too.</p>}
      <div class="form-grid">
        <Field label="Keep Daily Backups" help="Saved each night on this server. 0 turns them off">{(id) => <Num id={id} value={k} onInput={setKeep} unit="days" />}</Field>
      </div>
      <div class="form-grid">
        <Field label="Password For Saved Backups" help={q.data.password_set ? 'Set. Saved backups are encrypted and hold everything. Enter a new one to replace it.' : 'Optional. Without one, saved backups leave out the HTTPS key, saved tokens, passwords and channel secrets.'}>{(id) => <Text id={id} type="password" value={bpw} onInput={setBpw} autoComplete="new-password" />}</Field>
      </div>
      <div class="toolbar">
        <button class="btn small" disabled={bpw.length > 0 && bpw.length < 8 || !bpw} onClick={() => savePw(false)}>Save Password</button>
        {q.data.password_set && <button class="btn small quiet" onClick={() => savePw(true)}>Remove Password</button>}
      </div>
      <div class="toolbar">
        <BusyButton class="btn small" disabled={k === q.data.keep} onClick={saveKeep}>Save Daily Backups</BusyButton>
        <BusyButton class="btn small" onClick={saveNow}><Icon name="archive" size={15} />Save Backup Now</BusyButton>
      </div>
      {list.length > 0 && <div class="notice">Saved backups are on the same disk as BmhDrives. Download one now and then, so a failed disk doesn’t take them too.</div>}
      {!list.length ? <p class="faint" style={{ margin: 0 }}>No saved backups yet. The first daily backup is made within an hour.</p> : (
        <table class="rows">
          <thead><tr><th>Made</th><th>Kind</th><th class="right hide-sm">Size</th><th class="hide-sm">Contents</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>{list.map((b) => (
            <tr key={b.name}>
              <td><span class="main">{dateTime(b.created_at)}</span><span class="sub">{ago(b.created_at)}{b.app_version ? ` · BmhDrives ${b.app_version}` : ''}</span></td>
              <td><Pill tone={b.reason === 'before-restore' ? 'info' : ''}>{REASON[b.reason]}</Pill></td>
              <td class="right num hide-sm">{bytes(b.size, 1)}</td>
              <td class="muted hide-sm">{b.counts ? `${b.counts.hosts} hosts, ${b.counts.drives} drives` : '—'}</td>
              <td class="right row-actions">
                <button class="btn small quiet" onClick={() => get(b)}><Icon name="download" size={15} />Download</button>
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
          {!done.secrets && <div class="notice warning">This backup had no password, so it held no saved tokens, passwords or channel secrets. Accounts that also exist on this server keep their current password, and so does yours. Others need a new password from an administrator. Enter the mail password, Telegram bot token, Discord webhook, and webhook addresses and secrets of your channels again under Alerts, and the Home Assistant token under Settings, and copy the install command again from Add Agent (the setup token is new). Agents already set up keep working.</div>}
        </Modal>
      )}
    </Section>
  );
}

function DownloadBackup({ onClose }) {
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => {
    setBusy(true); setErr('');
    try { await download('api/backups/download', 'bmhdrives.bmhbak', { method: 'POST', body: { password: pw, confirm_password: me.password || undefined } }); toast('Backup downloaded', 'positive'); onClose(); }
    catch (e) { setErr(e.message); } finally { setBusy(false); }
  };
  return (
    <Modal title="Download Backup" onClose={onClose} foot={<>
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn primary" disabled={busy || (pw.length > 0 && pw.length < 8)} onClick={go}>{busy ? 'Making Backup…' : 'Download Backup'}</button>
    </>}>
      <Field label="Password (Optional)" help="At least 8 characters; a lost password can’t be recovered. With one, the backup holds everything, encrypted. Without one, it leaves out the HTTPS key, saved tokens, passwords and channel secrets: restored on another machine, agents need installing again and Home Assistant’s token entering again">
        {(id) => <Text id={id} type="password" value={pw} onInput={setPw} autoComplete="new-password" />}
      </Field>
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
    if (!confirmAsk('Replace everything in BmhDrives with this backup? The current data is saved first as a Before Restore backup.')) return;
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

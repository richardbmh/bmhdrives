// Settings (admin): health rules, readings, retention, Home Assistant connection, API keys.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useApp, useLoad, Section, Field, Text, Num, Select, SwitchRow, Seg, Pill, Modal, toast, confirmAsk, ago, Copy } from '../ui.jsx';

export function Settings() {
  const { reloadMeta } = useApp();
  const q = useLoad(() => api('api/settings'), []);
  if (!q.data) return null;
  return (
    <>
      <div class="title-row"><div><h1>Settings</h1><p>BmhDrives {q.data.version}</p></div></div>
      <Prefs s={q.data} onSaved={() => { q.reload(); reloadMeta(); }} />
      <HomeAssistant s={q.data} onSaved={q.reload} />
      <ApiKeys />
    </>
  );
}

function Prefs({ s, onSaved }) {
  const [f, setF] = useState({ ...s.prefs });
  const set = (k) => (v) => setF({ ...f, [k]: v });
  const save = async () => { try { await api('api/settings/prefs', { method: 'PUT', body: f }); toast('Settings saved', 'positive'); onSaved(); } catch (e) { toast(e.message, 'negative'); } };
  return (
    <>
      <Section title="Health Rules" desc="When a drive is graded Replace Soon. SMART failures, failing attributes and failed self-tests always count.">
        <div class="field"><span class="label">Temperature Unit</span><Seg value={f.tempUnit} onChange={set('tempUnit')} label="Temperature Unit" options={[{ value: 'C', label: '°C' }, { value: 'F', label: '°F' }]} /></div>
        <div class="form-grid">
          <Field label="Hard Drive Too Hot" help="In °C. Most hard drives are rated to 55–60°C.">{(id) => <Num id={id} value={f.tempLimitHdd} onInput={set('tempLimitHdd')} unit="°C" />}</Field>
          <Field label="SSD Too Hot" help="In °C. Most SSDs throttle at 70°C or more.">{(id) => <Num id={id} value={f.tempLimitSsd} onInput={set('tempLimitSsd')} unit="°C" />}</Field>
          <Field label="SSD Worn" help="Rated life used, as the drive reports it">{(id) => <Num id={id} value={f.nvmeWearPct} onInput={set('nvmeWearPct')} unit="%" />}</Field>
          <Field label="Old Drive" help="Powered on longer than this. 0 turns it off.">{(id) => <Num id={id} value={f.maxAgeYears} onInput={set('maxAgeYears')} unit="years" />}</Field>
          <Field label="Warranty Reminder" help="Alert this many days before a warranty ends. 0 turns it off.">{(id) => <Num id={id} value={f.warrantyWarnDays} onInput={set('warrantyWarnDays')} unit="days" />}</Field>
        </div>
      </Section>
      <Section title="Readings" desc="How often hosts read their drives. Each host can change this.">
        <div class="form-grid">
          <Field label="Read Every">{(id) => <Num id={id} value={f.intervalMin} onInput={set('intervalMin')} unit="min" />}</Field>
          <Field label="Host Not Reporting After" help="0 means three missed readings">{(id) => <Num id={id} value={f.offlineAfterMin} onInput={set('offlineAfterMin')} unit="min" />}</Field>
        </div>
        <SwitchRow title="Leave Sleeping Drives Asleep" desc="The default for hosts. Better for hard drives: each wake-up is wear. A sleeping drive is skipped and read the next time it’s awake." checked={f.standby} onChange={set('standby')} />
        {f.standby && (
          <div class="form-grid">
            <Field label="Look For New Drives Every" help="Listing the drives can wake some of them, so it’s done this often. Read Now always looks.">{(id) => <Num id={id} value={f.scanHours} onInput={set('scanHours')} unit="hours" />}</Field>
            <Field label="Wake A Sleeping Drive Every" help="So a drive that’s always asleep is still checked. 0 never wakes it: it’s read only while awake.">{(id) => <Num id={id} value={f.wakeHours} onInput={set('wakeHours')} unit="hours" />}</Field>
          </div>
        )}
      </Section>
      <Section title="Keep History" desc="Older history is deleted each night. 0 keeps it forever.">
        <div class="form-grid">
          <Field label="Attribute History">{(id) => <Num id={id} value={f.readingsDays} onInput={set('readingsDays')} unit="days" />}</Field>
          <Field label="Temperatures">{(id) => <Num id={id} value={f.tempsDays} onInput={set('tempsDays')} unit="days" />}</Field>
          <Field label="Activity Log">{(id) => <Num id={id} value={f.auditDays} onInput={set('auditDays')} unit="days" />}</Field>
        </div>
        <button class="btn primary" style={{ justifySelf: 'start' }} onClick={save}>Save Settings</button>
      </Section>
    </>
  );
}

function HomeAssistant({ s, onSaved }) {
  const [f, setF] = useState({ url: s.ha.url, token: '' });
  if (s.addon) return (
    <Section title="Home Assistant" desc="BmhDrives runs as a Home Assistant app.">
      <p class="muted" style={{ margin: 0 }}>It’s connected already: Home Assistant finds it under <strong>Settings → Devices & Services</strong>, and Home Assistant alert channels work without setup.</p>
    </Section>
  );
  const save = async (clear) => {
    try { await api('api/settings/ha', { method: 'PUT', body: clear ? { url: f.url, clear_token: true } : f }); toast('Home Assistant connection saved', 'positive'); setF({ ...f, token: '' }); onSaved(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <Section title="Home Assistant" desc="For Home Assistant alert channels. To show drives in Home Assistant, add the BmhDrives integration there with an API key below.">
      <div class="form-grid">
        <Field label="Address">{(id) => <Text id={id} value={f.url} onInput={(v) => setF({ ...f, url: v })} placeholder="http://homeassistant.local:8123" />}</Field>
        <Field label="Long-Lived Access Token" help={s.ha.token_set ? 'A token is saved. Enter a new one to replace it.' : 'Your profile in Home Assistant → Security → Create Token'}>{(id) => <Text id={id} type="password" value={f.token} onInput={(v) => setF({ ...f, token: v })} autoComplete="off" />}</Field>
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
  const keys = q.data?.keys || [];
  const create = async () => {
    try { const out = await api('api/keys', { method: 'POST', body: f }); setShown(out.key); setMake(false); setF({ name: '', scope: 'control' }); q.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  const revoke = async (k) => {
    if (!confirmAsk(`Revoke “${k.name}”?\n\nAnything using this key stops working.`)) return;
    try { await api(`api/keys/${k.id}`, { method: 'DELETE' }); toast('Key revoked'); q.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <Section title="API Keys" desc="For the Home Assistant integration and scripts. Agents have their own keys on each host’s page.">
      {!keys.length ? <p class="faint" style={{ margin: 0 }}>No API keys yet.</p> : (
        <table class="rows">
          <thead><tr><th>Name</th><th>Access</th><th>Last Used</th><th><span class="sr-only">Actions</span></th></tr></thead>
          <tbody>{keys.map((k) => (
            <tr key={k.id}>
              <td><span class="main">{k.name}</span><span class="sub mono">{k.prefix}…</span></td>
              <td><Pill tone={k.scope === 'control' ? 'warning' : ''}>{k.scope === 'control' ? 'Read And Run Tests' : 'Read Only'}</Pill></td>
              <td class="muted">{k.revoked ? <Pill tone="negative">Revoked</Pill> : k.last_used_at ? ago(k.last_used_at) : 'Never'}</td>
              <td class="right">{!k.revoked && <button class="btn small danger" onClick={() => revoke(k)}>Revoke Key</button>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <button class="btn small" style={{ justifySelf: 'start' }} onClick={() => setMake(true)}><Icon name="key" size={16} />Create API Key</button>
      {make && (
        <Modal title="Create API Key" onClose={() => setMake(false)} foot={<><button class="btn" onClick={() => setMake(false)}>Cancel</button><button class="btn primary" disabled={!f.name} onClick={create}>Create Key</button></>}>
          <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={(x) => setF({ ...f, name: x })} placeholder="Home Assistant" />}</Field>
          <Field label="Access" help={f.scope === 'control' ? 'Can view everything, run and stop self-tests, and turn schedules on and off. Needed for the Home Assistant buttons and switches.' : 'Can view drives, hosts and alerts only.'}>
            {(id) => <Select id={id} value={f.scope} onChange={(x) => setF({ ...f, scope: x })} options={[{ value: 'control', label: 'Read And Run Tests' }, { value: 'read', label: 'Read Only' }]} />}
          </Field>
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

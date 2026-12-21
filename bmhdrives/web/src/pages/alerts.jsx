// Alerts: what happened, and where it's sent (Home Assistant, email, Discord, Telegram, webhook).
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useApp, useLoad, Empty, Pill, Modal, Field, Text, Num, Select, SwitchRow, toast, confirmAsk, ago } from '../ui.jsx';
import { EventRow } from './overview.jsx';

const KIND = {
  homeassistant: { label: 'Home Assistant', icon: 'ha' },
  email: { label: 'Email', icon: 'mail' },
  discord: { label: 'Discord', icon: 'bell' },
  telegram: { label: 'Telegram', icon: 'bell' },
  webhook: { label: 'Webhook', icon: 'link' },
};

export function Alerts() {
  const { can } = useApp();
  const ev = useLoad(() => api('api/events?limit=200'), [], { live: ['events'] });
  const ch = useLoad(() => (can('admin') ? api('api/channels') : Promise.resolve({ channels: [] })), []);
  const [edit, setEdit] = useState(null);
  const channels = ch.data?.channels || [];
  const events = ev.data?.events || [];
  return (
    <>
      <div class="title-row">
        <div><h1>Notifications</h1><p>Health changes, self-test results and hosts that stop reporting.</p></div>
        {can('admin') && <div class="actions"><button class="btn primary" onClick={() => setEdit('new')}><Icon name="plus" size={16} />Add Channel</button></div>}
      </div>
      {can('admin') && (
        <>
          <div class="section-row" style={{ marginTop: 0 }}><h2>Channels</h2></div>
          <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
            {!channels.length ? <Empty icon="bell" title="No Channels Yet" action={<button class="btn primary small" onClick={() => setEdit('new')}><Icon name="plus" size={16} />Add Channel</button>}>Add Channel to send notifications to Home Assistant, email, Discord, Telegram or a webhook.</Empty> : (
              <div class="table-wrap">
                <table class="rows">
                  <thead><tr><th>Channel</th><th>Sends</th><th>Status</th></tr></thead>
                  <tbody>
                    {channels.map((c) => (
                      <tr key={c.id} class="link" tabIndex={0} onClick={() => setEdit(c)} onKeyDown={(e) => e.key === 'Enter' && setEdit(c)}>
                        <td><span class="drive-cell"><span class="drive-ico"><Icon name={KIND[c.kind].icon} size={18} /></span><span><span class="main">{c.name}</span><span class="sub">{KIND[c.kind].label}</span></span></span></td>
                        <td class="muted">{c.events.length} kind{c.events.length === 1 ? '' : 's'} of notification</td>
                        <td>{!c.enabled ? <Pill>Paused</Pill> : c.last_error ? <Pill tone="negative" icon="alert">Failing</Pill> : c.last_sent ? <Pill tone="positive" icon="check">Sent {ago(c.last_sent)}</Pill> : <Pill>Nothing Sent Yet</Pill>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
      <div class="section-row"><h2>History</h2></div>
      <div class="panel">{events.length ? events.map((e) => <EventRow key={e.id} e={e} />) : <Empty icon="bell" title="No Notifications Yet">Notifications appear here as they happen.</Empty>}</div>
      {edit && <EditChannel c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onSaved={ch.reload} />}
    </>
  );
}

function EditChannel({ c, onClose, onSaved }) {
  const { meta } = useApp();
  const kinds = Object.entries(meta?.event_kinds || {}).filter(([, v]) => !v.hidden);
  const [f, setF] = useState(c ? { ...c } : { kind: 'homeassistant', name: '', enabled: true, config: { service: 'persistent_notification', port: 587, security: 'starttls' }, events: kinds.filter(([, v]) => v.default).map(([k]) => k) });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const cfg = f.config || {};
  const setC = (k) => (v) => setF({ ...f, config: { ...cfg, [k]: v } });
  const toggleEvent = (k) => setF({ ...f, events: f.events.includes(k) ? f.events.filter((x) => x !== k) : [...f.events, k] });
  const save = async (andTest) => {
    setBusy(true); setErr('');
    try {
      const out = await api(c ? `api/channels/${c.id}` : 'api/channels', { method: c ? 'PUT' : 'POST', body: f });
      if (andTest) { await api(`api/channels/${out.channel.id}/test`, { method: 'POST' }); toast('Test notification sent', 'positive'); }
      else toast('Channel saved', 'positive');
      onSaved();
      if (!andTest) onClose(); else setF({ ...out.channel });
    } catch (e) { setErr(e.message); onSaved(); } finally { setBusy(false); }
  };
  const del = async () => {
    if (!confirmAsk(`Delete “${c.name}”? Notifications stop going there.`)) return;
    try { await api(`api/channels/${c.id}`, { method: 'DELETE' }); toast('Channel deleted'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={c ? c.name : 'Add Channel'} onClose={onClose} foot={<>
      {c && <button class="btn danger" onClick={del}><Icon name="trash" size={16} />Delete Channel</button>}
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" disabled={busy} onClick={() => save(true)}>Save And Send Test</button>
      <button class="btn primary" disabled={busy} onClick={() => save(false)}>{c ? 'Save Changes' : 'Add Channel'}</button>
    </>}>
      {!c && <Field label="Send To">{(id) => <Select id={id} value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={Object.entries(KIND).map(([value, k]) => ({ value, label: k.label }))} />}</Field>}
      <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={(v) => setF({ ...f, name: v })} placeholder={KIND[f.kind].label} />}</Field>
      {f.kind === 'homeassistant' && <>
        <Field label="Notify Action" help="persistent_notification shows in Home Assistant. For a phone, use its notify action, such as notify.mobile_app_pixel_8 (listed under Tools → Actions).">{(id) => <Text id={id} value={cfg.service} onInput={setC('service')} placeholder="notify.mobile_app_your_phone" />}</Field>
        {!meta?.addon && <p class="muted" style={{ margin: 0 }}>First add Home Assistant’s address and token in Settings → Home Assistant.</p>}
      </>}
      {f.kind === 'email' && <div class="form-grid">
        <Field label="Mail Server">{(id) => <Text id={id} value={cfg.host} onInput={setC('host')} placeholder="smtp.gmail.com" />}</Field>
        <Field label="Port">{(id) => <Num id={id} value={cfg.port} onInput={setC('port')} />}</Field>
        <Field label="Security" class="full">{(id) => <Select id={id} value={cfg.security} onChange={setC('security')} options={[{ value: 'starttls', label: 'STARTTLS (usually port 587)' }, { value: 'tls', label: 'TLS (usually port 465)' }, { value: 'none', label: 'None (local relay only)' }]} />}</Field>
        <Field label="Username">{(id) => <Text id={id} value={cfg.username} onInput={setC('username')} autoComplete="off" />}</Field>
        <Field label="Password" help="For Gmail, use an app password. Enter it again if you change the server or the username">{(id) => <Text id={id} type="password" value={cfg.password} onInput={setC('password')} autoComplete="new-password" />}</Field>
        <Field label="From">{(id) => <Text id={id} value={cfg.from} onInput={setC('from')} placeholder="BmhDrives <nas@example.com>" />}</Field>
        <Field label="To" help="Separate addresses with commas">{(id) => <Text id={id} value={cfg.to} onInput={setC('to')} />}</Field>
      </div>}
      {f.kind === 'discord' && <Field label="Webhook URL" help="Discord channel → Edit Channel → Integrations → Webhooks → New Webhook → Copy Webhook URL">{(id) => <Text id={id} value={cfg.webhook_url} onInput={setC('webhook_url')} placeholder="https://discord.com/api/webhooks/…" />}</Field>}
      {f.kind === 'telegram' && <div class="form-grid">
        <Field label="Bot Token" help="From @BotFather">{(id) => <Text id={id} value={cfg.bot_token} onInput={setC('bot_token')} autoComplete="off" />}</Field>
        <Field label="Chat ID" help="Message your bot, then open api.telegram.org/bot<token>/getUpdates">{(id) => <Text id={id} value={cfg.chat_id} onInput={setC('chat_id')} />}</Field>
      </div>}
      {f.kind === 'webhook' && <>
        <Field label="Web Address" help="Receives a POST with the notifications as JSON">{(id) => <Text id={id} value={cfg.url} onInput={setC('url')} placeholder="https://example.com/hooks/drives" />}</Field>
        <Field label="Signing Secret (Optional)" help="Signs each request: X-BmhDrives-Signature: sha256=<HMAC of the body>">{(id) => <Text id={id} type="password" value={cfg.secret} onInput={setC('secret')} autoComplete="new-password" />}</Field>
      </>}
      <div class="field"><span class="label">Send When</span>
        <div class="check-list">{kinds.map(([k, v]) => <label key={k}><input type="checkbox" checked={f.events.includes(k)} onChange={() => toggleEvent(k)} />{v.label}</label>)}</div>
      </div>
      <SwitchRow title="Send Notifications" desc="Off pauses this channel" checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />
      {c?.last_error && <div class="notice warning">Last attempt failed: {c.last_error}</div>}
    </Modal>
  );
}

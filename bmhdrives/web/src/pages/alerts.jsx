// Alerts: what happened, and where it's sent (Home Assistant, email, Discord, Telegram, ntfy, Gotify, webhook).
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useApp, useLoad, Empty, Pill, Modal, Field, Text, Num, Select, SwitchRow, toast, confirmAsk, ago, BusyButton, Skeleton } from '../ui.jsx';
import { EventRow } from './overview.jsx';

const KIND = {
  homeassistant: { label: 'Home Assistant', icon: 'ha' },
  email: { label: 'Email', icon: 'mail' },
  discord: { label: 'Discord', icon: 'bell' },
  telegram: { label: 'Telegram', icon: 'bell' },
  ntfy: { label: 'ntfy', icon: 'bell' },
  gotify: { label: 'Gotify', icon: 'bell' },
  webhook: { label: 'Webhook', icon: 'link' },
};

// The updates alerts, for "Get Alerts" on the Updates page: Telegram with every update notification on.
export const UPDATE_EVENTS = ['update_run', 'updates_available', 'updates_security', 'vuln_found', 'reboot_needed'];
export function Alerts({ preset }) {
  const { can } = useApp();
  // The last 30 days, 20 at a time: Load Older shows more, back to the first one.
  const [limit, setLimit] = useState(20);
  const ev = useLoad(() => api(`api/events?limit=${limit + 1}`), [limit], { live: ['events'] });
  const ch = useLoad(() => (can('admin') ? api('api/channels') : Promise.resolve({ channels: [] })), []);
  const [edit, setEdit] = useState(preset === 'telegram-updates' && can('admin') ? { preset: 'telegram' } : null);
  const channels = ch.data?.channels || [];
  const events = (ev.data?.events || []).slice(0, limit);
  const older = (ev.data?.events || []).length > limit;
  return (
    <>
      <div class="title-row">
        {can('admin') ? <h2>Channels</h2> : null}
        {can('admin') && <div class="actions">{ch.data && !channels.some((c) => c.kind === 'telegram') && <button class="btn quiet" onClick={() => setEdit({ preset: 'telegram' })}><Icon name="bell" size={16} />Set Up Telegram</button>}<button class="btn primary" onClick={() => setEdit('new')}><Icon name="plus" size={16} />Add Channel</button></div>}
      </div>
      {can('admin') && (
        <>
          <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
            {!channels.length ? <Empty icon="bell" title="No Channels Yet" action={<button class="btn primary small" onClick={() => setEdit('new')}><Icon name="plus" size={16} />Add Channel</button>}>Send notifications to Home Assistant, email, Discord, Telegram, ntfy, Gotify or a webhook.</Empty> : (
              <div class="table-wrap">
                <table class="rows">
                  <thead><tr><th>Channel</th><th>Sends</th><th>Status</th></tr></thead>
                  <tbody>
                    {channels.map((c) => (
                      <tr key={c.id} class="link" tabIndex={0} onClick={() => setEdit(c)} onKeyDown={(e) => e.key === 'Enter' && setEdit(c)}>
                        <td><span class="drive-cell"><span class="drive-ico"><Icon name={KIND[c.kind].icon} size={18} /></span><span><span class="main">{c.name}</span><span class="sub">{KIND[c.kind].label}</span></span></span></td>
                        <td class="muted">{c.events.length} Notification{c.events.length === 1 ? '' : 's'}</td>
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
      <div class="section-row" id="history"><h2>History</h2></div>
      <div class="panel">{!ev.data ? <Skeleton rows={5} title={false} cols={1} /> : events.length ? events.map((e) => <EventRow key={e.id} e={e} />) : <Empty icon="bell" title="No Notifications Yet">Notifications appear here as they happen.</Empty>}
        {older && <div class="load-older"><button class="btn small" onClick={() => setLimit(limit + 20)}>Load Older</button></div>}</div>
      {edit && <EditChannel c={edit === 'new' || edit.preset ? null : edit} preset={edit.preset} onClose={() => { setEdit(null); if (preset) location.hash = '#/alerts'; }} onSaved={ch.reload} />}
    </>
  );
}

function EditChannel({ c, preset, onClose, onSaved }) {
  const { meta } = useApp();
  const kinds = Object.entries(meta?.event_kinds || {}).filter(([, v]) => !v.hidden);
  const defaults = kinds.filter(([, v]) => v.default).map(([k]) => k);
  const [f, setF] = useState(c ? { ...c } : preset === 'telegram'
    ? { kind: 'telegram', name: 'Telegram', enabled: true, config: {}, events: [...new Set([...defaults, ...UPDATE_EVENTS.filter((k) => kinds.some(([x]) => x === k))])] }
    : { kind: 'homeassistant', name: '', enabled: true, config: { service: 'persistent_notification', port: 587, security: 'starttls' }, events: defaults });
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
    if (!(await confirmAsk(`Delete “${c.name}”? Notifications stop going there.`, { title: 'Delete Channel?', yes: 'Delete', danger: true }))) return;
    try { await api(`api/channels/${c.id}`, { method: 'DELETE' }); toast('Channel deleted'); onSaved(); onClose(); } catch (e) { setErr(e.message); }
  };
  return (
    <Modal title={c ? c.name : 'Add Channel'} onClose={onClose} foot={<>
      {c && <button class="btn danger" onClick={del}><Icon name="trash" size={16} />Delete Channel</button>}
      <span class="grow">{err && <span class="error-text">{err}</span>}</span>
      <button class="btn" onClick={onClose}>Cancel</button>
      <button class="btn" disabled={busy} onClick={() => save(true)}>Save And Send Test</button>
      <button class="btn primary" disabled={busy} onClick={() => save(false)}>{c ? 'Save Changes' : 'Add Channel'}</button>
    </>}>
      {!c && <Field label="Send To">{(id) => <Select id={id} value={f.kind} onChange={(v) => setF({ ...f, kind: v })} options={Object.entries(KIND).map(([value, k]) => ({ value, label: k.label }))} />}</Field>}
      <Field label="Name">{(id) => <Text id={id} value={f.name} onInput={(v) => setF({ ...f, name: v })} placeholder={KIND[f.kind].label} />}</Field>
      {f.kind === 'homeassistant' && <>
        <Field label="Notify Action" help="persistent_notification shows in Home Assistant. For a phone, use its notify action, such as notify.mobile_app_pixel_8 (listed under Tools → Actions).">{(id) => <Text id={id} value={cfg.service} onInput={setC('service')} placeholder="notify.mobile_app_your_phone" />}</Field>
        {!meta?.addon && <p class="muted" style={{ margin: 0 }}>First add Home Assistant’s address and token in <a href="#/settings/connections">Settings → Connections</a>.</p>}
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
      {f.kind === 'telegram' && <>
        <ol class="steps">
          <li>In Telegram, message <strong>@BotFather</strong>, send <code>/newbot</code> and copy the token it gives you.</li>
          <li>Send your new bot any message (or add it to a group and say hello there).</li>
          <li>Press <strong>Find My Chat</strong> and pick yourself or the group.</li>
        </ol>
        <div class="form-grid">
          <Field label="Bot Token" help="From @BotFather">{(id) => <Text id={id} value={cfg.bot_token} onInput={setC('bot_token')} autoComplete="off" />}</Field>
          <Field label="Chat ID" help="Filled in by Find My Chat, or a number or @channel">{(id) => <Text id={id} value={cfg.chat_id} onInput={setC('chat_id')} />}</Field>
        </div>
        <TelegramChats token={cfg.bot_token} channel={c?.id} onPick={setC('chat_id')} picked={cfg.chat_id} />
      </>}
      {f.kind === 'ntfy' && <>
        <div class="form-grid">
          <Field label="Server" help="https://ntfy.sh, or your own ntfy server">{(id) => <Text id={id} value={cfg.server} onInput={setC('server')} placeholder="https://ntfy.sh" />}</Field>
          <Field label="Topic" help="On ntfy.sh anyone who knows the topic can read it: pick one that’s hard to guess">{(id) => <Text id={id} value={cfg.topic} onInput={setC('topic')} placeholder="bmhdrives-7f3k9q" autoComplete="off" />}</Field>
          <Field label="Username (Optional)" help="For a server that needs you to sign in">{(id) => <Text id={id} value={cfg.username} onInput={setC('username')} autoComplete="off" />}</Field>
          <Field label="Password Or Access Token (Optional)" help="An access token (tk_…) needs no username. Enter it again if you change the server or the username">{(id) => <Text id={id} type="password" value={cfg.token} onInput={setC('token')} autoComplete="new-password" />}</Field>
        </div>
        <p class="muted" style={{ margin: 0 }}>In the ntfy app, press + and subscribe to the same topic on the same server.</p>
      </>}
      {f.kind === 'gotify' && <div class="form-grid">
        <Field label="Server" help="Your Gotify server’s address">{(id) => <Text id={id} value={cfg.server} onInput={setC('server')} placeholder="https://gotify.example.com" />}</Field>
        <Field label="App Token" help="Gotify → Apps → Create Application, then copy its token. Enter it again if you change the server">{(id) => <Text id={id} type="password" value={cfg.token} onInput={setC('token')} autoComplete="new-password" />}</Field>
      </div>}
      {f.kind === 'webhook' && <>
        <Field label="Web Address" help="Receives a POST with the notifications as JSON">{(id) => <Text id={id} value={cfg.url} onInput={setC('url')} placeholder="https://example.com/hooks/drives" />}</Field>
        <Field label="Signing Secret (Optional)" help="Signs each request: X-BmhDrives-Signature: sha256=<HMAC of the body>">{(id) => <Text id={id} type="password" value={cfg.secret} onInput={setC('secret')} autoComplete="new-password" />}</Field>
      </>}
      {[['Updates And Security', kinds.filter(([k]) => UPDATE_EVENTS.includes(k))], ['Drives And Hosts', kinds.filter(([k]) => !UPDATE_EVENTS.includes(k))]].filter(([, l]) => l.length).map(([label, list]) => (
        <div class="field" key={label}><span class="label">Send When: {label}</span>
          <div class="check-list">{list.map(([k, v]) => <label key={k}><input type="checkbox" checked={f.events.includes(k)} onChange={() => toggleEvent(k)} />{v.label}</label>)}</div>
        </div>
      ))}
      <SwitchRow title="Send Notifications" desc="Off pauses this channel" checked={f.enabled} onChange={(v) => setF({ ...f, enabled: v })} />
      {c?.last_error && <div class="notice warning">Last attempt failed: {c.last_error}</div>}
    </Modal>
  );
}

function TelegramChats({ token, channel, onPick, picked }) {
  const [chats, setChats] = useState(null);
  const find = async () => {
    try { const r = await api('api/channels/telegram-chats', { method: 'POST', body: { bot_token: token, channel } }); setChats(r.chats); if (r.chats.length === 1) onPick(r.chats[0].id); }
    catch (e) { toast(e.message, 'negative'); }
  };
  return (
    <div class="tg-chats">
      <BusyButton class="btn small" disabled={!token} onClick={find}><Icon name="search" size={15} />Find My Chat</BusyButton>
      {chats && !chats.length && <span class="muted">No messages yet. Send your bot a message, then press Find My Chat again.</span>}
      {chats && chats.length > 0 && chats.map((c) => <button type="button" key={c.id} class={`btn small ${picked === c.id ? 'primary' : 'quiet'}`} onClick={() => onPick(c.id)}>{c.name}{c.type !== 'private' ? ` (${c.type})` : ''}</button>)}
    </div>
  );
}

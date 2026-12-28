// Alert channels: Home Assistant, email (SMTP), Discord, Telegram, ntfy, Gotify and any webhook.
// Events that arrive together (a host with many drives going quiet) are sent as one message.
import crypto from 'node:crypto';
import { db, newId, parseJson, settings } from './db.js';
import { config } from './config.js';
import { HttpError, markdownEscape } from './http.js';
import { bus, EVENT_KINDS } from './events.js';
import { logger } from './log.js';
import { parts, telegram, plain } from './messages.js';

const log = logger('notify');
export const KINDS = ['homeassistant', 'email', 'discord', 'telegram', 'ntfy', 'gotify', 'webhook'];
const SECRET = { email: ['password'], telegram: ['bot_token'], discord: ['webhook_url'], webhook: ['secret'], ntfy: ['token'], gotify: ['token'], homeassistant: [] };
const MASK = '••••••••';
const isUrl = (u) => { try { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:'; } catch { return false; } };
const str = (v, n = 500) => String(v ?? '').trim().slice(0, n);
// Not a cloud provider's metadata address (169.254.x.x, fe80::), which holds the machine's own credentials.
const metadataHost = (u) => {
  const host = new URL(u).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return /^169\.254\.|^fe80:|^metadata(\.google\.internal)?$/.test(host) || host === '100.100.100.200';
};
// A server's address as saved: no trailing slash, no path for ntfy (the topic goes in the message).
const serverUrl = (v) => str(v, 300).replace(/\/+$/, '');

export function publicChannel(c) {
  const cfg = parseJson(c.config, {});
  for (const k of SECRET[c.kind] || []) if (cfg[k]) cfg[k] = MASK;
  return { ...c, enabled: Boolean(c.enabled), config: cfg, events: parseJson(c.events, []) };
}

// Checks and tidies a channel's settings. Secrets left as the mask keep their saved value.
export function cleanChannel(input, before = null) {
  const kind = before?.kind || input.kind;
  if (!KINDS.includes(kind)) throw new HttpError(400, 'Choose a channel type.');
  const old = before ? parseJson(before.config, {}) : {};
  const c = input.config || {};
  const keep = (k) => (c[k] === MASK || c[k] === undefined ? old[k] : c[k]);
  let cfg;
  if (kind === 'homeassistant') {
    const service = str(c.service, 120) || 'persistent_notification';
    if (!/^(persistent_notification|notify\.[a-z0-9_]+)$/.test(service)) throw new HttpError(400, 'Enter a notify action such as notify.mobile_app_pixel, or persistent_notification.');
    cfg = { service };
  } else if (kind === 'email') {
    cfg = { host: str(c.host, 200), port: Number(c.port) || 587, security: ['tls', 'starttls', 'none'].includes(c.security) ? c.security : 'starttls', username: str(c.username, 200), password: str(keep('password'), 500), from: str(c.from, 200), to: str(c.to, 1000) };
    if (!cfg.host) throw new HttpError(400, 'Enter the mail server.');
    // The saved password goes only to the server and account it was saved for.
    if (before && old.password && (c.password === MASK || c.password === undefined) && (cfg.host !== old.host || cfg.port !== (Number(old.port) || 587) || cfg.username !== (old.username || '') || cfg.security !== (old.security || 'starttls'))) {
      throw new HttpError(400, 'Enter the password again: BmhDrives sends the saved one only to the mail server and account it was saved with.');
    }
    if (!cfg.from || !cfg.to) throw new HttpError(400, 'Enter who the email is from and who it goes to.');
    if (!(cfg.port >= 1 && cfg.port <= 65535)) throw new HttpError(400, 'Enter a port from 1 to 65535.');
  } else if (kind === 'discord') {
    cfg = { webhook_url: str(keep('webhook_url'), 500) };
    if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//.test(cfg.webhook_url)) throw new HttpError(400, 'Paste the Discord webhook URL (it starts with https://discord.com/api/webhooks/).');
  } else if (kind === 'telegram') {
    cfg = { bot_token: str(keep('bot_token'), 200), chat_id: str(c.chat_id, 64) };
    if (!/^\d+:[\w-]{20,}$/.test(cfg.bot_token)) throw new HttpError(400, 'Paste the bot token from @BotFather.');
    if (!/^-?\d+$|^@\w{4,}$/.test(cfg.chat_id)) throw new HttpError(400, 'Enter the chat ID (a number) or @channel name.');
  } else if (kind === 'ntfy') {
    cfg = { server: serverUrl(c.server) || 'https://ntfy.sh', topic: str(c.topic, 64), username: str(c.username, 120), token: str(keep('token'), 500) };
    if (!isUrl(cfg.server)) throw new HttpError(400, 'Enter the ntfy server’s address, such as https://ntfy.sh.');
    // A topic's own address (https://ntfy.sh/my-topic) pasted as the server: messages go to the server, with the
    // topic in them, so the topic comes off the end (and fills in the topic when it was left empty).
    const u = new URL(cfg.server);
    const segs = u.pathname.split('/').filter(Boolean);
    const last = segs[segs.length - 1];
    if (last && /^[\w-]{1,64}$/.test(last) && (!cfg.topic || last === cfg.topic)) {
      cfg.topic = cfg.topic || last;
      u.pathname = `/${segs.slice(0, -1).join('/')}`;
      cfg.server = serverUrl(`${u.origin}${u.pathname}`);
    }
    if (metadataHost(cfg.server)) throw new HttpError(400, 'That address is a cloud metadata service, not an ntfy server.');
    if (!/^[\w-]{1,64}$/.test(cfg.topic)) throw new HttpError(400, 'Enter a topic: letters, numbers, - and _ only, up to 64.');
    secretStays(before, old, c, 'token', cfg.server !== old.server || cfg.username !== (old.username || ''), 'Enter the password or access token again: BmhDrives sends the saved one only to the ntfy server and username it was saved with.');
  } else if (kind === 'gotify') {
    cfg = { server: serverUrl(c.server), token: str(keep('token'), 200) };
    if (!isUrl(cfg.server)) throw new HttpError(400, 'Enter the Gotify server’s address, such as https://gotify.example.com.');
    if (metadataHost(cfg.server)) throw new HttpError(400, 'That address is a cloud metadata service, not a Gotify server.');
    secretStays(before, old, c, 'token', cfg.server !== old.server, 'Enter the app token again: BmhDrives sends the saved one only to the Gotify server it was saved with.');
    if (!/^[\w.-]{8,200}$/.test(cfg.token)) throw new HttpError(400, 'Paste the app token from Gotify (Apps → Create Application).');
  } else {
    cfg = { url: str(c.url, 1000), secret: str(keep('secret'), 200) };
    if (!isUrl(cfg.url)) throw new HttpError(400, 'Enter a web address starting with http:// or https://.');
    if (metadataHost(cfg.url)) throw new HttpError(400, 'That address is a cloud metadata service, not a webhook. Enter your webhook’s address.');
  }
  const events = (Array.isArray(input.events) ? input.events : Object.entries(EVENT_KINDS).filter(([, v]) => v.default && !v.hidden).map(([k]) => k)).filter((k) => k in EVENT_KINDS);
  return { kind, name: str(input.name, 80) || defaultName(kind), enabled: input.enabled === false ? 0 : 1, config: cfg, events };
}
const defaultName = (k) => ({ homeassistant: 'Home Assistant', email: 'Email', discord: 'Discord', telegram: 'Telegram', ntfy: 'ntfy', gotify: 'Gotify', webhook: 'Webhook' }[k]);

// A saved secret left as the mask goes only where it was saved: a changed address needs it typed again.
function secretStays(before, old, c, key, moved, message) {
  if (before && old[key] && (c[key] === MASK || c[key] === undefined) && moved) throw new HttpError(400, message);
}

// ---- senders ---------------------------------------------------------------------------------------
const LEVEL_COLOR = { critical: 0xe5484d, warning: 0xe5a93b, positive: 0x8fe3b8, info: 0x7db4ff };

// ntfy's priorities run 1 to 5 (5: urgent, past Do Not Disturb), Gotify's 0 to 10 (8 and up: a loud alert on Android).
const NTFY_PRIORITY = { critical: 5, negative: 5, warning: 4, info: 3, positive: 2 };
const NTFY_TAG = { critical: 'rotating_light', negative: 'rotating_light', warning: 'warning', info: 'information_source', positive: 'white_check_mark' };
const GOTIFY_PRIORITY = { critical: 8, negative: 8, warning: 6, info: 4, positive: 2 };
// What a refusal usually means, since a self-hosted server's own answer isn't shown (it could be any address).
const PUSH_WHY = {
  ntfy: { 401: 'check the username and password or access token', 403: 'this account or token can’t publish to that topic', 404: 'check the server’s address', 413: 'the message was too long', 429: 'the server is limiting how often it accepts messages' },
  gotify: { 401: 'check the app token', 403: 'check the app token: use an application’s token, not a client’s', 404: 'check the server’s address' },
};

async function post(url, body, headers = {}, { echo = true, why = {} } = {}) {
  // Redirects aren't followed: a webhook can't bounce the request to an address it wasn't saved with.
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body, redirect: 'manual', signal: AbortSignal.timeout(15000) });
  if (r.status >= 300 && r.status < 400) throw new Error(`answered ${r.status}, a redirect, which BmhDrives doesn’t follow. Enter the final address.`);
  if (!r.ok) {
    let detail = '';
    if (!echo) throw new Error(`answered ${r.status}${why[r.status] ? `: ${why[r.status]}` : ''}`);
    try { detail = (await r.text()).slice(0, 200); } catch { /* none */ }
    throw new Error(`answered ${r.status}${detail ? `: ${detail}` : ''}`);
  }
}

async function haTarget() {
  if (config.isAddon) return config.ha;
  const s = await settings.get('ha', {});
  const url = (s.url || config.ha.url || '').replace(/\/$/, '');
  const token = s.token || config.ha.token;
  if (!url || !token) throw new Error('Home Assistant isn’t connected. Add its address and a long-lived token under Settings.');
  return { url, token };
}

function compose(list) {
  if (list.length === 1) return { title: list[0].title, text: list[0].message || '', level: list[0].level };
  const order = ['critical', 'negative', 'warning', 'info', 'positive'];
  const level = order.find((l) => list.some((e) => e.level === l)) || 'info';
  return { title: `BmhDrives: ${list.length} notifications`, text: list.map((e) => `${e.title}${e.message ? `\n   ${e.message.split('\n').join('\n   ')}` : ''}`).join('\n'), level };
}

export async function send(channel, list) {
  const cfg = parseJson(channel.config, {});
  const { title } = compose(list);
  const ps = await Promise.all(list.map((e) => parts(e)));
  if (channel.kind === 'homeassistant') {
    const ha = await haTarget();
    const [domain, service] = cfg.service === 'persistent_notification' ? ['persistent_notification', 'create'] : cfg.service.split('.');
    // Home Assistant's notifications panel renders Markdown; phone notifications show plain text.
    const md = domain === 'persistent_notification' ? markdownEscape : (s) => s;
    // The title says how serious it is; the message carries the facts, the next step and the link.
    const one = ps.length === 1 ? ps[0] : null;
    const haTitle = one ? `${one.label}: ${one.title}` : title;
    const haText = plain(ps).split('\n').slice(one ? 3 : 0).join('\n').trim();
    await post(`${ha.url}/api/services/${domain}/${service}`, JSON.stringify({ title: md(haTitle), message: md(haText || title), ...(domain === 'persistent_notification' ? { notification_id: `bmhdrives_${list[0].id}` } : {}) }), { Authorization: `Bearer ${ha.token}` });
  } else if (channel.kind === 'discord') {
    const embeds = ps.slice(0, 10).map((p, i) => ({
      author: { name: `${p.label} · ${p.area}` }, title: markdownEscape(p.title).slice(0, 256), url: p.link || undefined,
      description: [markdownEscape(p.body.join('\n')), p.hint ? `*${markdownEscape(p.hint)}*` : ''].filter(Boolean).join('\n\n').slice(0, 4000) || undefined,
      fields: p.facts.slice(0, 6).map(([k, v]) => ({ name: k, value: markdownEscape(v).slice(0, 1000), inline: k !== 'Drive' })),
      color: LEVEL_COLOR[list[i].level === 'negative' ? 'critical' : list[i].level],
    }));
    await post(cfg.webhook_url, JSON.stringify({ username: 'BmhDrives', embeds }));
  } else if (channel.kind === 'telegram') {
    const link = ps.length === 1 && ps[0].link;
    const msg = { chat_id: cfg.chat_id, text: telegram(ps), parse_mode: 'HTML', disable_web_page_preview: true };
    const button = link ? { reply_markup: { inline_keyboard: [[{ text: 'Open In BmhDrives', url: link }]] } } : {};
    const url = `https://api.telegram.org/bot${cfg.bot_token}/sendMessage`;
    // Telegram refuses some addresses in a button (a plain IP over HTTP, a name without a dot): send it without one.
    try { await post(url, JSON.stringify({ ...msg, ...button })); } catch (e) { if (!link || !/button|url|URL/.test(e.message)) throw e; await post(url, JSON.stringify(msg)); }
  } else if (channel.kind === 'ntfy' || channel.kind === 'gotify') {
    // Phone push: the title says how serious it is, the message carries the facts and the next step, and a tap opens BmhDrives.
    const one = ps.length === 1 ? ps[0] : null;
    const pushTitle = one ? `${one.label}: ${one.title}` : title;
    const pushText = (plain(ps).split('\n').slice(one ? 3 : 0).join('\n').trim() || title).replace(/\n+Open: \S+$/, '');
    const link = one?.link || null;
    const level = compose(list).level;
    if (channel.kind === 'ntfy') {
      const body = { topic: cfg.topic, title: pushTitle.slice(0, 250), message: pushText.slice(0, 3900), priority: NTFY_PRIORITY[level] || 3, tags: [NTFY_TAG[level] || 'information_source', ...(one?.tags || ['bmhdrives'])].slice(0, 5) };
      if (link) { body.click = link; body.actions = [{ action: 'view', label: 'Open In BmhDrives', url: link, clear: true }]; }
      const auth = cfg.token ? { Authorization: cfg.username ? `Basic ${Buffer.from(`${cfg.username}:${cfg.token}`).toString('base64')}` : `Bearer ${cfg.token}` } : {};
      await post(`${cfg.server}/`, JSON.stringify(body), auth, { echo: false, why: PUSH_WHY.ntfy });
    } else {
      const body = { title: pushTitle.slice(0, 250), message: pushText, priority: GOTIFY_PRIORITY[level] ?? 5, extras: { 'client::display': { contentType: 'text/plain' }, ...(link ? { 'client::notification': { click: { url: link } } } : {}) } };
      await post(`${cfg.server}/message`, JSON.stringify(body), { 'X-Gotify-Key': cfg.token }, { echo: false, why: PUSH_WHY.gotify });
    }
  } else if (channel.kind === 'webhook') {
    const body = JSON.stringify({ source: 'bmhdrives', version: config.version, events: list.map(({ sent, ...e }) => e) });
    const sig = cfg.secret ? { 'X-BmhDrives-Signature': `sha256=${crypto.createHmac('sha256', cfg.secret).update(body).digest('hex')}` } : {};
    // Only the status comes back for a webhook: its answer could be from any address on the network.
    await post(cfg.url, body, sig, { echo: false });
  } else if (channel.kind === 'email') {
    const nodemailer = (await import('nodemailer')).default;
    const t = nodemailer.createTransport({
      host: cfg.host, port: cfg.port, secure: cfg.security === 'tls', requireTLS: cfg.security === 'starttls', ignoreTLS: cfg.security === 'none',
      auth: cfg.username ? { user: cfg.username, pass: cfg.password } : undefined, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
    });
    await t.sendMail({ from: cfg.from, to: cfg.to, subject: ps.length === 1 ? `${ps[0].label}: ${ps[0].title}` : title, text: `${plain(ps)}\n\n— BmhDrives` });
  }
}

// ---- dispatch ---------------------------------------------------------------------------------------
const queues = new Map(); // channel id -> { list, timer }

const RETRY_MS = [60000, 300000, 1800000]; // a failed delivery is tried again after 1, 5 and 30 minutes
async function deliver(channelId, retry = null, attempt = 0) {
  const q = retry || queues.get(channelId);
  if (!retry) queues.delete(channelId);
  const c = await db.get('SELECT * FROM channels WHERE id = ?', [channelId]);
  if (!c || !c.enabled || !q?.list.length) return; // a channel turned off since doesn't get retries
  try {
    await send(c, q.list);
    await db.run('UPDATE channels SET last_sent = ?, last_error = NULL WHERE id = ?', [Date.now(), c.id]);
    for (const e of q.list) await markSent(e.id, c.id, 'ok');
  } catch (err) {
    log.warn(`${c.name}: ${err.message}`);
    await db.run('UPDATE channels SET last_error = ? WHERE id = ?', [String(err.message).slice(0, 500), c.id]);
    if (attempt < RETRY_MS.length) {
      setTimeout(() => deliver(channelId, q, attempt + 1).catch((e) => log.warn(e.message)), RETRY_MS[attempt]);
      return;
    }
    for (const e of q.list) await markSent(e.id, c.id, String(err.message).slice(0, 200));
  }
}

async function markSent(eventId, channelId, result) {
  const row = await db.get('SELECT sent FROM events WHERE id = ?', [eventId]);
  if (!row) return;
  const s = parseJson(row.sent, {}) || {};
  s[channelId] = result;
  await db.run('UPDATE events SET sent = ? WHERE id = ?', [JSON.stringify(s), eventId]);
}

export function startDispatch() {
  bus.on('event', async (ev) => {
    if (ev.kind === 'test') return;
    try {
      for (const c of await db.all('SELECT * FROM channels WHERE enabled = 1')) {
        if (!parseJson(c.events, []).includes(ev.kind)) continue;
        const q = queues.get(c.id) || { list: [], timer: null };
        q.list.push(ev);
        if (!q.timer) q.timer = setTimeout(() => deliver(c.id).catch((e) => log.warn(e.message)), 8000);
        queues.set(c.id, q);
      }
    } catch (e) { log.warn(`dispatch: ${e.message}`); }
  });
}

export async function sendTest(c) {
  const ev = { id: newId('e_'), ts: Date.now(), kind: 'test', level: 'info', title: 'BmhDrives can reach you here', message: `This channel (${c.name}) works. Drive alerts and update notices will arrive here.` };
  await send(c, [ev]);
  await db.run('UPDATE channels SET last_sent = ?, last_error = NULL WHERE id = ?', [Date.now(), c.id]);
}

// Users, roles, sessions, API keys and the audit trail.
import crypto from 'node:crypto';
import { db, newId, sha256, prefs } from './db.js';
import { tlsState } from './tls.js';
import { config } from './config.js';
import { HttpError } from './http.js';
import { logger } from './log.js';
import { matchStep, hashRecovery } from './totp.js';

const log = logger('auth');

// Roles, lowest to highest.
//   viewer   - see every drive, host, test and alert
//   operator - also run and stop self-tests, edit drive notes and warranty, manage test schedules
//   admin    - also hosts and agents, alerts, settings, users and API keys
export const ROLES = ['viewer', 'operator', 'admin'];
export const rank = (role) => ROLES.indexOf(role);
export const atLeast = (user, role) => Boolean(user) && rank(user.role) >= rank(role);

const SESSION_MS = 14 * 24 * 3600 * 1000;
const failures = new Map(); // key -> { n, until }

// ---- passwords ------------------------------------------------------------------------------
function hashPw(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(String(password ?? ''), salt, 64, { N: 16384 }, (err, key) => (err ? reject(err) : resolve(key.toString('hex'))));
  });
}
const DUMMY_SALT = crypto.randomBytes(16).toString('hex');
// Linear-time email check with a length cap (the obvious /.+@.+\..+/ style pattern backtracks
// badly on long input, which a 1 MB request body could exploit).
export const isEmail = (e) => { const t = String(e); return t.length <= 254 && /^[^\s@.]+(?:\.[^\s@.]+)*@[^\s@.]+(?:\.[^\s@.]+)+$/.test(t); };

export function checkPasswordRules(pw, username) {
  if (typeof pw !== 'string' || pw.length < 8) throw new HttpError(400, 'Use a password of at least 8 characters.');
  if (username && pw.toLowerCase().includes(String(username).toLowerCase()) && username.length >= 3) throw new HttpError(400, 'The password can’t contain the username.');
}
export async function passwordFields(pw, username) {
  checkPasswordRules(pw, username);
  if (String(pw).length > 256) throw new HttpError(400, 'Use a password of 256 characters or fewer.');
  const salt = crypto.randomBytes(16).toString('hex');
  return { pw_salt: salt, pw_hash: await hashPw(pw, salt) };
}
export function verifyPassword(user, pw) { return passwordMatches(user, pw); }
async function passwordMatches(user, pw) {
  // Hash even when there's no such user, so response time doesn't reveal which usernames exist.
  const a = Buffer.from(await hashPw(String(pw ?? '').slice(0, 256), user?.pw_salt || DUMMY_SALT), 'hex');
  if (!user?.pw_hash) return false;
  const b = Buffer.from(user.pw_hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const publicUser = (u) => u && ({
  id: u.id, username: u.username, name: u.name, email: u.email, role: u.role,
  disabled: Boolean(u.disabled), must_change: Boolean(u.must_change), theme: u.theme || null,
  ha_linked: Boolean(u.ha_user_id), has_password: Boolean(u.pw_hash), two_factor: Boolean(u.totp_on_at && u.totp_secret), photo: u.photo || null, created_at: u.created_at, last_login_at: u.last_login_at, seen_version: u.seen_version || null,
});

export async function userCount() {
  return (await db.get('SELECT COUNT(*) AS n FROM users')).n;
}

export async function createUser({ username, name, email, role = 'viewer', password, ha_user_id = null, must_change = 0 }) {
  username = String(username || '').trim().toLowerCase();
  if (!/^[a-z0-9._@-]{2,64}$/.test(username)) throw new HttpError(400, 'Use 2–64 letters, numbers, dots, dashes or @ for the username.');
  if (!ROLES.includes(role)) throw new HttpError(400, 'Choose a role: viewer, operator or admin.');
  if (email && !isEmail(String(email))) throw new HttpError(400, 'Enter a valid email address.');
  if (await db.get('SELECT id FROM users WHERE username = ?', [username])) throw new HttpError(409, 'That username is taken. Choose another.');
  const pw = password ? await passwordFields(password, username) : { pw_salt: null, pw_hash: null };
  const u = { id: newId('u_'), username, name: String(name || username).slice(0, 80), email: email || null, role, ...pw, ha_user_id, must_change: must_change ? 1 : 0, disabled: 0, created_at: Date.now(), seen_version: config.version };
  await db.run(
    // Someone new has nothing to catch up on: What's New shows from the next update on.
    'INSERT INTO users(id, username, name, email, role, pw_salt, pw_hash, ha_user_id, must_change, disabled, created_at, seen_version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
    [u.id, u.username, u.name, u.email, u.role, u.pw_salt, u.pw_hash, u.ha_user_id, u.must_change, u.disabled, u.created_at, u.seen_version],
  );
  return u;
}

// First run without Home Assistant: whoever reaches the page first could claim the server, so
// creating the first account needs a one-time code printed in the server log (as in BmhTalk).
// Opening the page on the server itself (localhost) needs no code.
let setupCode = null;
// RESET_TWO_FACTOR=username at start turns off that account's two-factor sign-in and ends its sessions. Only
// someone who can change how the server starts can use it, and they have its data already.
export async function resetTwoFactorAtStart() {
  for (const username of config.resetTwoFactor) {
    const u = await db.get('SELECT * FROM users WHERE username = ?', [username]);
    if (!u) { log.warn(`RESET_TWO_FACTOR: there is no user named "${username}"`); continue; }
    if (!hasTwoFactor(u) && !u.totp_pending) { log.warn(`RESET_TWO_FACTOR: "${username}" has no two-factor sign-in. Remove RESET_TWO_FACTOR from the settings.`); continue; }
    await db.run('UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_on_at = NULL, totp_last_step = NULL, totp_recovery = NULL WHERE id = ?', [u.id]);
    await db.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
    await audit({ req: null, user: null, username: 'system', action: 'user.two_factor_reset', entity_type: 'user', entity_id: u.id, summary: `Turned off two-factor sign-in for ${u.username} with RESET_TWO_FACTOR` });
    log.warn(`RESET_TWO_FACTOR: turned off two-factor sign-in for "${username}". They sign in with their password now. Remove RESET_TWO_FACTOR from the settings, or it is turned off again at every start.`);
  }
}

export async function bootstrapAdmin() {
  if (await userCount()) return;
  if (config.initialAdmin.password) {
    await createUser({ username: config.initialAdmin.username, name: 'Administrator', role: 'admin', password: config.initialAdmin.password, must_change: 1 });
    log.info(`created admin user "${config.initialAdmin.username}" from ADMIN_PASSWORD`);
    return;
  }
  if (!config.isAddon) {
    setupCode = String(crypto.randomInt(0, 1e8)).padStart(8, '0');
    // A warning, so it shows whatever the log level.
    log.warn(`BmhDrives setup code: ${setupCode} (enter it on the first page to create the administrator)`);
  }
}
export const setupCodeRequired = () => Boolean(setupCode);
export function setupAllowed(req, code) {
  // The Home Assistant app: only through Home Assistant's own panel (ingress), never from its open port.
  if (config.isAddon) return (req.socket.remoteAddress || '').replace(/^::ffff:/, '') === SUPERVISOR_IP;
  if (!setupCode) return true;
  // No shortcut for this machine: a reverse proxy on it would make every visitor look local.
  // Hashes have equal length whatever was typed, so any input compares without throwing.
  const hash = (s) => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(hash(String(code || '').trim()), hash(setupCode));
}
export const clearSetupCode = () => { setupCode = null; };

// ---- sessions -------------------------------------------------------------------------------
export async function startSession(user, req, via = 'password') {
  const token = 'bds_' + crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  await db.run('INSERT INTO sessions(token_hash, user_id, created_at, expires_at, ip, user_agent, via) VALUES(?,?,?,?,?,?,?)',
    [sha256(token), user.id, now, now + SESSION_MS, clientIp(req), String(req.headers['user-agent'] || '').slice(0, 200), via]);
  await db.run('UPDATE users SET last_login_at = ? WHERE id = ?', [now, user.id]);
  return token;
}

export async function endSession(token) {
  if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', [sha256(token)]);
}

// Failed sign-ins: 5 per username from one address, 20 per address, and 30 per account from all
// addresses together (so guesses spread over many addresses are slowed too), then a pause. Old entries are dropped.
export function throttled(key, limit, now) {
  const f = failures.get(key);
  return f && f.until > now ? f : null;
}
export function fail(key, limit, now) {
  const f = failures.get(key);
  const n = f && now - f.at < 15 * 60000 ? f.n + 1 : 1;
  failures.set(key, { n, at: now, until: n >= limit ? now + Math.min(15, 2 ** (n - limit)) * 60000 : 0 });
  if (failures.size > 10000) for (const [k, v] of failures) if (now - v.at > 15 * 60000) failures.delete(k);
}

// At most `max` requests per `windowMs` for one key (an address, a user, a host). True when over.
const windows = new Map(); // key -> { n, start }
export function overLimit(key, max, windowMs, now = Date.now()) {
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { n: 1, start: now });
    if (windows.size > 20000) for (const [k, v] of windows) if (now - v.start > 3600000) windows.delete(k);
    return false;
  }
  w.n += 1;
  return w.n > max;
}

// Addresses an account signed in from: the ones this server remembers since it started (90 days),
// or one of the account's sessions.
const KNOWN_MS = 90 * 86400000;
const signedInFrom = new Map(); // `${user id}|${ip}` -> time
async function knownAddress(user, ip) {
  if (!ip || ip === '?') return false;
  const t = signedInFrom.get(`${user.id}|${ip}`);
  if (t && Date.now() - t < KNOWN_MS) return true;
  return Boolean(await db.get('SELECT 1 AS y FROM sessions WHERE user_id = ? AND ip = ? LIMIT 1', [user.id, ip]));
}

export async function login(username, password, req) {
  const now = Date.now();
  const ip = clientIp(req) || '?';
  const uname = String(username || '').trim().toLowerCase().slice(0, 64);
  const keyUser = `u|${ip}|${uname}`; const keyIp = `ip|${ip}`; const keyAccount = `acct|${uname}`;
  if (throttled(keyUser, 5, now) || throttled(keyIp, 20, now)) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  const user = await db.get('SELECT * FROM users WHERE username = ?', [uname]);
  const ok = await passwordMatches(user, password);
  // The per-account pause slows guesses spread over many addresses, but anyone can trigger it, so it
  // doesn't lock the owner out: the right password from an address this account signed in from before
  // still gets in. From any other address the answer is the same 429 either way, so it reveals nothing.
  if (throttled(keyAccount, 30, now) && !(user && !user.disabled && ok && (await knownAddress(user, ip)))) {
    if (!ok) { fail(keyUser, 5, now); fail(keyIp, 20, now); }
    throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  }
  if (!user || user.disabled || !ok) {
    fail(keyUser, 5, now); fail(keyIp, 20, now); fail(keyAccount, 30, now);
    await audit({ req, user: null, username: String(username || '').slice(0, 64), action: 'auth.login_failed', summary: user?.disabled ? 'Account disabled' : 'Wrong username or password' });
    throw new HttpError(401, 'The username or password is incorrect.');
  }
  failures.delete(keyUser);
  // With two-factor sign-in on, the right password only earns a ticket for the code step: five minutes,
  // this address, five tries. No session exists until the code is right.
  if (hasTwoFactor(user)) {
    const ticket = 'bdt_' + crypto.randomBytes(24).toString('base64url');
    tickets.set(sha256(ticket), { user_id: user.id, ip, until: now + TICKET_MS, tries: 0 });
    if (tickets.size > 5000) for (const [k, t] of tickets) if (t.until < now) tickets.delete(k);
    return { two_factor: true, ticket };
  }
  return finishLogin(user, req, 'Signed in');
}

async function finishLogin(user, req, summary) {
  const now = Date.now();
  signedInFrom.set(`${user.id}|${clientIp(req) || '?'}`, now);
  if (signedInFrom.size > 10000) for (const [k, t] of signedInFrom) if (now - t > KNOWN_MS) signedInFrom.delete(k);
  const token = await startSession(user, req);
  await audit({ req, user, action: 'auth.login', summary });
  return { token, user };
}

// ---- two-factor sign-in --------------------------------------------------------------------------
export const hasTwoFactor = (u) => Boolean(u?.totp_on_at && u.totp_secret);
const TICKET_MS = 5 * 60000;
const tickets = new Map(); // sha256(ticket) -> { user_id, ip, until, tries }

// A six-digit code from the app, or one of the recovery codes (which is then used up). True when it fits.
export async function useSecondFactor(user, code) {
  const typed = String(code || '').trim();
  if (/^\d[\d ]{5,6}$/.test(typed)) {
    const step = matchStep(user.totp_secret, typed, { after: user.totp_last_step ?? -1 });
    if (step == null) return false;
    // Only one request can claim the step, so the same code can't be used twice at once.
    const r = await db.run('UPDATE users SET totp_last_step = ? WHERE id = ? AND COALESCE(totp_last_step, -1) < ?', [step, user.id, step]);
    return r.changes === 1;
  }
  const left = JSON.parse(user.totp_recovery || '[]');
  const h = hashRecovery(typed);
  if (!left.includes(h)) return false;
  const r = await db.run('UPDATE users SET totp_recovery = ? WHERE id = ? AND totp_recovery = ?', [JSON.stringify(left.filter((x) => x !== h)), user.id, user.totp_recovery]);
  return r.changes === 1 ? 'recovery' : false;
}

export async function loginSecondStep(ticket, code, req) {
  const now = Date.now();
  const key = sha256(String(ticket || ''));
  const t = tickets.get(key);
  if (!t || t.until < now || t.ip !== (clientIp(req) || '?')) { tickets.delete(key); throw new HttpError(401, 'The sign-in took too long. Enter your password again.'); }
  const user = await db.get('SELECT * FROM users WHERE id = ?', [t.user_id]);
  if (!user || user.disabled || !hasTwoFactor(user)) { tickets.delete(key); throw new HttpError(401, 'The sign-in took too long. Enter your password again.'); }
  const keyCode = `2fa|${user.id}`;
  if (throttled(keyCode, 10, now)) throw new HttpError(429, 'Too many wrong codes. Try again in a few minutes.');
  const ok = await useSecondFactor(user, code);
  if (!ok) {
    t.tries += 1; fail(keyCode, 10, now);
    if (t.tries >= 5) tickets.delete(key);
    await audit({ req, user: null, username: user.username, action: 'auth.login_failed', summary: 'Wrong two-factor code' });
    throw new HttpError(401, t.tries >= 5 ? 'Too many wrong codes. Enter your password again.' : 'That code isn’t right. Check the time on your phone, or use a recovery code.');
  }
  tickets.delete(key);
  failures.delete(keyCode);
  return finishLogin(user, req, ok === 'recovery' ? 'Signed in with a recovery code' : 'Signed in with two-factor');
}

// Home Assistant ingress: the Supervisor proxy (172.30.32.2) adds X-Remote-User-* headers.
const SUPERVISOR_IP = '172.30.32.2';

// Whether a Home Assistant user is an administrator (or the owner) there, asked through Home Assistant's
// API with the app's own token. No answer counts as no. Tests replace it with setHaAdminCheck.
async function haUserIsAdmin(haId) {
  const token = process.env.SUPERVISOR_TOKEN;
  if (!token || typeof WebSocket !== 'function') return false;
  return new Promise((resolve) => {
    let done = false; let ws;
    const end = (v) => { if (done) return; done = true; clearTimeout(t); try { ws?.close(); } catch { /* closed */ } resolve(v); };
    const t = setTimeout(() => end(false), 8000);
    try { ws = new WebSocket('ws://supervisor/core/websocket'); } catch { end(false); return; }
    ws.onmessage = (m) => {
      let d; try { d = JSON.parse(String(m.data)); } catch { end(false); return; }
      if (d.type === 'auth_required') ws.send(JSON.stringify({ type: 'auth', access_token: token }));
      else if (d.type === 'auth_ok') ws.send(JSON.stringify({ id: 1, type: 'config/auth/list' }));
      else if (d.type === 'auth_invalid') end(false);
      else if (d.type === 'result' && d.id === 1) {
        const u = d.success && Array.isArray(d.result) ? d.result.find((x) => x?.id === haId) : null;
        end(Boolean(u && u.is_active !== false && (u.is_owner || (Array.isArray(u.group_ids) && u.group_ids.includes('system-admin')))));
      }
    };
    ws.onerror = () => end(false);
    ws.onclose = () => end(false);
  });
}
let haAdminCheck = haUserIsAdmin;
export const setHaAdminCheck = (fn) => { haAdminCheck = fn || haUserIsAdmin; };

// The Home Assistant app's first-run setup form: every Home Assistant user can open the panel, so only
// one of Home Assistant's own administrators may create the first BmhDrives administrator there.
export async function haCanSetUp(req) {
  if (!config.isAddon) return true;
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const haId = req.headers['x-remote-user-id'];
  return ip === SUPERVISOR_IP && Boolean(haId) && (await haAdminCheck(String(haId)));
}
export async function ingressLogin(req) {
  if (!config.ingressSso) return null;
  const ip = (req.socket.remoteAddress || '').replace(/^::ffff:/, '');
  const haId = req.headers['x-remote-user-id'];
  if (ip !== SUPERVISOR_IP || !haId) return null;
  let user = await db.get('SELECT * FROM users WHERE ha_user_id = ?', [haId]);
  if (!user) {
    // Every Home Assistant user can open the panel (panel_admin: false), so the first one in isn't
    // made administrator on that alone: only while BmhDrives has no administrator yet, and only if
    // Home Assistant says this user is one of its own administrators.
    const noAdmin = !(await db.get("SELECT id FROM users WHERE role = 'admin' AND disabled = 0 LIMIT 1"));
    const first = noAdmin && (await haAdminCheck(String(haId)));
    if (noAdmin && !first) log.warn(`${req.headers['x-remote-user-name'] || 'A Home Assistant user'} opened BmhDrives as a viewer: only a Home Assistant administrator becomes the first BmhDrives administrator (or set admin_password in the app's configuration)`);
    let base = String(req.headers['x-remote-user-name'] || 'ha-user').toLowerCase().replace(/[^a-z0-9._@-]/g, '').slice(0, 56) || 'ha-user';
    if (base.length < 2) base = `ha-${base}`;
    let username = base; let i = 1;
    while (await db.get('SELECT id FROM users WHERE username = ?', [username])) username = `${base}${++i}`;
    user = await createUser({
      username, name: req.headers['x-remote-user-display-name'] || username, ha_user_id: haId,
      role: first ? 'admin' : 'viewer',
    });
    await audit({ req, user, action: 'user.create', entity_type: 'user', entity_id: user.id, summary: `Created from Home Assistant sign-in as ${user.role}` });
  }
  if (user.disabled) throw new HttpError(403, 'This account is disabled. Ask an administrator to turn it back on.');
  const token = await startSession(user, req, 'ingress');
  await audit({ req, user, action: 'auth.login', summary: 'Signed in through Home Assistant' });
  return { token, user };
}

const bearer = (req) => {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
};

// Attaches req.user (session) or req.apiKey (API key). Throws 401 if neither.
export async function authenticate(req) {
  const token = bearer(req);
  if (!token) throw new HttpError(401, 'Sign in to continue.');
  if (token.startsWith('bdk_')) {
    const k = await db.get('SELECT * FROM api_keys WHERE key_hash = ? AND revoked = 0', [sha256(token)]);
    if (!k) throw new HttpError(401, 'This API key isn’t valid or was revoked.');
    // A key lives only as long as the administrator who made it: deleted, turned off or no longer an
    // admin, and their keys stop working. Keys BmhDrives made itself (the Home Assistant integration) stay.
    if (k.created_by !== 'system') {
      const by = await db.get('SELECT role, disabled FROM users WHERE id = ?', [k.created_by]);
      if (!by || by.disabled || by.role !== 'admin') throw new HttpError(401, 'This API key stopped working: the administrator who made it was removed, turned off or is no longer an administrator. Make a new key.');
    }
    db.run('UPDATE api_keys SET last_used_at = ? WHERE id = ?', [Date.now(), k.id]).catch(() => {});
    req.apiKey = k;
    // Keys act as a user of their scope so the same permission checks apply. "control" may also
    // start self-tests and turn schedules on and off (what the Home Assistant integration needs).
    req.user = { id: `key:${k.id}`, username: `api-key:${k.name}`, role: k.scope === 'control' ? 'operator' : 'viewer', isKey: true };
    return req.user;
  }
  if (token.startsWith('bda_')) throw new HttpError(403, 'Agent keys can only send reports.');
  // A session over plain HTTP from another machine could be read on the way: use HTTPS (API keys still work, for scripts).
  if (req.httpsAddress) throw new HttpError(403, 'Open BmhDrives over HTTPS to continue.', { https: req.httpsAddress });
  const s = await db.get('SELECT s.expires_at, u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?', [sha256(token)]);
  if (!s || s.expires_at < Date.now() || s.disabled) throw new HttpError(401, 'Your session ended. Sign in again.');
  // Sliding expiry, written at most once an hour.
  if (s.expires_at - Date.now() < SESSION_MS - 3600 * 1000) {
    db.run('UPDATE sessions SET expires_at = ? WHERE token_hash = ?', [Date.now() + SESSION_MS, sha256(token)]).catch(() => {});
  }
  // A temporary password must be replaced before the account can do anything else.
  if (s.must_change && !MUST_CHANGE_ALLOWED.has(`${req.method} ${pathOf(req)}`)) throw new HttpError(403, 'Choose a new password first.');
  req.user = s;
  req.token = token;
  return s;
}

const pathOf = (req) => { try { return new URL(req.url, 'http://x').pathname; } catch { return ''; } };
const MUST_CHANGE_ALLOWED = new Set(['GET /api/me', 'PUT /api/me', 'POST /api/me/password', 'POST /api/auth/logout', 'GET /api/meta', 'GET /api/auth/status']);

export const requireRole = (role) => async (req) => {
  if (!req.user) await authenticate(req);
  if (!atLeast(req.user, role)) throw new HttpError(403, `You need the ${role} role to do this. Ask an administrator.`);
};

// ---- API keys -------------------------------------------------------------------------------
export async function createApiKey({ name, scope }, req) {
  if (!['read', 'control'].includes(scope)) throw new HttpError(400, 'Choose an access level: read or control.');
  const key = 'bdk_' + crypto.randomBytes(30).toString('base64url');
  const row = { id: newId('k_'), name: String(name || 'API key').slice(0, 80), prefix: key.slice(0, 10), key_hash: sha256(key), scope, created_by: req?.user?.id || 'system', created_at: Date.now() };
  await db.run('INSERT INTO api_keys(id, name, prefix, key_hash, scope, created_by, created_at) VALUES(?,?,?,?,?,?,?)',
    [row.id, row.name, row.prefix, row.key_hash, row.scope, row.created_by, row.created_at]);
  return { ...row, key };
}

// The web app over plain HTTP from another machine would send passwords and sessions in the clear. Returns
// the HTTPS address to use instead, or null where plain HTTP is fine: already HTTPS, this machine itself,
// Home Assistant's panel, HTTPS off, or "Use HTTPS For The Web App" turned off.
const PROXY_HEADERS = ['x-forwarded-for', 'x-forwarded-proto', 'x-forwarded-host', 'forwarded', 'x-real-ip'];
export async function httpsAddressFor(req) {
  if (isSecure(req) || !tlsState.enabled || config.webHttpsOff) return null;
  // Behind a reverse proxy that serves HTTPS (it says so): no move, even without TRUST_PROXY. A client that
  // claims this only skips the protection for its own request; agents still need TRUST_PROXY to count as HTTPS.
  if (String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https') return null;
  const ip = (req.socket?.remoteAddress || '').replace(/^::ffff:/, '');
  if (config.isAddon && ip === SUPERVISOR_IP) return null;
  if ((ip === '127.0.0.1' || ip === '::1') && !PROXY_HEADERS.some((h) => req.headers[h])) return null;
  // The app's HTTPS port as Home Assistant publishes it (none: it was turned off, so stay on HTTP).
  const port = config.httpsPublicPort || (config.isAddon ? tlsState.publicPort : tlsState.port);
  if (!port || !(await prefs()).webHttpsOnly) return null;
  let host;
  try { host = new URL(`http://${req.headers.host || ''}`).hostname; } catch { return null; }
  return host ? `https://${host}:${port}` : null;
}

// ---- audit trail ----------------------------------------------------------------------------
// Whether the request came over HTTPS (directly, or through a trusted proxy that says so).
export function isSecure(req) {
  if (req?.socket?.encrypted) return true;
  return Boolean(config.trustProxy && String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim() === 'https');
}

export function clientIp(req) {
  if (!req) return null;
  // Behind a trusted proxy, use the address that proxy saw (the last hop it appended); the
  // left-most entries are whatever the client claimed and could be forged to dodge throttling.
  if (config.trustProxy && req.headers['x-forwarded-for']) {
    const hops = String(req.headers['x-forwarded-for']).split(',').map((x) => x.trim()).filter(Boolean);
    if (hops.length) return hops[hops.length - 1].replace(/^::ffff:/, '').slice(0, 64);
  }
  return (req.socket?.remoteAddress || '').replace(/^::ffff:/, '') || null;
}

const SECRET_FIELDS = /pass|token|secret|key_hash|pw_|salt|totp_/i;

// Field-by-field differences, with secrets masked.
export function diff(before = {}, after = {}) {
  const out = {};
  for (const k of new Set([...Object.keys(before || {}), ...Object.keys(after || {})])) {
    if (['updated_at', 'created_at', 'created_by'].includes(k)) continue;
    const a = before?.[k] ?? null; const b = after?.[k] ?? null;
    if (JSON.stringify(a) === JSON.stringify(b)) continue;
    out[k] = SECRET_FIELDS.test(k) ? ['••••', '••••'] : [a, b];
  }
  return out;
}

export async function audit({ req, user = req?.user, username, action, entity_type = null, entity_id = null, summary = '', changes = null }) {
  try {
    await db.run('INSERT INTO audit(id, ts, user_id, username, ip, action, entity_type, entity_id, summary, changes) VALUES(?,?,?,?,?,?,?,?,?,?)', [
      newId('a_'), Date.now(), user?.id || null, username || user?.username || 'system', clientIp(req), action,
      entity_type, entity_id, String(summary || '').slice(0, 500), changes ? JSON.stringify(changes) : null,
    ]);
  } catch (e) { log.error(`audit write failed: ${e.message}`); }
}

export async function pruneSessions() {
  await db.run('DELETE FROM sessions WHERE expires_at < ?', [Date.now()]);
}

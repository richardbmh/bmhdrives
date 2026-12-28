// REST API. Every change is checked against the caller's role and written to the activity log.
import { Router, HttpError, readJson, json } from './http.js';
import { db, settings, prefs, DEFAULT_PREFS, sha256, parseJson } from './db.js';
import { config } from './config.js';
import {
  authenticate, requireRole, login, ingressLogin, endSession, startSession, createUser, userCount,
  publicUser, passwordFields, verifyPassword, audit, diff, ROLES, rank, createApiKey, clientIp, throttled, fail, overLimit, isEmail, isSecure,
  setupCodeRequired, setupAllowed, haCanSetUp, clearSetupCode, loginSecondStep, useSecondFactor, hasTwoFactor, atLeast,
} from './auth.js';
import { newSecret, otpauthUri, matchStep, newRecoveryCodes, hashRecovery } from './totp.js';
import { listDrives, getDrive, driveDetail, counts, warrantyEnd, publicDrive, fullHours } from './drives.js';
import {
  listHosts, publicHost, createHost, newHostKey, agentAuth, receiveReport, poll, commandResult, requestTest, abortTest,
  requestReport, cleanOptions, cleanLayout, intervalFor, touch, localHost, readingFor, requestUpdate, agentRelease, lastUpdates, sleepingDrives, checkTestable,
} from './hosts.js';
import { tlsState } from './tls.js';
import { enroll, enrollToken, newEnrollToken, setEnrollEnabled, joinRequests, decideJoin } from './enroll.js';
import { saveSchedule, setEnabled, publicSchedule, runSchedule, targetDrives } from './schedules.js';
import { publicChannel, cleanChannel, sendTest, KINDS as CHANNEL_KINDS } from './notify.js';
import { EVENT_KINDS, bus } from './events.js';
import { releaseState, checkRelease } from './release.js';
import { integrationState } from './integration.js';
import { newId } from './db.js';
import { manualBackup, restoreBackup, listBackups, backupPath, save as saveBackup, makeBackup, backupDir, readUpload } from './backup.js';
import { readBody } from './http.js';
import * as updates from './updates.js';
import * as summary from './summary.js';
import { replacementPlan } from './planner.js';
import * as hostAgent from './host-agent.js';
import * as burnin from './burnin.js';
import fs from 'node:fs';
import { metricsText } from './metrics.js';
import { driveReport } from './report.js';
import { powerOf, powerOverview } from './power.js';
import * as spares from './spares.js';

// The web app's themes (web/src/themes.js). 'light' and 'dark' are from before there were themes.
const USER_THEMES = ['petrol', 'plum', 'moss', 'harbor', 'ember', 'graphite', 'forest', 'midnight', 'daylight', 'blossom', 'linen', 'system', 'light', 'dark'];
export const router = new Router();
const auth = async (req) => { await authenticate(req); };
const role = requireRole;
const ingressPeer = (req) => (req.socket.remoteAddress || '').replace(/^::ffff:/, '') === '172.30.32.2';

// ---- auth ---------------------------------------------------------------------------------------
// Passwords never cross the network in the clear: over plain HTTP from another machine, sign in over HTTPS.
const noPlainSignIn = (req) => {
  if (req.httpsAddress) throw new HttpError(403, 'Sign in over HTTPS, so your password isn’t sent in the clear.', { https: req.httpsAddress });
};
router.get('/api/auth/status', async (req) => ({
  setup_needed: (await userCount()) === 0,
  // The Home Assistant app creates its first administrator only from Home Assistant's panel.
  setup_in_ha: config.isAddon && !ingressPeer(req),
  setup_code: setupCodeRequired(),
  ingress: config.ingressSso && ingressPeer(req) && Boolean(req.headers['x-remote-user-id']),
  version: config.version,
}));

let setupLock = Promise.resolve();
router.post('/api/auth/setup', async (req) => {
  const b = await readJson(req);
  noPlainSignIn(req);
  if (config.isAddon && !ingressPeer(req)) throw new HttpError(403, 'Open BmhDrives from Home Assistant’s sidebar to set it up.');
  const key = `setup|${clientIp(req)}`;
  if (throttled(key, 10, Date.now())) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  if (!setupAllowed(req, b.setup_code)) { fail(key, 10, Date.now()); throw new HttpError(403, 'The setup code is wrong. Find it in the BmhDrives log (docker logs bmhdrives).'); }
  if (!(await haCanSetUp(req))) { fail(key, 10, Date.now()); throw new HttpError(403, 'Only a Home Assistant administrator can set up BmhDrives. Ask one to open it from the sidebar, or set admin_password in the app’s configuration.'); }
  const run = setupLock.then(async () => {
    if (await userCount()) throw new HttpError(409, 'Setup is already complete. Sign in instead.');
    return createUser({ username: b.username, name: b.name, email: b.email, role: 'admin', password: b.password });
  });
  setupLock = run.catch(() => {});
  const user = await run;
  clearSetupCode();
  await audit({ req, user, action: 'user.create', entity_type: 'user', entity_id: user.id, summary: 'First administrator created during setup' });
  return { token: await startSession(user, req), user: publicUser(user) };
});

router.post('/api/auth/login', async (req) => {
  const b = await readJson(req);
  noPlainSignIn(req);
  const out = await login(b.username, b.password, req);
  if (out.two_factor) return { two_factor: true, ticket: out.ticket };
  return { token: out.token, user: publicUser(out.user) };
});

// The second step of a sign-in with two-factor on: the ticket from the password step and a code.
router.post('/api/auth/two-factor', async (req) => {
  const b = await readJson(req);
  noPlainSignIn(req);
  const { token, user } = await loginSecondStep(b.ticket, b.code, req);
  return { token, user: publicUser(user) };
});

router.post('/api/auth/ingress', async (req) => {
  const out = await ingressLogin(req);
  if (!out) throw new HttpError(401, 'Open BmhDrives from Home Assistant to sign in this way.');
  clearSetupCode();
  return { token: out.token, user: publicUser(out.user) };
});

router.post('/api/auth/logout', auth, async (req) => {
  await endSession(req.token);
  await audit({ req, action: 'auth.logout', summary: 'Signed out' });
});

router.get('/api/me', auth, async (req) => ({ user: publicUser(req.user) }));

router.put('/api/me', auth, async (req) => {
  if (req.user.isKey) throw new HttpError(400, 'API keys don’t have a profile.');
  const b = await readJson(req);
  const next = {};
  if ('name' in b) next.name = String(b.name || '').slice(0, 80) || req.user.username;
  if ('email' in b) {
    if (b.email && !isEmail(String(b.email))) throw new HttpError(400, 'Enter a valid email address.');
    next.email = b.email ? String(b.email).slice(0, 120) : null;
  }
  if ('theme' in b) next.theme = USER_THEMES.includes(b.theme) ? b.theme : null;
  if ('seen_version' in b) next.seen_version = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(String(b.seen_version)) ? String(b.seen_version) : null;
  if ('photo' in b) {
    if (b.photo && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(b.photo)) throw new HttpError(400, 'This file isn’t a picture. Choose a JPEG or PNG.');
    if (b.photo && b.photo.length > 200000) throw new HttpError(413, 'This photo is too large. Choose a smaller one.');
    next.photo = b.photo || null;
  }
  if (!Object.keys(next).length) return { user: publicUser(req.user) };
  await db.run(`UPDATE users SET ${Object.keys(next).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(next), req.user.id]);
  return { user: publicUser(await db.get('SELECT * FROM users WHERE id = ?', [req.user.id])) };
});

router.post('/api/me/password', auth, async (req) => {
  if (req.user.isKey) throw new HttpError(400, 'API keys don’t have a password.');
  const b = await readJson(req);
  const u = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!u) throw new HttpError(401, 'Your session ended. Sign in again.');
  const tkey = `pw|${u.id}`;
  if (throttled(tkey, 5, Date.now())) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  if (u.pw_hash && !(await verifyPassword(u, b.current))) { fail(tkey, 5, Date.now()); throw new HttpError(400, 'The current password is incorrect.'); }
  const pw = await passwordFields(b.next, u.username);
  await db.run('UPDATE users SET pw_salt = ?, pw_hash = ?, must_change = 0 WHERE id = ?', [pw.pw_salt, pw.pw_hash, u.id]);
  await db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', [u.id, sha256(req.token)]);
  await audit({ req, action: 'auth.password_change', entity_type: 'user', entity_id: u.id, summary: 'Changed own password; other sessions signed out' });
});

// ---- two-factor sign-in (your own) ---------------------------------------------------------------
// Turning it on: the password again, then a secret for the authenticator app, kept as pending until the
// first code from the app proves it was saved. Then ten recovery codes, shown once. Turning it off, or new
// recovery codes, take the password and a current code. People signed in through Home Assistant have no
// BmhDrives password and sign in through Home Assistant, so this isn't for them.
const twoFactorUser = async (req) => {
  if (req.user.isKey) throw new HttpError(400, 'API keys don’t sign in.');
  const u = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!u) throw new HttpError(401, 'Your session ended. Sign in again.');
  if (!u.pw_hash) throw new HttpError(400, 'Two-factor sign-in needs a BmhDrives password. You sign in through Home Assistant, which has its own.');
  return u;
};
const freshCodes = async (u) => {
  const codes = newRecoveryCodes();
  await db.run('UPDATE users SET totp_recovery = ? WHERE id = ?', [JSON.stringify(codes.map(hashRecovery)), u.id]);
  return codes;
};
async function needCode(req, u, code) {
  const tkey = `2fa|${u.id}`;
  if (throttled(tkey, 10, Date.now())) throw new HttpError(429, 'Too many wrong codes. Try again in a few minutes.');
  if (!(await useSecondFactor(u, code))) { fail(tkey, 10, Date.now()); throw new HttpError(400, 'That code isn’t right. Use the code your app shows now, or a recovery code.'); }
}

router.post('/api/me/two-factor/start', auth, async (req) => {
  const u = await twoFactorUser(req);
  if (hasTwoFactor(u)) throw new HttpError(409, 'Two-factor sign-in is already on.');
  const b = await readJson(req);
  await stepUp(req, b.password, 'two_factor');
  const secret = newSecret();
  await db.run('UPDATE users SET totp_pending = ? WHERE id = ?', [secret, u.id]);
  return { secret, uri: otpauthUri(secret, u.username) };
});

router.post('/api/me/two-factor/confirm', auth, async (req) => {
  const u = await twoFactorUser(req);
  if (!u.totp_pending) throw new HttpError(400, 'Start again: no setup is waiting.');
  const b = await readJson(req);
  const tkey = `2fa|${u.id}`;
  if (throttled(tkey, 10, Date.now())) throw new HttpError(429, 'Too many wrong codes. Try again in a few minutes.');
  const step = matchStep(u.totp_pending, b.code);
  if (step == null) { fail(tkey, 10, Date.now()); throw new HttpError(400, 'That code isn’t right. Check that the app shows BmhDrives, and the time on your phone.'); }
  await db.run('UPDATE users SET totp_secret = totp_pending, totp_pending = NULL, totp_on_at = ?, totp_last_step = ? WHERE id = ?', [Date.now(), step, u.id]);
  const codes = await freshCodes(u);
  // Other sessions were started with the password alone, so they end.
  await db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?', [u.id, sha256(req.token)]);
  await audit({ req, action: 'auth.two_factor_on', entity_type: 'user', entity_id: u.id, summary: 'Turned on two-factor sign-in; other sessions signed out' });
  return { user: publicUser(await db.get('SELECT * FROM users WHERE id = ?', [u.id])), recovery_codes: codes };
});

router.post('/api/me/two-factor/recovery-codes', auth, async (req) => {
  const u = await twoFactorUser(req);
  if (!hasTwoFactor(u)) throw new HttpError(400, 'Two-factor sign-in is off.');
  const b = await readJson(req);
  await stepUp(req, b.password, 'two_factor');
  await needCode(req, u, b.code);
  const codes = await freshCodes(u);
  await audit({ req, action: 'auth.two_factor_codes', entity_type: 'user', entity_id: u.id, summary: 'Made new recovery codes; the old ones no longer work' });
  return { recovery_codes: codes };
});

router.post('/api/me/two-factor/off', auth, async (req) => {
  const u = await twoFactorUser(req);
  if (!hasTwoFactor(u)) return { user: publicUser(u) };
  const b = await readJson(req);
  await stepUp(req, b.password, 'two_factor');
  await needCode(req, u, b.code);
  await db.run('UPDATE users SET totp_secret = NULL, totp_pending = NULL, totp_on_at = NULL, totp_last_step = NULL, totp_recovery = NULL WHERE id = ?', [u.id]);
  await audit({ req, action: 'auth.two_factor_off', entity_type: 'user', entity_id: u.id, summary: 'Turned off two-factor sign-in' });
  return { user: publicUser(await db.get('SELECT * FROM users WHERE id = ?', [u.id])) };
});

// ---- users (admin) ------------------------------------------------------------------------------
// The signed-in person's password again, for steps a stolen session shouldn't take on its own: installing
// updates, adding or raising an administrator, resetting a password, making an API key, restoring a backup.
// Throttled like a sign-in; wrong tries go in the Activity log. People signed in through Home Assistant have
// no BmhDrives password: for them the step's own confirmation stands alone.
const STEP_WHAT = { burnin: 'starting a write scan', updates: 'confirming updates', users: 'changing a user', two_factor: 'changing two-factor sign-in', backup: 'downloading a backup or changing its password', keys: 'making an API key', restore: 'restoring a backup' };
async function stepUp(req, password, what) {
  if (req.user?.isKey) throw new HttpError(403, 'API keys can’t do this. Sign in as an administrator.');
  const u = await db.get('SELECT * FROM users WHERE id = ?', [req.user.id]);
  if (!u) throw new HttpError(401, 'Your session ended. Sign in again.');
  if (!u.pw_hash) return;
  const tkey = `stepup|${u.id}`;
  if (throttled(tkey, 5, Date.now())) throw new HttpError(429, 'Too many wrong passwords. Try again in a few minutes.');
  if (!password) throw new HttpError(400, 'Enter your password to confirm.');
  if (!(await verifyPassword(u, password))) {
    fail(tkey, 5, Date.now());
    await audit({ req, action: `${what}.password_failed`, summary: `Wrong password when ${STEP_WHAT[what] || 'confirming'}` });
    throw new HttpError(400, 'That password is incorrect.');
  }
}

// Last seen: a session's expiry slides forward with use (written at most once an hour), so the newest
// expiry less the session length is about when the account last did something.
router.get('/api/users', role('admin'), async () => {
  const seen = new Map((await db.all('SELECT user_id, MAX(expires_at) AS e FROM sessions GROUP BY user_id')).map((r) => [r.user_id, r.e - 14 * 24 * 3600 * 1000]));
  return { users: (await db.all('SELECT * FROM users ORDER BY username')).map((u) => ({ ...publicUser(u), last_seen_at: Math.max(seen.get(u.id) || 0, u.last_login_at || 0) || null })), roles: ROLES };
});

router.post('/api/users', role('admin'), async (req) => {
  const b = await readJson(req);
  if (b.role === 'admin') await stepUp(req, b.confirm_password, 'users');
  const user = await createUser({ username: b.username, name: b.name, email: b.email, role: b.role, password: b.password, must_change: b.must_change !== false });
  await audit({ req, action: 'user.create', entity_type: 'user', entity_id: user.id, summary: `Created user ${user.username} (${user.role})` });
  return { user: publicUser(user) };
});

const adminsLeft = async (excludeId) => (await db.get("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id <> ?", [excludeId])).n;

router.put('/api/users/:id', role('admin'), async (req) => {
  const u = await db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!u) throw new HttpError(404, 'That user wasn’t found.');
  const b = await readJson(req);
  const next = {};
  if ('name' in b) next.name = String(b.name || u.username).slice(0, 80);
  if ('email' in b) {
    if (b.email && !isEmail(String(b.email))) throw new HttpError(400, 'Enter a valid email address.');
    next.email = b.email ? String(b.email).slice(0, 120) : null;
  }
  if ('role' in b) { if (!ROLES.includes(b.role)) throw new HttpError(400, 'Choose a role: viewer, operator or admin.'); next.role = b.role; }
  if ('disabled' in b) next.disabled = b.disabled ? 1 : 0;
  if ((next.role && next.role !== 'admin' && u.role === 'admin') || (next.disabled && u.role === 'admin')) {
    if (!(await adminsLeft(u.id))) throw new HttpError(400, 'At least one active administrator is required. Make another user an administrator first.');
  }
  if (next.disabled && u.id === req.user.id) throw new HttpError(400, 'You can’t turn off your own account.');
  if (b.password) Object.assign(next, await passwordFields(b.password, u.username), { must_change: 1 });
  // For someone who lost their phone and their recovery codes: an administrator turns it off for them.
  const resetTwoFactor = b.two_factor === false && hasTwoFactor(u);
  if (resetTwoFactor && u.id === req.user.id) throw new HttpError(400, 'Turn off your own two-factor sign-in under Account, with a code from your app.');
  if (resetTwoFactor) Object.assign(next, { totp_secret: null, totp_pending: null, totp_on_at: null, totp_last_step: null, totp_recovery: null });
  if (!Object.keys(next).length) return { user: publicUser(u) };
  // More access for an account, or a password someone else now knows, takes the password again.
  const raised = next.role && rank(next.role) > rank(u.role);
  const unblocked = u.disabled && next.disabled === 0 && (next.role || u.role) === 'admin';
  if (raised || unblocked || b.password || resetTwoFactor) await stepUp(req, b.confirm_password, 'users');
  await db.run(`UPDATE users SET ${Object.keys(next).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(next), u.id]);
  if (next.disabled || b.password || next.role || resetTwoFactor) await db.run('DELETE FROM sessions WHERE user_id = ?', [u.id]);
  await audit({ req, action: b.password ? 'user.password_reset' : resetTwoFactor ? 'user.two_factor_reset' : 'user.update', entity_type: 'user', entity_id: u.id, summary: resetTwoFactor ? `Turned off two-factor sign-in for ${u.username}` : `Updated user ${u.username}`, changes: diff(u, { ...u, ...next }) });
  return { user: publicUser(await db.get('SELECT * FROM users WHERE id = ?', [u.id])) };
});

router.delete('/api/users/:id', role('admin'), async (req) => {
  const u = await db.get('SELECT * FROM users WHERE id = ?', [req.params.id]);
  if (!u) throw new HttpError(404, 'That user wasn’t found.');
  if (u.id === req.user.id) throw new HttpError(400, 'You can’t delete your own account.');
  if (u.role === 'admin' && !(await adminsLeft(u.id))) throw new HttpError(400, 'At least one active administrator is required. Make another user an administrator first.');
  await db.run('DELETE FROM users WHERE id = ?', [u.id]);
  await audit({ req, action: 'user.delete', entity_type: 'user', entity_id: u.id, summary: `Deleted user ${u.username} (${u.role})` });
});

// ---- overview -----------------------------------------------------------------------------------
router.get('/api/meta', auth, async (req) => ({ prefs: await prefs(), version: config.version, updated: await settings.get('updated', null), addon: config.isAddon, event_kinds: EVENT_KINDS, channel_kinds: CHANNEL_KINDS,
  // Administrators also learn whether a newer BmhDrives is out (the notice after signing in).
  release: req.user?.role === 'admin' && !req.user.isKey ? await releaseState() : undefined }));
router.get('/api/release', role('admin'), async () => releaseState());
router.post('/api/release/check', role('admin'), async () => checkRelease({ manual: true }));

// Viewers don't see which hosts are vulnerable or behind on updates, so their notification lists leave
// those kinds out (the Updates pages are for operators and administrators).
const UPDATE_EVENTS = ['updates_security', 'vuln_found', 'update_run', 'updates_available', 'reboot_needed'];
const eventFilter = (req) => (atLeast(req.user, 'operator') ? { sql: '', p: [] } : { sql: `kind NOT IN (${UPDATE_EVENTS.map(() => '?').join(',')})`, p: UPDATE_EVENTS });

router.get('/api/overview', auth, async (req) => {
  const [drives, hosts, c] = await Promise.all([listDrives(), listHosts(), counts()]);
  const ef = eventFilter(req);
  const recent = await db.all(`SELECT * FROM events ${ef.sql ? `WHERE ${ef.sql}` : ''} ORDER BY ts DESC LIMIT 8`, ef.p);
  const nextRun = await db.get('SELECT * FROM schedules WHERE enabled = 1 AND next_run IS NOT NULL ORDER BY next_run LIMIT 1');
  return { drives, hosts, counts: c, recent, next_schedule: nextRun ? publicSchedule(nextRun) : null, agent_latest: agentRelease().version };
});

// ---- drives ---------------------------------------------------------------------------------------
// A self-test someone starts never wakes a spun-down drive by surprise. Without wake: true the request
// answers 409 { confirm: 'wake', asleep: [names] } and nothing is queued; the page asks Continue or Stop.
// Continue sends the request again with wake: true. Stop sends nothing, so the drive stays asleep.
async function mustBeAwake(drives, wake) {
  if (wake === true) return;
  const asleep = await sleepingDrives(drives);
  if (!asleep.size) return;
  const names = drives.filter((d) => asleep.has(d.id)).map((d) => (d.host_name ? `${d.name} (${d.host_name})` : d.name));
  throw new HttpError(409, names.length === 1 ? `${names[0]} is spun down. Starting the self-test wakes it.` : `${names.length} drives are spun down. Starting the self-tests wakes them.`, { confirm: 'wake', asleep: names });
}

async function mustDrive(id) {
  const d = await getDrive(id);
  if (!d) throw new HttpError(404, 'That drive wasn’t found. It may have been deleted.');
  return d;
}

// The replacement plan: when each drive will likely need replacing, beside its warranty.
router.get('/api/plan', auth, async () => replacementPlan());
// Every drive's estimated draw and sleep, with the totals (Settings → General → Power sets the watts and the price).
router.get('/api/power', auth, async () => powerOverview());

// ---- Prometheus ----------------------------------------------------------------------------------------
// For Grafana: a read API key as the bearer token (Settings → Connections → API Keys), as for the rest of the API.
router.get('/api/metrics', role('viewer'), async (req, res) => {
  const body = await metricsText();
  res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
});

// ---- spares and warranty returns -----------------------------------------------------------------------
router.get('/api/spares', auth, async () => spares.listSpares());
router.post('/api/spares', role('operator'), async (req) => {
  const f = spares.cleanSpare(await readJson(req));
  const s = await spares.addSpare(f);
  await audit({ req, action: 'spare.create', entity_type: 'spare', entity_id: s.id, summary: `Added spare ${[s.model, s.serial && `serial ${s.serial}`].filter(Boolean).join(', ')}` });
  return { spare: spares.publicSpare(s) };
});
router.put('/api/spares/:id', role('operator'), async (req) => {
  const cur = await db.get('SELECT * FROM spares WHERE id = ?', [req.params.id]);
  if (!cur) throw new HttpError(404, 'That spare wasn’t found.');
  const b = await readJson(req);
  const f = spares.cleanSpare(b, cur);
  const status = ['shelf', 'used'].includes(b.status) && b.status !== cur.status ? b.status : null;
  const s = await spares.saveSpare(cur.id, f, status);
  await audit({ req, action: 'spare.update', entity_type: 'spare', entity_id: s.id, summary: `Updated spare ${s.model || s.serial}`, changes: diff(cur, s) });
  return { spare: spares.publicSpare(s) };
});
router.delete('/api/spares/:id', role('operator'), async (req) => {
  const cur = await db.get('SELECT * FROM spares WHERE id = ?', [req.params.id]);
  if (!cur) throw new HttpError(404, 'That spare wasn’t found.');
  await db.run('DELETE FROM spares WHERE id = ?', [cur.id]);
  await audit({ req, action: 'spare.delete', entity_type: 'spare', entity_id: cur.id, summary: `Removed spare ${[cur.model, cur.serial && `serial ${cur.serial}`].filter(Boolean).join(', ')} from the list` });
  bus.emit('changed', { kinds: ['spares'] });
});
// A return can start from a drive: its model, serial number, size and kind come with it.
router.post('/api/rmas', role('operator'), async (req) => {
  const b = await readJson(req);
  const d = b.drive_id ? await mustDrive(String(b.drive_id)) : null;
  const f = spares.cleanRma(b, d ? { drive_id: d.id, model: d.model, serial: d.serial, capacity: d.capacity, type: d.type } : {});
  const r = await spares.addRma(f);
  await audit({ req, action: 'rma.create', entity_type: 'rma', entity_id: r.id, summary: `Started a warranty return for ${[r.model, r.serial && `serial ${r.serial}`].filter(Boolean).join(', ')}` });
  return { rma: spares.publicRma(r) };
});
router.put('/api/rmas/:id', role('operator'), async (req) => {
  const cur = await db.get('SELECT * FROM rmas WHERE id = ?', [req.params.id]);
  if (!cur) throw new HttpError(404, 'That warranty return wasn’t found.');
  const b = await readJson(req);
  const { drive_id: _keep, ...rest } = b;
  const f = spares.cleanRma(rest, cur);
  let r = await spares.saveRma(cur.id, f);
  // The replacement that came back can go on the shelf, once.
  if (b.add_spare && r.replacement_serial && !(await db.get('SELECT id FROM spares WHERE rma_id = ?', [r.id]))) {
    const s = await spares.addSpare(spares.cleanSpare({ model: r.model, serial: r.replacement_serial, type: r.type, capacity: r.capacity, location: b.spare_location ?? null, notes: r.rma_number ? `Replacement from return ${r.rma_number}` : 'Replacement from a warranty return' }), { rma_id: r.id });
    await audit({ req, action: 'spare.create', entity_type: 'spare', entity_id: s.id, summary: `Added replacement ${s.serial} from a warranty return to the spares` });
  }
  r = await db.get('SELECT * FROM rmas WHERE id = ?', [cur.id]);
  await audit({ req, action: 'rma.update', entity_type: 'rma', entity_id: r.id, summary: `Updated the warranty return for ${r.model || r.serial}${r.status !== cur.status ? `: ${spares.RMA_STATUS[r.status]}` : ''}`, changes: diff(cur, r) });
  return { rma: spares.publicRma(r) };
});
router.delete('/api/rmas/:id', role('operator'), async (req) => {
  const cur = await db.get('SELECT * FROM rmas WHERE id = ?', [req.params.id]);
  if (!cur) throw new HttpError(404, 'That warranty return wasn’t found.');
  await db.run('DELETE FROM rmas WHERE id = ?', [cur.id]);
  await audit({ req, action: 'rma.delete', entity_type: 'rma', entity_id: cur.id, summary: `Removed the warranty return for ${cur.model || cur.serial} from the list` });
  bus.emit('changed', { kinds: ['spares'] });
});
// The weekly summary, sent now to the channels that send it (to see how it reads).
router.post('/api/summary/send', role('admin'), async (req) => {
  const s = await summary.sendWeekly();
  await audit({ req, action: 'summary.send', summary: 'Sent the weekly summary' });
  return { title: s.title };
});
router.get('/api/drives', auth, async (req) => ({ drives: await listDrives({ includeArchived: req.query.get('archived') === '1' }) }));
router.get('/api/drives/:id', auth, async (req) => {
  const d = await mustDrive(req.params.id);
  const host = await db.get('SELECT * FROM hosts WHERE id = ?', [d.host_id]);
  // A self-test asked for but not yet seen running on the drive: the page shows it as starting.
  const pending = d.test_running ? null : await db.get("SELECT kind, requested_at FROM tests WHERE drive_id = ? AND status IN ('queued','running') ORDER BY requested_at DESC LIMIT 1", [d.id]);
  const bi = await burnin.running(d.id);
  return { drive: { ...d, test_pending: pending || null, burnin: bi ? burnin.publicBurnin(bi) : null }, host: publicHost(host), detail: await driveDetail(d.id), power: await powerOf(d), rmas: (await db.all('SELECT * FROM rmas WHERE drive_id = ? ORDER BY created_at DESC', [d.id])).map(spares.publicRma) };
});

router.get('/api/drives/:id/history', auth, async (req) => {
  const d = await mustDrive(req.params.id);
  const days = Math.min(3650, Math.max(1, Number(req.query.get('days')) || 30));
  const from = Date.now() - days * 86400000;
  let temps = await db.all('SELECT ts, temp FROM temps WHERE drive_id = ? AND ts >= ? ORDER BY ts', [d.id, from]);
  // Long ranges: one point per hour (the chart can't show more anyway).
  if (temps.length > 2000) {
    const step = 3600000; const out = new Map();
    for (const t of temps) { const k = Math.floor(t.ts / step); const o = out.get(k); if (!o) out.set(k, { ts: k * step, temp: t.temp, n: 1 }); else { o.temp += t.temp; o.n++; } }
    temps = [...out.values()].map((o) => ({ ts: o.ts, temp: Math.round((o.temp / o.n) * 10) / 10 }));
  }
  const readings = (await db.all('SELECT ts, grade, power_on_hours, attrs FROM readings WHERE drive_id = ? AND ts >= ? ORDER BY ts', [d.id, from])).map((r) => ({ ...r, attrs: parseJson(r.attrs, {}) }));
  return { temps, readings };
});

router.get('/api/drives/:id/tests', auth, async (req) => {
  const d = await mustDrive(req.params.id);
  // Newest first, by when each ran (a log entry's time is worked out from its hours), with the drive's
  // age at the time as a full count even where the log's counter started again past 65,535.
  const rows = await db.all('SELECT * FROM tests WHERE drive_id = ? ORDER BY COALESCE(requested_at, finished_at, 0) DESC, COALESCE(hours, 0) DESC LIMIT 200', [d.id]);
  return { tests: rows.map((t) => ({ ...t, age_hours: fullHours(d.power_on_hours, t.hours) })) };
});

router.get('/api/drives/:id/raw', auth, async (req) => {
  const d = await mustDrive(req.params.id);
  const r = await db.get('SELECT ts, json FROM drive_raw WHERE drive_id = ?', [d.id]);
  return { ts: r?.ts || null, smartctl: parseJson(r?.json, null) };
});

const DRIVE_FIELDS = { label: 80, location: 120, notes: 4000, seller: 120 };
router.put('/api/drives/:id', role('operator'), async (req) => {
  const d = await mustDrive(req.params.id);
  const b = await readJson(req);
  const next = {};
  for (const [k, n] of Object.entries(DRIVE_FIELDS)) if (k in b) next[k] = b[k] == null || b[k] === '' ? null : String(b[k]).slice(0, n);
  if ('purchased_on' in b) {
    if (b.purchased_on && !/^\d{4}-\d{2}-\d{2}$/.test(b.purchased_on)) throw new HttpError(400, 'Enter the date bought as YYYY-MM-DD.');
    next.purchased_on = b.purchased_on || null;
  }
  if ('warranty_months' in b) {
    const m = b.warranty_months == null || b.warranty_months === '' ? null : Math.round(Number(b.warranty_months));
    if (m != null && !(m >= 0 && m <= 240)) throw new HttpError(400, 'Enter a warranty of 0 to 240 months.');
    next.warranty_months = m;
  }
  if ('warranty_until' in b) {
    if (b.warranty_until && !/^\d{4}-\d{2}-\d{2}$/.test(b.warranty_until)) throw new HttpError(400, 'Enter the warranty end as YYYY-MM-DD.');
    next.warranty_until = b.warranty_until || null;
  }
  if ('purchase_price' in b) {
    const p = b.purchase_price == null || b.purchase_price === '' ? null : Number(b.purchase_price);
    if (p != null && !(p >= 0 && p < 1e7)) throw new HttpError(400, 'Enter a price of 0 or more.');
    next.purchase_price = p;
  }
  if ('ignored' in b) next.ignored = JSON.stringify((Array.isArray(b.ignored) ? b.ignored : []).map(String).filter((x) => /^[\w]{1,60}$/.test(x)).slice(0, 100));
  if ('archived' in b) next.archived = b.archived ? 1 : 0;
  if (!Object.keys(next).length) return { drive: d };
  const before = await db.get('SELECT * FROM drives WHERE id = ?', [d.id]);
  await db.run(`UPDATE drives SET ${Object.keys(next).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(next), d.id]);
  await audit({ req, action: 'drive.update', entity_type: 'drive', entity_id: d.id, summary: `Updated ${d.name}`, changes: diff(before, { ...before, ...next }) });
  if ('ignored' in next) await requestReport(d.host_id).catch(() => {}); // regrade with the new choice
  bus.emit('changed', { kinds: ['drives'] });
  return { drive: await getDrive(d.id) };
});

router.delete('/api/drives/:id', role('admin'), async (req) => {
  const d = await mustDrive(req.params.id);
  await db.run('DELETE FROM drives WHERE id = ?', [d.id]);
  await audit({ req, action: 'drive.delete', entity_type: 'drive', entity_id: d.id, summary: `Deleted ${d.name} and its history` });
});

router.post('/api/drives/:id/test', role('operator'), async (req) => {
  const d = await mustDrive(req.params.id);
  const b = await readJson(req);
  await checkTestable(d, b.kind);
  await mustBeAwake([d], b.wake);
  const t = await requestTest(d, b.kind, { by: req.user.username });
  await audit({ req, action: 'test.start', entity_type: 'drive', entity_id: d.id, summary: `Started a ${b.kind} self-test on ${d.name}${b.wake === true ? ' (allowed to wake it)' : ''}` });
  return { test: t };
});

router.post('/api/drives/:id/abort', role('operator'), async (req) => {
  const d = await mustDrive(req.params.id);
  await abortTest(d, req.user.username);
  await audit({ req, action: 'test.abort', entity_type: 'drive', entity_id: d.id, summary: `Stopped the self-test on ${d.name}` });
});

// Burn-in: what it can do on this drive, its burn-ins (newest first), and starting or stopping one. A write
// scan erases the drive, so it takes an administrator, their password and the drive's serial number typed in.
router.get('/api/drives/:id/burnins', auth, async (req) => {
  const d = await mustDrive(req.params.id);
  const rows = await db.all('SELECT * FROM burnins WHERE drive_id = ? ORDER BY created_at DESC LIMIT 20', [d.id]);
  return { burnins: rows.map(burnin.publicBurnin), options: await burnin.options(d) };
});
// A condition report for a buyer: only the drive's own facts, the serial number shortened unless asked for whole.
router.get('/api/drives/:id/report', auth, async (req) => {
  const d = await mustDrive(req.params.id);
  return { report: await driveReport(d.id, { fullSerial: req.query.get('serial') === 'full' }) };
});
router.post('/api/drives/:id/burnin', role('operator'), async (req) => {
  const d = await mustDrive(req.params.id);
  const b = await readJson(req);
  const scan = ['off', 'read', 'write'].includes(b.scan) ? b.scan : 'off';
  if (scan === 'write') {
    if (!atLeast(req.user, 'admin')) throw new HttpError(403, 'Only an administrator can start a write scan: it erases the drive.');
    if (!d.serial) throw new HttpError(409, 'This drive reports no serial number, so BmhDrives can’t make sure a write scan reaches it and no other. Use a read-only scan.');
    if (String(b.confirm_serial || '').trim() !== d.serial) throw new HttpError(400, 'Type the drive’s serial number exactly as shown, to confirm which drive to erase.');
    await stepUp(req, b.confirm_password, 'burnin');
  }
  await mustBeAwake([d], b.wake);
  const out = await burnin.start(d, { scan, passes: b.passes, by: req.user.username });
  const what = { off: 'no surface scan', read: 'a read-only surface scan', write: `a write scan (${out.passes === 4 ? 'four patterns' : 'one pass'}) that erases it` }[scan];
  await audit({ req, action: 'burnin.start', entity_type: 'drive', entity_id: d.id, summary: `Started a burn-in of ${d.name}${d.serial ? ` (serial ${d.serial})` : ''}, with ${what}` });
  return { burnin: out };
});
router.post('/api/burnins/:id/stop', role('operator'), async (req) => {
  const b = await db.get('SELECT * FROM burnins WHERE id = ?', [req.params.id]);
  if (!b) throw new HttpError(404, 'That burn-in wasn’t found.');
  const d = await mustDrive(b.drive_id);
  await burnin.stop(b, req.user.username);
  await audit({ req, action: 'burnin.stop', entity_type: 'drive', entity_id: d.id, summary: `Stopped the burn-in of ${d.name}` });
});

router.post('/api/drives/:id/refresh', role('operator'), async (req) => {
  const d = await mustDrive(req.params.id);
  await requestReport(d.host_id);
});

// ---- hosts ------------------------------------------------------------------------------------------
router.get('/api/hosts', auth, async () => ({
  hosts: await listHosts(), local_drives: config.localDrives, agent_latest: agentRelease().version, updates: await lastUpdates(),
  https: { enabled: tlsState.enabled, port: tlsState.port || null, only: (await prefs()).agentsHttpsOnly },
}));
router.get('/api/hosts/:id', auth, async (req) => {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  const p = await prefs();
  return { host: publicHost(h, { interval: await intervalFor(h), reading: await readingFor(h), standby_default: p.standby, reading_default: { scan_hours: p.scanHours, wake_hours: p.wakeHours } }), drives: (await listDrives({ includeArchived: true })).filter((d) => d.host_id === h.id) };
});
router.post('/api/hosts', role('admin'), async (req) => {
  const b = await readJson(req);
  const out = await createHost(b.name);
  await audit({ req, action: 'host.create', entity_type: 'host', entity_id: out.host.id, summary: `Added host ${out.host.name}` });
  return out;
});
router.put('/api/hosts/:id', role('admin'), async (req) => {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  const b = await readJson(req);
  const next = {};
  if ('name' in b) next.name = String(b.name || '').trim().slice(0, 80) || h.name;
  if ('disabled' in b) next.disabled = b.disabled ? 1 : 0;
  if ('options' in b) next.options = JSON.stringify(cleanOptions(b.options));
  if (Object.keys(next).length) await db.run(`UPDATE hosts SET ${Object.keys(next).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(next), h.id]);
  // A new name reads the same in the history: past notifications about this host take it too.
  if (next.name && next.name !== h.name && h.name.length >= 3) await db.run('UPDATE events SET title = REPLACE(title, ?, ?), message = REPLACE(message, ?, ?) WHERE host_id = ?', [h.name, next.name, h.name, next.name, h.id]);
  await audit({ req, action: 'host.update', entity_type: 'host', entity_id: h.id, summary: `Updated host ${h.name}`, changes: diff(h, { ...h, ...next }) });
  if ('options' in next && !h.disabled) await requestReport(h.id).catch(() => {});
  return { host: publicHost(await db.get('SELECT * FROM hosts WHERE id = ?', [h.id])) };
});
router.put('/api/hosts/:id/layout', role('operator'), async (req) => {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  const b = await readJson(req);
  const ids = new Set((await db.all('SELECT id FROM drives WHERE host_id = ?', [h.id])).map((r) => r.id));
  const layout = cleanLayout(b.layout, ids);
  await db.run('UPDATE hosts SET layout = ? WHERE id = ?', [layout ? JSON.stringify(layout) : null, h.id]);
  await audit({ req, action: 'host.layout', entity_type: 'host', entity_id: h.id, summary: layout ? `Updated the bays of ${h.name}` : `Removed the bays of ${h.name}` });
  bus.emit('changed', { kinds: ['drives'] });
  return { host: publicHost(await db.get('SELECT * FROM hosts WHERE id = ?', [h.id])) };
});

// This server's certificate, to trust in a browser or the system so it stops warning. Public, but handed
// out only over HTTPS (or to this machine), so nobody on the way can swap it.
router.get('/api/tls/certificate', async (req, res) => {
  if (req.httpsAddress) throw new HttpError(403, 'Download the certificate over HTTPS.', { https: req.httpsAddress });
  if (!tlsState.enabled || !tlsState.cert) throw new HttpError(404, 'HTTPS is off, so there is no certificate.');
  res.writeHead(200, { 'Content-Type': 'application/x-pem-file', 'Content-Disposition': 'attachment; filename="bmhdrives.crt"', 'Cache-Control': 'no-store' });
  res.end(tlsState.cert);
});

// ---- adding machines with one command (setup token) ----------------------------------------------------
const tlsInfo = async () => ({
  enabled: tlsState.enabled, port: tlsState.port || null, pin: tlsState.enabled && !tlsState.own ? tlsState.pin : null, own: Boolean(tlsState.own),
  fingerprint: tlsState.fingerprint || null, cert_sha256: tlsState.fingerprint ? tlsState.fingerprint.replace(/:/g, '') : null, only: (await prefs()).agentsHttpsOnly,
  web_only: (await prefs()).webHttpsOnly && !config.webHttpsOff, web_forced_off: config.webHttpsOff,
});
router.get('/api/enroll', role('admin'), async () => {
  const t = await enrollToken();
  return { token: t.token, enabled: t.enabled, created_at: t.created_at, tls: await tlsInfo(), agent_version: agentRelease().version };
});
router.post('/api/hosts/:id/update', role('admin'), async (req) => {
  const b = await readJson(req).catch(() => ({}));
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  const out = await requestUpdate(h.id, { secure: b.secure !== false });
  await audit({ req, action: 'host.agent_update', entity_type: 'host', entity_id: h.id, summary: `Asked the agent on ${h.name} to ${[out.version && `update to ${out.version}`, out.url && 'switch to HTTPS'].filter(Boolean).join(' and ')}` });
  return out;
});
// Update Agents: several hosts at once, with one line in Activity for the lot.
router.post('/api/agents/update', role('admin'), async (req) => {
  const b = await readJson(req).catch(() => ({}));
  const ids = Array.isArray(b.ids) ? [...new Set(b.ids.map(String))].slice(0, 500) : [];
  if (!ids.length) throw new HttpError(400, 'Choose the hosts to update.');
  const sent = []; const failed = []; let version = null; let https = 0;
  for (const id of ids) {
    const h = await db.get('SELECT id, name FROM hosts WHERE id = ?', [id]);
    if (!h) { failed.push({ id, error: 'That host wasn’t found.' }); continue; }
    try { const out = await requestUpdate(h.id); version = out.version || version; if (out.url) https++; sent.push(h); } catch (e) { failed.push({ id: h.id, name: h.name, error: e.message }); }
  }
  const list = (n) => (n.length <= 1 ? n.join('') : `${n.slice(0, -1).join(', ')} and ${n[n.length - 1]}`);
  const what = [version && `update to ${version}`, https && (version ? `move ${https === sent.length ? 'them' : https} to HTTPS` : 'switch to HTTPS')].filter(Boolean).join(' and ') || 'update';
  if (sent.length) await audit({ req, action: 'host.agent_update', entity_type: 'host', entity_id: sent.length === 1 ? sent[0].id : null, summary: `Asked the agent${sent.length === 1 ? '' : 's'} on ${sent.length === 1 ? sent[0].name : `${sent.length} hosts`} to ${what}${sent.length > 1 ? `: ${list(sent.map((h) => h.name))}` : ''}${failed.length ? `. ${failed.length} couldn’t: ${list(failed.map((f) => f.name || f.id))}` : ''}` });
  return { sent: sent.length, failed, version };
});
router.post('/api/enroll/new', role('admin'), async (req) => {
  const t = await newEnrollToken();
  await audit({ req, action: 'enroll.new', summary: 'Made a new agent setup token (the old one stops working; set-up agents keep working)' });
  return { token: t.token, enabled: t.enabled, created_at: t.created_at };
});
router.put('/api/enroll', role('admin'), async (req) => {
  const b = await readJson(req);
  const t = await setEnrollEnabled(b.enabled);
  await audit({ req, action: 'enroll.update', summary: t.enabled ? 'Turned on adding agents with the setup token' : 'Turned off adding agents with the setup token' });
  return { token: t.token, enabled: t.enabled, created_at: t.created_at };
});
// With "agents over HTTPS only" on, plain-HTTP agent traffic is refused before the key is even read.
export async function agentTransport(req) {
  if (!isSecure(req) && (await prefs()).agentsHttpsOnly) throw new HttpError(403, 'BmhDrives only accepts agents over HTTPS. Install the agent again with the command from Add Host in BmhDrives.');
}
router.get('/api/agent/hello', async (req) => {
  await agentTransport(req);
  const host = await agentAuth(req);
  return { ok: true, host: host.name, secure: isSecure(req) };
});
router.post('/api/agent/enroll', async (req, res) => {
  await agentTransport(req);
  const key = `enroll|${clientIp(req)}`;
  if (throttled(key, 10, Date.now())) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  // A waiting agent asks every 10 seconds; far more than that from one address is a flood, valid token or not.
  if (overLimit(`enroll-any|${clientIp(req)}`, 200, 10 * 60000)) throw new HttpError(429, 'Too many requests. Try again in a few minutes.');
  const b = await readJson(req);
  try {
    const out = await enroll(b, clientIp(req));
    if (out.status === 200) {
      const h = out.body.host;
      await audit({ req, user: null, username: 'agent', action: out.body.created ? 'host.enroll' : 'host.reenroll', entity_type: 'host', entity_id: h.id, summary: `${out.body.created ? 'Added' : 'Reconnected'} host ${h.name} with the setup token` });
      bus.emit('changed', { kinds: ['drives', 'joins'] });
    } else if (out.changed) bus.emit('changed', { kinds: ['joins'] });
    json(res, out.status, out.body);
  } catch (e) {
    if (e.status === 401) fail(key, 10, Date.now());
    throw e;
  }
});

// Machines asking to join: the admin approves or declines each one.
router.get('/api/joins', role('admin'), async () => ({ requests: await joinRequests() }));
for (const [action, past] of [['approve', 'Approved'], ['decline', 'Declined']]) {
  router.post(`/api/joins/:id/${action}`, role('admin'), async (req) => {
    const r = await decideJoin(req.params.id, action, req.user?.username);
    await audit({ req, action: `join.${action}`, summary: `${past} ${r.name || 'a machine'}${r.ip ? ` (${r.ip})` : ''} joining BmhDrives` });
    bus.emit('changed', { kinds: ['joins'] });
    return { requests: await joinRequests() };
  });
}
router.delete('/api/joins/:id', role('admin'), async (req) => {
  const r = await decideJoin(req.params.id, 'forget');
  await audit({ req, action: 'join.forget', summary: `Let ${r.name || 'a machine'}${r.ip ? ` (${r.ip})` : ''} ask to join again` });
  bus.emit('changed', { kinds: ['joins'] });
  return { requests: await joinRequests() };
});

router.post('/api/hosts/:id/key', role('admin'), async (req) => {
  const h = await db.get('SELECT * FROM hosts WHERE id = ? AND local = 0', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  const key = await newHostKey(h.id);
  await audit({ req, action: 'host.key', entity_type: 'host', entity_id: h.id, summary: `New agent key for ${h.name} (the old one stops working)` });
  return { key };
});
router.post('/api/hosts/:id/refresh', role('operator'), async (req) => {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  await requestReport(h.id);
});
router.delete('/api/hosts/:id', role('admin'), async (req) => {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  if (h.local) throw new HttpError(400, 'This server’s own host can’t be deleted. Turn it off instead.');
  // Its notifications go with it, so the history doesn't list machines that are gone.
  await db.run('DELETE FROM events WHERE host_id = ? OR drive_id IN (SELECT id FROM drives WHERE host_id = ?)', [h.id, h.id]);
  await db.run('DELETE FROM hosts WHERE id = ?', [h.id]);
  await audit({ req, action: 'host.delete', entity_type: 'host', entity_id: h.id, summary: `Deleted host ${h.name} with its drives and history` });
});

// ---- agent endpoints (agent key) ----------------------------------------------------------------------
router.post('/api/agent/report', async (req) => {
  await agentTransport(req);
  const host = await agentAuth(req);
  // An agent reports every few minutes, every minute during a self-test, and a few seconds after a
  // command: 60 in 10 minutes is far beyond that.
  if (overLimit(`report|${host.id}`, 60, 10 * 60000)) throw new HttpError(429, 'This agent is reporting too often. It tries again shortly.');
  const { readBody } = await import('./http.js');
  const buf = await readBody(req, 64 * 1024 * 1024);
  let report;
  try { report = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'The report couldn’t be read.'); }
  return receiveReport(host, report, clientIp(req), isSecure(req));
});
router.get('/api/agent/poll', async (req, res) => {
  await agentTransport(req);
  const host = await agentAuth(req);
  await touch(host, isSecure(req));
  const wait = Math.min(50, Math.max(0, Number(req.query.get('wait')) || 25));
  let closed = false;
  req.on('close', () => { closed = true; });
  const commands = await poll(host, wait);
  if (closed) {
    // The agent went away mid-poll: put anything we just handed it back in the queue.
    if (commands.length) await db.run(`UPDATE commands SET status = 'pending' WHERE id IN (${commands.map(() => '?').join(',')})`, commands.map((c) => c.id));
    return undefined;
  }
  return { commands, interval_s: (await intervalFor(host)) * 60 };
});
router.post('/api/agent/result', async (req) => {
  await agentTransport(req);
  const host = await agentAuth(req);
  const b = await readJson(req);
  await commandResult(host, String(b.id || ''), { ok: Boolean(b.ok), message: b.message });
});

// ---- host updates and vulnerabilities ------------------------------------------------------------------
// Installing updates runs as root on another machine, so these steps take a person, not an API key, and
// that person's password again (when they have one), throttled like a sign-in.
const updatesStepUp = (req, password) => {
  if (req.user?.isKey) throw new HttpError(403, 'API keys can’t install updates or change who may. Sign in as an administrator.');
  return stepUp(req, password, 'updates');
};
// Installing updates on a host takes an administrator signed in as a person and the host's name (or the
// number of hosts) typed to confirm, with no password: installs come from each host's own repositories,
// on a host whose owner allowed them there. Allowing installs, or a wider schedule, still takes the password.
async function installStepUp(req) {
  if (req.user?.isKey) throw new HttpError(403, 'API keys can’t install updates or change who may. Sign in as an administrator.');
}
router.post('/api/agent/updates', async (req) => {
  await agentTransport(req);
  const host = await agentAuth(req);
  if (overLimit(`updates|${host.id}`, 30, 60 * 60000)) throw new HttpError(429, 'This agent is checking updates too often. It tries again later.');
  const buf = await readBody(req, 32 * 1024 * 1024);
  let b;
  try { b = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'The update check couldn’t be read.'); }
  return updates.receiveCheck(host, b);
});
router.post('/api/agent/os-update', async (req) => {
  await agentTransport(req);
  const host = await agentAuth(req);
  if (overLimit(`osupdate|${host.id}`, 240, 60000)) throw new HttpError(429, 'This agent is sending update progress too often.');
  const buf = await readBody(req, 2 * 1024 * 1024);
  let b;
  try { b = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'The update progress couldn’t be read.'); }
  return updates.runProgress(host, b);
});
router.get('/api/updates', role('operator'), async () => updates.overview());
router.post('/api/updates/check', role('operator'), async (req) => {
  if (overLimit('ucheck-all', 3, 60000)) throw new HttpError(429, 'Every host was just asked to check. Give it a minute.');
  const asked = await updates.checkAll();
  await audit({ req, action: 'updates.check', summary: `Asked ${asked} host${asked === 1 ? '' : 's'} to check for updates` });
  return { asked };
});
router.get('/api/updates/plan', role('admin'), async (req) => updates.plan(req.query.get('mode') || 'security', req.query.get('hosts') ? req.query.get('hosts').split(',') : null));
router.post('/api/updates/run', role('admin'), async (req) => {
  const b = await readJson(req);
  await installStepUp(req);
  const out = await updates.runMany({ ...b, by: req.user?.username });
  await audit({ req, action: 'updates.run_many', summary: `Started ${b.mode === 'all' ? 'all updates' : 'security updates'} on ${out.hosts.length} host${out.hosts.length === 1 ? '' : 's'} (${out.started} at a time${b.reboot === 'if-needed' ? ', restarting where needed' : ''}): ${out.hosts.join(', ')}` });
  return out;
});
router.get('/api/hosts/:id/updates', role('operator'), async (req) => {
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  return updates.hostDetail(h);
});
router.get('/api/hosts/:id/updates/precheck', role('operator'), async (req) => {
  const h = await db.get(`SELECT * FROM hosts WHERE id = ? ${config.localUpdates ? '' : 'AND local = 0'}`, [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  const mode = req.query.get('mode') === 'all' ? 'all' : 'security';
  // Each one can ask osv.dev about every package waiting (cached for a day).
  if (overLimit(`precheck|${req.user.id}`, 30, 600000)) throw new HttpError(429, 'Too many checks in a short time. Wait a few minutes.');
  return { precheck: await updates.precheck(h, mode) };
});
router.post('/api/hosts/:id/updates/check', role('operator'), async (req) => {
  // A check runs the package manager on the host: a few a minute is plenty.
  if (overLimit(`ucheck|${req.params.id}`, 3, 60000)) throw new HttpError(429, 'A check was just asked for. Give it a minute.');
  await updates.requestCheck(req.params.id);
  return { asked: true };
});
router.post('/api/hosts/:id/os-update', role('admin'), async (req) => {
  const b = await readJson(req);
  const target = await db.get('SELECT id FROM hosts WHERE id = ?', [req.params.id]);
  if (!target) throw new HttpError(404, 'That host wasn’t found.');
  await installStepUp(req);
  const run = await updates.requestRun(req.params.id, { mode: b.mode, reboot: b.reboot, confirm: b.confirm, by: req.user?.username, anyway: b.anyway === true, snapshot: typeof b.snapshot === 'boolean' ? b.snapshot : null });
  const h = await db.get('SELECT name FROM hosts WHERE id = ?', [req.params.id]);
  const restartOnly = run.before_pending === 0 && run.reboot === 'if-needed';
  await audit({ req, action: 'host.os_update', entity_type: 'host', entity_id: req.params.id, summary: restartOnly ? `Restarted ${h.name}, with nothing to install` : `Started ${run.mode === 'all' ? 'all updates' : 'security updates'} on ${h.name}${run.reboot === 'if-needed' ? ', restarting if needed' : ''}${run.take_snapshot === 1 ? ', with a snapshot first' : ''}` });
  return { run };
});
// Updates for the machine BmhDrives runs on (not Home Assistant): install the updates-only agent there.
router.get('/api/this-server/updates-setup', role('admin'), async () => ({ setup: await hostAgent.setupState() }));
router.post('/api/this-server/updates-setup', role('admin'), async (req) => {
  const b = await readJson(req);
  await updatesStepUp(req, b.password);
  const out = await hostAgent.setUpUpdates({ by: req.user?.username });
  await audit({ req, action: 'host.updates_setup', entity_type: 'host', entity_id: null, summary: out.started ? `Started installing the updates agent on ${hostAgent.machineName()}` : `Made the command to set up updates on ${hostAgent.machineName()}` });
  return { ...out, setup: await hostAgent.setupState() };
});
router.put('/api/hosts/:id/update-policy', role('admin'), async (req) => {
  const h = await db.get(`SELECT * FROM hosts WHERE id = ? ${config.localUpdates ? '' : 'AND local = 0'}`, [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  const old = updates.updatePolicy(h);
  const body = await readJson(req);
  // Home Assistant's own updates install by hand: no schedule for the machine BmhDrives runs on.
  if (h.local && body.auto?.enabled) throw new HttpError(400, 'Home Assistant’s updates install manually from here, not on a schedule.');
  const next = updates.cleanPolicy(body, old);
  // Turning remote installs on, or a schedule on or wider, needs the password; turning things off never does.
  const wider = (next.allow && !old.allow) || (next.auto.enabled && (!old.auto.enabled || (next.auto.mode === 'all' && old.auto.mode !== 'all') || (next.auto.reboot === 'if-needed' && old.auto.reboot !== 'if-needed')));
  if (wider) await updatesStepUp(req, body.password);
  else if (req.user?.isKey) throw new HttpError(403, 'API keys can’t change update settings. Sign in as an administrator.');
  await db.run('UPDATE hosts SET update_policy = ? WHERE id = ?', [JSON.stringify(next), h.id]);
  const what = [old.allow !== next.allow && (next.allow ? 'allowed updates from BmhDrives' : 'turned off updates from BmhDrives'),
    JSON.stringify(old.auto) !== JSON.stringify(next.auto) && (next.auto.enabled ? `scheduled ${next.auto.mode === 'all' ? 'all' : 'security'} updates ${next.auto.frequency} at ${next.auto.time}${next.auto.reboot === 'if-needed' ? ', restarting if needed' : ''}` : 'turned off scheduled updates')].filter(Boolean);
  await audit({ req, action: 'host.update_policy', entity_type: 'host', entity_id: h.id, summary: `${h.name}: ${what.join('; ') || 'update settings saved'}`, changes: diff(old, next) });
  bus.emit('changed', { kinds: ['updates'], host: h.id });
  return { policy: updates.updatePolicy(await db.get('SELECT * FROM hosts WHERE id = ?', [h.id])) };
});
// Automatic Updates on many hosts at once: one schedule, set on each host that can take installs from here.
// Hosts that can't are listed with why; turning schedules on or wider asks for the password once.
router.put('/api/updates/automatic', role('admin'), async (req) => {
  const b = await readJson(req);
  const want = b.ids ? new Set((Array.isArray(b.ids) ? b.ids : []).map(String)) : null;
  const rows = (await db.all('SELECT * FROM hosts WHERE local = 0 ORDER BY name')).filter((h) => !want || want.has(h.id));
  const set = []; const skipped = []; let wider = false;
  for (const h of rows) {
    const why = updates.cannotUpdate(h, parseJson(h.updates, null), b.auto?.enabled ? b.auto.mode || 'security' : null);
    if (why && b.auto?.enabled) { skipped.push({ id: h.id, name: h.name, reason: why }); continue; }
    const old = updates.updatePolicy(h);
    if (!old.allow && b.auto?.enabled) { skipped.push({ id: h.id, name: h.name, reason: 'Install From BmhDrives is off for this host.' }); continue; }
    const next = updates.cleanPolicy({ auto: b.auto || {} }, old);
    if (next.auto.enabled && (!old.auto.enabled || (next.auto.mode === 'all' && old.auto.mode !== 'all') || (next.auto.reboot === 'if-needed' && old.auto.reboot !== 'if-needed'))) wider = true;
    set.push({ h, old, next });
  }
  if (!set.length) throw new HttpError(409, skipped.length ? `None of these hosts can take updates from BmhDrives: ${skipped[0].name}: ${skipped[0].reason}` : 'Choose the hosts to schedule.');
  if (wider) await updatesStepUp(req, b.password);
  else if (req.user?.isKey) throw new HttpError(403, 'API keys can’t change update settings. Sign in as an administrator.');
  for (const { h, next } of set) {
    const raw = parseJson(h.update_policy, {}) || {};
    await db.run('UPDATE hosts SET update_policy = ? WHERE id = ?', [JSON.stringify({ ...raw, ...next }), h.id]);
  }
  const a = set[0].next.auto;
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const when = a.frequency === 'daily' ? `every day at ${a.time}` : a.frequency === 'weekly' ? `every ${days[a.weekday]} at ${a.time}` : `monthly${a.monthday ? ` on the ${a.monthday}` : ''} at ${a.time}`;
  const names = set.map((x) => x.h.name);
  await audit({ req, action: 'host.update_policy', summary: a.enabled ? `Scheduled ${a.mode === 'all' ? 'all' : 'security'} updates ${when}${a.reboot === 'if-needed' ? ', restarting if needed' : ''} on ${names.length} host${names.length === 1 ? '' : 's'}: ${names.join(', ')}` : `Turned off automatic updates on ${names.length} host${names.length === 1 ? '' : 's'}: ${names.join(', ')}` });
  bus.emit('changed', { kinds: ['updates'] });
  return { set: names, skipped };
});
// Leave a host off the Updates page, or bring it back. Only what the page shows: nothing else changes.
router.put('/api/hosts/:id/updates-hidden', role('admin'), async (req) => {
  if (req.user?.isKey) throw new HttpError(403, 'API keys can’t change update settings. Sign in as an administrator.');
  const h = await db.get('SELECT * FROM hosts WHERE id = ?', [req.params.id]);
  if (!h) throw new HttpError(404, 'That host wasn’t found.');
  const hidden = Boolean((await readJson(req)).hidden);
  const raw = parseJson(h.update_policy, {}) || {};
  await db.run('UPDATE hosts SET update_policy = ? WHERE id = ?', [JSON.stringify({ ...raw, hidden }), h.id]);
  await audit({ req, action: 'host.update_policy', entity_type: 'host', entity_id: h.id, summary: `${h.name}: ${hidden ? 'left off' : 'shown on'} the Updates page` });
  bus.emit('changed', { kinds: ['updates'], host: h.id });
  return { hidden };
});
router.get('/api/update-runs/:id', role('operator'), async (req) => {
  const r = await db.get('SELECT ur.*, h.name AS host_name, h.system AS host_system, h.last_report AS host_report FROM update_runs ur JOIN hosts h ON h.id = ur.host_id WHERE ur.id = ?', [req.params.id]);
  if (!r) throw new HttpError(404, 'That update run wasn’t found.');
  // Back up after the run's restart: the host's agent has reported since the machine started again.
  const up = Number(parseJson(r.host_system, null)?.uptime_s);
  const host_back = Boolean(r.finished_at && r.host_report && Number.isFinite(up) && r.host_report - up * 1000 > r.finished_at);
  const { host_system, host_report, ...run } = r;
  return { run: { ...run, host_back, precheck: parseJson(r.precheck, null) } };
});
router.post('/api/update-runs/:id/cancel', role('admin'), async (req) => {
  if (req.user?.isKey) throw new HttpError(403, 'API keys can’t change update runs. Sign in as an administrator.');
  const r = await updates.cancelRun(req.params.id);
  await audit({ req, action: 'updates.cancel', entity_type: 'host', entity_id: r.host_id, summary: 'Cancelled an update before it started' });
  return { ok: true };
});

// ---- schedules ----------------------------------------------------------------------------------------
router.get('/api/schedules', auth, async () => ({ schedules: (await db.all('SELECT * FROM schedules ORDER BY name')).map(publicSchedule) }));
router.post('/api/schedules', role('operator'), async (req) => {
  const s = await saveSchedule(null, await readJson(req));
  await audit({ req, action: 'schedule.create', entity_type: 'schedule', entity_id: s.id, summary: `Added schedule “${s.name}”` });
  return { schedule: s };
});
router.put('/api/schedules/:id', role('operator'), async (req) => {
  const before = await db.get('SELECT * FROM schedules WHERE id = ?', [req.params.id]);
  if (!before) throw new HttpError(404, 'That schedule wasn’t found.');
  const b = await readJson(req);
  const s = Object.keys(b).length === 1 && 'enabled' in b ? await setEnabled(before.id, b.enabled) : await saveSchedule(before.id, b);
  await audit({ req, action: 'schedule.update', entity_type: 'schedule', entity_id: s.id, summary: `${'enabled' in b && Object.keys(b).length === 1 ? (b.enabled ? 'Turned on' : 'Turned off') : 'Updated'} schedule “${s.name}”` });
  return { schedule: s };
});
router.post('/api/schedules/:id/run', role('operator'), async (req) => {
  const s = await db.get('SELECT * FROM schedules WHERE id = ?', [req.params.id]);
  if (!s) throw new HttpError(404, 'That schedule wasn’t found.');
  const b = await readJson(req);
  // A schedule allowed to wake drives doesn't ask again on Run Now.
  // Drives on hosts that aren't reporting are skipped by the run, so they aren't part of the question either.
  const live = new Set((await db.all('SELECT id FROM hosts WHERE offline = 0 AND disabled = 0')).map((r) => r.id));
  await mustBeAwake((await targetDrives(publicSchedule(s).targets)).filter((d) => live.has(d.host_id)), b.wake === true || Boolean(s.wake_drives));
  const out = await runSchedule(s, req.user.username);
  await audit({ req, action: 'schedule.run', entity_type: 'schedule', entity_id: s.id, summary: `Ran schedule “${s.name}” now (${out.started} tests)` });
  return out;
});
router.post('/api/schedules/preview', auth, async (req) => {
  const b = await readJson(req);
  return { drives: (await targetDrives(b.targets || { all: true })).map((d) => ({ id: d.id, name: d.name, host_name: d.host_name })) };
});
router.delete('/api/schedules/:id', role('operator'), async (req) => {
  const s = await db.get('SELECT * FROM schedules WHERE id = ?', [req.params.id]);
  if (!s) throw new HttpError(404, 'That schedule wasn’t found.');
  await db.run('DELETE FROM schedules WHERE id = ?', [s.id]);
  await audit({ req, action: 'schedule.delete', entity_type: 'schedule', entity_id: s.id, summary: `Deleted schedule “${s.name}”` });
  bus.emit('changed', { kinds: ['schedules'] });
});

// ---- alerts -------------------------------------------------------------------------------------------
router.get('/api/events', auth, async (req) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.get('limit')) || 100));
  const before = Number(req.query.get('before')) || Date.now() + 1;
  const where = ['ts < ?']; const p = [before];
  if (req.query.get('drive')) { where.push('drive_id = ?'); p.push(req.query.get('drive')); }
  if (req.query.get('host')) { where.push('host_id = ?'); p.push(req.query.get('host')); }
  const ef = eventFilter(req);
  if (ef.sql) { where.push(ef.sql); p.push(...ef.p); }
  return { events: (await db.all(`SELECT * FROM events WHERE ${where.join(' AND ')} ORDER BY ts DESC LIMIT ?`, [...p, limit])).map((e) => ({ ...e, sent: parseJson(e.sent, {}) })) };
});
router.get('/api/channels', role('admin'), async () => ({ channels: (await db.all('SELECT * FROM channels ORDER BY created_at')).map(publicChannel) }));
router.post('/api/channels', role('admin'), async (req) => {
  const c = cleanChannel(await readJson(req));
  const id = newId('n_');
  await db.run('INSERT INTO channels(id, name, kind, enabled, config, events, created_at) VALUES(?,?,?,?,?,?,?)', [id, c.name, c.kind, c.enabled, JSON.stringify(c.config), JSON.stringify(c.events), Date.now()]);
  await audit({ req, action: 'channel.create', entity_type: 'channel', entity_id: id, summary: `Added alert channel “${c.name}” (${c.kind})` });
  return { channel: publicChannel(await db.get('SELECT * FROM channels WHERE id = ?', [id])) };
});
router.put('/api/channels/:id', role('admin'), async (req) => {
  const before = await db.get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!before) throw new HttpError(404, 'That channel wasn’t found.');
  const c = cleanChannel(await readJson(req), before);
  await db.run('UPDATE channels SET name = ?, enabled = ?, config = ?, events = ? WHERE id = ?', [c.name, c.enabled, JSON.stringify(c.config), JSON.stringify(c.events), before.id]);
  await audit({ req, action: 'channel.update', entity_type: 'channel', entity_id: before.id, summary: `Updated alert channel “${c.name}”` });
  return { channel: publicChannel(await db.get('SELECT * FROM channels WHERE id = ?', [before.id])) };
});
// Telegram: the chats that messaged this bot lately, so nobody has to dig the chat id out of a URL.
router.post('/api/channels/telegram-chats', role('admin'), async (req) => {
  const b = await readJson(req);
  let token = String(b.bot_token || '').trim();
  if (b.channel && (!token || token.startsWith('•'))) {
    const c = await db.get("SELECT config FROM channels WHERE id = ? AND kind = 'telegram'", [String(b.channel)]);
    token = parseJson(c?.config, {})?.bot_token || '';
  }
  if (!/^\d+:[\w-]{20,}$/.test(token)) throw new HttpError(400, 'Paste the bot token from @BotFather first.');
  if (overLimit(`tg|${req.user.id}`, 20, 600000)) throw new HttpError(429, 'Too many tries. Wait a few minutes.');
  let d;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token}/getUpdates?limit=50&allowed_updates=%5B%22message%22,%22channel_post%22,%22my_chat_member%22%5D`, { signal: AbortSignal.timeout(15000) });
    d = await r.json();
  } catch { throw new HttpError(502, 'Telegram couldn’t be reached. Try again.'); }
  if (!d?.ok) throw new HttpError(400, d?.error_code === 401 ? 'Telegram doesn’t know this bot token. Copy it again from @BotFather.' : 'Telegram refused: turn off the bot’s webhook, or try again.');
  const chats = new Map();
  for (const u of d.result || []) {
    const c = u.message?.chat || u.channel_post?.chat || u.my_chat_member?.chat;
    if (c?.id != null) chats.set(String(c.id), { id: String(c.id), name: String(c.title || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || c.id).slice(0, 80), type: c.type });
  }
  return { chats: [...chats.values()].slice(0, 20) };
});
router.post('/api/channels/:id/test', role('admin'), async (req) => {
  const c = await db.get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c) throw new HttpError(404, 'That channel wasn’t found.');
  try { await sendTest(c); } catch (e) {
    await db.run('UPDATE channels SET last_error = ? WHERE id = ?', [String(e.message).slice(0, 500), c.id]);
    throw new HttpError(502, `The test message didn’t go through: ${e.message}`);
  }
});
router.delete('/api/channels/:id', role('admin'), async (req) => {
  const c = await db.get('SELECT * FROM channels WHERE id = ?', [req.params.id]);
  if (!c) throw new HttpError(404, 'That channel wasn’t found.');
  await db.run('DELETE FROM channels WHERE id = ?', [c.id]);
  await audit({ req, action: 'channel.delete', entity_type: 'channel', entity_id: c.id, summary: `Deleted alert channel “${c.name}”` });
});

// ---- settings -----------------------------------------------------------------------------------------
// ---- backup and restore (admin) ----------------------------------------------------------------
const sendBackup = (res, name, file) => {
  res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': file.length, 'Cache-Control': 'no-store' });
  res.end(file);
};
router.get('/api/backups', role('admin'), async () => ({ backups: listBackups(), keep: (await prefs()).backupKeep, folder: backupDir(), addon: config.isAddon, password_set: Boolean(await settings.get('backup_password', '')) }));
// The password for backups kept on this server (daily, and Save Backup Now). With one, they hold everything,
// encrypted; without, they leave out the HTTPS key and saved tokens.
router.put('/api/settings/backup-password', role('admin'), async (req) => {
  const b = await readJson(req);
  const pw = String(b.password || '');
  if (pw && pw.length < 8) throw new HttpError(400, 'Use a password of at least 8 characters, or leave it empty.');
  // Whoever sets this password can read every saved backup with their secrets in it.
  await stepUp(req, b.confirm_password, 'backup');
  await settings.set('backup_password', pw);
  await audit({ req, action: 'backup.password', summary: pw ? 'Set the password for saved backups' : 'Removed the password for saved backups' });
  return { password_set: Boolean(pw) };
});
// Download a new backup now (optionally with a password). Not kept on the server.
router.post('/api/backups/download', role('admin'), async (req, res) => {
  const b = await readJson(req);
  const password = String(b.password || '');
  if (password && password.length < 8) throw new HttpError(400, 'Use a password of at least 8 characters, or leave it empty.');
  // A backup holds every account, and with a password every secret too: a stolen session can't take it alone.
  await stepUp(req, b.confirm_password, 'backup');
  const out = await manualBackup(password);
  await audit({ req, action: 'backup.download', summary: `Downloaded a backup${password ? ' with a password' : ''}` });
  sendBackup(res, out.name, out.file);
});
// Save a backup on the server now.
router.post('/api/backups', role('admin'), async (req) => {
  const name = saveBackup(await makeBackup({ reason: 'manual', password: (await settings.get('backup_password', '')) || '' }));
  await audit({ req, action: 'backup.create', summary: `Saved backup ${name}` });
  return { name };
});
router.get('/api/backups/:name', role('admin'), async (req, res) => {
  const full = backupPath(req.params.name);
  await audit({ req, action: 'backup.download', summary: `Downloaded ${req.params.name}` });
  sendBackup(res, req.params.name, fs.readFileSync(full));
});
router.delete('/api/backups/:name', role('admin'), async (req) => {
  fs.rmSync(backupPath(req.params.name));
  await audit({ req, action: 'backup.delete', summary: `Deleted backup ${req.params.name}` });
  return { ok: true };
});
const afterRestore = async (req, out, from) => {
  // The restored database has its own users and sessions; this audit entry goes into it.
  await audit({ req, user: null, username: req.user?.username, action: 'backup.restore', summary: `Restored ${from} (made ${new Date(out.head.created_at).toISOString()}, BmhDrives ${out.head.app_version})` });
  bus.emit('changed', { kinds: ['drives', 'tests', 'events', 'schedules'] });
  // Backups from before 0.5.x have no `secrets` flag: they held everything.
  return { restored: true, created_at: out.head.created_at, app_version: out.head.app_version, counts: out.head.counts, key_restored: out.keyRestored, secrets: out.head.secrets !== false };
};
router.post('/api/backups/:name/restore', role('admin'), async (req) => {
  const b = await readJson(req);
  await stepUp(req, b.confirm_password, 'restore');
  const out = await restoreBackup(fs.readFileSync(backupPath(req.params.name)), b.password, req.user);
  return afterRestore(req, out, req.params.name);
});
// Restore from an uploaded file: the raw bytes, with the password (if any) in a header.
router.post('/api/restore', role('admin'), async (req) => {
  let confirm = '';
  try { confirm = req.headers['x-confirm-password'] ? decodeURIComponent(String(req.headers['x-confirm-password'])) : ''; } catch { throw new HttpError(400, 'That password couldn’t be read.'); }
  await stepUp(req, confirm, 'restore');
  const buf = await readUpload(req, 1024 ** 3);
  if (!buf.length) throw new HttpError(400, 'Choose a backup file.');
  const out = await restoreBackup(buf, req.headers['x-backup-password'] ? decodeURIComponent(String(req.headers['x-backup-password'])) : '', req.user);
  return afterRestore(req, out, 'an uploaded file');
});

router.get('/api/settings', role('admin'), async () => {
  const ha = await settings.get('ha', {});
  const p = await prefs();
  return { prefs: p, defaults: DEFAULT_PREFS, next_check: updates.nextCheckAt(p.updatesCheckTimes), next_summary: summary.nextWeekly(p), quiet_until: await updates.quietNow(), version: config.version, addon: config.isAddon, ha: { url: ha.url || config.ha.url || '', token_set: Boolean(ha.token || config.ha.token) } };
});
const PREF_RULES = {
  tempUnit: (v) => (['C', 'F'].includes(v) ? v : null), tempLimitHdd: [30, 80], tempLimitSsd: [30, 100], maxAgeYears: [0, 20], nvmeWearPct: [50, 100],
  intervalMin: [1, 1440], standby: (v) => Boolean(v), scanHours: [1, 168], wakeHours: [0, 168], agentsHttpsOnly: (v) => Boolean(v), webHttpsOnly: (v) => Boolean(v), readingsDays: [0, 3650], tempsDays: [0, 3650], auditDays: [0, 3650], offlineAfterMin: [0, 10080], warrantyWarnDays: [0, 365], backupKeep: [0, 90],
  osvLookups: (v) => Boolean(v), kevLookups: (v) => Boolean(v), updatesCheckHours: [1, 168], updatesCheckTimes: (v) => (Array.isArray(v) && v.length <= 8 && v.every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t)) ? [...new Set(v)].sort() : null),
  updatesHold: (v) => (['off', 'exploited', 'critical', 'high'].includes(v) ? v : null), updatesHoldAll: (v) => Boolean(v), updatesStaleDays: [1, 30], securityWarnDays: [0, 90], releaseCheck: (v) => Boolean(v),
  quietTimes: (v) => updates.cleanQuiet(v), updatesSnapshot: (v) => Boolean(v), weeklySummary: (v) => Boolean(v), weeklyDay: [0, 6],
  weeklyTime: (v) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : null),
  powerPrice: [0, 100], powerCurrency: (v) => (/^[A-Z]{3}$/.test(String(v)) ? String(v) : null), wattsHdd: [0, 50], wattsHddAsleep: [0, 20], wattsSsd: [0, 30], wattsNvme: [0, 50], sleepAlertDays: [0, 30],
};
router.put('/api/settings/prefs', role('admin'), async (req) => {
  const b = await readJson(req);
  const cur = await prefs();
  const next = { ...cur };
  for (const [k, rule] of Object.entries(PREF_RULES)) {
    if (!(k in b)) continue;
    if (typeof rule === 'function') { const v = rule(b[k]); if (v === null) throw new HttpError(400, `Check ${k}.`); next[k] = v; continue; }
    const n = Number(b[k]);
    if (!Number.isFinite(n) || n < rule[0] || n > rule[1]) throw new HttpError(400, `Enter ${rule[0]} to ${rule[1]}.`);
    next[k] = n;
  }
  // Only what differs from the defaults is kept, so a setting left alone follows a new default.
  await settings.set('prefs', Object.fromEntries(Object.entries(next).filter(([k, v]) => DEFAULT_PREFS[k] !== v)));
  await audit({ req, action: 'settings.update', summary: 'Updated settings', changes: diff(cur, next) });
  // Hosts learn reading settings with their next report: ask for one now (no fresh drive listing, which can wake drives).
  if (['standby', 'scanHours', 'wakeHours', 'intervalMin'].some((k) => next[k] !== cur[k])) {
    for (const h of await db.all('SELECT id FROM hosts WHERE disabled = 0')) await requestReport(h.id, { fresh: false }).catch(() => {});
  }
  return { prefs: next };
});
router.put('/api/settings/ha', role('admin'), async (req) => {
  if (config.isAddon) throw new HttpError(400, 'BmhDrives runs inside Home Assistant and is already connected.');
  const b = await readJson(req);
  const cur = await settings.get('ha', {});
  const url = String(b.url || '').trim().replace(/\/$/, '');
  if (url && !/^https?:\/\/[^\s]+$/.test(url)) throw new HttpError(400, 'Enter Home Assistant’s address, such as http://homeassistant.local:8123.');
  // The saved token goes only to the address it was saved for: a new address needs it typed again.
  if (url !== (cur.url || '') && cur.token && !b.token && !b.clear_token) throw new HttpError(400, 'Enter the access token again: BmhDrives sends the saved one only to the address it was saved with.');
  await settings.set('ha', { url, token: b.token ? String(b.token).trim() : b.clear_token ? '' : cur.token || '' });
  await audit({ req, action: 'settings.ha', summary: 'Updated the Home Assistant connection' });
});

router.get('/api/keys', role('admin'), async () => ({ keys: await db.all('SELECT id, name, prefix, scope, created_at, last_used_at, revoked FROM api_keys ORDER BY created_at DESC') }));
router.post('/api/keys', role('admin'), async (req) => {
  const b = await readJson(req);
  await stepUp(req, b.confirm_password, 'keys');
  const k = await createApiKey(b, req);
  await audit({ req, action: 'apikey.create', entity_type: 'api_key', entity_id: k.id, summary: `Created ${k.scope} API key “${k.name}” (${k.prefix}…)` });
  return { key: k.key, id: k.id };
});
router.delete('/api/keys/:kid', role('admin'), async (req) => {
  const k = await db.get('SELECT * FROM api_keys WHERE id = ?', [req.params.kid]);
  if (!k) throw new HttpError(404, 'That API key wasn’t found.');
  await db.run('UPDATE api_keys SET revoked = 1 WHERE id = ?', [k.id]);
  await audit({ req, action: 'apikey.revoke', entity_type: 'api_key', entity_id: k.id, summary: `Revoked API key “${k.name}” (${k.prefix}…)` });
});

router.get('/api/audit', role('admin'), async (req) => {
  const limit = Math.min(500, Math.max(1, Number(req.query.get('limit')) || 100));
  const before = Number(req.query.get('before')) || Date.now() + 1;
  const q = req.query.get('q');
  const rows = await db.all(`SELECT * FROM audit WHERE ts < ? ${q ? 'AND (summary LIKE ? OR username LIKE ?)' : ''} ORDER BY ts DESC LIMIT ?`, [before, ...(q ? [`%${q}%`, `%${q}%`] : []), limit]);
  return { items: rows.map((r) => ({ ...r, changes: parseJson(r.changes, null) })) };
});

// ---- Home Assistant integration -------------------------------------------------------------------------
router.get('/api/integration/state', role('viewer'), async (req) => integrationState({ since: Number(req.query.get('since')) || null }));
router.post('/api/integration/test', role('operator'), async (req) => {
  const b = await readJson(req);
  const d = await mustDrive(String(b.drive_id || ''));
  await checkTestable(d, b.kind || 'short');
  await mustBeAwake([d], b.wake);
  const t = await requestTest(d, b.kind || 'short', { by: req.user.username });
  await audit({ req, action: 'test.start', entity_type: 'drive', entity_id: d.id, summary: `Started a ${t.kind} self-test on ${d.name} from Home Assistant` });
  return { test: t };
});
router.post('/api/integration/abort', role('operator'), async (req) => {
  const b = await readJson(req);
  const d = await mustDrive(String(b.drive_id || ''));
  await abortTest(d, req.user.username);
});
router.post('/api/integration/schedule', role('operator'), async (req) => {
  const b = await readJson(req);
  const s = await setEnabled(String(b.id || ''), Boolean(b.enabled));
  await audit({ req, action: 'schedule.update', entity_type: 'schedule', entity_id: s.id, summary: `${s.enabled ? 'Turned on' : 'Turned off'} schedule “${s.name}” from Home Assistant` });
  return { schedule: s };
});
router.post('/api/integration/refresh', role('operator'), async () => {
  for (const h of await db.all('SELECT id FROM hosts WHERE disabled = 0')) await requestReport(h.id).catch(() => {});
});

// ---- live updates for open pages ---------------------------------------------------------------------------
const streams = new Set();
const perUser = new Map(); // user id -> open streams
router.get('/api/live', auth, async (req, res) => {
  const who = String(req.user?.id || '?');
  if (streams.size >= 100) throw new HttpError(503, 'Too many pages are open. Close some and reload.');
  // One account (or API key) can't take every slot: 10 open pages each.
  if ((perUser.get(who) || 0) >= 10) throw new HttpError(429, 'You have too many BmhDrives pages open. Close some and reload.');
  perUser.set(who, (perUser.get(who) || 0) + 1);
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
  res.write('retry: 5000\n\n');
  streams.add(res);
  let beats = 0;
  const ping = setInterval(async () => {
    res.write(': ping\n\n');
    if (++beats % 24 === 0) { try { await authenticate(req); } catch { res.end(); } }
  }, 25000);
  req.on('close', () => {
    clearInterval(ping); streams.delete(res);
    const n = (perUser.get(who) || 1) - 1;
    if (n > 0) perUser.set(who, n); else perUser.delete(who);
  });
});
let pending = null;
bus.on('changed', (m) => {
  if (!streams.size) return;
  if (pending) { for (const k of m.kinds || []) pending.add(k); return; }
  pending = new Set(m.kinds || []);
  setTimeout(() => {
    const msg = `data: ${JSON.stringify({ kinds: [...pending] })}\n\n`;
    pending = null;
    for (const r of streams) r.write(msg);
  }, 800);
});

export { localHost, warrantyEnd, publicDrive };

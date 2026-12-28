// BmhDrives server entry point.
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { config } from './config.js';
import { openDb, db } from './db.js';
import { json, serveStatic, sendFile } from './http.js';
import { bootstrapAdmin, pruneSessions, resetTwoFactorAtStart } from './auth.js';
import { logger } from './log.js';
import { loadTls, tlsState } from './tls.js';
import { prefs } from './db.js';
import { isSecure, httpsAddressFor } from './auth.js';

const log = logger('main');
process.on('unhandledRejection', (e) => log.error(`unhandled: ${e?.stack || e}`));
process.on('uncaughtException', (e) => { log.error(`uncaught: ${e?.stack || e}`); process.exit(1); });

await openDb();
// Which version ran last. A change is an update (or a first start): Settings shows What's New once to each
// person, drives are graded again with the new rules, and the version check runs soon. An install from
// before this was kept counts as updated if it has users.
const { settings } = await import('./db.js');
const lastVersion = await settings.get('app_version', null);
const updated = lastVersion !== config.version && (lastVersion || (await db.get('SELECT COUNT(*) AS n FROM users')).n > 0);
if (lastVersion !== config.version) {
  await settings.set('app_version', config.version);
  if (updated) { await settings.set('updated', { from: lastVersion, to: config.version, at: Date.now() }); log.info(`updated from ${lastVersion || 'an earlier version'} to ${config.version}`); }
}
await bootstrapAdmin();
await resetTwoFactorAtStart();
const { router } = await import('./api.js');
const hosts = await import('./hosts.js');
const { scheduleTick } = await import('./schedules.js');
const { startDispatch } = await import('./notify.js');
const { warrantyCheck, prune, regradeAll } = await import('./drives.js');
const { announceToHomeAssistant } = await import('./integration.js');

const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), geolocation=(), microphone=()' };

async function onRequest(req, res) {
  const url = new URL(req.url, 'http://x');
  req.query = url.searchParams;
  const p = url.pathname;
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
  // Browsers on plain HTTP from another machine move to HTTPS. Agents and health checks keep their own rules.
  if (p !== '/health' && !p.startsWith('/agent/') && !p.startsWith('/api/agent/')) {
    const secure = await httpsAddressFor(req);
    if (secure && p.startsWith('/api/')) req.httpsAddress = secure; // the API refuses sign-in and sessions
    else if (secure && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(308, { Location: secure + (req.url.startsWith('/') ? req.url : '/'), 'Cache-Control': 'no-store' });
      return res.end();
    }
  }
  if (p.startsWith('/api/')) {
    if (await router.handle(req, res, p)) return;
    return json(res, 404, { error: 'That address doesn’t exist.' });
  }
  if (p === '/health') {
    try { await db.get('SELECT 1 AS ok'); } catch { return json(res, 503, { ok: false }); }
    return json(res, 200, { ok: true, version: config.version });
  }
  // The agent and its install scripts, so a host can be set up with one line from Hosts.
  const agentFile = /^\/agent\/([a-z.0-9-]+)$/.exec(p)?.[1];
  if (agentFile) {
    if (!Object.hasOwn(AGENT_FILES, agentFile)) return json(res, 404, { error: 'That file doesn’t exist.' });
    if (!isSecure(req) && (await prefs()).agentsHttpsOnly) return json(res, 403, { error: 'BmhDrives only hands out the agent over HTTPS. Copy the command again from Add Host in BmhDrives.' });
    return sendFile(req, res, path.join(config.agentDir, agentFile), AGENT_FILES[agentFile], 'no-cache');
  }
  serveStatic(req, res, config.webDir, p === '/' ? '/index.html' : p);
}
const AGENT_FILES = { 'agent.js': 'text/javascript; charset=utf-8', 'collector.js': 'text/javascript; charset=utf-8', 'package.json': 'application/json', 'install.sh': 'text/x-shellscript; charset=utf-8', 'install-macos.sh': 'text/x-shellscript; charset=utf-8', 'install.ps1': 'text/plain; charset=utf-8' };

const handle = (req, res) => {
  onRequest(req, res).catch((e) => { log.error(e.stack || e.message); if (!res.headersSent) json(res, 500, { error: 'Something went wrong on the server. Try again, or check the BmhDrives log.' }); });
};
const servers = [];
const server = http.createServer(handle);
servers.push(server);
server.listen(config.httpPort, () => log.info(`BmhDrives ${config.version} listening on :${config.httpPort} (HTTP)`));
if (config.httpsPort) {
  try {
    const t = loadTls(config.dataDir);
    Object.assign(tlsState, { enabled: true, port: config.httpsPort, pin: t.pin, fingerprint: t.fingerprint, own: t.own, valid_to: t.valid_to, subject: t.subject, cert: t.cert });
    // No Strict-Transport-Security: a browser applies it to every port of the host name, so it would
    // force HTTPS onto port 8097 and onto other plain-HTTP apps on the same machine.
    const secure = https.createServer({ cert: t.cert, key: t.key, minVersion: 'TLSv1.2' }, handle);
    servers.push(secure);
    // After a restore brings back this server's old key, serve it without a restart.
    tlsState.reload = () => {
      const n = loadTls(config.dataDir);
      if (n.pin === tlsState.pin) return false;
      secure.setSecureContext({ cert: n.cert, key: n.key, minVersion: 'TLSv1.2' });
      Object.assign(tlsState, { pin: n.pin, fingerprint: n.fingerprint, valid_to: n.valid_to, subject: n.subject, cert: n.cert });
      log.info(`HTTPS key replaced from a backup, key pin ${n.pin}`);
      return true;
    };
    secure.on('error', (e) => log.error(`HTTPS on :${config.httpsPort} is off: ${e.message}`));
    // A client that drops the connection during the handshake (a Windows installer, a wrong pin): say why.
    // A reset is an agent closing its certificate check (agents before 0.4.1 do this): not a failure.
    // A browser that hasn't accepted BmhDrives' own certificate refuses it on every page load, so each
    // address and reason is logged once an hour; the repeats go to the debug log.
    const seenTls = new Map();
    secure.on('tlsClientError', (e, sock) => {
      const who = sock?.remoteAddress?.replace(/^::ffff:/, '') || 'a client';
      const why = e.code || e.message;
      const key = `${who}|${why}`;
      const now = Date.now();
      const repeat = now - (seenTls.get(key) || 0) < 3600000;
      if (!repeat) { seenTls.set(key, now); if (seenTls.size > 1000) seenTls.clear(); }
      const untrusted = /CERTIFICATE_UNKNOWN|BAD_CERTIFICATE|UNKNOWN_CA/.test(why);
      const hint = untrusted && !t.own ? ' (that device doesn’t trust BmhDrives’ own certificate yet; a browser does this until you accept the certificate)' : '';
      log[e.code === 'ECONNRESET' || repeat ? 'debug' : 'warn'](`HTTPS handshake with ${who} failed: ${why}${hint}${repeat ? '' : '. Repeats in the next hour are logged at debug level.'}`);
    });
    secure.listen(config.httpsPort, () => log.info(`HTTPS on :${config.httpsPort} with ${t.own ? 'your certificate' : 'BmhDrives’ own certificate'}, key pin ${t.pin}, SHA-256 fingerprint ${t.fingerprint}`));
  } catch (e) { log.error(`HTTPS is off: ${e.message}`); }
}
for (const s of servers) {
  s.requestTimeout = 300000; // agent reports can be large on hosts with many drives
  s.headersTimeout = 60000;
}

startDispatch();
await hosts.localHost();
hosts.startLocal();
announceToHomeAssistant();

const every = (ms, fn, first = ms) => { setTimeout(() => { fn(); setInterval(fn, ms); }, first); };
every(Number(process.env.SCHEDULE_TICK_MS) || 60000, () => scheduleTick().catch((e) => log.warn(`schedules: ${e.message}`)), 20000);
every(60000, () => hosts.offlineCheck().catch((e) => log.warn(`offline check: ${e.message}`)), 120000);
const burnin = await import('./burnin.js');
burnin.resumeLocal().catch((e) => log.warn(`burn-in after restart: ${e.message}`));
every(Number(process.env.BURNIN_TICK_MS) || 30000, () => burnin.tick().catch((e) => log.warn(`burn-ins: ${e.message}`)), 15000);
const { updatesTick, resumeLocalRuns } = await import('./updates.js');
resumeLocalRuns().catch((e) => log.warn(`update run after restart: ${e.message}`));
// HOST_UPDATES=auto (new Docker deployments): set up updates on this machine once, after start-up.
setTimeout(() => import('./host-agent.js').then((m) => m.autoSetUp()).catch((e) => log.warn(`host updates: ${e.message}`)), 20000).unref();
every(Number(process.env.UPDATES_TICK_MS) || 60000, () => updatesTick().catch((e) => log.warn(`updates: ${e.message}`)), 30000);
const { weeklyTick } = await import('./summary.js');
every(60000, () => weeklyTick().catch((e) => log.warn(`weekly summary: ${e.message}`)), 45000);
const { checkRelease } = await import('./release.js');
every(12 * 3600000, () => checkRelease().catch((e) => log.warn(`release check: ${e.message}`)), lastVersion !== config.version ? 15000 : 2 * 60000);
regradeAll().catch((e) => log.warn(`grading again: ${e.message}`));
every(6 * 3600000, () => warrantyCheck().catch((e) => log.warn(`warranty check: ${e.message}`)), 5 * 60000);
const { sleepCheck } = await import('./power.js');
every(12 * 3600000, () => sleepCheck().catch((e) => log.warn(`spin-down check: ${e.message}`)), 10 * 60000);
const { dailyBackup } = await import('./backup.js');
const { emit } = await import('./events.js');
every(5 * 60000, () => dailyBackup().catch((e) => {
  log.warn(`daily backup: ${e.message}`);
  emit('backup_failed', { level: 'warning', title: 'Daily backup failed', message: `${e.message}\nCheck free space in the BmhDrives data folder.` }).catch(() => {});
}), 15 * 60000);
every(6 * 3600000, () => { prune().catch((e) => log.warn(`housekeeping: ${e.message}`)); pruneSessions().catch(() => {}); }, 10 * 60000);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    log.info('shutting down');
    for (const s of servers) s.close();
    await db.close().catch(() => {});
    process.exit(0);
  });
}

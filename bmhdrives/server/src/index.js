// BmhDrives server entry point.
import http from 'node:http';
import path from 'node:path';
import { config } from './config.js';
import { openDb, db } from './db.js';
import { json, serveStatic, sendFile } from './http.js';
import { bootstrapAdmin, pruneSessions } from './auth.js';
import { logger } from './log.js';

const log = logger('main');
process.on('unhandledRejection', (e) => log.error(`unhandled: ${e?.stack || e}`));
process.on('uncaughtException', (e) => { log.error(`uncaught: ${e?.stack || e}`); process.exit(1); });

await openDb();
await bootstrapAdmin();
const { router } = await import('./api.js');
const hosts = await import('./hosts.js');
const { scheduleTick } = await import('./schedules.js');
const { startDispatch } = await import('./notify.js');
const { warrantyCheck, prune } = await import('./drives.js');
const { announceToHomeAssistant } = await import('./integration.js');

const SECURITY_HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), geolocation=(), microphone=()' };

async function onRequest(req, res) {
  const url = new URL(req.url, 'http://x');
  req.query = url.searchParams;
  const p = url.pathname;
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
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
    return sendFile(req, res, path.join(config.agentDir, agentFile), AGENT_FILES[agentFile], 'no-cache');
  }
  serveStatic(req, res, config.webDir, p === '/' ? '/index.html' : p);
}
const AGENT_FILES = { 'agent.js': 'text/javascript; charset=utf-8', 'collector.js': 'text/javascript; charset=utf-8', 'package.json': 'application/json', 'install.sh': 'text/x-shellscript; charset=utf-8', 'install-macos.sh': 'text/x-shellscript; charset=utf-8', 'install.ps1': 'text/plain; charset=utf-8' };

const server = http.createServer((req, res) => {
  onRequest(req, res).catch((e) => { log.error(e.stack || e.message); if (!res.headersSent) json(res, 500, { error: 'Something went wrong on the server. Try again, or check the BmhDrives log.' }); });
});
server.requestTimeout = 300000; // agent reports can be large on hosts with many drives
server.headersTimeout = 60000;
server.listen(config.httpPort, () => log.info(`BmhDrives ${config.version} listening on :${config.httpPort}`));

startDispatch();
await hosts.localHost();
hosts.startLocal();
announceToHomeAssistant();

const every = (ms, fn, first = ms) => { setTimeout(() => { fn(); setInterval(fn, ms); }, first); };
every(60000, () => scheduleTick().catch((e) => log.warn(`schedules: ${e.message}`)), 20000);
every(60000, () => hosts.offlineCheck().catch((e) => log.warn(`offline check: ${e.message}`)), 120000);
every(6 * 3600000, () => warrantyCheck().catch((e) => log.warn(`warranty check: ${e.message}`)), 5 * 60000);
every(6 * 3600000, () => { prune().catch((e) => log.warn(`housekeeping: ${e.message}`)); pruneSessions().catch(() => {}); }, 10 * 60000);

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, async () => {
    log.info('shutting down');
    server.close();
    await db.close().catch(() => {});
    process.exit(0);
  });
}

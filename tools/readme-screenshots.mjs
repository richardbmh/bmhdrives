#!/usr/bin/env node
// Retakes every screenshot in the README from the demo, in one go.
//   node tools/readme-screenshots.mjs            (ONLY=host,settings for just those)
// It starts tools/demo.mjs (made-up hosts and drives, its own ports and a temporary folder), takes
// each picture with tools/screenshots.mjs into docs/, then stops the demo, which deletes its data.
// Needs Google Chrome (the usual macOS place, or set CHROME to its path) and a built web app
// (cd bmhdrives/web && npm ci && npx vite build).
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const docs = path.join(root, 'docs');
const HOST = 'bmhdrives.home.lan';
const PORT = 8197;
const base = `http://${HOST}:${PORT}`;

if (!fs.existsSync(path.join(root, 'bmhdrives/web/dist/index.html'))) {
  console.error('Build the web app first: cd bmhdrives/web && npm ci && npx vite build');
  process.exit(1);
}

// 1. Start the demo and wait for its session token. extraEnv: DEMO_LATEST for the new-version notice.
let demo = null;
const stop = () => { if (demo && demo.exitCode === null) demo.kill('SIGTERM'); };
process.on('exit', stop);
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(1));
const startDemo = (extraEnv = {}) => new Promise((resolve, reject) => {
  demo = spawn(process.execPath, [path.join(root, 'tools/demo.mjs')], { stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, ...extraEnv } });
  let out = '';
  const t = setTimeout(() => reject(new Error('The demo didn’t start within 90 seconds')), 90000);
  demo.stdout.on('data', (b) => {
    out += b;
    const m = out.match(/SESSION (\S+)/);
    if (m) { clearTimeout(t); resolve(m[1]); }
  });
  demo.on('exit', (code) => reject(new Error(`The demo stopped (exit ${code})`)));
});
const stopDemo = () => new Promise((r) => { if (!demo || demo.exitCode !== null) return r(); demo.removeAllListeners('exit'); demo.on('exit', r); demo.kill('SIGTERM'); });
let token = await startDemo();

// 2. Find the demo's drives and hosts by name, since their ids change on every run.
const get = async (p) => (await fetch(`http://127.0.0.1:${PORT}${p}`, { headers: { Authorization: `Bearer ${token}` } })).json();
const { drives } = await get('/api/drives');
const { hosts } = await get('/api/hosts');
const drive = (name) => drives.find((d) => d.name === name)?.id || (() => { throw new Error(`No demo drive named ${name}`); })();
const host = (name) => hosts.find((h) => h.name === name)?.id || (() => { throw new Error(`No demo host named ${name}`); })();

// 3. Each picture: its file in docs/, the route (with |Button to press first, and @width), the theme
// the height to keep (0 keeps the whole page), and any settings for tools/screenshots.mjs.
const shots = [
  ['drives', '/', 'petrol', 0],
  ['test-results', '/', 'petrol', 1000, { NOTICES: '1' }],
  ['drive', `/d/${drive('Old Archive')}`, 'petrol', 1420],
  ['attributes', `/d/${drive('Old Archive')}/attributes`, 'petrol', 1260],
  ['trends', `/d/${drive('Backup Disk')}`, 'petrol', 700],
  ['hosts', '/hosts', 'petrol', 1000],
  ['host', `/h/${host('garage-nas')}`, 'petrol', 1560],
  ['host-settings', `/h/${host('media-server')}/settings`, 'petrol', 1300],
  ['add-host', '/hosts/add', 'petrol', 1100],
  ['add-host-vm', '/hosts/add?system=vm', 'petrol', 1100],
  ['updates', '/updates', 'petrol', 1000],
  ['update-all', '/updates|Install On 3 Hosts…', 'petrol', 1000],
  ['updates-host', `/h/${host('pve-01')}/updates`, 'petrol', 0],
  ['remote-updates', `/h/${host('docs-vm')}/updates`, 'petrol', 0],
  ['update-now', `/h/${host('vps-edge')}/updates|Install Updates…`, 'petrol', 1000],
  ['update-run', `/h/${host('web-ct')}/updates|Automatic`, 'petrol', 1000],
  ['telegram', '/alerts/telegram-updates', 'petrol', 1000],
  ['schedules', '/schedules', 'petrol', 520],
  ['add-schedule', '/schedules|Add Schedule', 'petrol', 880],
  ['notifications', '/alerts', 'petrol', 1260],
  ['users', '/users', 'petrol', 1000],
  ['activity', '/activity', 'petrol', 1000],
  ['about', '/about', 'petrol', 0],
  ['settings', '/settings/general', 'petrol', 0],
  ['connections', '/settings/connections', 'petrol', 0],
  ['backups', '/settings/backups', 'petrol', 0],
  ['account', '/account', 'petrol', 0],
  ['two-factor', '/account|Turn On…|=demo-password-1|Continue', 'petrol', 1000],
  ['themes', '/settings', 'petrol', 1000],
  ['updates-plum', '/updates', 'plum', 1000],
  ['updates-daylight', '/updates', 'daylight', 1000],
  ['updates-drawer', '/updates|Quick look at pve-01', 'petrol', 1000],
  ['phone', '/@390', 'petrol', 1700],
  ['updates-phone', '/updates@390', 'petrol', 1700],
  // Taken from a second demo that hears of a newer release.
  ['new-version', '/', 'petrol', 260, {}, { DEMO_LATEST: '1.1.0' }],
];

// tools/screenshots.mjs names each file after its route, the same way as here.
const nameOf = (route) => { const [spec, w] = route.split('@'); return (spec.replace(/\W+/g, '_') || 'home') + (w ? `_${w}` : '') + '.png'; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-shots-'));
let failed = 0;
// ONLY=host,settings retakes just those.
const only = process.env.ONLY ? process.env.ONLY.split(',') : null;
let demoEnv = '{}';
for (const [file, route, theme, maxh, extra, env = {}] of shots) {
  if (only && !only.includes(file)) continue;
  if (JSON.stringify(env) !== demoEnv) { await stopDemo(); token = await startDemo(env); demoEnv = JSON.stringify(env); }
  const r = spawnSync(process.execPath, [path.join(root, 'tools/screenshots.mjs'), base, token, tmp, route], {
    env: { ...process.env, HOST_MAP: HOST, THEME: process.env.THEME_ALL || theme, ...(maxh ? { MAXH: String(maxh) } : {}), ...extra },
    stdio: ['ignore', 'pipe', 'inherit'], encoding: 'utf8',
  });
  const src = path.join(tmp, nameOf(route));
  if (r.status === 0 && fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(docs, `screenshot-${file}.png`));
    fs.rmSync(src);
    console.log(`docs/screenshot-${file}.png`);
    const errors = r.stdout.split('\n').filter((l) => /^(EXC|error|warning) /.test(l));
    if (errors.length) console.log(`  page errors:\n  ${errors.join('\n  ')}`);
  } else {
    failed++;
    console.error(`Couldn’t take docs/screenshot-${file}.png (${route})`);
  }
}
fs.rmSync(tmp, { recursive: true, force: true });
stop();
console.log(failed ? `${failed} screenshot(s) failed.` : 'All screenshots retaken. Check them, then commit docs/.');
process.exit(failed ? 1 : 0);

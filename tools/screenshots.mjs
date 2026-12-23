// Screenshots of a running BmhDrives (start one with tools/demo.mjs), with headless Chrome over the
// DevTools protocol. Set CHROME to the browser's path when it isn't in the usual macOS place.
// Each route may end in |Button Text (click it first; more steps with more |, and |=text to type) and @width; THEME=plum (any theme id; it is saved to the demo account), MAXH=pixels,
// MOTION=1 to keep animations on (as people see them), NOTICES=1 to show the self-test results of the last day (otherwise only ones that finish later),
// HOST_MAP=name to open the app under a made-up host name that points at this computer, AUDIT=1 to list text that's
// hard to read on its background (and anything wider than the window) in audit.json.
// node tools/screenshots.mjs <base> <session token> <outdir> <route>...
import { spawn } from 'node:child_process';
import { writeFileSync, mkdirSync } from 'node:fs';
import { AUDIT_JS } from './contrast-audit.mjs';
const [base, token, out, ...routes] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const chrome = spawn(process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', ['--headless=new', '--remote-debugging-port=9333', `--user-data-dir=${out}/profile`, '--window-size=1360,1000', '--hide-scrollbars', ...(process.env.HOST_MAP ? [`--host-resolver-rules=MAP ${process.env.HOST_MAP} 127.0.0.1`] : []), 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let target;
for (let i = 0; i < 50 && !target; i++) { await sleep(200); try { target = (await (await fetch('http://127.0.0.1:9333/json')).json()).find((t) => t.type === 'page'); } catch { /* starting */ } }
const ws = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r));
let seq = 0; const waiting = new Map(); const logs = [];
ws.addEventListener('message', (e) => {
  const m = JSON.parse(e.data);
  if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); }
  if (m.method === 'Runtime.exceptionThrown') logs.push('EXC ' + JSON.stringify(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text));
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) logs.push(m.params.type + ' ' + m.params.args.map((a) => a.value ?? a.description).join(' '));
});
const send = (method, params = {}) => new Promise((r) => { const id = ++seq; waiting.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
await send('Runtime.enable'); await send('Page.enable');
// Reduced motion, so a sliding indicator or a fade is never caught halfway.
if (!process.env.MOTION) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
await send('Emulation.setDeviceMetricsOverride', { width: 1360, height: 1000, deviceScaleFactor: 1, mobile: false });
// SKELETON=1: the page's own data never arrives, so its loading state is what's captured.
if (process.env.SKELETON) await send('Page.addScriptToEvaluateOnNewDocument', { source: `{ const f = window.fetch; window.fetch = (u, o) => (/api\\/(overview|hosts|updates|drives|schedules|settings|events|audit|backups|update-runs|channels|users|apikeys)/.test(String(u)) ? new Promise(() => {}) : f(u, o)); }` });
await send('Page.navigate', { url: base + '/' }); await sleep(800);
// The account's theme wins once signed in, so set it there too.
await fetch(`${base.replace(/\/\/[^:/]+/, "//127.0.0.1")}/api/me`, { method: 'PUT', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ theme: process.env.THEME || 'petrol' }) }).catch(() => {});
await send('Runtime.evaluate', { expression: `localStorage.setItem('bmhdrives.session', ${JSON.stringify(token)}); localStorage.setItem('bmhdrives.theme', '${process.env.THEME || 'petrol'}'); ${process.env.NOTICES ? "localStorage.setItem('bmhdrives.test-notices', JSON.stringify({ from: 0, gone: [] }))" : "localStorage.removeItem('bmhdrives.test-notices')"}` });
const audits = {};
for (const r of routes) {
  const [spec, w] = r.split('@');
  const [route, ...clicks] = spec.split('|');
  const width = Number(w) || 1360;
  await send('Emulation.setDeviceMetricsOverride', { width, height: 1000, deviceScaleFactor: 1, mobile: width < 600 });
  await send('Page.navigate', { url: `${base}/?r=${Math.random()}#${route}` }); await sleep(1800);
  // A button or link with exactly that text, or else a table row that holds it (an update run, say).
  // Then each step in turn: a button or link with exactly that text (or a table row that holds it), or
  // =text, typed into the first empty field of the open dialog.
  for (const click of clicks) {
    const js = click.startsWith('=')
      ? `(() => { const i = [...document.querySelectorAll(document.querySelector('.modal-body') ? '.modal-body input' : 'input')].find((x) => !x.value && x.offsetParent); if (!i) return; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(i, ${JSON.stringify(click.slice(1))}); i.dispatchEvent(new Event('input', { bubbles: true })); })()`
      : `([...document.querySelectorAll('button,a')].find((b) => (b.textContent.trim() || b.getAttribute("aria-label")) === ${JSON.stringify(click)}) || [...document.querySelectorAll('tr.link')].find((r) => r.textContent.includes(${JSON.stringify(click)})))?.click()`;
    await send('Runtime.evaluate', { expression: js }); await sleep(Number(process.env.CLICK_WAIT) || 2500);
  }
  const { result } = await send('Page.getLayoutMetrics');
  const h = Number(process.env.MAXH) || Math.min(4000, Math.ceil(result.cssContentSize?.height || 1000));
  const shot = await send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width, height: h, scale: 1 }, captureBeyondViewport: true });
  const name = (spec.replace(/\W+/g, '_') || 'home') + (w ? `_${w}` : '') + '.png';
  writeFileSync(`${out}/${name}`, Buffer.from(shot.result.data, 'base64'));
  if (process.env.AUDIT) { const a = await send('Runtime.evaluate', { expression: AUDIT_JS, returnByValue: true }); audits[name] = a.result?.result?.value ?? a.result?.exceptionDetails?.text; }
  console.log('saved', name, h);
}
if (process.env.AUDIT) writeFileSync(`${out}/audit.json`, JSON.stringify(audits, null, 1));
console.log(logs.join('\n') || 'no console errors');
ws.close(); chrome.kill();

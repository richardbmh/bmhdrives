// Updates of the machine BmhDrives itself runs on, when that's Home Assistant (the BmhDrives app):
// Home Assistant Core, its operating system, the Supervisor and the installed apps. They come from
// Home Assistant's own update entities (the Supervisor integration's), read and installed through
// Home Assistant's API, which the app may already use. Installing needs two yeses, as on any host:
// Allow Updates in the app's Configuration tab (the machine's side) and Install From BmhDrives (here).
import { config } from './config.js';
import { db, parseJson } from './db.js';
import { logger } from './log.js';

const log = logger('local-updates');
const MAX_WAIT = 45 * 60000; // one item: a Core or OS update can take a while

async function ha(method, p, body, timeout = 30000) {
  const r = await fetch(`${config.ha.url}/api${p}`, {
    method, headers: { Authorization: `Bearer ${config.ha.token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeout),
  });
  if (!r.ok) throw new Error(`Home Assistant answered ${r.status}${r.status === 401 ? ' (no access to its API)' : ''}`);
  return r.headers.get('content-type')?.includes('json') ? r.json() : r.text();
}

// Which kind of item an update entity is: its order in a run, and its name.
const CORE = /^Home Assistant Core$/i; const OS = /^Home Assistant Operating System$/i; const SUP = /^Home Assistant Supervisor$/i;
export function kindOf(title) { return CORE.test(title) ? 'core' : OS.test(title) ? 'os' : SUP.test(title) ? 'supervisor' : 'app'; }
// Apps first, then the Supervisor and Core; BmhDrives itself and the OS last, since both restart BmhDrives.
const ORDER = { app: 0, supervisor: 1, core: 2, self: 3, os: 4 };

// Home Assistant's update entities for the Supervisor's items, with what each would install.
export async function readItems() {
  const ids = parseJson(await ha('POST', '/template', { template: "{{ integration_entities('hassio') | select('match', 'update\\\\.') | list | tojson }}" }), []);
  if (!Array.isArray(ids)) throw new Error('Home Assistant didn’t list its updates.');
  const items = [];
  for (const id of ids.slice(0, 200)) {
    if (!/^update\.[a-z0-9_]+$/.test(id)) continue;
    const s = await ha('GET', `/states/${id}`);
    const a = s?.attributes || {};
    const title = String(a.title || a.friendly_name || id).slice(0, 120);
    const kind = kindOf(title);
    items.push({
      entity: id, title, kind: kind === 'app' && /bmhdrives/i.test(`${id} ${title}`) ? 'self' : kind,
      installed: a.installed_version ? String(a.installed_version).slice(0, 60) : null, latest: a.latest_version ? String(a.latest_version).slice(0, 60) : null,
      available: s?.state === 'on', backup: Boolean(Number(a.supported_features) & 8), in_progress: Boolean(a.in_progress),
    });
  }
  return items;
}

const label = (i) => (i.kind === 'core' ? 'Home Assistant Core' : i.kind === 'os' ? 'Home Assistant OS' : i.kind === 'supervisor' ? 'Home Assistant Supervisor' : i.title);

// The check, in the form an agent sends it, for updates.receiveCheck.
export async function localCheck() {
  const items = await readItems();
  const os = items.find((i) => i.kind === 'os');
  const pending = items.filter((i) => i.available).sort((a, b) => ORDER[a.kind] - ORDER[b.kind])
    .map((i) => ({ name: label(i), from: i.installed, to: i.latest, repo: 'Home Assistant', security: false, restart: i.kind === 'os' }));
  return {
    manager: 'homeassistant', supported: true, installs: true, modes: ['all'], allowed: config.localUpdatesAllowed, allowed_modes: ['all'], reboots: true,
    pending, reboot: { required: false }, os: os?.installed ? { id: 'haos', name: `Home Assistant OS ${os.installed}`, version: os.installed } : null, checks: [],
  };
}

// Installs every waiting item, one at a time, and returns the output. log(line) adds to the run's output.
export async function installAll(say) {
  const items = (await readItems()).filter((i) => i.available).sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
  if (!items.length) { await say('Nothing to install.'); return { ok: true }; }
  let ok = true;
  for (const i of items) {
    if (i.kind === 'self' || i.kind === 'os') await say(`${label(i)} ${i.installed || ''} → ${i.latest}: BmhDrives restarts while it installs, and finishes this run when it’s back.`);
    else await say(`${label(i)} ${i.installed || ''} → ${i.latest}${i.backup ? ' (with a backup first)' : ''}`);
    try {
      await ha('POST', '/services/update/install', { entity_id: i.entity, ...(i.backup ? { backup: true } : {}) }, MAX_WAIT);
      await say('  Done.');
    } catch (e) {
      if (i.kind === 'core' && /fetch failed|ECONNRESET|socket|terminated|502|503/i.test(String(e.message))) { await say('  Home Assistant is restarting with the new version.'); continue; }
      ok = false; await say(`  Failed: ${e.message}`);
      log.warn(`installing ${label(i)}: ${e.message}`);
    }
  }
  return { ok };
}

export const localSupported = () => Boolean(config.localUpdates);
export async function localHostRow() { return db.get('SELECT * FROM hosts WHERE local = 1'); }

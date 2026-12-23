// The BmhDrives agent's starting point in its Docker image. An update from BmhDrives (Update To on Hosts)
// is kept in the /state volume, so it outlasts the container: this runs the newer of that copy and the
// image's own. A newer image wins again once it's pulled. If the kept copy won't load, the image's runs.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const HERE = path.dirname(new URL(import.meta.url).pathname);
const KEPT = process.env.BMHDRIVES_UPDATE_DIR || '/state/agent';
const version = (dir) => { try { return JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')).version || null; } catch { return null; } };
const parts = (v) => String(v || '0').split('.').map((n) => Number(n) || 0);
const newer = (a, b) => { const x = parts(a); const y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

const kept = version(KEPT);
const whole = ['agent.js', 'collector.js', 'package.json'].every((f) => fs.existsSync(path.join(KEPT, f)));
if (kept && whole && newer(kept, version(HERE))) {
  try {
    await import(pathToFileURL(path.join(KEPT, 'agent.js')).href);
  } catch (e) {
    console.error(`The agent update kept in ${KEPT} (${kept}) didn't start (${e.message}); running the image's own ${version(HERE)}.`);
    await import(pathToFileURL(path.join(HERE, 'agent.js')).href);
  }
} else {
  await import(pathToFileURL(path.join(HERE, 'agent.js')).href);
}

// Is a newer BmhDrives out? Asks GitHub for the latest release of richardbmh/bmhdrives, twice a day and
// when an administrator presses Check For Updates. It only reads: nothing is downloaded or installed,
// and the request carries no host names or anything else about this server beyond its version.
// Settings → General → Check For New BmhDrives Versions turns it off.
import { config } from './config.js';
import { settings, prefs } from './db.js';
import { emit } from './events.js';
import { logger } from './log.js';

const log = logger('release');
const REPO = 'richardbmh/bmhdrives';
const RELEASES_URL = () => (process.env.RELEASES_URL || `https://api.github.com/repos/${REPO}/releases/latest`);
const PAGE = `https://github.com/${REPO}/releases`;
const KEY = 'release_check';

// '1.0.10' > '1.0.9'; a 'v' in front is ignored, and a version with a dash (1.1.0-beta) is a pre-release.
const parts = (v) => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map((n) => Number(n) || 0);
export function newer(a, b) {
  const x = parts(a); const y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

// What the About tab and the notice show. latest is null until a check has worked.
export async function releaseState() {
  const s = await settings.get(KEY, {});
  const on = (await prefs()).releaseCheck !== false;
  const latest = s.latest && /^v?\d+\.\d+\.\d+$/.test(s.latest) ? s.latest.replace(/^v/i, '') : null;
  return {
    enabled: on, current: config.version, latest, checked_at: s.checked_at || null, error: s.error || null,
    published_at: s.published_at || null,
    // Only the releases page of this repository, never an address taken from the answer.
    url: latest ? `${PAGE}/tag/v${latest}` : PAGE,
    available: Boolean(on && latest && newer(latest, config.version)),
  };
}

let running = null;
export function checkRelease({ manual = false } = {}) {
  if (!running) running = check(manual).finally(() => { running = null; });
  return running;
}

async function check(manual) {
  if (!manual && (await prefs()).releaseCheck === false) return releaseState();
  const before = await settings.get(KEY, {});
  const next = { ...before, checked_at: Date.now(), error: null };
  try {
    const r = await fetch(RELEASES_URL(), {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': `BmhDrives/${config.version}` },
      signal: AbortSignal.timeout(15000),
    });
    if (r.status === 404) next.error = 'No releases yet.';
    else if (!r.ok) throw new Error(`GitHub answered ${r.status}`);
    else {
      const j = await r.json();
      const tag = String(j.tag_name || '');
      if (j.draft || j.prerelease || !/^v?\d+\.\d+\.\d+$/.test(tag)) throw new Error('The latest release has no version number.');
      next.latest = tag.replace(/^v/i, '');
      next.published_at = Date.parse(j.published_at) || null;
    }
  } catch (e) {
    next.error = e.name === 'TimeoutError' ? 'GitHub didn’t answer in time.' : String(e.message || e).slice(0, 200);
    log.warn(`release check: ${next.error}`);
  }
  // One notification per new version, to the channels that want it.
  if (next.latest && newer(next.latest, config.version) && before.told !== next.latest) {
    next.told = next.latest;
    await emit('app_update', { level: 'info', title: `BmhDrives ${next.latest} is available`, message: `This server runs ${config.version}.\nUpdate it the way you installed it: in Home Assistant, or by pulling the new image.` }).catch(() => {});
  }
  await settings.set(KEY, next);
  return releaseState();
}

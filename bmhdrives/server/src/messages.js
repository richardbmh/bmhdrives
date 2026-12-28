// How a notification reads: a short label line, the title, a block of facts (host, drive, where), the
// message, what to do next, and a link back. Every channel draws the same parts in its own way, with
// no coloured dots: the label says how serious it is in a word.
import { db, parseJson } from './db.js';

const LABEL = { critical: 'Critical', negative: 'Critical', warning: 'Warning', info: 'Info' };
const DONE = new Set(['update_run', 'agent_update', 'test_passed', 'host_new', 'burnin_done']);
export const levelWord = (ev) => (ev.kind === 'weekly_summary' ? 'Summary' : ev.level === 'positive' ? (DONE.has(ev.kind) ? 'Done' : 'Resolved') : LABEL[ev.level] || 'Info');

const AREA = {
  grade_worse: 'Drive health', grade_better: 'Drive health', trend: 'Drive health', warranty: 'Warranty',
  test_failed: 'Self-test', test_passed: 'Self-test', burnin_done: 'Burn-in', drive_missing: 'Drives', drive_new: 'Drives',
  host_offline: 'Hosts', host_back: 'Hosts', host_join: 'Hosts', host_new: 'Hosts', agent_update: 'Agents',
  pool_degraded: 'Storage', pool_ok: 'Storage', pool_full: 'Storage', backup_failed: 'Backups',
  updates_security: 'Updates', updates_available: 'Updates', update_run: 'Updates', reboot_needed: 'Updates',
  vuln_found: 'Vulnerabilities', app_update: 'BmhDrives', test: 'BmhDrives', weekly_summary: 'This week',
};

// What to do next, in one line, for the notifications that ask something of you.
function hint(ev) {
  const held = ev.kind === 'update_run' && /^Held back/.test(ev.message || '');
  if (held) return 'Look at the vulnerabilities on the host’s Updates tab, then wait for a fix or Install Anyway.';
  return {
    grade_worse: ev.level === 'positive' ? null : 'Back up what’s on it, then plan a replacement.',
    test_failed: 'Back up the drive now and plan to replace it.',
    trend: 'Plan a replacement before it gets there.',
    warranty: 'Run a long self-test while it’s still under warranty.',
    drive_missing: 'Check its cable and power, or whether it was taken out.',
    drive_new: 'Burn it in from its Self-Tests tab before it holds data.',
    host_offline: 'Check that the machine is on and its agent is running.',
    host_join: 'Approve it or turn it away on the Hosts page.',
    pool_degraded: 'Replace or reconnect the failed disk, then let the pool rebuild.',
    pool_full: 'Free some space or add drives before it fills.',
    updates_security: 'Install them from the host’s Updates tab.',
    vuln_found: 'See which packages on the host’s Updates tab, and install the fix when one is out.',
    reboot_needed: 'Restart it when it suits you, from its Updates tab.',
    update_run: ev.level === 'positive' ? null : 'Open the run’s output on the host’s Updates tab.',
    app_update: 'Update BmhDrives the way you installed it.',
  }[ev.kind] || null;
}

const ADVICE = /^(Back up|Keep backups|Plan |Free some|Check |Run it|Run a|File any|Install |Reinstall|Replace |Approve|Update |Restart |Look at|Open |Return or|It’s ready)/;
const tag = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);

// The address people open BmhDrives at, as its agents reach it (HTTPS first): for the Open button.
let base = { at: 0, url: null };
export async function baseUrl() {
  if (Date.now() - base.at < 10 * 60000) return base.url;
  const urls = (await db.all('SELECT agent_info FROM hosts WHERE local = 0 AND agent_info IS NOT NULL')).map((r) => parseJson(r.agent_info, {})?.url).filter((u) => /^https?:\/\/[^/\s]+/.test(u || ''));
  const count = new Map();
  for (const u of urls) { const o = new URL(u).origin; count.set(o, (count.get(o) || 0) + 1); }
  const best = [...count.entries()].sort((a, b) => (b[0].startsWith('https:') - a[0].startsWith('https:')) || b[1] - a[1])[0];
  base = { at: Date.now(), url: best ? best[0] : null };
  return base.url;
}

// The parts of one notification.
export async function parts(ev) {
  const host = ev.host_id ? await db.get('SELECT id, name, os, platform FROM hosts WHERE id = ?', [ev.host_id]) : null;
  const drive = ev.drive_id ? await db.get('SELECT id, model, label, device, type, serial FROM drives WHERE id = ?', [ev.drive_id]) : null;
  const lines = String(ev.message || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const where = lines.find((l) => /^Location: /.test(l));
  let body = lines.filter((l) => l !== where);
  // A message that ends in advice ("Back up its data and replace the drive.") gives its own next step.
  const advice = body.length > 1 || (body.length === 1 && !ev.title) ? body[body.length - 1] : null;
  const own = advice && ADVICE.test(advice) ? advice : null;
  if (own) body = body.slice(0, -1);
  const TYPE = { hdd: 'Hard drive', ssd: 'SSD', nvme: 'NVMe' };
  const facts = [
    host && ['Host', [host.name, host.os].filter(Boolean).join(' · ')],
    drive && ['Drive', [drive.label || drive.model, drive.label ? drive.model : null, drive.device, TYPE[drive.type]].filter(Boolean).join(' · ')],
    where && ['Where', where.replace(/^Location: /, '').replace(/\.$/, '')],
    drive?.serial && ['Serial', drive.serial],
  ].filter(Boolean);
  const url = await baseUrl().catch(() => null);
  const link = url ? `${url}/#/${drive ? `d/${drive.id}` : host ? (AREA[ev.kind] === 'Updates' || ev.kind === 'vuln_found' ? `updates/${host.id}` : `h/${host.id}`) : ev.kind === 'app_update' ? 'about' : ''}` : null;
  return {
    label: levelWord(ev), area: AREA[ev.kind] || 'BmhDrives', title: ev.title, facts, body, hint: own || hint(ev), link,
    tags: [...new Set(['bmhdrives', tag(AREA[ev.kind] || ''), host && tag(host.name)].filter(Boolean))],
  };
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Telegram, as HTML: the label line, the title in bold, the facts quoted, then the message and the next step.
export function telegram(list) {
  if (list.length === 1) {
    const p = list[0];
    return [
      `<b>${esc(p.label)}</b> · ${esc(p.area)}`,
      '',
      `<b>${esc(p.title)}</b>`,
      p.facts.length ? `<blockquote>${p.facts.map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('\n')}</blockquote>` : null,
      p.body.length ? esc(p.body.join('\n')) : null,
      p.hint ? `\n<i>${esc(p.hint)}</i>` : null,
      `${p.hint ? '' : '\n'}${p.tags.map((t) => `#${t}`).join(' ')}`,
    ].filter((x) => x !== null).join('\n').slice(0, 4000);
  }
  const head = `<b>${list.length} notifications</b> · BmhDrives`;
  const items = list.map((p) => `<b>${esc(p.label)}</b> · ${esc(p.title)}${p.body.length ? `\n${esc(p.body.join(' '))}` : ''}`);
  return [head, '', `<blockquote expandable>${items.join('\n\n')}</blockquote>`].join('\n').slice(0, 4000);
}

// Plain text, for email and phone notifications.
export function plain(list) {
  const one = (p) => [`${p.label} · ${p.area}`, '', p.title, '', ...p.facts.map(([k, v]) => `${k}: ${v}`), p.facts.length ? '' : null, ...p.body, p.hint ? `\nNext: ${p.hint}` : null, p.link ? `\nOpen: ${p.link}` : null].filter((x) => x !== null).join('\n');
  return list.length === 1 ? one(list[0]) : list.map(one).join('\n\n———\n\n');
}

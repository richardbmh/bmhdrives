// The weekly summary: one notification, on the day and at the time set in Settings, on drive health,
// vulnerabilities, what installed and the replacement plan. Sent only when turned on, to the channels
// that send "The weekly summary".
import { db, prefs, settings } from './db.js';
import { emit, GRADE_LABEL } from './events.js';
import { replacementPlan } from './planner.js';
import { vulnCounts } from './updates.js';
import { logger } from './log.js';

const log = logger('summary');
const DAY = 86400000;
const n = (x, one, many = `${one}s`) => `${x} ${x === 1 ? one : many}`;
const list = (a) => (a.length <= 2 ? a.join(' and ') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);
const day = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
const monthYear = (t) => new Date(t).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });

export async function weeklyText(now = Date.now()) {
  const from = now - 7 * DAY;
  const lines = [];

  // Drives
  const drives = await db.all(`SELECT d.*, h.name AS host_name FROM drives d JOIN hosts h ON h.id = d.host_id WHERE d.archived = 0 AND h.disabled = 0`);
  const bad = drives.filter((d) => d.missing || d.grade === 'unhealthy' || d.grade === 'replace_soon');
  const healthy = drives.filter((d) => !d.missing && d.grade === 'healthy').length;
  const name = (d) => `${d.label || d.model || d.device} (${d.host_name})`;
  lines.push(bad.length
    ? `Drives: ${healthy} of ${drives.length} healthy. ${list(bad.slice(0, 3).map((d) => `${name(d)} is ${d.missing ? 'missing' : GRADE_LABEL[d.grade]}`))}${bad.length > 3 ? `, and ${n(bad.length - 3, 'more')}` : ''}.`
    : `Drives: all ${drives.length} healthy.`);
  const tests = await db.get(`SELECT SUM(status = 'passed') AS passed, SUM(status = 'failed') AS failed FROM tests WHERE finished_at >= ?`, [from]);
  if (tests.passed || tests.failed) lines.push(`Self-tests: ${tests.passed || 0} passed${tests.failed ? `, ${tests.failed} failed` : ''}.`);

  // Vulnerabilities and updates
  const hosts = await db.all('SELECT id, name, updates FROM hosts WHERE local = 0 AND disabled = 0 ORDER BY name');
  let crit = 0; let high = 0; let kev = 0; const vulnHosts = [];
  for (const h of hosts) {
    const v = await vulnCounts(h.id);
    crit += v.critical; high += v.high; kev += v.kev;
    if (v.urgent) vulnHosts.push(h.name);
  }
  lines.push(crit || high || kev
    ? `Vulnerabilities: ${[kev && `${kev} known exploited`, crit && `${crit} critical`, high && `${high} high`].filter(Boolean).join(', ')}${vulnHosts.length ? `, worth acting on with updates on ${list(vulnHosts.slice(0, 4))}${vulnHosts.length > 4 ? ` and ${n(vulnHosts.length - 4, 'more host')}` : ''}` : ''}.`
    : 'Vulnerabilities: none critical or high.');
  const runs = await db.all(`SELECT r.status, r.message, h.name FROM update_runs r JOIN hosts h ON h.id = r.host_id WHERE r.finished_at >= ? AND r.status IN ('done','failed')`, [from]);
  const done = [...new Set(runs.filter((r) => r.status === 'done').map((r) => r.name))];
  const held = [...new Set(runs.filter((r) => r.status === 'failed' && /^Held back/i.test(r.message || '')).map((r) => r.name))];
  const failed = [...new Set(runs.filter((r) => r.status === 'failed' && !/^Held back/i.test(r.message || '')).map((r) => r.name))];
  const waiting = hosts.map((h) => ({ name: h.name, u: JSON.parse(h.updates || 'null') })).filter((x) => x.u?.security);
  lines.push([
    done.length ? `Updates: installed on ${list(done.slice(0, 4))}${done.length > 4 ? ` and ${n(done.length - 4, 'more host')}` : ''}` : 'Updates: none installed',
    failed.length ? `, failed on ${list(failed)}` : '',
    held.length ? `, held back on ${list(held)}` : '',
    waiting.length ? `. Security updates wait on ${n(waiting.length, 'host')}` : '',
    '.',
  ].join(''));

  // Replacement plan: the next few
  const plan = await replacementPlan(now);
  const next = plan.drives.filter((d) => d.when != null && d.when <= now + 365 * DAY).slice(0, 3);
  if (next.length) lines.push(`Replace: ${next.map((d) => `${d.name} (${d.host_name}) ${d.basis === 'now' ? 'now' : `by ${monthYear(d.when)}`}${d.warranty?.covers ? ', under warranty' : ''}`).join('; ')}.`);

  return { title: `Your week in BmhDrives, ${day(from)} to ${day(now)}`, message: lines.join('\n'), level: bad.some((d) => d.grade === 'unhealthy' || d.missing) || kev ? 'warning' : 'info' };
}

export async function sendWeekly(now = Date.now()) {
  const s = await weeklyText(now);
  await emit('weekly_summary', s);
  await settings.set('weekly_last', now);
  return s;
}

// When the next one goes out, or null when it's off.
export function nextWeekly(p, from = Date.now()) {
  if (!p.weeklySummary) return null;
  const [hh, mm] = String(p.weeklyTime || '09:00').split(':').map(Number);
  const t = new Date(from); t.setHours(hh, mm, 0, 0);
  t.setDate(t.getDate() + ((p.weeklyDay - t.getDay() + 7) % 7));
  if (t.getTime() <= from) t.setDate(t.getDate() + 7);
  return t.getTime();
}

// Every minute: once at the set time, never twice in a week (a restart around it doesn't send it again).
export async function weeklyTick(now = Date.now()) {
  const p = await prefs();
  if (!p.weeklySummary) return;
  const last = Number(await settings.get('weekly_last', 0)) || 0;
  const due = nextWeekly(p, now - 60 * 60000);
  if (due == null || now < due || now - due > 60 * 60000 || now - last < 6 * DAY) return;
  await sendWeekly(now).catch((e) => log.warn(`weekly summary: ${e.message}`));
}

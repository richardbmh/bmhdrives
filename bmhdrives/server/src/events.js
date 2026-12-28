// Things that happened: a drive got worse or better, a self-test finished, a host went quiet.
// Each is saved (Alerts page, Home Assistant) and sent to the alert channels that want it.
import { EventEmitter } from 'node:events';
import { db, newId, parseJson } from './db.js';
import { logger } from './log.js';

const log = logger('events');
export const bus = new EventEmitter();
bus.setMaxListeners(100);

export const EVENT_KINDS = {
  grade_worse: { label: 'A drive’s health gets worse', default: true },
  grade_better: { label: 'A drive is healthy again', default: false },
  test_failed: { label: 'A self-test fails', default: true },
  test_passed: { label: 'A self-test passes', default: false },
  burnin_done: { label: 'A burn-in passes, fails or stops', default: true },
  host_offline: { label: 'A host stops reporting', default: true },
  host_back: { label: 'A host is back', default: false },
  host_join: { label: 'A machine asks to join BmhDrives', default: true },
  host_new: { label: 'A new host is set up', default: false },
  agent_update: { label: 'An agent is updated, or its update fails', default: false },
  drive_missing: { label: 'A drive goes missing', default: true },
  drive_new: { label: 'A new drive is found', default: false },
  warranty: { label: 'A warranty is about to end', default: true },
  trend: { label: 'A drive is heading toward Replace Soon or Unhealthy', default: true },
  backup_failed: { label: 'A daily backup fails', default: true },
  pool_degraded: { label: 'A storage pool or RAID array is degraded', default: true },
  pool_ok: { label: 'A storage pool or RAID array is healthy again', default: false },
  pool_full: { label: 'A storage pool is nearly full', default: true },
  rebuild_done: { label: 'A pool or array finishes rebuilding', default: true },
  drive_no_sleep: { label: 'A hard drive hasn’t spun down, when that’s turned on', default: true },
  updates_security: { label: 'Security updates are waiting on a host', default: true },
  vuln_found: { label: 'A host has a new critical or known exploited vulnerability', default: true },
  update_run: { label: 'Updates finish or fail on a host', default: true },
  updates_available: { label: 'New updates are available on a host', default: true },
  reboot_needed: { label: 'A host needs a restart to finish updates', default: false },
  app_update: { label: 'A new version of BmhDrives is out', default: true },
  weekly_summary: { label: 'The weekly summary, when it’s on', default: true },
  test: { label: 'Test message', default: true, hidden: true },
};

export const GRADE_LABEL = { healthy: 'Healthy', replace_soon: 'Replace Soon', unhealthy: 'Unhealthy' };
export const driveName = (d) => d.label || [d.model || 'Drive', d.device ? `(${d.device})` : ''].filter(Boolean).join(' ');

// "Bay 2 of NAS": where to find the drive in the real machine, when its bays are set up.
async function whereIs(drive) {
  if (!drive?.id || !drive.host_id) return null;
  const h = await db.get('SELECT name, layout FROM hosts WHERE id = ?', [drive.host_id]);
  const layout = parseJson(h?.layout, null);
  const slot = layout?.slots && Object.keys(layout.slots).find((k) => layout.slots[k] === drive.id);
  if (!slot) return null;
  const n = Number(slot.slice(1));
  return `${slot[0] === 'm' ? `M.2 slot ${n}` : `Bay ${n - 1 + (layout.bays?.start ?? 1)}`} of ${h.name}`;
}

export async function emit(kind, { level = 'info', drive = null, host = null, title, message = '' }) {
  const where = await whereIs(drive).catch(() => null);
  if (where) message = [message, `Location: ${where}.`].filter(Boolean).join('\n');
  const ev = { id: newId('e_'), ts: Date.now(), kind, level, drive_id: drive?.id || null, host_id: host?.id || drive?.host_id || null, title: String(title).slice(0, 300), message: String(message).slice(0, 4000) };
  await db.run('INSERT INTO events(id, ts, kind, level, drive_id, host_id, title, message) VALUES(?,?,?,?,?,?,?,?)',
    [ev.id, ev.ts, ev.kind, ev.level, ev.drive_id, ev.host_id, ev.title, ev.message]);
  log.info(`${kind}: ${ev.title}`);
  bus.emit('event', ev);
  bus.emit('changed', { kinds: ['events'] });
  return ev;
}

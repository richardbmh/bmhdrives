// One command sets up any number of machines: the install command carries a setup token, and the
// agent trades it (with its machine's id) for its own agent key. The same machine always gets
// the same host back, so running the command again or recreating a container doesn't duplicate it.
import crypto from 'node:crypto';
import { db, newId, sha256, settings } from './db.js';
import { HttpError } from './http.js';
import { emit } from './events.js';

const KEY = 'enroll';
const PLATFORMS = new Set(['linux', 'proxmox', 'truenas', 'unraid', 'windows', 'macos', 'homeassistant', 'docker']);

export async function enrollToken({ create = true } = {}) {
  let t = await settings.get(KEY, null);
  if (!t?.token && create) {
    t = { token: 'bde_' + crypto.randomBytes(24).toString('base64url'), created_at: Date.now(), enabled: true };
    await settings.set(KEY, t);
  }
  return t;
}

export async function newEnrollToken() {
  await settings.set(KEY, null);
  return enrollToken();
}

export async function setEnrollEnabled(enabled) {
  const t = await enrollToken();
  await settings.set(KEY, { ...t, enabled: Boolean(enabled) });
  return { ...t, enabled: Boolean(enabled) };
}

function same(a, b) {
  const x = Buffer.from(sha256(a)); const y = Buffer.from(sha256(b));
  return crypto.timingSafeEqual(x, y);
}

// POST /api/agent/enroll { token, machine_id, name, platform } -> { key, host }
export async function enroll(body) {
  const t = await enrollToken({ create: false });
  if (!t?.token || !t.enabled || !same(String(body.token || ''), t.token)) {
    throw new HttpError(401, 'This setup token isn’t valid. Copy the command again from Add Agent in BmhDrives.');
  }
  const machine = String(body.machine_id || '').trim().toLowerCase();
  if (!/^[a-z0-9._:-]{8,128}$/.test(machine)) throw new HttpError(400, 'The agent didn’t send a machine id. Update the agent.');
  const name = String(body.name || '').trim().replace(/\.local$/i, '').slice(0, 80) || 'New host';
  const platform = PLATFORMS.has(body.platform) ? body.platform : null;
  const key = 'bda_' + crypto.randomBytes(30).toString('base64url');
  let h = await db.get('SELECT * FROM hosts WHERE machine_id = ? AND local = 0', [machine]);
  let created = false;
  if (h) {
    await db.run('UPDATE hosts SET key_hash = ?, key_prefix = ?, disabled = 0 WHERE id = ?', [sha256(key), key.slice(0, 10), h.id]);
  } else {
    const id = newId('h_');
    await db.run('INSERT INTO hosts(id, name, local, key_hash, key_prefix, machine_id, platform, created_at) VALUES(?,?,0,?,?,?,?,?)',
      [id, name, sha256(key), key.slice(0, 10), machine, platform, Date.now()]);
    created = true;
  }
  h = await db.get('SELECT * FROM hosts WHERE machine_id = ?', [machine]);
  if (created) await emit('host_new', { level: 'info', host: h, title: `New host: ${h.name}`, message: 'Set up with the BmhDrives agent command.' });
  return { key, created, host: { id: h.id, name: h.name } };
}

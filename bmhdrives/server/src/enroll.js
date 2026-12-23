// One command sets up any number of machines: the install command carries a setup token, and the
// agent trades it (with its machine's id) for its own agent key. The same machine always gets
// the same host back, so running the command again or recreating a container doesn't duplicate it.
import crypto from 'node:crypto';
import { db, newId, sha256, settings, NEW_HOST_POLICY } from './db.js';
import { HttpError } from './http.js';
import { emit } from './events.js';
import { overLimit } from './auth.js';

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

// POST /api/agent/enroll { token, machine_id, name, platform, approval: true, request, drives, os, version }
//   200 { key, host, created }   joined: a machine BmhDrives already knows, or one an admin approved
//   202 { pending: true }       waiting for an admin: ask again in a few seconds
//   403 { declined: true }      an admin declined it
// A machine never gets a key by itself, not even one BmhDrives already knows: it asks to join, and an
// admin approves or declines it on the Hosts page (a known machine then gets a new key for its
// host, not a second host). The setup token and a machine id are not enough, since anyone who has them
// could otherwise take a quiet host's key. `request` is a secret the agent keeps, so only the machine that
// asked collects the key once it's approved.
export async function enroll(body, ip = null) {
  const t = await enrollToken({ create: false });
  if (!t?.token || !t.enabled || !same(String(body.token || ''), t.token)) {
    throw new HttpError(401, 'This setup token isn’t valid. Copy the command again from Add Host in BmhDrives.');
  }
  const machine = String(body.machine_id || '').trim().toLowerCase();
  if (!/^[a-z0-9._:-]{8,128}$/.test(machine)) throw new HttpError(400, 'The agent didn’t send a machine id. Update the agent.');
  const name = String(body.name || '').trim().replace(/\.local$/i, '').slice(0, 80) || 'New host';
  const platform = PLATFORMS.has(body.platform) ? body.platform : null;
  const now = Date.now();

  // A machine that's already a host (the command run again, a container recreated) is approved like a new
  // one, and then gets a new key for that host.
  let h = await db.get('SELECT * FROM hosts WHERE machine_id = ? AND local = 0', [machine]);

  if (body.approval !== true) throw new HttpError(403, 'BmhDrives now asks you to approve new machines, and this agent is too old to ask. Install it again with the command from Add Host.');
  const secret = String(body.request || '');
  if (!/^[A-Za-z0-9_-]{20,100}$/.test(secret)) throw new HttpError(400, 'The agent didn’t send a join request. Update the agent.');
  const facts = {
    name, platform, ip: ip ? String(ip).slice(0, 64) : null, os: body.os ? String(body.os).slice(0, 120) : null,
    drives: Number.isInteger(body.drives) && body.drives >= 0 && body.drives < 10000 ? body.drives : null,
    agent_version: body.version ? String(body.version).slice(0, 20) : null,
  };
  const r = await db.get('SELECT * FROM join_requests WHERE machine_id = ?', [machine]);
  if (!r) {
    // A setup token can't flood the Hosts page: 5 waiting requests per address, 100 in all.
    const waiting = await db.get("SELECT COUNT(*) AS n, SUM(ip IS ? ) AS mine FROM join_requests WHERE status = 'pending'", [facts.ip]);
    if (waiting.n >= 100 || (facts.ip && waiting.mine >= 5)) throw new HttpError(429, 'Too many machines are waiting to join. Approve or decline them on the Hosts page first.');
    const id = newId('j_');
    await db.run(`INSERT INTO join_requests(id, machine_id, secret_hash, name, platform, os, ip, drives, agent_version, status, created_at, last_seen)
      VALUES(?,?,?,?,?,?,?,?,?, 'pending', ?, ?)`, [id, machine, sha256(secret), facts.name, facts.platform, facts.os, facts.ip, facts.drives, facts.agent_version, now, now]);
    // At most 10 alerts an hour: every request still shows on the Hosts page.
    // One notification per machine a day: the same machine asking again doesn't list it twice.
    const told = await db.get("SELECT id FROM events WHERE kind = 'host_join' AND title LIKE ? AND ts > ?", [`${facts.name} wants to join%`, now - 86400000]);
    if (!told && !overLimit('host_join_alert', 10, 3600000)) await emit('host_join', { level: 'warning', title: `${facts.name} wants to join BmhDrives${facts.drives != null ? ` with ${facts.drives} drive${facts.drives === 1 ? '' : 's'}` : ''}`,
      message: [[PLATFORM_LABEL[facts.platform], facts.os, facts.ip && `from ${facts.ip}`].filter(Boolean).join(' · '), 'Approve or decline it on the Hosts page in BmhDrives.'].filter(Boolean).join('\n') });
    return { status: 202, body: { pending: true, retry_s: 10 }, changed: true };
  }
  const update = (status, secretHash = r.secret_hash) => db.run(
    'UPDATE join_requests SET name = ?, platform = ?, os = ?, ip = ?, drives = ?, agent_version = ?, last_seen = ?, status = ?, secret_hash = ? WHERE id = ?',
    [facts.name, facts.platform, facts.os, facts.ip, facts.drives, facts.agent_version, now, status, secretHash, r.id]);
  if (r.status === 'declined') {
    await db.run('UPDATE join_requests SET last_seen = ? WHERE id = ?', [now, r.id]);
    throw Object.assign(new HttpError(403, 'An admin declined this machine in BmhDrives. To ask again, remove it from Declined on the Hosts page.'), { declined: true });
  }
  const mine = crypto.timingSafeEqual(Buffer.from(sha256(secret)), Buffer.from(r.secret_hash));
  if (r.status === 'approved' && mine && h) {
    // Approved for a host BmhDrives already has: a new key for that host, not a second host.
    await db.run('DELETE FROM join_requests WHERE id = ?', [r.id]);
    return { status: 200, body: await issueKey(h, false), changed: true };
  }
  if (r.status === 'approved' && mine) {
    const id = newId('h_');
    const key = newKey();
    await db.run('INSERT INTO hosts(id, name, local, key_hash, key_prefix, machine_id, platform, created_at, update_policy) VALUES(?,?,0,?,?,?,?,?,?)',
      [id, facts.name, sha256(key), key.slice(0, 10), machine, facts.platform, now, NEW_HOST_POLICY]);
    await db.run('DELETE FROM join_requests WHERE id = ?', [r.id]);
    h = await db.get('SELECT * FROM hosts WHERE id = ?', [id]);
    await emit('host_new', { level: 'info', host: h, title: `New host: ${h.name}`, message: `Joined BmhDrives, approved by ${r.decided_by || 'an admin'}.` });
    return { status: 200, body: { key, created: true, host: { id: h.id, name: h.name } }, changed: true };
  }
  // Another asker with this machine's id while the first one is still asking: it changes nothing, so
  // it can't take over a request (and its key) that an admin is about to approve.
  if (!mine && now - r.last_seen < 120000) return { status: 202, body: { pending: true, retry_s: 30 }, changed: false };
  // Still waiting; or a reinstalled agent with a new secret, after the old one stopped asking, which
  // must be approved again.
  const changed = r.status !== 'pending' || !mine;
  await update('pending', mine ? r.secret_hash : sha256(secret));
  return { status: 202, body: { pending: true, retry_s: 10 }, changed };
}

const newKey = () => 'bda_' + crypto.randomBytes(30).toString('base64url');
async function issueKey(h, created) {
  const key = newKey();
  // A host an admin turned off stays off: its agent gets a key but is refused (403) until it's turned back on.
  await db.run('UPDATE hosts SET key_hash = ?, key_prefix = ?, key_replaced = 0 WHERE id = ?', [sha256(key), key.slice(0, 10), h.id]);
  return { key, created, host: { id: h.id, name: h.name } };
}

const PLATFORM_LABEL = { linux: 'Linux', proxmox: 'Proxmox VE', truenas: 'TrueNAS', unraid: 'Unraid', windows: 'Windows', macos: 'macOS', homeassistant: 'Home Assistant', docker: 'Docker' };

// Join requests for the admin: waiting ones, and the declined ones of the last 90 days.
export async function joinRequests() {
  const now = Date.now();
  // A request nobody answered and whose agent stopped asking a week ago is dropped.
  await db.run("DELETE FROM join_requests WHERE (status != 'declined' AND last_seen < ?) OR (status = 'declined' AND decided_at < ?)", [now - 7 * 86400000, now - 90 * 86400000]);
  // same_as: the host that already has this machine's id (a cloned machine, or a reinstall while it still reports).
  const rows = await db.all(`SELECT j.id, j.name, j.platform, j.os, j.ip, j.drives, j.agent_version, j.status, j.created_at, j.last_seen, j.decided_at, j.decided_by,
    h.name AS same_as FROM join_requests j LEFT JOIN hosts h ON h.machine_id = j.machine_id AND h.local = 0 ORDER BY j.created_at DESC`);
  return rows.map((r) => ({ ...r, waiting: r.status === 'approved' }));
}

export async function decideJoin(id, decision, username) {
  const r = await db.get('SELECT * FROM join_requests WHERE id = ?', [id]);
  if (!r) throw new HttpError(404, 'That request is gone: the machine may have joined already, or stopped asking.');
  if (decision === 'forget') { await db.run('DELETE FROM join_requests WHERE id = ?', [id]); return r; }
  const status = decision === 'approve' ? 'approved' : 'declined';
  await db.run('UPDATE join_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?', [status, Date.now(), username || null, id]);
  return r;
}

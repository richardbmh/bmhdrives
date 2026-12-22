// What the BmhDrives Home Assistant integration reads, and how it's offered to Home Assistant
// when BmhDrives runs as a Home Assistant app (one click under Discovered, no key to copy).
import os from 'node:os';
import crypto from 'node:crypto';
import { db, newId, sha256, settings } from './db.js';
import { config } from './config.js';
import { listDrives, counts } from './drives.js';
import { listHosts, bayName } from './hosts.js';
import { hostSummary } from './updates.js';
import { publicSchedule } from './schedules.js';
import { logger } from './log.js';
import { tlsState } from './tls.js';

const log = logger('integration');

export async function integrationState({ since = null } = {}) {
  const [drives, hosts, schedules, c, events] = await Promise.all([
    listDrives(), listHosts(), db.all('SELECT * FROM schedules ORDER BY name'), counts(),
    since
      ? db.all('SELECT id, ts, kind, level, drive_id, host_id, title, message FROM events WHERE ts >= ? ORDER BY ts DESC LIMIT 500', [since])
      : db.all('SELECT id, ts, kind, level, drive_id, host_id, title, message FROM events ORDER BY ts DESC LIMIT 50'),
  ]);
  const layouts = new Map(hosts.map((h) => [h.id, h.layout]));
  return {
    version: config.version,
    counts: c,
    drives: drives.map((d) => ({
      id: d.id, name: d.name, label: d.label, model: d.model, family: d.family, serial: d.serial, firmware: d.firmware, device: d.device,
      host_id: d.host_id, host_name: d.host_name, bay: bayName(layouts.get(d.host_id), d.id), type: d.type, protocol: d.protocol, capacity: d.capacity, location: d.location,
      grade: d.grade, reasons: d.reasons.filter((r) => r.level !== 'healthy').map((r) => r.text), smart_passed: d.smart_passed,
      trends: (d.trends || []).map((t) => ({ key: t.key, level: t.level, title: t.title, text: t.text, eta_days: t.eta_days, eta_grade: t.eta_grade })),
      temp: d.temp, power_on_hours: d.power_on_hours, power_cycles: d.power_cycles, wear_pct: d.wear_pct, spare_pct: d.spare_pct,
      bytes_written: d.bytes_written, test_running: d.test_running, tests_supported: d.tests_supported, test_remaining: d.test_remaining, test_kind: d.test_kind,
      last_test: d.last_test, warranty_until: d.warranty_until, missing: d.missing, asleep: d.asleep, last_seen: d.last_seen,
    })),
    hosts: await Promise.all(hosts.map(async (h) => {
      const u = h.local ? null : await hostSummary(await db.get('SELECT * FROM hosts WHERE id = ?', [h.id]));
      return {
        id: h.id, name: h.name, platform: h.platform, os: h.os, local: h.local, offline: h.offline, last_seen: h.last_seen, drive_count: h.drive_count, agent_version: h.agent_version,
        updates: u && u.pending != null ? { state: u.state, pending: u.pending, security: u.security, reboot: Boolean(u.reboot?.required), vulns: u.vulns.total, urgent: u.vulns.urgent, exploited: u.vulns.kev, checked_at: u.checked_at, score: u.posture?.score ?? null, grade: u.posture?.grade ?? null } : null,
      };
    })),
    schedules: schedules.map(publicSchedule).map((s) => ({ id: s.id, name: s.name, enabled: s.enabled, wake_drives: s.wake_drives, wake_after_days: s.wake_after_days, kind: s.kind, frequency: s.frequency, time: s.time, next_run: s.next_run, last_run: s.last_run })),
    events: events.reverse(),
  };
}

async function integrationKey() {
  let saved = await settings.get('ha_integration_key', null);
  const valid = saved && (await db.get('SELECT id FROM api_keys WHERE id = ? AND revoked = 0', [saved.id]));
  if (!valid) {
    const key = 'bdk_' + crypto.randomBytes(30).toString('base64url');
    const id = newId('k_');
    await db.run('INSERT INTO api_keys(id, name, prefix, key_hash, scope, created_by, created_at) VALUES(?,?,?,?,?,?,?)',
      [id, 'Home Assistant integration', key.slice(0, 10), sha256(key), 'control', 'system', Date.now()]);
    saved = { id, key };
    await settings.set('ha_integration_key', saved);
  }
  return saved.key;
}

export async function announceToHomeAssistant() {
  if (!config.isAddon) return;
  try {
    const key = await integrationKey();
    let host = os.hostname(); let slug = null;
    try {
      const info = await fetch('http://supervisor/addons/self/info', { headers: { Authorization: `Bearer ${process.env.SUPERVISOR_TOKEN}` }, signal: AbortSignal.timeout(5000) }).then((r) => r.json());
      if (info?.data?.hostname) host = info.data.hostname;
      // The host port Home Assistant publishes 8443 on (null: turned off), for moving browsers to HTTPS.
      const net = info?.data?.network;
      if (net && typeof net === 'object' && '8443/tcp' in net) tlsState.publicPort = Number(net['8443/tcp']) || null;
      if (info?.data?.slug) slug = info.data.slug;
    } catch { /* keep the container hostname */ }
    const res = await fetch('http://supervisor/discovery', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.SUPERVISOR_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ service: 'bmhdrives', config: { url: `http://${host}:${config.httpPort}`, api_key: key, ...(slug ? { ui_url: `homeassistant://hassio/ingress/${slug}` } : {}) } }),
      signal: AbortSignal.timeout(10000),
    });
    log.info(res.ok ? 'offered the BmhDrives integration to Home Assistant' : `Home Assistant refused discovery (${res.status})`);
  } catch (e) {
    log.warn(`discovery failed: ${e.message}`);
  }
}

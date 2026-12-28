// How the process starts: port, paths and how to reach Home Assistant.
// Everything else lives in the database and is edited in the app.
import fs from 'node:fs';
import path from 'node:path';

const env = process.env;

function readAddonOptions() {
  try { return JSON.parse(fs.readFileSync('/data/options.json', 'utf8')); } catch { return {}; }
}

const isAddon = Boolean(env.SUPERVISOR_TOKEN);
const opts = isAddon ? readAddonOptions() : {};
const dataDir = env.DATA_DIR || (isAddon ? '/data' : path.resolve('data'));
// Entries are separated by new lines, semicolons, or a comma before the next device path; a
// comma inside a device type (megaraid,0) stays. A Home Assistant list option arrives as an array.
const list = (s) => (Array.isArray(s) ? s : String(s || '').split(/[\n;]|,(?=\s*\/)/)).map((x) => String(x).trim()).filter(Boolean);

export const config = {
  isAddon,
  dataDir,
  httpPort: Number(env.HTTP_PORT || 8097),
  // HTTPS for agents and browsers, with BmhDrives' own certificate (or TLS_CERT/TLS_KEY). 0 turns it off.
  httpsPort: Number(env.HTTPS_PORT ?? (opts.https === false ? 0 : 8443)),
  ha: isAddon
    ? { url: 'http://supervisor/core', token: env.SUPERVISOR_TOKEN }
    : { url: (env.HA_URL || '').replace(/\/$/, ''), token: env.HA_TOKEN || '' },
  // Sign Home Assistant users in automatically when the app is opened through ingress.
  ingressSso: isAddon ? opts.ingress_sso !== false : false,
  // Updates of the machine BmhDrives runs on. In the Home Assistant app they come from Home Assistant itself
  // (Core, OS, Supervisor and apps); installing them also needs Allow Updates in the app's Configuration.
  // Elsewhere the server can't update its own machine: an updates-only agent there does. The two
  // LOCAL_UPDATES_* values are for the tests, with a stand-in for Home Assistant at HA_URL.
  localUpdates: isAddon || env.LOCAL_UPDATES_HA === 'test' ? 'homeassistant' : null,
  localUpdatesAllowed: isAddon ? opts.allow_updates !== false : env.LOCAL_UPDATES_ALLOW === 'test',
  // This machine's own drives are read directly (no agent). Turn off where the server can't see
  // the drives, or shouldn't (LOCAL_DRIVES=off).
  localDrives: (env.LOCAL_DRIVES ?? (opts.local_drives === false ? 'off' : 'on')) !== 'off',
  // A burn-in's write scan erases a drive: on this server's own drives only where this machine allows it
  // (WRITE_SCANS=allow, or write_scans in the Home Assistant app), as an agent's machine must too.
  localWriteScans: ['allow', 'on', 'yes', 'true', '1'].includes(String(env.WRITE_SCANS ?? (opts.write_scans === true ? 'allow' : '')).trim().toLowerCase()),
  // Drives the scan can't find, e.g. behind a RAID card: "/dev/sda:megaraid,0; /dev/sdb:sat"
  extraDevices: list(env.EXTRA_DEVICES || opts.extra_devices).map((s) => { const i = s.indexOf(':'); return i > 0 ? { name: s.slice(0, i), type: s.slice(i + 1) } : { name: s, type: null }; }),
  initialAdmin: {
    username: env.ADMIN_USERNAME || 'admin',
    password: env.ADMIN_PASSWORD || opts.admin_password || '',
  },
  // Usernames whose two-factor sign-in is turned off at start: the way back in for someone who lost their
  // phone and recovery codes when no other administrator can do it. Remove it again once they're in.
  resetTwoFactor: String(env.RESET_TWO_FACTOR || opts.reset_two_factor || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean),
  trustProxy: env.TRUST_PROXY === '1' || env.TRUST_PROXY === 'true',
  // The web app over HTTPS: browsers on plain HTTP move to the HTTPS port. WEB_HTTPS_ONLY=off turns it off
  // whatever Settings say (a way back in when HTTPS can't be reached). HTTPS_PUBLIC_PORT: the HTTPS port as
  // browsers reach it, when Docker publishes it on another port.
  webHttpsOff: ['off', '0', 'false'].includes(String(env.WEB_HTTPS_ONLY || '').toLowerCase()),
  httpsPublicPort: Number(env.HTTPS_PUBLIC_PORT) || null,
  logLevel: env.LOG_LEVEL || opts.log_level || 'info',
  agentDir: env.AGENT_DIR || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../agent'),
  webDir: env.WEB_DIR || path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../web/dist'),
  version: JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version,
};

fs.mkdirSync(config.dataDir, { recursive: true });

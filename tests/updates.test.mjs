// Host updates: the agent's readers for each package manager, CVSS scores, and end to end with a real
// server: update checks, OSV and CISA lookups (against a stand-in), the two-sided opt-in, a run with its
// output, Update all in turn, scheduled updates, and a real agent that installs updates (with a stand-in
// package manager) over HTTPS.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmhdrives-updates-'));
const port = 20500 + Math.floor(Math.random() * 2000);
const httpsPort = port + 2500;
const base = `http://127.0.0.1:${port}`;
let server; let admin; let serverLog = '';
let osv; let osvPort; const osvAsked = [];

process.env.BMHDRIVES_IMPORT_ONLY = '1';
process.env.BMHDRIVES_URL = 'http://10.0.0.2:8097';
process.env.BMHDRIVES_ENROLL = 'bde_test';
process.env.BMHDRIVES_STATE = path.join(tmp, 'import-state');
const agent = await import(path.join(root, 'bmhdrives/agent/agent.js'));
const upd = await import(path.join(root, 'bmhdrives/server/src/updates.js'));

async function call(p, { method = 'GET', body, token } = {}) {
  const res = await fetch(base + p, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = null; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const until = async (fn, ms = 20000) => { const end = Date.now() + ms; for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 250)); } };

// ---- readers -------------------------------------------------------------------------------------------
test('apt: pending updates, and which come from a security repository (Debian and Ubuntu)', () => {
  const p = agent.parseAptSim(`NOTE: This is only a simulation!
Inst libssl3 [3.0.11-1~deb12u1] (3.0.11-1~deb12u2 Debian-Security:12/stable-security [amd64])
Inst libc6 [2.35-0ubuntu3.4] (2.35-0ubuntu3.5 Ubuntu:22.04/jammy-updates, Ubuntu:22.04/jammy-security [amd64]) []
Inst linux-image-6.1.0-22-amd64 (6.1.94-1 Debian:12.6/stable [amd64])
Conf libssl3 (3.0.11-1~deb12u2 Debian-Security:12/stable-security [amd64])`);
  assert.equal(p.length, 3);
  assert.deepEqual(p.map((x) => x.security), [true, true, false]);
  assert.equal(p[0].from, '3.0.11-1~deb12u1');
  assert.equal(p[2].from, null, 'a new package (a new kernel)');
  const d = agent.parseDpkg('libssl3:amd64\t3.0.11-1~deb12u1\topenssl\t3.0.11-1~deb12u1\tii \nold\t1.0\told\t1.0\trc \nbash\t5.2.15-2+b2\tbash (5.2.15-2)\t5.2.15-2\tii ');
  assert.deepEqual(d.map((x) => [x.name, x.source, x.source_version]), [['libssl3', 'openssl', '3.0.11-1~deb12u1'], ['bash', 'bash', '5.2.15-2']]);
});

test('dnf, apk, pacman, zypper, macOS, Windows and TrueNAS readers', () => {
  assert.deepEqual(agent.parseDnfCheck('Last metadata expiration check: 0:01:02 ago.\nopenssl-libs.x86_64   1:3.0.7-27.el9   baseos\nkernel.x86_64  5.14.0-427.el9  baseos\nObsoleting Packages\nfoo.noarch 1-1 appstream').map((x) => x.name), ['openssl-libs', 'kernel']);
  const adv = agent.parseDnfAdvisories('CVE-2024-0727 Moderate/Sec.  openssl-libs-1:3.0.7-27.el9.x86_64\nALSA-2024:2447 Important/Sec. kernel-5.14.0-427.13.1.el9_4.x86_64\nRHBA-2024:1 bugfix  tzdata-2024a-1.el9.noarch');
  assert.deepEqual(adv.map((a) => [a.package, a.severity, a.security, a.cve]), [['openssl-libs', 'moderate', true, 'CVE-2024-0727'], ['kernel', 'important', true, null], ['tzdata', null, false, null]]);
  assert.equal(agent.rpmName('python3-libs-3.9.18-3.el9.x86_64'), 'python3-libs');
  assert.deepEqual(agent.parseApkUpgradable('Installed:  Available:\nbusybox-1.36.1-r2 < 1.36.1-r5\npy3-foo-bar-2.0-r0 < 2.1-r0').map((x) => [x.name, x.from, x.to]), [['busybox', '1.36.1-r2', '1.36.1-r5'], ['py3-foo-bar', '2.0-r0', '2.1-r0']]);
  assert.deepEqual(agent.parseApkInstalled('C:Q1abc\nP:musl\nV:1.2.4-r2\no:musl\n\nP:libcrypto3\nV:3.1.4-r5\no:openssl\n').map((x) => [x.name, x.source]), [['musl', 'musl'], ['libcrypto3', 'openssl']]);
  assert.deepEqual(agent.parseCheckupdates('linux 6.6.1.arch1-1 -> 6.6.2.arch1-1\n').map((x) => x.to), ['6.6.2.arch1-1']);
  assert.equal(agent.parseZypperTable('S | Repository | Name | Current Version | Available Version | Arch\n--+---+---+---+---+---\nv | repo-oss | curl | 8.0-1 | 8.1-1 | x86_64')[0]['available version'], '8.1-1');
  const mac = agent.parseSoftwareUpdate('Software Update found the following new or updated software:\n* Label: Command Line Tools for Xcode-15.3\n\tTitle: Command Line Tools for Xcode, Version: 15.3, Size: 707047K, Recommended: YES, \n* Label: macOS Sonoma 14.4.1-23E224\n\tTitle: macOS Sonoma 14.4.1, Version: 14.4.1, Size: 1234567K, Recommended: YES, Action: restart, ');
  assert.deepEqual(mac.map((x) => [x.label, x.restart, x.security]), [['Command Line Tools for Xcode-15.3', false, false], ['macOS Sonoma 14.4.1-23E224', true, true]]);
  const win = agent.parseWindows('\uFEFF{"updates":{"title":"2024-05 Cumulative Update (KB5037771)","kb":["5037771"],"severity":"Critical","categories":["Security Updates"],"cves":["CVE-2024-30051","x"],"reboot":true,"eula":true},"reboot_pending":false}');
  assert.equal(win.updates.length, 1);
  assert.deepEqual([win.updates[0].to, win.updates[0].security, win.updates[0].cves, win.updates[0].severity], ['KB5037771', true, ['CVE-2024-30051'], 'critical']);
  assert.deepEqual(agent.parseTrueNAS('{"status":"AVAILABLE","version":"24.10.2"}'), { current: null, latest: '24.10.2' });
  assert.deepEqual(agent.parseTrueNAS('{"status":"UNAVAILABLE"}'), { current: null, latest: null });
  assert.deepEqual(agent.parseTrueNAS('{"status":{"current_version":{"version":"25.04.1"},"new_version":{"version":"25.04.2"}}}'), { current: '25.04.1', latest: '25.04.2' });
  assert.ok(agent.versionCompare('6.8.12-5-pve', '6.8.12-4-pve') > 0);
});

test('which package manager, and whether BmhDrives may install with it', () => {
  const rel = (t) => agent.osRelease(t);
  const none = () => false;
  assert.equal(agent.detectManager({ platform: 'proxmox', rel: rel('ID=debian\nVERSION_ID="12"'), hasCmd: none }).proxmox, true);
  assert.deepEqual(agent.detectManager({ platform: 'linux', rel: rel('ID=alpine'), hasCmd: none }).modes, ['all'], 'Alpine has no separate security updates');
  assert.equal(agent.detectManager({ platform: 'linux', rel: rel('ID="rocky"\nID_LIKE="rhel centos fedora"'), hasCmd: (c) => c === 'dnf' }).manager, 'dnf');
  assert.equal(agent.detectManager({ platform: 'truenas', container: true, rel: rel('ID=debian'), hasCmd: none }).manager, 'truenas', 'TrueNAS updates itself, also with the agent in Docker');
  const nas = agent.detectManager({ platform: 'truenas', rel: rel('ID=debian'), hasCmd: none });
  assert.deepEqual([nas.manager, nas.installs], ['truenas', false], 'TrueNAS: report only, never apt');
  assert.equal(agent.detectManager({ platform: 'linux', rel: rel('ID=debian'), container: true, hasCmd: none }).supported, false, 'a Docker agent can’t see the host’s packages');
  assert.equal(agent.detectManager({ platform: 'linux', rel: rel('ID=arch'), hasCmd: none }).installs, false);
  assert.equal(agent.ecosystemFor(rel('ID=ubuntu\nVERSION_ID="24.04"\nVERSION="24.04.1 LTS (Noble Numbat)"')), 'Ubuntu:24.04:LTS');
  assert.equal(agent.ecosystemFor(rel('ID=debian\nVERSION_ID="12"')), 'Debian:12');
  assert.equal(agent.ecosystemFor(rel('ID=alpine\nVERSION_ID=3.20.3')), 'Alpine:v3.20');
});

test('update commands are fixed: package names from the check only, and nothing that reads as an option or shell', () => {
  const sec = agent.updateCommand({ manager: 'apt' }, 'security', ['libssl3', 'bad;rm -rf /', '-o', 'openssl']);
  assert.equal(sec[0], 'sh');
  assert.match(sec[2], /install --only-upgrade "\$@"$/, 'the names are arguments, never shell text');
  assert.deepEqual(sec.slice(4), ['libssl3', 'openssl']);
  assert.match(agent.updateCommand({ manager: 'apt', proxmox: true }, 'all')[2], /dist-upgrade/, 'Proxmox needs dist-upgrade');
  assert.match(agent.updateCommand({ manager: 'apt' }, 'all')[2], /upgrade --with-new-pkgs/);
  assert.match(agent.updateCommand({ manager: 'apt' }, 'all')[2], /--force-confold/, 'existing config files are kept');
  assert.deepEqual(agent.updateCommand({ manager: 'dnf' }, 'security'), ['dnf', '-y', 'upgrade', '--security']);
  assert.equal(agent.updateCommand({ manager: 'apt' }, 'security', []), null);
});

test('CVSS 3 scores and severities from OSV records', () => {
  assert.equal(upd.cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H'), 9.8);
  assert.equal(upd.cvss3('CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H'), 10);
  assert.equal(upd.cvss3('CVSS:3.1/AV:L/AC:L/PR:L/UI:N/S:U/C:H/I:N/A:N'), 5.5);
  assert.equal(upd.cvss3('CVSS:3.0/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N'), 3.1);
  assert.equal(upd.cvss3('nonsense'), null);
  const s = upd.summarizeVuln({ id: 'UBUNTU-CVE-2024-1', aliases: ['CVE-2024-1'], severity: [{ type: 'Ubuntu', score: 'medium' }], affected: [{ package: { name: 'curl', ecosystem: 'Ubuntu:22.04:LTS' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '7.81.0-1ubuntu1.16' }] }] }] });
  assert.deepEqual([s.severity, s.aliases, s.affected[0].fixed], ['medium', ['CVE-2024-1'], '7.81.0-1ubuntu1.16']);
});

test('a fix is matched to the host’s own release: a Debian 12 fix never counts for Debian 13', () => {
  const d = upd.summarizeVuln({ id: 'DEBIAN-CVE-2024-45491', affected: [
    { package: { name: 'expat', ecosystem: 'Debian:12' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '2.5.0-1+deb12u6' }] }] },
    { package: { name: 'expat', ecosystem: 'Debian:13' }, ranges: [{ events: [{ introduced: '0' }] }] },
  ] });
  assert.equal(upd.affectedFor(d, 'expat', 'Debian:12').fixed, '2.5.0-1+deb12u6');
  assert.equal(upd.affectedFor(d, 'expat', 'Debian:13').fixed ?? null, null, 'no fix for trixie yet');
  assert.equal(upd.affectedFor(d, 'expat', 'Debian:14'), null, 'another release’s entry is never borrowed');
  assert.equal(upd.summarizeVuln({ id: 'DEBIAN-CVE-1', affected: [{ package: { name: 'glibc', ecosystem: 'Debian:13' }, ecosystem_specific: { urgency: 'unimportant' } }] }).affected[0].urgency, 'unimportant');
  const long = upd.summarizeVuln({ id: 'X', summary: 'word '.repeat(80) }).summary;
  assert.ok(long.length <= 300 && long.endsWith('word…'), long.slice(-20));
  const whole = upd.summarizeVuln({ id: 'GHSA-1', affected: [{ package: { name: 'left-pad', ecosystem: 'npm' }, ranges: [{ events: [{ introduced: '0' }, { fixed: '1.3.0' }] }] }] });
  assert.equal(upd.affectedFor(whole, 'left-pad', 'npm').fixed, '1.3.0');
});

test('why a restart is needed, short: several kernels read as one new kernel', async () => {
  const { shortRestart } = await import(path.join(root, 'bmhdrives/server/src/posture.js'));
  assert.equal(shortRestart('Updated: proxmox-kernel-6.8.12-4-pve-signed, proxmox-kernel-6.8.12-5-pve-signed, proxmox-kernel-6.14.8-2-pve-signed, proxmox-kernel-6.14.11-1-pve-signed'), 'A new kernel is installed');
  assert.equal(shortRestart('Updated: linux-image-6.1.0-28-amd64, libc6'), 'A new kernel is installed, and libc6 updated');
  assert.equal(shortRestart('Updated: libc6, dbus, systemd, libssl3'), 'Updated: libc6, dbus and 2 other packages');
  assert.equal(shortRestart('Kernel 6.8 is installed; 6.5 is running'), 'Kernel 6.8 is installed; 6.5 is running');
});

test('a virtual machine’s own disks are known as virtual', async () => {
  const { isVirtual } = await import(path.join(root, 'bmhdrives/server/src/drives.js'));
  for (const m of ['QEMU QEMU HARDDISK', 'VBOX HARDDISK', 'VMware Virtual disk', 'Virtual HD', 'Msft Virtual Disk']) assert.equal(isVirtual({ model: m }), true, m);
  for (const m of ['WDC WD40EZAZ-00SF3B0', 'Samsung SSD 980 PRO 1TB', 'ST8000NM0055-1RM112', '', null]) assert.equal(isVirtual({ model: m }), false, String(m));
});

// ---- end to end ----------------------------------------------------------------------------------------
const VULNS = {
  'DEBIAN-CVE-2024-1111': { id: 'DEBIAN-CVE-2024-1111', modified: '2024-06-01T00:00:00Z', upstream: ['CVE-2024-1111'], summary: 'openssl: a remote crash', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H' }], affected: [{ package: { name: 'openssl', ecosystem: 'Debian:12' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, { fixed: '3.0.11-1~deb12u2' }] }] }] },
  'DEBIAN-CVE-2024-9999': { id: 'DEBIAN-CVE-2024-9999', modified: '2024-06-01T00:00:00Z', upstream: ['CVE-2024-9999'], summary: 'badpkg: a hole in the new version', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }], affected: [{ package: { name: 'badpkg', ecosystem: 'Debian:12' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '1.1' }] }] }] },
  // Debian rates this one unimportant for bookworm: left out of the list and the counts.
  'DEBIAN-CVE-2019-0001': { id: 'DEBIAN-CVE-2019-0001', modified: '2024-01-01T00:00:00Z', upstream: ['CVE-2019-0001'], summary: 'bash: only on another libc', severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H' }], affected: [{ package: { name: 'bash', ecosystem: 'Debian:12' }, ecosystem_specific: { urgency: 'unimportant' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }] }] },
  'DEBIAN-CVE-2023-2222': { id: 'DEBIAN-CVE-2023-2222', modified: '2024-01-01T00:00:00Z', upstream: ['CVE-2023-2222'], summary: 'zlib: a minor issue', affected: [{ package: { name: 'zlib', ecosystem: 'Debian:12' }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }] }] }] },
};
before(async () => {
  osv = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      if (req.url === '/kev.json') { res.end(JSON.stringify({ vulnerabilities: [{ cveID: 'CVE-2024-1111' }, { cveID: 'CVE-2024-9999' }] })); return; }
      if (req.url === '/v1/querybatch') {
        const q = JSON.parse(body).queries;
        osvAsked.push(...q);
        // Like osv.dev: openssl's hole is fixed in 3.0.11-1~deb12u2; badpkg's new version 1.1 brings in an exploited one.
        res.end(JSON.stringify({ results: q.map((x) => ({ vulns: x.package.name === 'openssl' && x.version !== '3.0.11-1~deb12u2' ? [{ id: 'DEBIAN-CVE-2024-1111', modified: VULNS['DEBIAN-CVE-2024-1111'].modified }] : x.package.name === 'zlib' ? [{ id: 'DEBIAN-CVE-2023-2222', modified: VULNS['DEBIAN-CVE-2023-2222'].modified }] : x.package.name === 'bash' ? [{ id: 'DEBIAN-CVE-2019-0001', modified: VULNS['DEBIAN-CVE-2019-0001'].modified }] : x.package.name === 'badpkg' && x.version === '1.1' ? [{ id: 'DEBIAN-CVE-2024-9999', modified: VULNS['DEBIAN-CVE-2024-9999'].modified }] : [] })) }));
        return;
      }
      const m = /^\/v1\/vulns\/(.+)$/.exec(req.url);
      if (m && VULNS[decodeURIComponent(m[1])]) { res.end(JSON.stringify(VULNS[decodeURIComponent(m[1])])); return; }
      res.statusCode = 404; res.end('{}');
    });
  });
  await new Promise((r) => osv.listen(0, '127.0.0.1', r));
  osvPort = osv.address().port;
  server = spawn(process.execPath, ['--no-warnings', 'src/index.js'], {
    cwd: path.join(root, 'bmhdrives/server'),
    env: { ...process.env, BMHDRIVES_IMPORT_ONLY: '', HTTP_PORT: String(port), HTTPS_PORT: String(httpsPort), DATA_DIR: path.join(tmp, 'data'), SMARTCTL: path.join(root, 'tools/fake-smartctl.mjs'), FAKE_STATE: path.join(tmp, 'fake.json'), FAKE_DRIVES: '/dev/sda', LOG_LEVEL: 'warn', ADMIN_PASSWORD: 'start-secret-pw', SUPERVISOR_TOKEN: '', UPDATES_TICK_MS: '500', HOST_AGENT_INSTALL: 'off', OSV_URL: `http://127.0.0.1:${osvPort}`, KEV_URL: `http://127.0.0.1:${osvPort}/kev.json` },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (b) => { serverLog += b; }); server.stderr.on('data', (b) => { serverLog += b; });
  await until(async () => (await fetch(`${base}/health`).catch(() => null))?.ok).catch((e) => { throw new Error(`${e.message}: ${serverLog}`); });
  const login = await call('/api/auth/login', { method: 'POST', body: { username: 'admin', password: 'start-secret-pw' } });
  assert.equal(login.status, 200, JSON.stringify(login.data) + serverLog);
  admin = login.data.token;
  const pw = await call('/api/me/password', { method: 'POST', token: admin, body: { current: 'start-secret-pw', next: 'fresh-secret-pw-2' } });
  assert.equal(pw.status, 200, JSON.stringify(pw.data));
});
after(() => { server?.kill(); osv?.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const PW = 'fresh-secret-pw-2';
const agentInfo = (extra = {}) => ({ version: '0.6.0', caps: ['update', 'tls', 'reading', 'power', 'packages'], url: `https://127.0.0.1:${httpsPort}`, pinned: true, trusted: true, managed: 'systemd', updates_allowed: true, drives: false, ...extra });
async function newHost(name, info = agentInfo()) {
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name } });
  const key = made.data.key;
  const r = await call('/api/agent/report', { method: 'POST', token: key, body: { drives: [], system: { hostname: name, platform: 'linux', os: 'Debian GNU/Linux 12 (bookworm)' }, agent_version: '0.6.0', agent: info } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { id: made.data.host.id, key };
}
const CHECK = {
  manager: 'apt', supported: true, installs: true, modes: ['security', 'all'], allowed: true, ecosystem: 'Debian:12', virt: { kind: 'container', type: 'lxc' },
  os: { id: 'debian', version: '12', name: 'Debian GNU/Linux 12 (bookworm)' }, reboot: { required: false },
  pending: [{ name: 'libssl3', from: '3.0.11-1~deb12u1', to: '3.0.11-1~deb12u2', repo: 'Debian-Security:12/stable-security', security: true }, { name: 'tzdata', from: '2024a-0+deb12u1', to: '2024b-0+deb12u1', repo: 'Debian:12/stable-updates', security: false }],
  installed_hash: 'aaaabbbbccccdddd',
};
const INSTALLED = [{ name: 'libssl3', version: '3.0.11-1~deb12u1', source: 'openssl', source_version: '3.0.11-1~deb12u1' }, { name: 'zlib1g', version: '1:1.2.13.dfsg-1', source: 'zlib', source_version: '1:1.2.13.dfsg-1' }, { name: 'bash', version: '5.2.15-2+b2', source: 'bash', source_version: '5.2.15-2' }];

let box;
test('an update check: pending and security updates, the installed list when it changes, OSV and CISA', async () => {
  box = await newHost('web-ct');
  const first = await call('/api/agent/updates', { method: 'POST', token: box.key, body: CHECK });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.want_installed, true, 'the server asks for the list it doesn’t have');
  assert.equal(first.data.check_hours, 6);
  assert.equal((await call('/api/agent/updates', { method: 'POST', token: box.key, body: { ...CHECK, installed: INSTALLED } })).data.want_installed, false);
  const d = await until(async () => { const x = (await call(`/api/hosts/${box.id}/updates`, { token: admin })).data; return x.vulns_total === 2 && x; });
  assert.equal(d.summary.state, 'vulnerable', 'a high-severity CVE with a fix, on CISA’s list');
  assert.equal(d.summary.pending, 2); assert.equal(d.summary.security, 1);
  assert.equal(d.summary.virt.kind, 'container');
  const [ssl, zlib] = d.vulns;
  assert.deepEqual([ssl.vuln_id, ssl.package, ssl.severity, ssl.kev, ssl.fixed, ssl.fix_pending], ['DEBIAN-CVE-2024-1111', 'openssl', 'high', true, '3.0.11-1~deb12u2', true]);
  assert.deepEqual([zlib.package, zlib.fixed, zlib.fix_pending], ['zlib', null, false], 'no fix yet');
  assert.equal(d.summary.vulns_hidden, 1, 'the one Debian rates unimportant is counted as left out');
  assert.ok(!d.vulns.some((v) => v.package === 'bash'));
  assert.ok(osvAsked.every((q) => q.package.ecosystem === 'Debian:12' && !JSON.stringify(q).includes('web-ct')), 'only package names and versions leave the server');
  assert.ok(osvAsked.some((q) => q.package.name === 'openssl' && q.version === '3.0.11-1~deb12u1'), 'source packages and their versions');
  const n = osvAsked.length;
  await call('/api/agent/updates', { method: 'POST', token: box.key, body: CHECK });
  await new Promise((r) => setTimeout(r, 800));
  assert.equal(osvAsked.length, n, 'answers are cached');
  const all = (await call('/api/updates', { token: admin })).data;
  assert.equal(all.hosts.find((h) => h.id === box.id).state, 'vulnerable');
  assert.ok(all.counts.vulnerable >= 1);
  const ev = (await call('/api/events?limit=50', { token: admin })).data.events.map((e) => e.title);
  assert.ok(ev.some((t) => /1 security update waiting on web-ct/.test(t)), ev.join('\n'));
});

test('an update needs both sides to allow it, the HTTPS agent, the host’s name typed, and admin', async () => {
  const run = (body, token = admin) => call(`/api/hosts/${box.id}/os-update`, { method: 'POST', token, body: { password: PW, ...body } });
  // A new host starts with Install From BmhDrives on; turned off, installs are refused.
  assert.equal((await call(`/api/hosts/${box.id}/updates`, { token: admin })).data.policy.allow, true);
  assert.equal((await call(`/api/hosts/${box.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: false } })).status, 200);
  let r = await run({ mode: 'security', confirm: 'web-ct' });
  assert.equal(r.status, 409); assert.match(r.data.error, /off for this host/);
  const pol = await call(`/api/hosts/${box.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  assert.equal(pol.status, 200, JSON.stringify(pol.data));
  r = await run({ mode: 'security', confirm: 'web' });
  assert.equal(r.status, 400); assert.match(r.data.error, /Type the host’s name/);
  r = await run({ mode: 'sideways', confirm: 'web-ct' });
  assert.equal(r.status, 400);
  // An operator can check but not run.
  await call('/api/users', { method: 'POST', token: admin, body: { username: 'op', name: 'Op', role: 'operator', password: 'operator-pass-1', must_change: false } });
  const op = (await call('/api/auth/login', { method: 'POST', body: { username: 'op', password: 'operator-pass-1' } })).data.token;
  assert.equal((await run({ mode: 'security', confirm: 'web-ct' }, op)).status, 403);
  assert.equal((await call(`/api/hosts/${box.id}/updates/check`, { method: 'POST', token: op })).status, 200);
  // A machine that doesn't allow it itself, or an agent on plain HTTP, is refused even when allowed here.
  const plain = await newHost('plain-vm', agentInfo({ url: `http://127.0.0.1:${port}`, trusted: false }));
  await call('/api/agent/updates', { method: 'POST', token: plain.key, body: CHECK });
  await call(`/api/hosts/${plain.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  assert.match((await call(`/api/hosts/${plain.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'all', confirm: 'plain-vm' } })).data.error, /plain HTTP/);
  const shy = await newHost('shy-vm', agentInfo({ updates_allowed: false }));
  await call('/api/agent/updates', { method: 'POST', token: shy.key, body: { ...CHECK, allowed: false } });
  await call(`/api/hosts/${shy.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  assert.match((await call(`/api/hosts/${shy.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'all', confirm: 'shy-vm' } })).data.error, /machine hasn’t allowed updates/);
});

test('a run: the agent picks it up, sends its output (a resend isn’t doubled), and the result', async () => {
  const poll0 = await call('/api/agent/poll?wait=0', { token: box.key }); // the operator's check
  for (const c of poll0.data.commands) await call('/api/agent/result', { method: 'POST', token: box.key, body: { id: c.id, ok: true, message: 'Checking' } });
  const r = await call(`/api/hosts/${box.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'security', reboot: 'if-needed', confirm: 'web-ct' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal((await call(`/api/hosts/${box.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'all', confirm: 'web-ct' } })).status, 409, 'one at a time');
  const got = await call('/api/agent/poll?wait=0', { token: box.key });
  const cmd = got.data.commands.find((c) => c.action === 'os_update');
  assert.deepEqual(cmd.args, { run: r.data.run.id, mode: 'security', reboot: 'if-needed' }, 'only which updates and whether to restart');
  await call('/api/agent/result', { method: 'POST', token: box.key, body: { id: cmd.id, ok: true, message: 'Started security updates' } });
  const run = () => call(`/api/update-runs/${r.data.run.id}`, { token: admin });
  assert.equal((await run()).data.run.status, 'running');
  const prog = (b) => call('/api/agent/os-update', { method: 'POST', token: box.key, body: { run: r.data.run.id, ...b } });
  await prog({ offset: 0, log: 'Reading package lists...\n' });
  await prog({ offset: 0, log: 'Reading package lists...\n' });
  await prog({ offset: 25, log: 'Unpacking libssl3 ...\n' });
  assert.equal((await run()).data.run.log, 'Reading package lists...\nUnpacking libssl3 ...\n');
  const fin = await prog({ offset: 47, log: '', done: true, exit: 0, ok: true, pending: 1, security: 0, reboot_required: true, reboot: 'in a minute' });
  assert.equal(fin.data.reboot, true);
  const done = (await run()).data.run;
  assert.deepEqual([done.status, done.after_pending, done.after_security, done.reboot_required, done.exit_code], ['done', 1, 0, 1, 0]);
  assert.match(done.message, /Restarting/);
  const ev = (await call('/api/events?limit=50', { token: admin })).data.events.map((e) => e.title);
  assert.ok(ev.includes('Security updates installed on web-ct'));
  const audit = (await call('/api/audit', { token: admin })).data.items.map((e) => e.summary).join('\n');
  assert.match(audit, /Started security updates on web-ct, restarting if needed/);
  assert.match(audit, /web-ct: allowed updates from BmhDrives/);
  // A refused start fails the run with the agent's reason.
  const r2 = await call(`/api/hosts/${box.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'all', confirm: 'web-ct' } });
  const c2 = (await call('/api/agent/poll?wait=0', { token: box.key })).data.commands.find((c) => c.action === 'os_update');
  await call('/api/agent/result', { method: 'POST', token: box.key, body: { id: c2.id, ok: false, message: 'An update is already running on this machine.' } });
  await until(async () => (await call(`/api/update-runs/${r2.data.run.id}`, { token: admin })).data.run.status === 'failed');
});

test('Update all: a plan, the count typed, one host at a time, stopping at a failure', async () => {
  const a = await newHost('batch-a'); const b = await newHost('batch-b'); const c = await newHost('batch-c');
  for (const h of [a, b, c]) {
    await call('/api/agent/updates', { method: 'POST', token: h.key, body: CHECK });
    await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  }
  const ids = [a.id, b.id, c.id];
  const plan = (await call(`/api/updates/plan?mode=security&hosts=${ids.join(',')}`, { token: admin })).data;
  assert.deepEqual(plan.ready.map((x) => x.name), ['batch-a', 'batch-b', 'batch-c']);
  assert.equal((await call('/api/updates/run', { method: 'POST', token: admin, body: { password: PW, mode: 'security', hosts: ids, confirm: '2' } })).status, 400);
  const out = await call('/api/updates/run', { method: 'POST', token: admin, body: { password: PW, mode: 'security', hosts: ids, parallel: 1, stop_on_failure: true, confirm: '3' } });
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.deepEqual([out.data.started, out.data.waiting], [1, 2]);
  const first = (await call('/api/agent/poll?wait=0', { token: a.key })).data.commands.find((x) => x.action === 'os_update');
  assert.ok(first);
  assert.equal((await call('/api/agent/poll?wait=0', { token: b.key })).data.commands.length, 0, 'the next waits its turn');
  await call('/api/agent/result', { method: 'POST', token: a.key, body: { id: first.id, ok: true, message: 'Started' } });
  await call('/api/agent/os-update', { method: 'POST', token: a.key, body: { run: first.args.run, offset: 0, log: 'ok\n', done: true, exit: 0, ok: true, pending: 1, security: 0 } });
  const second = await until(async () => (await call('/api/agent/poll?wait=0', { token: b.key })).data.commands.find((x) => x.action === 'os_update'));
  await call('/api/agent/result', { method: 'POST', token: b.key, body: { id: second.id, ok: true, message: 'Started' } });
  await call('/api/agent/os-update', { method: 'POST', token: b.key, body: { run: second.args.run, offset: 0, log: 'E: broken\n', done: true, exit: 100, ok: false } });
  const runs = await until(async () => {
    const d = (await call(`/api/hosts/${c.id}/updates`, { token: admin })).data.runs;
    return d[0]?.status === 'cancelled' && d;
  });
  assert.match(runs[0].message, /earlier host in this batch failed/);
  assert.equal((await call('/api/agent/poll?wait=0', { token: c.key })).data.commands.length, 0);
});

test('allowing installs asks for the password, installs refuse API keys, and keeps viewers out of the vulnerability list', async () => {
  const h = await newHost('guarded-vm');
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: CHECK });
  const put = (body, token = admin) => call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token, body });
  assert.equal((await put({ allow: false })).status, 200, 'on for a new host; turning it off needs no password');
  assert.match((await put({ allow: true })).data.error, /Enter your password/);
  assert.match((await put({ allow: true, password: 'not-it' })).data.error, /incorrect/);
  assert.equal((await put({ allow: true, password: PW })).status, 200);
  assert.equal((await put({ allow: false })).status, 200, 'turning it off needs no password');
  await put({ allow: true, password: PW });
  const go = (body, token = admin) => call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token, body: { mode: 'security', confirm: 'guarded-vm', ...body } });
  assert.match((await go({ confirm: 'someone-else' })).data.error, /Type the host’s name/);
  // A control API key is an operator at most, so it can't reach these at all.
  const key = (await call('/api/keys', { method: 'POST', token: admin, body: { name: 'ha', scope: 'control', confirm_password: PW } })).data.key;
  assert.equal((await go({ password: PW }, key)).status, 403);
  assert.equal((await put({ allow: false }, key)).status, 403);
  assert.equal((await call('/api/updates/run', { method: 'POST', token: key, body: { mode: 'security', hosts: [h.id], confirm: '1' } })).status, 403);
  // A viewer sees drives and hosts but not which hosts are vulnerable.
  await call('/api/users', { method: 'POST', token: admin, body: { username: 'vw', name: 'Vw', role: 'viewer', password: 'viewer-pass-1', must_change: false } });
  const vw = (await call('/api/auth/login', { method: 'POST', body: { username: 'vw', password: 'viewer-pass-1' } })).data.token;
  assert.equal((await call('/api/updates', { token: vw })).status, 403);
  assert.equal((await call(`/api/hosts/${h.id}/updates`, { token: vw })).status, 403);
  // Nor in the notification lists: the update and vulnerability notifications are left out for viewers.
  const kinds = (list) => new Set(list.map((e) => e.kind));
  const UPDATE_KINDS = ['updates_security', 'vuln_found', 'update_run', 'updates_available', 'reboot_needed'];
  const adminKinds = kinds((await call('/api/events?limit=500', { token: admin })).data.events);
  assert.ok(UPDATE_KINDS.some((k) => adminKinds.has(k)), 'operators and administrators see them');
  const viewerKinds = kinds((await call('/api/events?limit=500', { token: vw })).data.events);
  assert.ok(!UPDATE_KINDS.some((k) => viewerKinds.has(k)), [...viewerKinds].join(','));
  const recentKinds = kinds((await call('/api/overview', { token: vw })).data.recent);
  assert.ok(!UPDATE_KINDS.some((k) => recentKinds.has(k)));
  const audit = (await call('/api/audit?limit=50', { token: admin })).data;
  assert.ok(JSON.stringify(audit).includes('Wrong password when confirming updates'));
});

test('a machine set to security updates only, or never to restart, holds to that whatever BmhDrives asks', async () => {
  const h = await newHost('strict-vm', agentInfo({ allowed_modes: ['security'], reboots: false }));
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { ...CHECK, allowed_modes: ['security'], reboots: false } });
  await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  const r = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'all', confirm: 'strict-vm' } });
  assert.match(r.data.error, /only security updates/);
  const s = (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data.summary;
  assert.deepEqual(s.allowed_modes, ['security']); assert.equal(s.reboots, false);
});

test('scheduled updates: they need updates allowed, start on time, and say when they skipped', async () => {
  const h = await newHost('auto-vps');
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: CHECK });
  // A second host whose new versions carry a known exploited hole: its scheduled run holds back.
  const held = await newHost('held-vps');
  const BAD = { ...CHECK, installed_hash: 'eeeeffff00001111', pending: [{ name: 'badpkg', from: '1.0', to: '1.1', repo: 'Debian-Security:12/stable-security', security: true }] };
  await call('/api/agent/updates', { method: 'POST', token: held.key, body: BAD });
  await call('/api/agent/updates', { method: 'POST', token: held.key, body: { ...BAD, installed: [{ name: 'badpkg', version: '1.0', source: 'badpkg', source_version: '1.0' }] } });
  // A minute from now, at the start of that minute: kept well clear of the boundary, so the requests
  // below can't take it into the past (which made this test fail about once in 60 runs).
  let at = new Date(Date.now() + 60000);
  if (at.getSeconds() > 45) at = new Date(at.getTime() + 20000);
  const time = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const auto = { enabled: true, mode: 'all', reboot: 'never', frequency: 'daily', time };
  assert.equal((await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: false } })).status, 200);
  assert.equal((await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: false, auto } })).status, 400, 'allowed first');
  const p = await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true, auto } });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  assert.equal((await call(`/api/hosts/${held.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true, auto: { ...auto, mode: 'security' } } })).status, 200);
  assert.ok(p.data.policy.next_auto > Date.now() && p.data.policy.next_auto <= at.getTime() + 1000);
  const cmd = await until(async () => (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'os_update'), 75000);
  assert.deepEqual([cmd.args.mode, cmd.args.reboot], ['all', 'never']);
  const d = (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data;
  assert.equal(d.runs[0].source, 'auto');
  assert.equal(d.policy.last_auto_result, 'Started');
  assert.ok(d.policy.next_auto > Date.now() + 23 * 3600000, 'then the same time tomorrow');
  const hd = await until(async () => { const x = (await call(`/api/hosts/${held.id}/updates`, { token: admin })).data; return x.runs[0]?.status === 'failed' && x; }, 30000);
  assert.equal(hd.runs[0].status, 'failed');
  assert.match(hd.runs[0].message, /Held back.*CVE-2024-9999 in badpkg/);
  assert.ok(!(await call('/api/agent/poll?wait=0', { token: held.key })).data.commands.some((c) => c.action === 'os_update'), 'nothing sent to the host');
  const ev = (await call('/api/events?limit=50', { token: admin })).data.events.map((e) => e.title);
  assert.ok(ev.includes('Updates held back on held-vps: the new versions carry vulnerabilities'), ev.join('\n'));
  assert.ok(!ev.includes('Scheduled updates skipped on held-vps'), 'one notice, not two');
  // By hand: held the same way, with what holds it, unless Install Anyway.
  await call(`/api/hosts/${held.id}/update-policy`, { method: 'PUT', token: admin, body: { auto: { enabled: false } } });
  const go = (extra = {}) => call(`/api/hosts/${held.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'security', confirm: 'held-vps', password: PW, ...extra } });
  const r1 = await go();
  assert.equal(r1.status, 409); assert.match(r1.data.error, /Held back/); assert.equal(r1.data.held[0].id, 'CVE-2024-9999');
  const r2 = await go({ anyway: true });
  assert.equal(r2.status, 200, JSON.stringify(r2.data));
  assert.ok((await call('/api/agent/poll?wait=0', { token: held.key })).data.commands.some((c) => c.action === 'os_update'), 'Install Anyway sends it');
});

test('update checks at set times, and Hold Updates settings, are checked when saved', async () => {
  const put = (body) => call('/api/settings/prefs', { method: 'PUT', token: admin, body });
  assert.equal((await put({ updatesCheckTimes: ['25:00'] })).status, 400);
  assert.equal((await put({ updatesHold: 'sometimes' })).status, 400);
  const ok = await put({ updatesCheckTimes: ['18:00', '06:00', '06:00'], updatesHold: 'high', updatesHoldAll: false });
  assert.equal(ok.status, 200, JSON.stringify(ok.data));
  const s = (await call('/api/settings', { token: admin })).data;
  assert.deepEqual(s.prefs.updatesCheckTimes, ['06:00', '18:00']);
  assert.ok(s.next_check > Date.now() && s.next_check < Date.now() + 24 * 3600000);
  // Agents then check once a day themselves, and BmhDrives asks at the set times.
  const h = await newHost('times-vps');
  const r = await call('/api/agent/updates', { method: 'POST', token: h.key, body: CHECK });
  assert.equal(r.data.check_hours, 24);
  assert.equal((await put({ updatesCheckTimes: [], updatesHold: 'exploited' })).status, 200);
  assert.equal((await call('/api/agent/updates', { method: 'POST', token: h.key, body: { ...CHECK, installed_hash: 'times0000000002' } })).data.check_hours, 6);
});

test('Automatic Updates on many hosts at once: set where they can be, with why the rest can’t', async () => {
  const a = await newHost('many-a'); const b = await newHost('many-b');
  for (const x of [a, b]) await call('/api/agent/updates', { method: 'POST', token: x.key, body: CHECK });
  await call(`/api/hosts/${b.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: false } });
  const auto = { enabled: true, mode: 'security', reboot: 'never', frequency: 'daily', time: '03:00' };
  const noPw = await call('/api/updates/automatic', { method: 'PUT', token: admin, body: { ids: [a.id, b.id], auto } });
  assert.equal(noPw.status, 400, 'the password is needed to turn schedules on'); assert.match(noPw.data.error, /password/i);
  const r = await call('/api/updates/automatic', { method: 'PUT', token: admin, body: { ids: [a.id, b.id], auto, password: PW } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.set, ['many-a']);
  assert.equal(r.data.skipped[0].name, 'many-b');
  const pa = (await call(`/api/hosts/${a.id}/updates`, { token: admin })).data.policy;
  assert.deepEqual([pa.auto.enabled, pa.auto.frequency, pa.auto.time], [true, 'daily', '03:00']);
  const off = await call('/api/updates/automatic', { method: 'PUT', token: admin, body: { ids: [a.id], auto: { enabled: false } } });
  assert.equal(off.status, 200, 'turning off needs no password');
  assert.equal((await call(`/api/hosts/${a.id}/updates`, { token: admin })).data.policy.auto.enabled, false);
  const log = (await call('/api/audit?limit=20', { token: admin })).data.items.map((e) => e.summary);
  assert.ok(log.some((x) => /^Scheduled security updates every day at 03:00 on 1 host: many-a$/.test(x)), log.join('\n'));
});

test('a real agent: checks with a stand-in package manager, installs over HTTPS when allowed, sends its output', async () => {
  const en = (await call('/api/enroll', { token: admin })).data;
  const made = await call('/api/hosts', { method: 'POST', token: admin, body: { name: 'real-ct' } });
  const dir = path.join(tmp, 'real-ct'); fs.mkdirSync(dir);
  const fake = path.join(dir, 'packages.json');
  fs.writeFileSync(fake, JSON.stringify({
    check: { manager: 'apt', supported: true, installs: true, modes: ['security', 'all'], pending: [{ name: 'libssl3', from: '1', to: '2', security: true }], security: 1, reboot: { required: false }, snapshot: 'rpool/ROOT/pve-1' },
    after: { manager: 'apt', supported: true, installs: true, modes: ['security', 'all'], pending: [], security: 0, reboot: { required: true, reason: 'test' } },
    log: ['Reading package lists...', 'Setting up libssl3 (2) ...'], exit: 0, virt: { kind: 'vm', type: 'kvm' },
  }));
  // Stand-ins for findmnt and zfs: the system disk is on ZFS, and four BmhDrives snapshots are already there.
  const bin = path.join(dir, 'bin'); fs.mkdirSync(bin);
  const zfsLog = path.join(dir, 'zfs.log');
  fs.writeFileSync(path.join(bin, 'findmnt'), '#!/bin/sh\necho "zfs rpool/ROOT/pve-1"\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'zfs'), `#!/bin/sh\necho "$@" >> ${zfsLog}\nif [ "$1" = list ] && [ "$3" = -o ]; then echo "$5"; elif [ "$1" = list ]; then printf 'rpool/ROOT/pve-1@manual\\nrpool/ROOT/pve-1@bmhdrives-a\\nrpool/ROOT/pve-1@bmhdrives-b\\nrpool/ROOT/pve-1@bmhdrives-c\\nrpool/ROOT/pve-1@bmhdrives-d\\n'; fi\n`, { mode: 0o755 });
  const a = spawn(process.execPath, ['--no-warnings', path.join(root, 'bmhdrives/agent/agent.js')], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BMHDRIVES_ZFS_TEST: '1', BMHDRIVES_IMPORT_ONLY: '', BMHDRIVES_URL: `https://127.0.0.1:${httpsPort}`, BMHDRIVES_PIN: en.tls.pin, BMHDRIVES_KEY: made.data.key, BMHDRIVES_STATE: dir, BMHDRIVES_DRIVES: 'off', BMHDRIVES_UPDATES: 'allow', BMHDRIVES_FAKE_PACKAGES: fake, LOG_LEVEL: 'info', INVOCATION_ID: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let agentLog = ''; a.stdout.on('data', (b) => { agentLog += b; }); a.stderr.on('data', (b) => { agentLog += b; });
  try {
    const s = await until(async () => { const x = (await call(`/api/hosts/${made.data.host.id}/updates`, { token: admin })).data.summary; return x.security === 1 && x; }, 20000).catch((e) => { throw new Error(`${e.message}\n${agentLog}`); });
    assert.deepEqual([s.allowed_there, s.drives_off, s.virt.kind], [true, true, 'vm']);
    assert.equal((await call(`/api/hosts/${made.data.host.id}`, { token: admin })).data.drives.length, 0, 'no drives, no smartctl');
    await call(`/api/hosts/${made.data.host.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
    const r = await call(`/api/hosts/${made.data.host.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'security', reboot: 'never', confirm: 'real-ct', snapshot: true } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const run = await until(async () => { const x = (await call(`/api/update-runs/${r.data.run.id}`, { token: admin })).data.run; return x.status === 'done' && x; }, 30000).catch((e) => { throw new Error(`${e.message}\n${agentLog}`); });
    assert.match(run.log, /Setting up libssl3 \(2\)/);
    // Snapshot Before Updating: taken first, the oldest BmhDrives one removed, a manual one left alone.
    assert.match(run.log, /Snapshot taken: rpool\/ROOT\/pve-1@bmhdrives-\d{8}-\d{6}/);
    assert.match(run.snapshot, /^rpool\/ROOT\/pve-1@bmhdrives-\d{8}-\d{6}$/);
    const zl = fs.readFileSync(zfsLog, 'utf8');
    assert.match(zl, /^snapshot rpool\/ROOT\/pve-1@bmhdrives-/m);
    assert.match(zl, /^destroy rpool\/ROOT\/pve-1@bmhdrives-a$/m);
    assert.doesNotMatch(zl, /destroy .*(@manual|@bmhdrives-[bcd])/);
    assert.deepEqual([run.after_pending, run.reboot_required], [0, 1]);
    assert.match(run.message, /^Installed\. Restart it to finish\.$/);
    const after2 = (await call(`/api/hosts/${made.data.host.id}/updates`, { token: admin })).data.summary;
    assert.deepEqual([after2.pending, after2.state], [0, 'reboot']);
  } finally { a.kill(); }
});

test('a restore cancels updates that were only waiting when the backup was made', async () => {
  const h = await newHost('restore-vm');
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: CHECK });
  await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  const r = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'security', confirm: 'restore-vm' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const res = await fetch(`${base}/api/backups/download`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'backup-pass-1', confirm_password: 'fresh-secret-pw-2' }) });
  const buf = Buffer.from(await res.arrayBuffer());
  const back = await fetch(`${base}/api/restore`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/octet-stream', 'X-Backup-Password': 'backup-pass-1', 'X-Confirm-Password': PW }, body: buf });
  assert.equal(back.status, 200, await back.text());
  const run = (await call(`/api/update-runs/${r.data.run.id}`, { token: admin })).data.run;
  assert.equal(run.status, 'cancelled');
  const cmds = (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands;
  assert.ok(!cmds.some((c) => c.action === 'os_update'), 'the waiting update isn’t sent');
});

test('adding or raising an administrator, a new password, an API key and a restore ask for your password', async () => {
  const mk = (body) => call('/api/users', { method: 'POST', token: admin, body: { name: 'X', password: 'some-temp-pass-1', ...body } });
  assert.equal((await mk({ username: 'plainop', role: 'operator' })).status, 200, 'an operator needs no password');
  assert.match((await mk({ username: 'newadmin', role: 'admin' })).data.error, /Enter your password/);
  assert.match((await mk({ username: 'newadmin', role: 'admin', confirm_password: 'nope-nope' })).data.error, /incorrect/);
  const made = await mk({ username: 'newadmin', role: 'admin', confirm_password: PW });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  const op = (await call('/api/users', { token: admin })).data.users.find((u) => u.username === 'plainop');
  const put = (body) => call(`/api/users/${op.id}`, { method: 'PUT', token: admin, body });
  assert.equal((await put({ name: 'Renamed' })).status, 200, 'a rename needs none');
  assert.equal((await put({ role: 'viewer' })).status, 200, 'less access needs none');
  assert.match((await put({ role: 'admin' })).data.error, /Enter your password/);
  assert.match((await put({ password: 'reset-pass-12' })).data.error, /Enter your password/);
  assert.equal((await put({ role: 'admin', confirm_password: PW })).status, 200);
  assert.match((await call('/api/keys', { method: 'POST', token: admin, body: { name: 'k', scope: 'read' } })).data.error, /Enter your password/);
  assert.match((await call('/api/backups/whatever.bmhbak/restore', { method: 'POST', token: admin, body: {} })).data.error, /Enter your password/);
  const up = await fetch(`${base}/api/restore`, { method: 'POST', headers: { Authorization: `Bearer ${admin}`, 'Content-Type': 'application/octet-stream' }, body: Buffer.from('x') });
  assert.match((await up.json()).error, /Enter your password/);
  const audit = JSON.stringify((await call('/api/audit?limit=100', { token: admin })).data);
  assert.ok(audit.includes('Wrong password when changing a user'));
});

test('security checks from the agent: sshd, accounts, firewall rules and unattended upgrades are read right', () => {
  assert.deepEqual(agent.parseSshdT('port 22\npermitrootlogin without-password\npasswordauthentication yes\npermitemptypasswords no\n'), { root: 'without-password', password: 'yes', empty: 'no' });
  assert.equal(agent.shadowEmpty('root:$y$j9T$abc:19000:0:99999:7:::\nguest::19000:0:99999:7:::\ndaemon:*:19000:0:99999:7:::\n'), 1, 'only the empty field counts; * and ! are locked');
  assert.deepEqual(agent.extraRoot('root:x:0:0:root:/root:/bin/bash\ntoor:x:0:0::/root:/bin/sh\nbob:x:1000:1000::/home/bob:/bin/bash\n'), ['toor']);
  assert.equal(agent.nftHasRules('table inet filter {\n\tchain input {\n\t\ttype filter hook input priority filter; policy drop;\n\t}\n}'), true);
  assert.equal(agent.nftHasRules('table inet filter {\n\tchain input {\n\t\ttype filter hook input priority filter; policy accept;\n\t}\n}'), false, 'an empty accept-all table is no firewall');
  assert.equal(agent.iptablesHasRules('-P INPUT ACCEPT\n'), false);
  assert.equal(agent.iptablesHasRules('-P INPUT ACCEPT\n-A INPUT -p tcp --dport 22 -j ACCEPT\n'), true);
  assert.equal(agent.aptAutoUpdates(['APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";']), true);
  assert.equal(agent.aptAutoUpdates(['APT::Periodic::Unattended-Upgrade "0";']), false);
});

test('the posture score: each check costs its points, BmhDrives knows what patching would win, and unknown checks are dropped', async () => {
  const h = await newHost('posture-vm');
  const checks = [{ id: 'ssh_root', status: 'fail', detail: 'PermitRootLogin yes' }, { id: 'firewall', status: 'pass', detail: 'ufw' }, { id: 'auto_updates', status: 'warn' }, { id: 'rm_rf', status: 'fail' }, { id: 'aslr', status: 'nonsense' }];
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { ...CHECK, installed_hash: 'posture000000001', checks } });
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { ...CHECK, installed_hash: 'posture000000001', checks, installed: INSTALLED } });
  const d = await until(async () => { const x = (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data; return x.vulns_total === 2 && x; });
  const ids = d.posture.checks.map((c) => c.id);
  assert.ok(!ids.includes('rm_rf') && !ids.includes('aslr'), 'only known checks with a known status');
  const ssh = d.posture.checks.find((c) => c.id === 'ssh_root');
  assert.deepEqual([ssh.status, ssh.cost, ssh.detail], ['fail', 10, 'PermitRootLogin yes']);
  assert.ok(ssh.fix && ssh.why, 'each check says why and how to fix it');
  // 100 − 12 security waiting − 25 exploited − 6 high with a fix (a warning: half) − 10 root over SSH − 3 no auto updates (half of 5).
  const cost = d.posture.checks.reduce((a, c) => a + c.cost, 0);
  assert.equal(d.posture.score, 100 - cost);
  assert.ok(d.posture.gain >= 12 + 25, 'installing the waiting updates clears the security and exploited checks');
  assert.equal(d.summary.posture.score, d.posture.score);
  // Automatic Updates in BmhDrives count as updates that install on their own.
  await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true, auto: { enabled: true, mode: 'security', frequency: 'weekly', weekday: 0, time: '03:00', reboot: 'never' } } });
  const d2 = (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data;
  assert.equal(d2.posture.checks.find((c) => c.id === 'auto_updates').status, 'pass');
  const all = (await call('/api/updates', { token: admin })).data;
  assert.ok(all.posture.score != null && all.posture.hosts >= 1);
  assert.ok(all.posture.wins.some((w) => w.name === 'posture-vm' && w.gain > 0));
  assert.equal(typeof all.alerts, 'number');
});

test('before installing, the new versions are checked: what they fix, and that they carry no known hole', async () => {
  const h = (await call('/api/updates', { token: admin })).data.hosts.find((x) => x.name === 'posture-vm');
  const p = (await call(`/api/hosts/${h.id}/updates/precheck?mode=security`, { token: admin })).data.precheck;
  assert.equal(p.packages, 1);
  assert.deepEqual([p.fixes.total, p.fixes.kev], [1, 1], 'the openssl update fixes the exploited hole');
  assert.equal(p.scanned, true);
  assert.deepEqual([p.remaining.length, p.introduced.length], [0, 0], 'the new openssl has no known hole');
  assert.ok(osvAsked.some((q) => q.package.name === 'openssl' && q.version === '3.0.11-1~deb12u2'), 'osv.dev was asked about the new version');
  assert.deepEqual(p.checked.map((x) => x.name), ['libssl3'], 'the run’s output lists the packages it installs');
  assert.equal(p.fixed.length, 1); assert.equal(p.fixed[0].kev, true);
  assert.equal((await call(`/api/hosts/${h.id}/updates/precheck?mode=security`, { token: (await call('/api/auth/login', { method: 'POST', body: { username: 'vw', password: 'viewer-pass-1' } })).data.token })).status, 403, 'not for viewers');
});

test('new updates on a host send a notification; Telegram chats need a real bot token', async () => {
  const h = (await call('/api/updates', { token: admin })).data.hosts.find((x) => x.name === 'posture-vm');
  const hk = await call(`/api/hosts/${h.id}/key`, { method: 'POST', token: admin });
  const more = { ...CHECK, installed_hash: 'posture000000001', pending: [...CHECK.pending, { name: 'curl', from: '7.88.1-10+deb12u8', to: '7.88.1-10+deb12u9', repo: 'Debian:12/stable', security: false }] };
  await call('/api/agent/updates', { method: 'POST', token: hk.data.key, body: more });
  const ev = (await call('/api/events?limit=50', { token: admin })).data.events.map((e) => e.title);
  assert.ok(ev.includes('1 new update on posture-vm'), ev.join('\n'));
  await call('/api/agent/updates', { method: 'POST', token: hk.data.key, body: more });
  const ev2 = (await call('/api/events?limit=50', { token: admin })).data.events.filter((e) => e.title === '1 new update on posture-vm');
  assert.equal(ev2.length, 1, 'the same update isn’t announced twice');
  const tg = await call('/api/channels/telegram-chats', { method: 'POST', token: admin, body: { bot_token: 'not-a-token' } });
  assert.equal(tg.status, 400);
});

test('a host can be left off the Updates page, and brought back', async () => {
  const h = (await call('/api/updates', { token: admin })).data.hosts.find((x) => x.name === 'posture-vm');
  const set = (hidden, token = admin) => call(`/api/hosts/${h.id}/updates-hidden`, { method: 'PUT', token, body: { hidden } });
  assert.equal((await set(true)).status, 200);
  let all = (await call('/api/updates', { token: admin })).data;
  assert.equal(all.hosts.some((x) => x.id === h.id), false, 'not in the list');
  assert.deepEqual(all.hidden.map((x) => x.name), ['posture-vm']);
  assert.equal((await call(`/api/hosts/${h.id}/updates`, { token: admin })).data.policy.hidden, true, 'its own Updates tab still works');
  // Saving its update settings keeps it hidden.
  await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: false } });
  assert.equal((await call(`/api/hosts/${h.id}/updates`, { token: admin })).data.policy.hidden, true);
  assert.equal((await set(false)).status, 200);
  all = (await call('/api/updates', { token: admin })).data;
  assert.ok(all.hosts.some((x) => x.id === h.id)); assert.equal(all.hidden.length, 0);
});

test('this server’s machine: Set Up Updates asks for the password and, where it can’t run the installer, hands back the command once', async () => {
  const st = (await call('/api/this-server/updates-setup', { token: admin })).data.setup;
  assert.equal(st.can, false); assert.match(st.reason, /HOST_AGENT_INSTALL=off/);
  assert.match((await call('/api/this-server/updates-setup', { method: 'POST', token: admin, body: {} })).data.error, /Enter your password/);
  const r = (await call('/api/this-server/updates-setup', { method: 'POST', token: admin, body: { password: PW } })).data;
  assert.equal(r.started, false);
  assert.match(r.command, /install\.sh \| BMHDRIVES_URL=https:\/\/127\.0\.0\.1:\d+ BMHDRIVES_PIN=sha256\/\/\S+ BMHDRIVES_KEY=bda_\S+ BMHDRIVES_NAME=\S+ BMHDRIVES_DRIVES=off BMHDRIVES_UPDATES=allow sh$/);
  assert.equal(JSON.stringify(r.setup).includes('bda_'), false, 'the key isn’t kept');
  const n = (await call('/api/hosts', { token: admin })).data.hosts.length;
  const again = (await call('/api/this-server/updates-setup', { method: 'POST', token: admin, body: { password: PW } })).data;
  assert.notEqual(again.command, r.command, 'a new key');
  assert.equal((await call('/api/hosts', { token: admin })).data.hosts.length, n, 'the same host, not a second one');
});

test('installing takes the host’s name typed to confirm, with no password; allowing installs still takes it', async () => {
  const h = await newHost('once-vm');
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: CHECK });
  const go = (body) => call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'security', confirm: 'once-vm', ...body } });
  const finish = async (run) => {
    const c = (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'os_update');
    await call('/api/agent/result', { method: 'POST', token: h.key, body: { id: c.id, ok: true, message: 'Started' } });
    await call('/api/agent/os-update', { method: 'POST', token: h.key, body: { run, offset: 0, log: 'ok\n', done: true, exit: 0, ok: true, pending: 1, security: 1 } });
  };
  const first = await go({});
  assert.equal(first.status, 200, JSON.stringify(first.data));
  await finish(first.data.run.id);
  assert.match((await go({ confirm: 'once' })).data.error, /Type the host’s name/, 'the name is still typed');
  // Allowing installs again (or a wider schedule) still takes the password.
  await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: false } });
  assert.match((await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: true } })).data.error, /Enter your password/);
  assert.equal((await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { allow: true, password: PW } })).status, 200);
});

test('nothing waiting: no run is started, unless it restarts a host that needs one', async () => {
  const h = await newHost('idle-vm');
  const idle = { ...CHECK, installed_hash: 'idle000000000001', pending: [], security: 0, reboot: { required: false } };
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: idle });
  const go = (body) => call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { mode: 'all', confirm: 'idle-vm', password: PW, ...body } });
  let r = await go({});
  assert.equal(r.status, 409); assert.match(r.data.error, /Nothing is waiting on idle-vm/);
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { ...idle, installed_hash: 'idle000000000002', reboot: { required: true, reason: 'Updated: linux-image-6.1.0-28-amd64' } } });
  r = await go({});
  assert.match(r.data.error, /Turn on Restart If Needed/);
  r = await go({ reboot: 'if-needed' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const s = (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data.summary;
  assert.equal(s.reboot.reason, 'A new kernel is installed');
});

test('a Docker agent that keeps updates in /state gets new agent files; an older Docker agent is told to pull the image', async () => {
  const old = await newHost('docker-old', agentInfo({ managed: 'docker' }));
  const r1 = await call(`/api/hosts/${old.id}/update`, { method: 'POST', token: admin, body: {} });
  assert.equal(r1.status, 409); assert.match(r1.data.error, /pull the new bmhdrives-agent image/);
  const fresh = await newHost('docker-new', agentInfo({ managed: 'docker', caps: ['update', 'tls', 'reading', 'power', 'packages', 'self-update'] }));
  const r2 = await call(`/api/hosts/${fresh.id}/update`, { method: 'POST', token: admin, body: {} });
  assert.equal(r2.status, 200, JSON.stringify(r2.data)); assert.ok(r2.data.version, 'the new version is sent');
});

test('Update Agents sends each host its update and writes one line in Activity', async () => {
  const a = await newHost('batch-a'); const b = await newHost('batch-b');
  const old = await newHost('batch-old', agentInfo({ managed: 'docker' }));
  const r = await call('/api/agents/update', { method: 'POST', token: admin, body: { ids: [a.id, b.id, old.id] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.sent, 2);
  assert.deepEqual(r.data.failed.map((f) => f.name), ['batch-old']);
  const lines = (await call('/api/audit?limit=50', { token: admin })).data.items.map((e) => e.summary).filter((x) => /^Asked.*batch-/.test(x));
  assert.equal(lines.length, 1, lines.join('\n'));
  assert.match(lines[0], /^Asked the agents on 2 hosts to update to [\d.]+: batch-a and batch-b\. 1 couldn’t: batch-old$/);
});

test('a Home Assistant app reports a newer version waiting, kept on the host', async () => {
  const h = await newHost('ha-box', agentInfo({ managed: 'homeassistant', addon: { version: '1.0.11', latest: '1.0.12', update_available: true, auto_update: false, junk: 'x'.repeat(50) } }));
  const host = (await call(`/api/hosts/${h.id}`, { token: admin })).data;
  const info = (host.host || host).agent;
  assert.deepEqual(info.addon, { version: '1.0.11', latest: '1.0.12', update_available: true, auto_update: false });
});

test('notifications read as a label, a title, quoted facts and the next step, with no coloured dots', async () => {
  const m = await import(path.join(root, 'bmhdrives/server/src/messages.js'));
  assert.equal(m.levelWord({ kind: 'grade_worse', level: 'critical' }), 'Critical');
  assert.equal(m.levelWord({ kind: 'pool_ok', level: 'positive' }), 'Resolved');
  assert.equal(m.levelWord({ kind: 'update_run', level: 'positive' }), 'Done');
  const p = { label: 'Critical', area: 'Drive health', title: 'Patriot <P210> on truenas is Unhealthy', facts: [['Host', 'truenas · TrueNAS 25.10'], ['Drive', 'Patriot P210 · /dev/sda · SSD']], body: ['Reallocated sectors: 8'], hint: 'Back up what’s on it, then plan a replacement.', link: 'https://10.0.0.28:8443/#/d/d_1', tags: ['bmhdrives', 'drive_health', 'truenas'] };
  const t = m.telegram([p]);
  assert.match(t, /^<b>Critical<\/b> · Drive health\n\n<b>Patriot &lt;P210&gt; on truenas is Unhealthy<\/b>\n<blockquote>Host: truenas · TrueNAS 25.10\nDrive: Patriot P210 · \/dev\/sda · SSD<\/blockquote>\nReallocated sectors: 8\n\n<i>Back up/);
  assert.match(t, /#bmhdrives #drive_health #truenas$/);
  assert.doesNotMatch(t, /[\u{1F534}\u{1F7E0}\u{1F7E2}\u{1F535}]/u, 'no coloured dots');
  const two = m.telegram([p, { ...p, label: 'Warning', title: 'Second' }]);
  assert.match(two, /^<b>2 notifications<\/b>/); assert.match(two, /<blockquote expandable>/);
  const txt = m.plain([p]);
  assert.match(txt, /^Critical · Drive health\n\nPatriot <P210> on truenas is Unhealthy\n\nHost: truenas/);
  assert.match(txt, /Next: Back up/); assert.match(txt, /Open: https:\/\/10\.0\.0\.28:8443\/#\/d\/d_1/);
  // A message that ends in its own advice gives that as the next step, said once.
  const own = await m.parts({ kind: 'test_failed', level: 'warning', title: 'Short self-test failed', message: 'Completed: read failure.\nBack up its data and replace the drive.\nLocation: Bay 4 of nas.' });
  assert.deepEqual(own.body, ['Completed: read failure.']);
  assert.equal(own.hint, 'Back up its data and replace the drive.');
});

// A stand-in for TrueNAS's middleware on a unix socket: the WebSocket upgrade, then JSON-RPC 2.0 at
// /api/current (25.04 and later) or DDP at /websocket (older), answering the read-only calls the agent makes.
function fakeMiddleware(sockPath, { protocol = 'jsonrpc', status } = {}) {
  const net = require('node:net');
  const frame = (o) => { const data = Buffer.from(JSON.stringify(o)); const head = data.length < 126 ? Buffer.from([0x81, data.length]) : Buffer.from([0x81, 126, data.length >> 8, data.length & 255]); return Buffer.concat([head, data]); };
  const seen = [];
  const server = net.createServer((c) => {
    let buf = Buffer.alloc(0); let open = false;
    c.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      if (!open) {
        const end = buf.indexOf('\r\n\r\n'); if (end < 0) return;
        const path = /^GET (\S+)/.exec(buf.subarray(0, end).toString())[1];
        const ok = (protocol === 'jsonrpc' && path === '/api/current') || (protocol === 'ddp' && path === '/websocket');
        if (!ok) { c.end('HTTP/1.1 404 Not Found\r\n\r\n'); return; }
        c.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n'); open = true; buf = buf.subarray(end + 4);
      }
      const [frames, rest] = agent.wsRead(buf); buf = rest;
      for (const f of frames) {
        const m = JSON.parse(f.data.toString()); seen.push(m.method || m.msg);
        if (m.msg === 'connect') { c.write(frame({ msg: 'connected', session: 'x' })); continue; }
        const result = m.method === 'system.version' ? 'TrueNAS-SCALE-24.10.1' : m.method === 'update.status' ? (protocol === 'jsonrpc' ? status : undefined) : m.method === 'update.check_available' ? { status: 'AVAILABLE', version: '24.10.2' } : null;
        const error = m.method === 'update.status' && protocol === 'ddp' ? { error: 'ENOMETHOD' } : null;
        c.write(frame(protocol === 'jsonrpc' ? { jsonrpc: '2.0', id: m.id, ...(error ? { error } : { result }) } : { msg: 'result', id: m.id, ...(error ? { error } : { result }) }));
      }
    });
  });
  return new Promise((ok) => server.listen(sockPath, () => ok({ server, seen })));
}
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

test('the Docker agent on TrueNAS reads TrueNAS’s own updates through its middleware socket, in either protocol', async () => {
  const os = require('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bmh-mw-'));
  const sock = path.join(dir, 'middlewared.sock');
  process.env.BMHDRIVES_TRUENAS_SOCKET = sock;
  try {
    // No socket and no API key: not reachable, which BmhDrives shows as updated in TrueNAS, with no score.
    assert.deepEqual(await agent.trueNasUpdates({ container: true }), { unreachable: true });
    let f = await fakeMiddleware(sock, { status: { status: { current_version: { version: '25.04.1' }, new_version: { version: '25.04.2' } } } });
    assert.deepEqual(await agent.trueNasUpdates({ container: true }), { ok: true, current: '25.04.1', latest: '25.04.2' });
    assert.ok(!f.seen.includes('auth.login_with_api_key'), 'the socket is root’s own: no key is sent');
    await new Promise((ok) => f.server.close(ok));
    f = await fakeMiddleware(sock, { protocol: 'ddp' });
    assert.deepEqual(await agent.trueNasUpdates({ container: true }), { ok: true, current: '24.10.1', latest: '24.10.2' }, 'older TrueNAS: DDP at /websocket, update.check_available');
    await new Promise((ok) => f.server.close(ok));
    // An API key goes only to an encrypted address: TrueNAS revokes one sent in the clear.
    process.env.BMHDRIVES_TRUENAS_URL = 'http://truenas.local'; process.env.BMHDRIVES_TRUENAS_API_KEY = '1-abc';
    assert.match((await agent.trueNasUpdates({ container: true })).error, /https:\/\/ or wss:\/\//);
  } finally {
    delete process.env.BMHDRIVES_TRUENAS_SOCKET; delete process.env.BMHDRIVES_TRUENAS_URL; delete process.env.BMHDRIVES_TRUENAS_API_KEY;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('WebSocket frames: what the agent sends reads back, masked as a client must, at every length', () => {
  for (const n of [5, 200, 70000]) {
    const text = 'x'.repeat(n);
    const f = agent.wsFrame(text);
    assert.ok((f[1] & 0x80) !== 0, 'masked');
    const [frames, rest] = agent.wsRead(Buffer.concat([f, Buffer.from([0x81])]));
    assert.equal(frames[0].data.toString(), text); assert.equal(rest.length, 1, 'a partial frame waits');
  }
});

test('a failed update check that found nothing reads Check Failed and isn’t scored; a TrueNAS agent that can’t reach TrueNAS says so', async () => {
  const h = await newHost('nas-check');
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { manager: 'truenas', supported: true, installs: false, modes: [], reason: 'appliance', pending: [], error: 'TrueNAS couldn’t be asked for its updates: no answer', reboot: { required: false } } });
  let s = (await call('/api/updates', { token: admin })).data.hosts.find((x) => x.name === 'nas-check');
  assert.equal(s.state, 'failed'); assert.equal(s.posture.scored, false);
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { manager: 'truenas', supported: false, installs: false, modes: [], reason: 'truenas_api', pending: [], reboot: { required: false } } });
  s = (await call('/api/updates', { token: admin })).data.hosts.find((x) => x.name === 'nas-check');
  assert.equal(s.state, 'unsupported'); assert.equal(s.reason, 'truenas_api'); assert.match(s.why_not, /\/var\/run\/middleware/);
});

test('a machine that restarted onto an older kernel than the newest installed isn’t told to restart again', () => {
  const t0 = Date.UTC(2026, 11, 23, 12);
  // Pinned with proxmox-boot-tool: the pin is what it boots.
  assert.equal(agent.parseProxmoxPin('Manually selected kernels:\nNone.\n\nAutomatically selected kernels:\n6.14.11-9-pve\n7.0.14-36-pve\n\nPinned kernel:\n6.14.11-9-pve\n'), '6.14.11-9-pve');
  assert.equal(agent.parseProxmoxPin('Automatically selected kernels:\n6.14.11-9-pve\n'), null);
  assert.deepEqual(agent.bootKernel({ running: '6.14.11-9-pve', newest: '7.0.14-36-pve', pinned: '6.14.11-9-pve', bootedAt: t0, installedAt: t0 + 3600000 }), { running: '6.14.11-9-pve', newest: '7.0.14-36-pve', pinned: '6.14.11-9-pve', reason: 'pinned' });
  // Restarted after the kernel came, still on the old one: not the boot default.
  assert.equal(agent.bootKernel({ running: '6.14.11-9-pve', newest: '7.0.14-36-pve', pinned: null, bootedAt: t0 + 3600000, installedAt: t0 }).reason, 'default');
  // Installed after the last start: a restart moves it to the new kernel.
  assert.equal(agent.bootKernel({ running: '6.14.11-9-pve', newest: '7.0.14-36-pve', pinned: null, bootedAt: t0, installedAt: t0 + 3600000 }), null);
});

test('a host that boots an older kernel reads restart not needed, with why; the old TrueNAS agent’s failure says what fixes it', async () => {
  const h = await newHost('pinned-node');
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { ...CHECK, pending: [], reboot: { required: false, reason: null, boots_older: { running: '6.14.11-9-pve', newest: '7.0.14-36-pve', pinned: '6.14.11-9-pve', reason: 'pinned' } } } });
  const s = (await call('/api/updates', { token: admin })).data.hosts.find((x) => x.name === 'pinned-node');
  assert.equal(s.reboot.required, false); assert.equal(s.reboot.boots_older.reason, 'pinned'); assert.equal(s.reboot.boots_older.newest, '7.0.14-36-pve');
  const nas = await newHost('old-nas', agentInfo({ managed: 'docker', version: '1.0.3' }));
  await call('/api/agent/updates', { method: 'POST', token: nas.key, body: { manager: 'truenas', supported: true, installs: false, modes: [], reason: 'appliance', pending: [], error: 'TrueNAS update check failed: spawn midclt ENOENT', reboot: { required: false } } });
  const n = (await call('/api/updates', { token: admin })).data.hosts.find((x) => x.name === 'old-nas');
  assert.equal(n.state, 'failed'); assert.match(n.error, /Pull the new agent image once/); assert.doesNotMatch(n.error, /ENOENT/);
});

test('a restart with nothing waiting: the agent is told to only restart, the run says so, and shows when the host is back', async () => {
  const h = await newHost('restart-box');
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { ...CHECK, pending: [], reboot: { required: true, reason: 'Kernel 6.8.12-5-pve is installed; 6.8.12-4-pve is running' } } });
  await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  const r = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'all', reboot: 'if-needed', confirm: 'restart-box' } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cmd = (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((c) => c.action === 'os_update');
  assert.deepEqual(cmd.args, { run: r.data.run.id, mode: 'all', reboot: 'if-needed', restart_only: true });
  await call('/api/agent/result', { method: 'POST', token: h.key, body: { id: cmd.id, ok: true, message: 'Restarting' } });
  await call('/api/agent/os-update', { method: 'POST', token: h.key, body: { run: r.data.run.id, offset: 0, log: 'Nothing to install. Restarting if this machine still needs it.\n', done: true, exit: 0, ok: true, pending: 0, security: 0, reboot_required: true, reboot: 'in a minute' } });
  const run = async () => (await call(`/api/update-runs/${r.data.run.id}`, { token: admin })).data.run;
  const done = await run();
  assert.equal(done.message, 'Restarting in a minute.');
  assert.equal(done.host_back, false);
  assert.equal(done.host_system, undefined, 'only whether it is back, not the host’s details');
  await new Promise((ok) => setTimeout(ok, 20));
  await call('/api/agent/report', { method: 'POST', token: h.key, body: { drives: [], system: { hostname: 'restart-box', platform: 'linux', os: 'Debian GNU/Linux 12 (bookworm)', uptime_s: 0 }, agent_version: '0.6.0', agent: agentInfo() } });
  assert.equal((await run()).host_back, true);
});

test('a restart with nothing to install is logged as a restart', async () => {
  const audit = (await call('/api/audit', { token: admin })).data.items.map((e) => e.summary).join('\n');
  assert.match(audit, /Restarted restart-box, with nothing to install/);
});

test('Quiet Times: overnight, weekdays, all day, and windows that join up', () => {
  const at = (s) => new Date(s).getTime();
  const night = [{ days: [0, 1, 2, 3, 4, 5, 6], from: '22:00', to: '07:00' }];
  assert.equal(upd.quietUntil(night, at('2026-12-24T23:30:00')), at('2026-12-25T07:00:00'));
  assert.equal(upd.quietUntil(night, at('2026-12-25T06:59:00')), at('2026-12-25T07:00:00'), 'after midnight, from the night before');
  assert.equal(upd.quietUntil(night, at('2026-12-25T12:00:00')), null);
  const work = [{ days: [1, 2, 3, 4, 5], from: '09:00', to: '17:00' }];
  assert.equal(upd.quietUntil(work, at('2026-12-24T10:00:00')), at('2026-12-24T17:00:00'), 'Thursday');
  assert.equal(upd.quietUntil(work, at('2026-12-26T10:00:00')), null, 'Saturday');
  const allDay = [{ days: [0], from: '00:00', to: '00:00' }, { days: [1], from: '00:00', to: '06:00' }];
  assert.equal(upd.quietUntil(allDay, at('2026-12-27T15:00:00')), at('2026-12-28T06:00:00'), 'Sunday runs into Monday morning');
  assert.deepEqual(upd.cleanQuiet([{ days: [5, 1, 1], from: '22:00', to: '07:00' }]), [{ days: [1, 5], from: '22:00', to: '07:00' }]);
  assert.equal(upd.cleanQuiet([{ days: [], from: '22:00', to: '07:00' }]), null);
  assert.equal(upd.cleanQuiet([{ days: [1], from: '25:00', to: '07:00' }]), null);
});

test('the replacement plan: grade now, then trends, then a hard drive’s age, with the warranty beside it', async () => {
  const { planFor } = await import(path.join(root, 'bmhdrives/server/src/planner.js'));
  const now = Date.parse('2026-12-24T12:00:00Z');
  assert.equal(planFor({ grade: 'unhealthy', reasons: [{ level: 'unhealthy', text: 'SMART health check failed' }] }, { now }).why, 'Unhealthy: SMART health check failed');
  const t = planFor({ grade: 'healthy', trends: [{ title: 'Reallocated sectors rising', eta_days: 35, eta_grade: 'unhealthy' }] }, { now });
  assert.deepEqual([t.basis, t.when], ['trend', now + 35 * 86400000]);
  assert.match(t.why, /^Reallocated sectors rising: Unhealthy in about 5 weeks at this rate$/);
  const old = planFor({ grade: 'healthy', type: 'hdd', power_on_hours: 3 * 8766 }, { now });
  assert.equal(old.basis, 'age'); assert.match(old.why, /^5 years powered on in about 2 years$/);
  assert.equal(planFor({ grade: 'healthy', type: 'hdd', power_on_hours: 3 * 8766 }, { now, maxAgeYears: 4 }).why, '4 years powered on in about 12 months');
  assert.deepEqual(planFor({ grade: 'healthy', type: 'nvme', wear_pct: 3 }, { now }).when, null);
  const aged = planFor({ grade: 'healthy', type: 'hdd', power_on_hours: 6 * 8766 + 10 }, { now });
  assert.deepEqual([aged.basis, aged.why], ['aged', '6 years powered on, past the 5 when failure rates climb']);
  const deg = planFor({ grade: 'healthy', type: 'hdd', power_on_hours: 6 * 8766 }, { now, pool: { name: 'TheWarehouse', state: 'Degraded' } });
  assert.deepEqual([deg.basis, deg.why], ['now', 'Degraded in TheWarehouse, though its own health reads fine']);
  const plan = (await call('/api/plan', { token: admin })).data;
  assert.ok(Array.isArray(plan.drives) && 'counts' in plan);
});

test('Test One Host First: the rest wait until it installs and reports again, and don’t start when it fails', async () => {
  const a = await newHost('first-a'); const b = await newHost('first-b'); const c = await newHost('first-c');
  for (const h of [a, b, c]) {
    await call('/api/agent/updates', { method: 'POST', token: h.key, body: CHECK });
    await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  }
  const start = (first, hosts) => call('/api/updates/run', { method: 'POST', token: admin, body: { password: PW, mode: 'security', hosts: hosts.map((h) => h.id), parallel: 2, confirm: String(hosts.length), first: first.id, wait_hours: 0 } });
  assert.equal((await start({ id: 'nope' }, [a, b])).status, 400);
  const out = await start(b, [a, b, c]);
  assert.equal(out.status, 200, JSON.stringify(out.data));
  assert.deepEqual([out.data.first, out.data.started, out.data.waiting], ['first-b', 1, 2]);
  const cmd = (await call('/api/agent/poll?wait=0', { token: b.key })).data.commands.find((x) => x.action === 'os_update');
  assert.ok(cmd, 'the test host goes first');
  assert.equal((await call('/api/agent/poll?wait=0', { token: a.key })).data.commands.length, 0, 'the rest wait, even two at a time');
  await call('/api/agent/result', { method: 'POST', token: b.key, body: { id: cmd.id, ok: true, message: 'Started' } });
  await call('/api/agent/os-update', { method: 'POST', token: b.key, body: { run: cmd.args.run, offset: 0, log: 'ok\n', done: true, exit: 0, ok: true, pending: 0, security: 0 } });
  const ev = await until(async () => (await call('/api/events?limit=20', { token: admin })).data.events.find((e) => e.title === 'Security updates installed on first-b'));
  assert.match(ev.message, /The other 2 hosts start now if first-b is still reporting then\./);
  await new Promise((r) => setTimeout(r, 1200));
  assert.equal((await call('/api/agent/poll?wait=0', { token: a.key })).data.commands.length, 0, 'not until the test host reports again');
  await call('/api/agent/poll?wait=0', { token: b.key }); // first-b reports after its update
  const next = await until(async () => (await call('/api/agent/poll?wait=0', { token: a.key })).data.commands.find((x) => x.action === 'os_update'));
  assert.ok(next);
  assert.ok((await until(async () => (await call('/api/agent/poll?wait=0', { token: c.key })).data.commands.find((x) => x.action === 'os_update'))), 'then two at a time');

  // A failed test host: nothing else starts, and you're told.
  const d = await newHost('first-d'); const e2 = await newHost('first-e');
  for (const h of [d, e2]) {
    await call('/api/agent/updates', { method: 'POST', token: h.key, body: CHECK });
    await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  }
  assert.equal((await start(d, [d, e2])).status, 200);
  const c2 = (await call('/api/agent/poll?wait=0', { token: d.key })).data.commands.find((x) => x.action === 'os_update');
  await call('/api/agent/result', { method: 'POST', token: d.key, body: { id: c2.id, ok: false, message: 'dpkg was interrupted' } });
  const runs = await until(async () => { const x = (await call(`/api/hosts/${e2.id}/updates`, { token: admin })).data.runs; return x[0]?.status === 'cancelled' && x; });
  assert.match(runs[0].message, /^Not started: The test host, first-d, didn’t finish its update\./);
  assert.ok((await call('/api/events?limit=20', { token: admin })).data.events.some((x) => x.title === 'Update All stopped after testing first-d'));
});

test('Quiet Times hold scheduled updates; a snapshot is asked for where the system disk is on ZFS, when chosen', async () => {
  const bad = await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { quietTimes: [{ days: [9], from: '22:00', to: '07:00' }] } });
  assert.equal(bad.status, 400);
  const h = await newHost('zfs-pve');
  await call('/api/agent/updates', { method: 'POST', token: h.key, body: { ...CHECK, snapshot: 'rpool/ROOT/pve-1', virt: { kind: 'machine', type: null } } });
  await call(`/api/hosts/${h.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  const sum = (await call(`/api/hosts/${h.id}/updates`, { token: admin })).data.summary;
  assert.deepEqual([sum.snapshot, sum.snapshot_default], ['rpool/ROOT/pve-1', false], 'can take one; off unless chosen');
  // A Proxmox CT's root is a ZFS dataset too, but only its host can snapshot it: not asked for.
  const ct = await newHost('zfs-ct');
  await call('/api/agent/updates', { method: 'POST', token: ct.key, body: { ...CHECK, snapshot: 'rpool/data/subvol-104-disk-0', virt: { kind: 'container', type: 'lxc' } } });
  assert.equal((await call(`/api/hosts/${ct.id}/updates`, { token: admin })).data.summary.snapshot, null);
  // Off by default: an install takes none unless Take a Snapshot First is ticked.
  const r0 = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'security', confirm: 'zfs-pve' } });
  const c0 = (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'os_update');
  assert.equal(c0.args.snapshot, undefined, 'off by default');
  await call('/api/agent/result', { method: 'POST', token: h.key, body: { id: c0.id, ok: true, message: 'Started' } });
  await call('/api/agent/os-update', { method: 'POST', token: h.key, body: { run: r0.data.run.id, offset: 0, log: 'done\n', done: true, exit: 0, ok: true, pending: 1, security: 1 } });
  // A container can't take one even when asked.
  await call(`/api/hosts/${ct.id}/update-policy`, { method: 'PUT', token: admin, body: { password: PW, allow: true } });
  await call(`/api/hosts/${ct.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'security', confirm: 'zfs-ct', snapshot: true } });
  const cc = (await call('/api/agent/poll?wait=0', { token: ct.key })).data.commands.find((x) => x.action === 'os_update');
  assert.equal(cc.args.snapshot, undefined, 'never in a container');
  const r = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'security', confirm: 'zfs-pve', snapshot: true } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const cmd = (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'os_update');
  assert.equal(cmd.args.snapshot, true, 'ticked in the dialog');
  await call('/api/agent/result', { method: 'POST', token: h.key, body: { id: cmd.id, ok: true, message: 'Started' } });
  await call('/api/agent/os-update', { method: 'POST', token: h.key, body: { run: r.data.run.id, offset: 0, log: 'Snapshot taken: rpool/ROOT/pve-1@bmhdrives-20261224-221000\n', snapshot: 'rpool/ROOT/pve-1@bmhdrives-20261224-221000', done: true, exit: 0, ok: true, pending: 0, security: 0 } });
  assert.equal((await call(`/api/update-runs/${r.data.run.id}`, { token: admin })).data.run.snapshot, 'rpool/ROOT/pve-1@bmhdrives-20261224-221000');
  // The agent's own helpers: names, and only BmhDrives' older snapshots of that dataset are removed.
  assert.equal(agent.snapshotName('rpool/ROOT/pve-1', new Date(2026, 11, 24, 22, 10, 5)), 'rpool/ROOT/pve-1@bmhdrives-20261224-221005');
  const names = ['rpool/ROOT/pve-1@manual', 'rpool/ROOT/pve-1@bmhdrives-1', 'rpool/ROOT/pve-1@bmhdrives-2', 'rpool/ROOT/pve-1@bmhdrives-3', 'rpool/ROOT/pve-1@bmhdrives-4', 'rpool/data@bmhdrives-1'];
  assert.deepEqual(agent.oldSnapshots(names, 'rpool/ROOT/pve-1'), ['rpool/ROOT/pve-1@bmhdrives-1']);
  // On in Settings: the dialog starts ticked, and unticking it takes none.
  await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { updatesSnapshot: true, quietTimes: [{ days: [0, 1, 2, 3, 4, 5, 6], from: '00:00', to: '00:00' }] } });
  assert.equal((await call(`/api/hosts/${h.id}/updates`, { token: admin })).data.summary.snapshot_default, true);
  // Quiet all day: the Updates page says until when, and an install by hand still runs.
  const ov = (await call('/api/updates', { token: admin })).data;
  assert.ok(ov.quiet_until > Date.now() + 3600000);
  const r3 = await call(`/api/hosts/${h.id}/os-update`, { method: 'POST', token: admin, body: { password: PW, mode: 'security', confirm: 'zfs-pve', snapshot: false } });
  assert.equal(r3.status, 200, JSON.stringify(r3.data));
  const c3 = (await call('/api/agent/poll?wait=0', { token: h.key })).data.commands.find((x) => x.action === 'os_update');
  assert.equal(c3.args.snapshot, undefined, 'unticked: none, though Settings has it on');
  await call('/api/settings/prefs', { method: 'PUT', token: admin, body: { updatesSnapshot: false, quietTimes: [] } });
});

test('the weekly summary: drives, vulnerabilities, updates and the plan in one notification, sent on its day', async () => {
  const s = await import(path.join(root, 'bmhdrives/server/src/summary.js'));
  const p = { weeklySummary: true, weeklyDay: 1, weeklyTime: '09:00' };
  const from = new Date(2026, 11, 24, 12, 0).getTime(); // a Thursday
  assert.equal(s.nextWeekly(p, from), new Date(2026, 11, 28, 9, 0).getTime());
  assert.equal(s.nextWeekly({ ...p, weeklySummary: false }, from), null);
  const r = await call('/api/summary/send', { method: 'POST', token: admin });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const ev = (await call('/api/events?limit=10', { token: admin })).data.events.find((e) => e.kind === 'weekly_summary');
  assert.match(ev.title, /^Your week in BmhDrives, \w{3} \d+ to \w{3} \d+$/);
  assert.match(ev.message, /^Drives: /m); assert.match(ev.message, /^Vulnerabilities: /m); assert.match(ev.message, /^Updates: /m);
  const m = await import(path.join(root, 'bmhdrives/server/src/messages.js'));
  assert.equal(m.levelWord(ev), 'Summary');
});

// The look shared by every page: where colours and text sizes may be written, how a theme falls back,
// and the Updates page's grouping, filters, first sentence and Install On N Hosts count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = path.join(root, 'bmhdrives/web/src');
const U = await import(path.join(src, 'updates-logic.js'));
globalThis.matchMedia ??= () => ({ matches: true });
const { themeFor } = await import(path.join(src, 'theme.js'));
const files = [...fs.readdirSync(src).map((f) => path.join(src, f)), ...fs.readdirSync(path.join(src, 'pages')).map((f) => path.join(src, 'pages', f))]
  .filter((f) => /\.(jsx?|css)$/.test(f));
const read = (f) => fs.readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');

test('look: every colour comes from themes.css (brand logos and the theme list aside)', () => {
  const allowed = ['themes.css', 'themes.js', 'brands.jsx'];
  for (const f of files.filter((f) => !allowed.includes(path.basename(f)))) {
    assert.doesNotMatch(read(f), /#[0-9a-fA-F]{3,8}\b(?=[\s;,)'"}])|\brgba?\(|\bhsla?\(/, path.relative(root, f));
  }
});

test('look: no text is set smaller than 12px', () => {
  for (const f of files) {
    const text = read(f);
    for (const m of text.matchAll(/font-size:\s*([\d.]+)px/g)) assert.ok(Number(m[1]) >= 12, `${path.relative(root, f)}: ${m[0]}`);
    for (const m of text.matchAll(/fontSize[:=]\s*['"{]?\s*([\d.]+)/g)) assert.ok(Number(m[1]) >= 12, `${path.relative(root, f)}: ${m[0]}`);
  }
});

test('look: an unknown or removed theme falls back to Petrol, the old choices still work', () => {
  for (const id of [undefined, null, '', 'neon', 'PETROL', 42]) assert.equal(themeFor(id).id, 'petrol', String(id));
  assert.equal(themeFor('light').id, 'daylight');
  assert.equal(themeFor('dark').id, 'petrol');
  assert.equal(themeFor('system').id, 'petrol', 'a dark device');
  assert.equal(themeFor('blossom').id, 'blossom');
});

// ---- the Updates page ----------------------------------------------------------------------------------
const host = (name, over = {}) => ({ id: name, name, os: 'Debian GNU/Linux 12 (bookworm)', hostname: `${name}.lan`, kind: 'machine', state: 'current', pending: 0, security: 0,
  checked_at: 1, vulns: { total: 0, kev: 0, critical: 0, high: 0 }, reboot: { required: false }, posture: { score: 95, grade: 'A' }, ...over });
const vul = (o) => ({ total: 1, kev: 0, critical: 0, high: 0, ...o });
const fleet = [
  host('docs-vm', { kind: 'vm', state: 'vulnerable', pending: 3, security: 2, vulns: vul({ high: 1 }), posture: { score: 77, grade: 'C' } }),
  host('pve-01', { state: 'vulnerable', pending: 8, security: 3, vulns: vul({ total: 3, kev: 1, high: 2 }), reboot: { required: true }, posture: { score: 45, grade: 'F' } }),
  host('office-pc', { state: 'vulnerable', os: 'Windows 11 Pro 24H2', pending: 2, security: 1, vulns: vul({ total: 3, critical: 3 }), posture: { score: 63, grade: 'D' } }),
  host('vps-edge', { kind: 'vm', state: 'vulnerable', os: 'Ubuntu 24.04.1 LTS', pending: 5, security: 3, vulns: vul({ high: 2 }), posture: { score: 56, grade: 'D' } }),
  host('studio-mac', { os: 'macOS 15.2', pending: 2, security: 1, posture: { score: 84, grade: 'B' } }),
  host('garage-nas', { os: 'TrueNAS SCALE 24.10.1', pending: 1 }),
  host('web-ct', { kind: 'container', reboot: { required: true } }),
  host('media-server', { state: 'agent_old', pending: null, checked_at: null, posture: null }),
  host('quiet-box'),
];

test('updates: each host once, in the first group it fits, worst first; empty groups left out', () => {
  const groups = U.groupHosts(fleet);
  assert.deepEqual(groups.map((g) => g.id), ['vulnerable', 'waiting', 'hand', 'current']);
  const names = (id) => groups.find((g) => g.id === id).rows.map((h) => h.name);
  assert.deepEqual(names('vulnerable'), ['pve-01', 'office-pc', 'vps-edge', 'docs-vm'], 'exploited, then critical, then the lowest score');
  assert.deepEqual(names('waiting'), ['studio-mac', 'garage-nas'], 'security updates first');
  assert.deepEqual(names('hand'), ['media-server', 'web-ct'], 'by name when nothing else differs');
  assert.deepEqual(names('current'), ['quiet-box']);
  assert.equal(groups.flatMap((g) => g.rows).length, fleet.length, 'nobody twice, nobody lost');
  assert.deepEqual(U.groupHosts([host('a', { state: 'unsupported' })]).map((g) => g.id), ['unchecked']);
});

test('updates: search, type and grade combine', () => {
  const pick = (f) => fleet.filter((h) => U.matches(h, { ...U.NO_FILTERS, ...f })).map((h) => h.name).sort();
  assert.deepEqual(pick({ kind: 'vm' }), ['docs-vm', 'vps-edge']);
  assert.deepEqual(pick({ grades: ['D', 'F'] }), ['office-pc', 'pve-01', 'vps-edge']);
  assert.deepEqual(pick({ kind: 'vm', grades: ['D', 'F'] }), ['vps-edge']);
  assert.deepEqual(pick({ search: 'ubuntu', grades: ['D'] }), ['vps-edge'], 'search reads the operating system too');
  assert.deepEqual(pick({ search: ' PVE ' }), ['pve-01']);
  assert.deepEqual(pick({ search: 'quiet-box.lan' }), ['quiet-box'], 'and the host name');
  assert.deepEqual(pick({ search: 'nothing-like-it' }), []);
  assert.equal(pick({ grades: ['A'] }).includes('media-server'), false, 'a host with no score has no grade');
  assert.equal(U.isFiltering(U.NO_FILTERS), false);
  assert.equal(U.isFiltering({ ...U.NO_FILTERS, search: '  ' }), false);
});

test('updates: the filters survive the address, and unknown values are dropped', () => {
  const f = { kind: 'machine', grades: ['F', 'C'], search: 'pve' };
  assert.equal(U.filtersHash(f), '#/updates?type=machine&grade=C,F&q=pve');
  assert.deepEqual(U.readFilters(U.filtersHash(f)), { kind: 'machine', grades: ['C', 'F'], search: 'pve' });
  assert.deepEqual(U.readFilters('#/updates?type=spaceship&grade=z,a'), { kind: 'all', grades: ['A'], search: '' });
  assert.deepEqual(U.readFilters('#/updates'), U.NO_FILTERS);
  assert.equal(U.filtersHash(U.NO_FILTERS), '#/updates');
  assert.equal(U.filtersHash({ ...U.NO_FILTERS, search: 'a&b' }), '#/updates?q=a%26b');
});

test('updates: the sentence under the title names the most urgent thing', () => {
  assert.equal(U.headline(fleet), 'Four hosts have urgent vulnerabilities. Start with pve-01, where one is already being exploited.');
  assert.equal(U.headline(fleet.filter((h) => h.name !== 'pve-01')), 'Three hosts have urgent vulnerabilities. Start with office-pc.');
  assert.equal(U.headline(fleet.filter((h) => h.state !== 'vulnerable')), 'Two hosts have updates waiting.');
  assert.equal(U.headline([host('a'), host('b')]), 'Every checked host is up to date.');
  assert.equal(U.headline([host('a', { checked_at: null })]), '');
});

test('updates: Install On N Hosts counts the hosts one run can update', () => {
  const can = (h, o = {}) => ({ ...h, can_update: true, modes: ['security', 'all'], ...o });
  assert.equal(U.readyCount(fleet), 0, 'nothing without remote updates');
  const list = [can(fleet[1]), can(fleet[2]), can(fleet[4], { modes: ['all'] }), can(fleet[3], { allowed_modes: ['all'] }), fleet[0]];
  assert.equal(U.readyCount(list), 2, 'security updates where any host can take them');
  assert.equal(U.readyCount([can(fleet[4], { modes: ['all'] }), can(fleet[5], { modes: ['all'] })]), 2, 'otherwise any updates');
});

test('pools: what counts as degraded, and the scrub line in plain words', async () => {
  const P = await import(path.join(src, 'pools.js'));
  assert.equal(P.poolBad({ health: 'online' }), false);
  assert.equal(P.poolBad({ health: 'DEGRADED' }), true);
  assert.equal(P.poolBad({ health: 'healthy' }), false);
  const bad = P.badPools([{ name: 'nas', storage: { pools: [{ name: 'Tank', health: 'degraded' }], arrays: [{ name: 'md0', health: 'healthy', members: ['/dev/sda1'] }] } }, { name: 'off', disabled: true, storage: { pools: [{ name: 'X', health: 'faulted' }] } }]);
  assert.deepEqual(bad.map((b) => b.pool.name), ['Tank']);
  const line = P.scanLine('scrub repaired 0B in 05:31:51 with 2 errors on Wed Dec 16 22:44:51 2026');
  assert.match(line, /^Last scrub Dec 16(, 2026)?: 2 errors, took 5 hr 31 min$/);
  assert.match(P.scanLine('scrub repaired 1.2M in 00:03:01 with 0 errors on Sun Nov 22 06:03:04 2026'), /no errors, 1\.2M repaired, took 3 min/);
  assert.equal(P.scanLine('scrub in progress since Mon Dec 21'), 'Scrub in progress since Mon Dec 21');
});

test('Install On N Hosts names the kind of updates it installs', () => {
  const sec = { can_update: true, modes: ['security', 'all'], security: 2, pending: 3 };
  const mac = { can_update: true, modes: ['all'], security: 1, pending: 2 };
  assert.equal(U.readyMode([sec, mac]), 'security');
  assert.equal(U.readyCount([sec, mac]), 1);
  assert.equal(U.readyMode([mac]), 'all');
});

test('pools: a name starting with The, and members named by their drive', async () => {
  const P = await import(path.join(src, 'pools.js'));
  assert.equal(P.poolTitle({ name: 'TheWarehouse', kind: 'zfs' }), 'TheWarehouse pool');
  assert.equal(P.poolTitle({ name: 'tank', kind: 'zfs' }), 'The tank pool');
  assert.equal(P.poolTitle({ name: 'theater', kind: 'zfs' }), 'The theater pool');
  assert.equal(P.poolTitle({ name: 'BigPool', kind: 'zfs' }), 'The BigPool', 'a name that says pool already');
  assert.equal(P.poolTitle({ name: 'boot-pool', kind: 'zfs' }), 'The boot-pool');
  assert.equal(P.poolTitle({ name: 'md0', kind: 'md' }), 'The md0 array');
  assert.equal(P.poolTitle({ name: 'md0', kind: 'raid1' }), 'The md0 array');
  const drives = [{ device: '/dev/sda', serial: '9LG5K2RA' }, { device: '/dev/nvme0n1', serial: 'S5GXNF0R412873' }];
  assert.equal(P.memberDrive({ path: '/dev/sda3' }, drives), drives[0]);
  assert.equal(P.memberDrive({ path: '/dev/nvme0n1p2' }, drives), drives[1]);
  assert.equal(P.memberDrive({ path: '/dev/disk/by-id/ata-WDC_WD140EDGZ-11B2DA2_9LG5K2RA-part1' }, drives), drives[0]);
  assert.equal(P.memberDrive({ path: '/dev/disk/by-partuuid/ace7c871' }, drives), null);
  assert.equal(P.memberDrive({ path: '/dev/disk/by-partuuid/ace7c871', disk: '/dev/sda' }, drives), drives[0]);
});

test('update output: steps, packages and problems read from apt, apk and dnf', () => {
  const apt = ['== 2026-12-23T17:06:40Z sh -c apt-get update -q && apt-get -y upgrade', 'Get:1 http://deb.debian.org/debian trixie InRelease [140 kB]',
    'Unpacking openssl (3.5.4-1~deb13u1) over (3.5.1-1) ...', 'Setting up openssl (3.5.4-1~deb13u1) ...', 'Setting up libc-bin (2.41-12) ...', 'W: Possible missing firmware /lib/firmware/x.bin'].join('\n');
  const r = U.readRunLog(apt);
  assert.deepEqual(r.packages.find((p) => p.name === 'openssl'), { name: 'openssl', to: '3.5.4-1~deb13u1', from: '3.5.1-1' });
  assert.equal(r.packages.find((p) => p.name === 'libc-bin').to, '2.41-12');
  assert.equal(r.problems.length, 1);
  assert.equal(U.runStep('running', apt), 3);
  assert.equal(U.runStep('running', 'Get:1 http://x InRelease'), 2);
  assert.equal(U.runStep('running', ''), 1);
  assert.equal(U.runStep('done', ''), 4);
  assert.equal(U.runStep('waiting', ''), 0);
  assert.deepEqual(U.readRunLog('(1/2) Upgrading musl (1.2.4-r2 -> 1.2.4-r3)').packages[0], { name: 'musl', from: '1.2.4-r2', to: '1.2.4-r3' });
  assert.equal(U.readRunLog('  Upgrading        : openssl-libs-1:3.0.7-27.el9.x86_64       1/4').packages[0].name, 'openssl-libs');
  assert.equal(U.readRunLog('E: Unable to locate package foo').problems.length, 1);
  const h = U.logHeading('== 2026-12-23T17:06:40Z sh -c apt-get update -q && apt-get -y upgrade');
  assert.equal(h.what, 'Installing with apt');
  assert.equal(U.logHeading('Setting up x'), null);
});

test('What’s New: the releases someone hasn’t seen, from the changelog', async () => {
  const W = await import(path.join(src, 'whatsnew-logic.js'));
  const md = fs.readFileSync(path.join(root, 'bmhdrives/CHANGELOG.md'), 'utf8');
  const list = W.releases(md);
  const version = JSON.parse(fs.readFileSync(path.join(root, 'bmhdrives/server/package.json'), 'utf8')).version;
  assert.equal(list[0].version, version, 'the changelog starts with this version, so What’s New has its notes');
  assert.deepEqual(W.unseen('1.0.7', '1.0.5', null, list).map((r) => r.version), ['1.0.7', '1.0.6']);
  assert.deepEqual(W.unseen('1.0.7', null, '1.0.6', list).map((r) => r.version), ['1.0.7']);
  assert.deepEqual(W.unseen('1.0.7', null, null, list).map((r) => r.version), ['1.0.7']);
  assert.deepEqual(W.unseen('1.0.7', '1.0.7', null, list), []);
  const s = W.sections(list[0].lines);
  assert.ok(s[0].intro.length && !s[0].title, 'an opening paragraph');
  assert.ok(s.some((x) => x.title && x.items.length), 'a titled section with items');
  assert.ok(s.every((x) => x.items.every((i) => !i.startsWith('- '))));
  // A release with features has its New section; a fixes-only release, like 1.0.12, doesn't need one.
  const withNew = list.find((r) => r.version === '1.0.11');
  assert.ok(W.sections(withNew.lines).some((x) => x.title === 'New' && x.items.length >= 2));
});

test('update output: progress redrawn on one line keeps only its last state', async () => {
  const U = await import(path.join(src, 'updates-logic.js'));
  assert.equal(U.cleanLogLine('(Reading database ... 5%(Reading database ... 10%(Reading database ... 45678 files and directories currently installed.)'), '(Reading database ... 45678 files and directories currently installed.)');
  assert.equal(U.cleanLogLine('Progress: [ 10%]\rProgress: [ 50%]\rDone'), 'Done');
  assert.equal(U.cleanLogLine('Setting up sudo (1.9.16p2-3+deb13u9) ...'), 'Setting up sudo (1.9.16p2-3+deb13u9) ...');
});

test('hosts with the same risk keep one order, by name', () => {
  const v = { kev: 1, critical: 2 };
  const h = (name) => ({ name, vulns: v, posture: { score: 55 } });
  const sorted = [h('stanley'), h('Dwight'), h('creed')].sort(U.byRisk).map((x) => x.name);
  assert.deepEqual(sorted, [h('creed'), h('Dwight'), h('stanley')].sort(U.byRisk).map((x) => x.name));
  assert.deepEqual(sorted, ['creed', 'Dwight', 'stanley']);
});

test('the Updates list puts the riskiest vulnerable host first, whatever else is on the list', () => {
  const vuln = (name, critical, score) => ({ name, state: 'vulnerable', pending: 0, vulns: { kev: 1, critical }, posture: { score } });
  const ok = (name, pending = 0) => ({ name, state: 'current', pending, security: 0, vulns: { kev: 0, critical: 0 }, posture: { score: 100 } });
  const live = [vuln('DockerII', 15, 59), vuln('Dwight', 38, 55), ok('Home Assistant'), vuln('PBS', 15, 59), vuln('creed', 38, 55),
    vuln('pdm', 15, 69), vuln('stanley', 42, 55), ok('truenas', 3), ok('truenas II')];
  const want = ['stanley', 'creed', 'Dwight', 'DockerII', 'PBS', 'pdm'];
  for (let i = 0; i < 20; i++) {
    const shuffled = [...live].sort(() => Math.random() - 0.5);
    const g = U.groupHosts(shuffled).find((x) => x.rows.some((h) => h.state === 'vulnerable'));
    assert.deepEqual(g.rows.map((h) => h.name), want);
  }
});

test('a host that updates itself has its own group on Updates, not Not Checked', () => {
  const ha = { name: 'Home Assistant', state: 'unsupported', manager: 'homeassistant', reason: 'homeassistant', pending: null, vulns: { kev: 0, critical: 0 } };
  const odd = { name: 'odd', state: 'unsupported', reason: 'container', pending: null, vulns: { kev: 0, critical: 0 } };
  const g = U.groupHosts([odd, ha]);
  assert.deepEqual(g.map((x) => [x.id, x.rows.map((h) => h.name)]), [['self', ['Home Assistant']], ['unchecked', ['odd']]]);
});

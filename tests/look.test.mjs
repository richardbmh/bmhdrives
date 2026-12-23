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

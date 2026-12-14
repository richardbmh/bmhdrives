// Release bookkeeping: one version everywhere Home Assistant and npm read it, and a changelog
// entry for it, so an update actually reaches installs.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const json = (p) => JSON.parse(read(p));
const yamlVersion = (p) => read(p).match(/^version:\s*"?([^"\s]+)"?\s*$/m)?.[1];
const headings = (p) => [...read(p).matchAll(/^## (\S+)/gm)].map((m) => m[1]);

test('release: the app version is the same everywhere', () => {
  const version = json('bmhdrives/server/package.json').version;
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.deepEqual({
    web: json('bmhdrives/web/package.json').version,
    'server lockfile': json('bmhdrives/server/package-lock.json').version,
    'web lockfile': json('bmhdrives/web/package-lock.json').version,
    'Home Assistant app': yamlVersion('bmhdrives/config.yaml'),
    'Home Assistant agent app': yamlVersion('bmhdrives-agent/config.yaml'),
    'Home Assistant integration': json('custom_components/bmhdrives/manifest.json').version,
  }, {
    web: version, 'server lockfile': version, 'web lockfile': version,
    'Home Assistant app': version, 'Home Assistant agent app': version, 'Home Assistant integration': version,
  });
});

test('release: both changelogs have an entry for the app version', () => {
  const version = json('bmhdrives/server/package.json').version;
  for (const p of ['bmhdrives/CHANGELOG.md', 'bmhdrives-agent/CHANGELOG.md']) {
    const list = headings(p);
    assert.ok(list.includes(version), `${p} has no "## ${version}" entry`);
    // Newest first: only "Unreleased" may come above the current version.
    assert.ok(list.filter((h) => h !== 'Unreleased')[0] === version, `${p} lists another version above ${version}`);
  }
});

test('release: the agent reports the version in its package.json', () => {
  const version = json('bmhdrives/agent/package.json').version;
  assert.equal(read('bmhdrives/agent/agent.js').match(/export const VERSION = '([^']+)'/)?.[1], version);
});

test('Home Assistant integration: translations match strings.json, and the manifest is complete', () => {
  assert.deepEqual(json('custom_components/bmhdrives/translations/en.json'), json('custom_components/bmhdrives/strings.json'));
  const m = json('custom_components/bmhdrives/manifest.json');
  for (const k of ['domain', 'name', 'codeowners', 'documentation', 'iot_class', 'version']) assert.ok(m[k], `manifest.json has no ${k}`);
  assert.equal(m.domain, 'bmhdrives');
});

test('agent image: the Agents page and README pull the image the Images workflow publishes', () => {
  const workflow = read('.github/workflows/images.yml');
  assert.match(workflow, /image: bmhdrives-agent\s+context: bmhdrives\/agent/);
  const owner = read('repository.yaml').match(/github\.com\/([^/\s]+)\//)?.[1];
  const image = `ghcr.io/${owner}/bmhdrives-agent`;
  assert.ok(read('bmhdrives/web/src/pages/agents.jsx').includes(`'${image}:latest'`), `Agents page doesn't use ${image}`);
  assert.ok(read('README.md').includes(image), `README doesn't mention ${image}`);
});

// The grading engine on real smartctl output (Scrutiny's test data).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { assess, identity, driveKey, selfTests } from '../bmhdrives/server/src/health.js';
import { readDrive } from '../bmhdrives/server/src/collector.js';
import { markdownEscape } from '../bmhdrives/server/src/http.js';

const fixture = (n) => JSON.parse(fs.readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8'));

test('healthy drives are graded healthy, without false alarms', () => {
  for (const n of ['smart-ata', 'smart-sat', 'smart-nvme', 'smart-ata-full']) {
    const r = assess(fixture(n));
    assert.equal(r.grade, 'healthy', `${n}: ${JSON.stringify(r.reasons)}`);
  }
});

test('failing drives are graded unhealthy, with reasons', () => {
  for (const n of ['smart-fail2', 'smart-nvme-failed', 'smart-scsi']) {
    const r = assess(fixture(n));
    assert.equal(r.grade, 'unhealthy', n);
    assert.ok(r.reasons.some((x) => x.level === 'unhealthy'), n);
  }
});

test('SMART self-check failure alone makes a drive unhealthy', () => {
  const info = fixture('smart-ata');
  info.smart_status = { passed: false };
  assert.equal(assess(info).grade, 'unhealthy');
});

test('a failed last self-test makes a drive unhealthy', () => {
  const info = fixture('smart-nvme');
  info.nvme_self_test_log = { current_self_test_operation: { value: 0 }, table: [{ self_test_code: { value: 1, string: 'Short' }, self_test_result: { value: 7, string: 'Completed: failed segments' }, power_on_hours: 10 }] };
  const r = assess(info);
  assert.equal(r.grade, 'unhealthy');
  assert.match(r.reasons.map((x) => x.text).join(' '), /self-test failed/);
});

test('reallocated sectors growing in the last 30 days means Replace Soon', () => {
  const info = fixture('smart-ata');
  const a5 = info.ata_smart_attributes.table.find((a) => a.id === 5);
  a5.raw.value = 8; a5.raw.string = '8';
  const r = assess(info, { baseline: { 5: 2 } });
  assert.equal(r.grade, 'replace_soon', JSON.stringify(r.reasons));
});

test('a worn SSD is Replace Soon, a fully worn one Unhealthy', () => {
  const info = fixture('smart-nvme');
  info.nvme_smart_health_information_log.percentage_used = 92;
  assert.equal(assess(info).grade, 'replace_soon');
  info.nvme_smart_health_information_log.percentage_used = 100;
  assert.equal(assess(info).grade, 'unhealthy');
});

test('a hot hard drive is Replace Soon; the limit is a rule', () => {
  const info = fixture('smart-ata');
  info.temperature = { current: 61 };
  assert.equal(assess(info).grade, 'replace_soon');
  assert.equal(assess(info, { rules: { tempLimitHdd: 65 } }).grade, 'healthy');
});

test('an ignored attribute does not affect the grade', () => {
  const r = assess(fixture('smart-scsi'), { ignored: ['scsi_grown_defect_list'] });
  assert.notEqual(r.reasons.some((x) => x.attr === 'scsi_grown_defect_list'), true);
});

test('identity and drive key', () => {
  const id = identity(fixture('smart-nvme'));
  assert.equal(id.type, 'nvme');
  assert.ok(id.serial);
  assert.ok(driveKey(id).length > 3);
  assert.equal(identity(fixture('smart-ata')).type, 'hdd');
});

test('self-test log is read, from the extended log smartctl -x gives', () => {
  const t = selfTests(fixture('smart-ata-full'));
  assert.ok(t.log.length > 0);
  assert.equal(t.log[0].result, 'passed');
  assert.equal(t.log[0].hours, 14417);
  // Drives without the extended log fall back to the standard one.
  const std = selfTests({ device: { protocol: 'ATA' }, ata_smart_self_test_log: { standard: { table: [{ type: { string: 'Short offline' }, status: { value: 0, string: 'Completed without error' }, lifetime_hours: 5 }] } } });
  assert.equal(std.log[0].result, 'passed');
});

test('a drive that says it has no self-tests is marked so (Apple SSDs)', async () => {
  const { selfTests } = await import('../bmhdrives/server/src/health.js');
  const nvme = JSON.parse(fs.readFileSync(new URL('./fixtures/smart-nvme.json', import.meta.url), 'utf8'));
  assert.equal(selfTests(nvme).supported, null);
  assert.equal(selfTests({ ...nvme, nvme_optional_admin_commands: { self_test: false } }).supported, false);
  assert.equal(selfTests({ ...nvme, nvme_optional_admin_commands: { self_test: true } }).supported, true);
});

test('self-test log: aborted and interrupted are not passed; a failure at 0% remaining is failed', () => {
  const row = (value, string) => ({ type: { string: 'Short offline' }, status: { value, string, passed: false }, lifetime_hours: 100 });
  const log = selfTests({ device: { protocol: 'ATA' }, ata_smart_self_test_log: { standard: { table: [row(0x10, 'Aborted by host'), row(0x20, 'Interrupted'), row(0x70, 'Completed: read failure')] } } }).log;
  assert.deepEqual(log.map((x) => x.result), ['aborted', 'aborted', 'failed']);
});

test('a device name or type that starts with a dash never reaches smartctl', async () => {
  assert.equal((await readDrive({ name: '--set=standby,now' })).error, 'Invalid device name.');
  assert.equal((await readDrive({ name: '/dev/sda', type: '-T' })).error, 'Invalid device name.');
});

test('agent text in Markdown notifications stays literal', () => {
  assert.equal(markdownEscape('[click](http://x) *bold*'), '\\[click\\]\\(http://x\\) \\*bold\\*');
});

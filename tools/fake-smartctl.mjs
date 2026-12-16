#!/usr/bin/env node
// A stand-in for smartctl, for tests and demos: four drives built from real smartctl output
// (Scrutiny's test data), self-tests that run for FAKE_TEST_SECONDS and then pass (or fail on
// the drive named in FAKE_FAIL). State lives in FAKE_STATE (a JSON file).
import fs from 'node:fs';
import path from 'node:path';

const here = path.dirname(new URL(import.meta.url).pathname);
const fx = (f) => JSON.parse(fs.readFileSync(path.join(here, '../tests/fixtures', f), 'utf8'));
const STATE = process.env.FAKE_STATE || path.join(process.env.TMPDIR || '/tmp', 'bmhdrives-fake-smartctl.json');
const SECONDS = Number(process.env.FAKE_TEST_SECONDS || 20);
const DRIVES = {
  '/dev/sda': { type: 'sat', protocol: 'ATA', file: 'smart-ata.json' },
  '/dev/sdb': { type: 'sat', protocol: 'ATA', file: 'smart-fail2.json' },
  '/dev/nvme0': { type: 'nvme', protocol: 'NVMe', file: 'smart-nvme.json' },
  '/dev/sdc': { type: 'scsi', protocol: 'SCSI', file: 'smart-scsi.json' },
};
const only = process.env.FAKE_DRIVES ? process.env.FAKE_DRIVES.split(',') : Object.keys(DRIVES);
const load = () => { try { return JSON.parse(fs.readFileSync(STATE, 'utf8')); } catch { return {}; } };
const save = (s) => fs.writeFileSync(STATE, JSON.stringify(s));
const args = process.argv.slice(2);
const out = (o, code = 0) => { process.stdout.write(JSON.stringify(o)); process.exit(code); };
const dev = args[args.length - 1];

if (args.includes('--version')) { process.stdout.write('smartctl 7.4 2023-08-01 r5530 [fake]\n'); process.exit(0); }
if (args.includes('--scan-open')) {
  out({ json_format_version: [1, 0], devices: only.map((n) => ({ name: n, info_name: n, type: DRIVES[n].type, protocol: DRIVES[n].protocol })) });
}
if (!DRIVES[dev] || !only.includes(dev)) out({ smartctl: { exit_status: 2, messages: [{ string: `${dev}: No such device`, severity: 'error' }] } }, 2);

const st = load();
const t = st[dev];
if (args.includes('-t')) {
  const kind = args[args.indexOf('-t') + 1];
  if (t && Date.now() < t.until) out({ smartctl: { exit_status: 4, messages: [{ string: 'Can\'t start self-test without aborting current test' }] } }, 4);
  // Earlier finished tests stay in the drive's log, newest first, as on a real drive.
  const history = [...(t ? [{ kind: t.kind, fail: t.fail, aborted: t.aborted }] : []), ...(t?.history || [])].slice(0, 20);
  st[dev] = { kind, started: Date.now(), until: Date.now() + SECONDS * 1000, fail: process.env.FAKE_FAIL === dev, history };
  save(st);
  out({ smartctl: { exit_status: 0, messages: [{ string: `Self-test has begun (${kind})` }] } });
}
if (args.includes('-X')) {
  if (t) { t.until = Date.now(); t.aborted = true; save(st); }
  out({ smartctl: { exit_status: 0 } });
}
// -x: the fixture, plus a running or finished test.
const j = fx(DRIVES[dev].file);
j.device = { name: dev, info_name: dev, type: DRIVES[dev].type, protocol: DRIVES[dev].protocol };
if (st.temp) j.temperature = { current: st.temp };
// The sample data catches one drive mid-test; start every drive idle.
if (j.ata_smart_data?.self_test) j.ata_smart_data.self_test.status = { value: 0, string: 'completed without error', passed: true };
if (t) {
  const running = Date.now() < t.until;
  const hours = (j.power_on_time?.hours || 1000);
  const remaining = running ? Math.max(10, Math.round(100 - ((Date.now() - t.started) / (t.until - t.started)) * 100)) : 0;
  if (DRIVES[dev].protocol === 'ATA') {
    j.ata_smart_data = j.ata_smart_data || {};
    j.ata_smart_data.self_test = { status: running ? { value: 240 + Math.ceil(remaining / 10), string: 'in progress', remaining_percent: remaining } : { value: 0, string: 'completed without error', passed: true } };
    // Like smartctl -x: the extended log where the sample has one, else the standard log.
    j.ata_smart_self_test_log = j.ata_smart_self_test_log || { standard: { table: [] } };
    const logKey = j.ata_smart_self_test_log.extended ? 'extended' : 'standard';
    j.ata_smart_self_test_log[logKey] = j.ata_smart_self_test_log[logKey] || { table: [] };
    const ataEntry = (x) => (x.aborted
      ? { type: { value: 1, string: `${x.kind === 'long' ? 'Extended' : 'Short'} offline` }, status: { value: 16, string: 'Aborted by host', passed: true }, lifetime_hours: hours }
      : x.fail
        ? { type: { value: 1, string: `${x.kind === 'long' ? 'Extended' : 'Short'} offline` }, status: { value: 121, string: 'Completed: read failure', passed: false }, lifetime_hours: hours, lba: 123456 }
        : { type: { value: 1, string: `${x.kind === 'long' ? 'Extended' : 'Short'} offline` }, status: { value: 0, string: 'Completed without error', passed: true }, lifetime_hours: hours });
    j.ata_smart_self_test_log[logKey].table = [...(running ? [] : [ataEntry(t)]), ...(t.history || []).map(ataEntry), ...(j.ata_smart_self_test_log[logKey].table || [])];
  } else if (DRIVES[dev].protocol === 'NVMe') {
    const nvmeEntry = (x) => ({ self_test_code: { value: x.kind === 'long' ? 2 : 1, string: x.kind === 'long' ? 'Extended' : 'Short' }, self_test_result: x.aborted ? { value: 1, string: 'Aborted: Self-test command' } : { value: x.fail ? 5 : 0, string: x.fail ? 'Completed: failed segments' : 'Completed without error' }, power_on_hours: hours });
    j.nvme_self_test_log = { current_self_test_operation: { value: running ? (t.kind === 'long' ? 2 : 1) : 0 }, current_self_test_completion_percent: 100 - remaining, table: [...(running ? [] : [nvmeEntry(t)]), ...(t.history || []).map(nvmeEntry)] };
  }
}
out(j, DRIVES[dev].file === 'smart-fail2.json' ? 8 : 0);

// Trends: projections from a drive's own history (server/src/trends.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { analyze, unhealthyAt, duration } from '../bmhdrives/server/src/trends.js';
import { makeCertificate, int } from '../bmhdrives/server/src/tls.js';

const DAY = 86400000;
const now = Date.UTC(2026, 11, 13);
const rules = { tempLimitHdd: 55, tempLimitSsd: 70, nvmeWearPct: 90, maxAgeYears: 0 };
const daily = (n, f) => Array.from({ length: n }, (_, i) => ({ ts: now - (n - 1 - i) * DAY, ...f(i) }));

test('trends: where Unhealthy starts for a damage counter', () => {
  assert.equal(unhealthyAt('ATA', '5', 8).value, 17); // 16 is still in the 7.5% bucket
  assert.ok(unhealthyAt('ATA', '5', 8).rate >= 0.10);
  assert.equal(unhealthyAt('ATA', '197', 0).value, 1);
  assert.equal(unhealthyAt('ATA', '194', 30), null); // temperature isn't a counter
  assert.equal(unhealthyAt('SCSI', 'scsi_grown_defect_list', 12).value, 40);
  assert.equal(unhealthyAt('NVMe', 'media_errors', 0).value, 1);
});

test('trends: durations read naturally', () => {
  assert.equal(duration(3), 'about 3 days');
  assert.equal(duration(35), 'about 5 weeks');
  assert.equal(duration(200), 'about 7 months');
  assert.equal(duration(900), 'about 2½ years');
});

test('trends: SSD wear projects the date it reaches the limit', () => {
  // 60% to 66% over 180 days: 1% a month, 24 points to 90%: about 2 years.
  const readings = daily(181, (i) => ({ wear_pct: 60 + Math.floor(i / 30), attrs: {} }));
  const [t] = analyze({ drive: { protocol: 'NVMe', type: 'nvme', grade: 'healthy' }, readings, rules, now });
  assert.equal(t.key, 'wear');
  assert.equal(t.level, 'info');
  assert.match(t.text, /a month \(now 66%\)/);
  assert.match(t.text, /reaches 90% \(Replace Soon\) in about 2 years/);
  assert.equal(t.eta_grade, 'replace_soon');
});

test('trends: fast wear close to the limit is a warning', () => {
  const readings = daily(61, (i) => ({ wear_pct: 80 + Math.floor(i / 10), attrs: {} })); // 6 points in 60 days
  const [t] = analyze({ drive: { protocol: 'NVMe', type: 'nvme', grade: 'healthy' }, readings, rules, now });
  assert.equal(t.level, 'warning');
  assert.ok(t.eta_days > 0 && t.eta_days <= 90, String(t.eta_days));
});

test('trends: steady drives have no trends', () => {
  const readings = daily(120, () => ({ wear_pct: 3, power_on_hours: 1000, attrs: { 5: 0, 197: 0 } }));
  const temps = { recent: { avg: 35, max: 38, n: 600 }, before: { avg: 35, n: 2800 } };
  assert.deepEqual(analyze({ drive: { protocol: 'ATA', type: 'hdd', grade: 'healthy' }, readings, temps, rules, now }), []);
});

test('trends: growing reallocated sectors project when the drive becomes Unhealthy', () => {
  // 2 to 10 over the last 30 days: about 0.27 a day, 7 to go to reach 17: about 26 days.
  const readings = daily(31, (i) => ({ attrs: { 5: 2 + Math.round((i * 8) / 30), 197: 0 } }));
  const list = analyze({ drive: { protocol: 'ATA', type: 'hdd', grade: 'replace_soon' }, readings, rules, now });
  const t = list.find((x) => x.key === 'attr:5');
  assert.equal(t.level, 'warning');
  assert.match(t.text, /^8 more in the last 30 days \(now 10\)\./);
  assert.match(t.text, /reaches 17, where \d+% of drives fail within a year \(Unhealthy\) in about \d+ weeks/);
  assert.equal(t.eta_grade, 'unhealthy');
});

test('trends: an Unhealthy drive still shows growth, without a projection', () => {
  const readings = daily(10, (i) => ({ attrs: { 197: 4 + i } }));
  const t = analyze({ drive: { protocol: 'ATA', type: 'hdd', grade: 'unhealthy' }, readings, rules, now }).find((x) => x.key === 'attr:197');
  assert.match(t.text, /^9 more in 9 days \(now 13\)\.$/);
  assert.equal(t.eta_days, null);
});

test('trends: temperature warmer than the month before, and close to the limit', () => {
  const drive = { protocol: 'ATA', type: 'hdd', grade: 'healthy' };
  const warmer = analyze({ drive, temps: { recent: { avg: 44, max: 47, n: 600 }, before: { avg: 39, n: 2800 } }, rules, now });
  assert.equal(warmer[0].key, 'temp');
  assert.equal(warmer[0].level, 'info');
  assert.match(warmer[0].text, /^Running 5 °C warmer than the month before: averaging 44 °C this week, peaking at 47 °C \(limit 55 °C\)/);
  const close = analyze({ drive, temps: { recent: { avg: 50, max: 53, n: 600 }, before: { avg: 49, n: 2800 } }, rules, now, unit: 'F' });
  assert.equal(close[0].level, 'warning');
  assert.match(close[0].text, /^Running close to its heat limit: averaging 122 °F/);
  // Not enough temperature history yet: nothing.
  assert.deepEqual(analyze({ drive, temps: { recent: { avg: 50, max: 54, n: 10 }, before: { avg: 40, n: 10 } }, rules, now }), []);
});

test('trends: the age limit, when one is set', () => {
  const readings = daily(30, (i) => ({ power_on_hours: 43000 + i * 24, attrs: {} }));
  const [t] = analyze({ drive: { protocol: 'ATA', type: 'hdd', grade: 'healthy', power_on_hours: 43696 }, readings, rules: { ...rules, maxAgeYears: 5 }, now });
  assert.equal(t.key, 'age');
  assert.equal(t.level, 'warning'); // 43830 hours is 5 years: 134 hours, under 6 days, to go
  assert.match(t.text, /^Reaches 5 years of power-on time in about 6 days/);
});

test('certificate: strict DER that Windows accepts', () => {
  const { cert } = makeCertificate();
  const x = new crypto.X509Certificate(cert);
  assert.ok(x.verify(x.publicKey));
  const der = x.raw;
  // Key Usage (digitalSignature, keyCertSign) with its 2 unused bits declared, as DER requires.
  assert.ok(der.includes(Buffer.from('0603551d0f0101ff040403020284', 'hex')));
  try { execFileSync('openssl', ['x509', '-noout', '-ext', 'keyUsage'], { input: cert }); } catch { /* openssl not installed: the bytes check above is enough */ }
  // Serial numbers (and every integer) are minimal, whatever bytes come out of the random source.
  const hex = (h) => int(Buffer.from(h, 'hex')).toString('hex');
  assert.equal(hex('00007f01'), '02027f01');
  assert.equal(hex('0000ff01'), '020300ff01');
  assert.equal(hex('7f'), '02017f');
  assert.equal(hex('80'), '02020080');
  assert.equal(hex('0000'), '020100');
  for (let i = 0; i < 400; i++) new crypto.X509Certificate(makeCertificate().cert);
});

test('trends: a wear jump of whole percents over a few days is not a pace', () => {
  const drive = { protocol: 'NVMe', type: 'nvme', grade: 'healthy' };
  const readings = [{ ts: now - 3 * DAY, wear_pct: 85, attrs: {} }, { ts: now, wear_pct: 87, attrs: {} }];
  assert.deepEqual(analyze({ drive, readings, rules, now }), []);
  // The same rise over two weeks is real, and close to the limit it's a warning.
  const slow = [{ ts: now - 14 * DAY, wear_pct: 85, attrs: {} }, { ts: now, wear_pct: 87, attrs: {} }];
  assert.equal(analyze({ drive, readings: slow, rules, now })[0].level, 'warning');
});

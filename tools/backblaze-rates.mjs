#!/usr/bin/env node
// Brings a newer Backblaze lifetime failure-rate table into BmhDrives (bmhdrives/server/src/data/backblaze.json).
//
// Backblaze publishes the table with each quarter's Drive Stats post on its blog. Copy the table's rows (MFG,
// Model, Size, Drive Count, Drive Days, Failures, AFR, with or without an Avg. Age column) into a text file,
// one drive model per line, tab- or comma-separated, then run:
//
//   node tools/backblaze-rates.mjs table.tsv --period-end 2026-12-31 --url https://www.backblaze.com/blog/…
//
// It checks each row (the failure rate has to match failures and drive-days) and the totals, and writes the
// file. Backblaze's terms: cite them as the source, and don't sell the data itself. The README's Credits
// and NOTICE do the first; update the period and the post they name.
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'bmhdrives/server/src/data/backblaze.json');
const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const file = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
const periodEnd = opt('--period-end');
if (!file || !/^\d{4}-\d{2}-\d{2}$/.test(periodEnd || '')) {
  console.error('Usage: node tools/backblaze-rates.mjs table.tsv --period-end YYYY-MM-DD [--url POST_URL]');
  process.exit(2);
}
const num = (s) => Number(String(s).replace(/[,%\s]/g, ''));
const models = [];
for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
  const f = line.split(/\t|,(?=\S)|\s{2,}/).map((x) => x.trim()).filter(Boolean);
  if (f.length < 7 || !/^\d/.test(f[2]) || /^totals?$/i.test(f[0])) continue;
  // MFG, Model, Size, Count, [Avg. Age], Days, Failures, AFR: the age column, where there is one, is dropped.
  const [maker, model, tb, drives, ...rest] = f;
  const [days, failures, afr] = rest.slice(-3);
  const m = { maker, model, tb: num(tb), drives: num(drives), drive_days: num(days), failures: num(failures), afr: num(afr) };
  const check = (m.failures / (m.drive_days / 365)) * 100;
  if (![m.tb, m.drives, m.drive_days, m.failures, m.afr].every(Number.isFinite) || Math.abs(check - m.afr) > 0.006) {
    console.error(`This row doesn't add up (${check.toFixed(2)}% from its failures and drive-days): ${line}`);
    process.exit(1);
  }
  models.push(m);
}
if (models.length < 5) { console.error(`Only ${models.length} rows read: check the file.`); process.exit(1); }
const sum = (k) => models.reduce((a, m) => a + m[k], 0);
const fleet = { drives: sum('drives'), drive_days: sum('drive_days'), failures: sum('failures') };
fleet.afr = Math.round((fleet.failures / (fleet.drive_days / 365)) * 10000) / 100;
const old = JSON.parse(fs.readFileSync(out, 'utf8'));
fs.writeFileSync(out, `${JSON.stringify({ ...old, url: opt('--url') || old.url, period_end: periodEnd, fleet, models }, null, 1)}\n`);
console.log(`${models.length} models, ${fleet.drives.toLocaleString('en-US')} drives, ${fleet.afr}% a year across them, through ${periodEnd}. Written to ${path.relative(root, out)}.`);

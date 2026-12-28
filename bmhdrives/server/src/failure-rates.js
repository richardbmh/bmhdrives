// How often a hard drive's model fails, from Backblaze's published Drive Stats: the lifetime table of their
// data centre's drives (data/backblaze.json, attributed in NOTICE and the README). A model that fails twice
// as often as their fleet stands out before a drive of it fails; one that fails half as often is noted too.
// It never changes a drive's grade: it's about the model, not this drive.
//
// To refresh the table from a newer report, see tools/backblaze-rates.mjs.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
export const BACKBLAZE = require('./data/backblaze.json');

// Fewer drive-days than this (about 2,700 drive-years) and the rate can swing a lot: shown, but not judged.
const FEW_DAYS = 1_000_000;
const norm = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
// smartctl names them "HGST HUH721212ALE604", "WDC  WUH721414ALE6L4", "TOSHIBA MG07ACA14TA" or
// "ST16000NM001G-2KK103": the maker's prefix goes, and a Seagate's suffix after the dash doesn't count.
const MODELS = BACKBLAZE.models.map((m) => ({ ...m, key: norm(m.model) })).sort((a, b) => b.key.length - a.key.length);

export function findModel(model) {
  const words = norm(model).split(' ');
  for (const w of [words.join(''), ...words]) {
    const hit = MODELS.find((m) => w === m.key || (w.startsWith(m.key) && /^[-_]/.test(w.slice(m.key.length))));
    if (hit) return hit;
  }
  return null;
}

// A hard drive's model rate: { model, afr, ratio, level: high | low | typical | few, ... }, or null.
export function modelRate(d) {
  if (!d || d.type !== 'hdd') return null;
  const m = findModel(d.model);
  if (!m) return null;
  const fleet = BACKBLAZE.fleet.afr;
  const ratio = fleet > 0 ? m.afr / fleet : null;
  const few = m.drive_days < FEW_DAYS;
  const level = few ? 'few' : ratio >= 2 ? 'high' : ratio <= 0.5 ? 'low' : 'typical';
  return {
    model: m.model, maker: m.maker, afr: m.afr, drives: m.drives, drive_days: m.drive_days, failures: m.failures,
    fleet_afr: fleet, ratio: ratio == null ? null : Math.round(ratio * 10) / 10, level, period_end: BACKBLAZE.period_end, source: BACKBLAZE.source,
  };
}

// One line for people: "Backblaze's 9,512 drives of this model fail 2.5% a year, 1.8 times their average."
export function rateText(r) {
  if (!r) return null;
  const n = r.drives.toLocaleString('en-US');
  const base = `Backblaze’s ${n} ${r.model} drives failed ${r.afr.toFixed(2)}% a year`;
  if (r.level === 'few') return `${base}, from too few drives to compare yet.`;
  if (r.level === 'high') return `${base}: ${r.ratio} times their ${r.fleet_afr}% average. Keep backups current and a spare at hand.`;
  if (r.level === 'low') return `${base}, under half their ${r.fleet_afr}% average.`;
  return `${base}, near their ${r.fleet_afr}% average.`;
}

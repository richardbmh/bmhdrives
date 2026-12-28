#!/usr/bin/env node
// A stand-in for badblocks, for tests and demos: a surface scan that runs for FAKE_SCAN_SECONDS (default 4),
// printing progress as badblocks -s does, and finding FAKE_BAD bad blocks (default 0) on the drive named in
// FAKE_BAD_DRIVE (any drive when unset). -V answers like badblocks' version.
const args = process.argv.slice(2);
if (args.includes('-V')) { process.stderr.write('badblocks 1.47.0 (5-Feb-2023) [fake]\n'); process.exit(0); }
const dev = args[args.length - 1];
const seconds = Number(process.env.FAKE_SCAN_SECONDS || 4);
const bad = !process.env.FAKE_BAD_DRIVE || process.env.FAKE_BAD_DRIVE === dev ? Number(process.env.FAKE_BAD || 0) : 0;
const write = args.includes('-w');
const phases = write ? (args.includes('-t') ? ['Testing with random pattern: ', 'Reading and comparing: '] : ['0xaa', '0x55', '0xff', '0x00'].flatMap((p) => [`Testing with pattern ${p}: `, 'Reading and comparing: '])) : ['Checking for bad blocks (read-only test): '];
process.stderr.write(write ? 'Checking for bad blocks in read-write mode\nFrom block 0 to 976754645\n' : 'Checking blocks 0 to 976754645\n');
const steps = 4;
let i = 0;
const each = (seconds * 1000) / (phases.length * steps);
const tick = () => {
  const phase = Math.floor(i / steps); const n = i % steps;
  if (phase >= phases.length) {
    for (let b = 0; b < bad; b++) process.stdout.write(`${1000 + b}\n`);
    process.stderr.write(`Pass completed, ${bad} bad blocks found. (${bad}/0/0 errors)\n`);
    process.exit(0);
  }
  const pct = ((n + 1) / steps) * 100;
  process.stderr.write(`${n === 0 ? phases[phase] : ''}${pct.toFixed(2)}% done, 0:0${n} elapsed. (${phase === phases.length - 1 && n === steps - 1 ? bad : 0}/0/0 errors)${'\b'.repeat(40)}`);
  if (n === steps - 1) process.stderr.write('done                                                 \n');
  i++;
  setTimeout(tick, each);
};
process.on('SIGTERM', () => { process.stderr.write('\nInterrupted at block 1234\n'); process.exit(1); });
tick();

// Copies the shared collector into the agent, and the agent into the Home Assistant agent app.
// node tools/sync-collector.mjs          copy
// node tools/sync-collector.mjs --check  fail if any copy differs (for tests and CI)
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const pairs = [
  ['bmhdrives/server/src/collector.js', 'bmhdrives/agent/collector.js'],
  ['bmhdrives/agent/collector.js', 'bmhdrives-agent/agent/collector.js'],
  ['bmhdrives/agent/agent.js', 'bmhdrives-agent/agent/agent.js'],
  ['bmhdrives/agent/package.json', 'bmhdrives-agent/agent/package.json'],
];
const check = process.argv.includes('--check');
let bad = 0;
for (const [from, to] of pairs) {
  const a = fs.readFileSync(path.join(root, from));
  const dest = path.join(root, to);
  const same = fs.existsSync(dest) && fs.readFileSync(dest).equals(a);
  if (same) continue;
  if (check) { console.error(`${to} differs from ${from}`); bad++; continue; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, a);
  console.log(`copied ${from} -> ${to}`);
}
process.exit(bad ? 1 : 0);

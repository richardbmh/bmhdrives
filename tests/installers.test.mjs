// Installers are read by shells that have their own ideas about characters.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('install.ps1 is plain ASCII: PowerShell reads curly quotes as quote marks', () => {
  // A ’ in 'didn’t' ends a single-quoted string in PowerShell and garbles the rest of the script.
  const text = fs.readFileSync(new URL('../bmhdrives/agent/install.ps1', import.meta.url), 'utf8');
  const bad = text.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /[^\x00-\x7F]/.test(l));
  assert.deepEqual(bad, []);
});

test('install.ps1 passes no code to node: Windows PowerShell drops double quotes from arguments', () => {
  // node -p 'split(".")' arrived as split(.) and every Node.js looked too old.
  const text = fs.readFileSync(new URL('../bmhdrives/agent/install.ps1', import.meta.url), 'utf8');
  const bad = text.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => !/^\s*#/.test(l) && /&\s*\$\w+\s+-(p|e|-eval|-print)\b/.test(l));
  assert.deepEqual(bad, []);
});

test('install.ps1 has no two variables that differ only by case: PowerShell treats them as one', () => {
  const text = fs.readFileSync(new URL('../bmhdrives/agent/install.ps1', import.meta.url), 'utf8').replace(/^\s*#.*$/gm, '');
  const byLower = new Map();
  for (const [, n] of text.matchAll(/\$([A-Za-z_]\w*)/g)) byLower.set(n.toLowerCase(), new Set([...(byLower.get(n.toLowerCase()) || []), n]));
  assert.deepEqual([...byLower.values()].filter((s) => s.size > 1).map((s) => [...s]), []);
});

test('install.ps1 starts the agent again if it stops: Task Scheduler does not restart a program that exits', () => {
  const text = fs.readFileSync(new URL('../bmhdrives/agent/install.ps1', import.meta.url), 'utf8');
  assert.match(text, /New-ScheduledTaskTrigger -Once -At \S+ -RepetitionInterval \(New-TimeSpan -Minutes 1\)/);
  assert.match(text, /-MultipleInstances IgnoreNew/);
});

test('installers ask on the machine before allowing remote updates, and yes is the default', () => {
  for (const f of ['install.sh', 'install-macos.sh']) {
    const s = fs.readFileSync(new URL(`../bmhdrives/agent/${f}`, import.meta.url), 'utf8');
    assert.match(s, /\[ -z "\$UPDATES" \][^\n]*\( : <\/dev\/tty \) 2>\/dev\/null/, `${f} asks only when nothing is set and a terminal is there`);
    assert.match(s, /\[Y\/n\]/, `${f}: the question shows yes as the default`);
    assert.match(s, /case "\$answer" in \[nN\]\*\) UPDATES=off ;; \*\) UPDATES=allow ;; esac/, `${f}: anything but no is yes`);
    assert.match(s, /\[ -n "\$UPDATES" \] \|\| UPDATES=allow/, `${f}: with no terminal, updates are allowed`);
  }
  const ps = fs.readFileSync(new URL('../bmhdrives/agent/install.ps1', import.meta.url), 'utf8');
  assert.match(ps, /if \(-not \$Updates\) \{[\s\S]*?Read-Host[\s\S]*?\$Updates = if \(\$answer -match '\^\[nN\]'\) \{ 'off' \} else \{ 'allow' \}/);
});

test('the Docker agent starts the update kept in /state when it is newer than the image, and the image otherwise', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const path = await import('node:path');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bmh-start-'));
  const img = path.join(tmp, 'image'); const kept = path.join(tmp, 'state', 'agent');
  fs.mkdirSync(img, { recursive: true }); fs.mkdirSync(kept, { recursive: true });
  fs.copyFileSync(new URL('../bmhdrives/agent/start.js', import.meta.url), path.join(img, 'start.js'));
  const put = (dir, v, body) => {
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ type: 'module', version: v }));
    fs.writeFileSync(path.join(dir, 'agent.js'), body);
    fs.writeFileSync(path.join(dir, 'collector.js'), 'export {};');
  };
  const run = () => execFileSync(process.execPath, [path.join(img, 'start.js')], { env: { PATH: process.env.PATH, BMHDRIVES_UPDATE_DIR: kept }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    put(img, '1.0.4', "console.log('image');");
    put(kept, '1.0.5', "console.log('kept');");
    assert.equal(run(), 'kept', 'a newer kept update runs');
    put(kept, '1.0.4', "console.log('kept');");
    assert.equal(run(), 'image', 'the same version: the image runs');
    put(kept, '1.0.3', "console.log('kept');");
    assert.equal(run(), 'image', 'a newer image wins once it’s pulled');
    put(kept, '1.0.9', 'this is not javascript {');
    assert.equal(run(), 'image', 'a kept copy that won’t load falls back to the image');
    put(kept, '1.0.9', "console.log('kept');"); fs.rmSync(path.join(kept, 'collector.js'));
    assert.equal(run(), 'image', 'a kept copy with a file missing isn’t used');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
});

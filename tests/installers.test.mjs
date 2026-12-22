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

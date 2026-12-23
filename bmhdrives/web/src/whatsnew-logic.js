// What's New, read from the changelog: its releases, which of them someone hasn't seen, and each one's
// notes as sections. Pure, for the tests.

const parts = (v) => String(v || '0').split('.').map((n) => Number(n) || 0);
export const newer = (a, b) => { const x = parts(a); const y = parts(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };

// The changelog's releases: "## 1.0.7 (2026-12-24)" and the lines under it.
export function releases(md) {
  const out = [];
  for (const block of md.split(/^## /m).slice(1)) {
    const [head, ...lines] = block.split('\n');
    const m = /^(\d+\.\d+\.\d+)(?:\s*\(([^)]+)\))?/.exec(head.trim());
    if (m) out.push({ version: m[1], date: m[2] || null, lines });
  }
  return out;
}

// The releases someone hasn't seen: newer than the one they saw, up to this one. Without a version seen,
// newer than the one the server was updated from; without that either, this one alone.
export function unseen(current, seen, from, list) {
  const base = seen || from;
  return list.filter((r) => !newer(r.version, current) && (base ? newer(r.version, base) : r.version === current));
}

// A release's notes as sections: an opening paragraph, then a heading for each **Group** with its points.
export function sections(lines) {
  const out = [{ title: null, intro: [], items: [] }];
  for (const raw of lines) {
    const l = raw.trim();
    if (!l) continue;
    const head = /^\*\*([^*]+)\*\*$/.exec(l);
    if (head) out.push({ title: head[1], intro: [], items: [] });
    else if (l.startsWith('- ')) out[out.length - 1].items.push(l.slice(2));
    else out[out.length - 1].intro.push(l);
  }
  return out.filter((s) => s.title || s.intro.length || s.items.length);
}


// A QR code for the authenticator app's setup address, drawn here so the secret never leaves the page.
// Byte mode, error correction level M, versions 1 to 10 (up to 213 bytes). qr(text) gives rows of booleans.
const EC = [ // per version: error codewords per block, [blocks, data codewords each], ...
  null, [10, [1, 16]], [16, [1, 28]], [26, [1, 44]], [18, [2, 32]], [24, [2, 43]], [16, [4, 27]], [18, [4, 31]],
  [22, [2, 38], [2, 39]], [22, [3, 36], [2, 37]], [26, [4, 43], [1, 44]],
];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

// Arithmetic in GF(256) for the Reed-Solomon error codewords.
const EXP = new Array(512); const LOG = new Array(256);
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 256) x ^= 0x11d; }
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
function rsRemainder(data, n) {
  let gen = [1];
  for (let i = 0; i < n; i++) { const next = new Array(gen.length + 1).fill(0); gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); }); gen = next; }
  const out = [...data, ...new Array(n).fill(0)];
  for (let i = 0; i < data.length; i++) { const c = out[i]; if (c) for (let j = 1; j < gen.length; j++) out[i + j] ^= mul(gen[j], c); }
  return out.slice(data.length);
}

function codewords(bytes, v) {
  const [ecn, ...groups] = EC[v];
  const blocks = groups.flatMap(([count, size]) => Array.from({ length: count }, () => size));
  const total = blocks.reduce((a, b) => a + b, 0);
  const bits = [];
  const put = (value, len) => { for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach((b) => put(b, 8));
  put(0, Math.min(4, total * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));
  for (let pad = 0xec; data.length < total; pad ^= 0xec ^ 0x11) data.push(pad);
  const split = []; let at = 0;
  for (const size of blocks) { split.push(data.slice(at, at + size)); at += size; }
  const ecs = split.map((b) => rsRemainder(b, ecn));
  const out = [];
  for (let i = 0; i < Math.max(...blocks); i++) for (const b of split) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < ecn; i++) for (const e of ecs) out.push(e[i]);
  return out;
}

const bch = (value, poly, len) => { let v = value << len; const top = Math.floor(Math.log2(poly)); while (v && Math.floor(Math.log2(v)) >= top) v ^= poly << (Math.floor(Math.log2(v)) - top); return (value << len) | v; };
const MASKS = [(r, c) => (r + c) % 2 === 0, (r) => r % 2 === 0, (r, c) => c % 3 === 0, (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0, (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0, (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0];

function build(v, words, mask) {
  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => new Array(n).fill(null)); // null: free for data
  const set = (r, c, on) => { if (r >= 0 && r < n && c >= 0 && c < n) m[r][c] = on; };
  const finder = (r, c) => { for (let i = -1; i <= 7; i++) for (let j = -1; j <= 7; j++) set(r + i, c + j, i >= 0 && i <= 6 && j >= 0 && j <= 6 && (i === 0 || i === 6 || j === 0 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4))); };
  finder(0, 0); finder(0, n - 7); finder(n - 7, 0);
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const last = ALIGN[v].length - 1;
  ALIGN[v].forEach((r, a) => ALIGN[v].forEach((c, b) => {
    if ((a === 0 && b === 0) || (a === 0 && b === last) || (a === last && b === 0)) return; // the finders' corners
    for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) set(r + i, c + j, Math.max(Math.abs(i), Math.abs(j)) !== 1);
  }));
  const format = bch((0 << 3) | mask, 0x537, 10) ^ 0x5412; // level M is 00
  for (let i = 0; i < 15; i++) {
    const on = ((format >>> i) & 1) === 1;
    set(i < 6 ? i : i < 8 ? i + 1 : n - 15 + i, 8, on);
    set(8, i < 8 ? n - 1 - i : i < 9 ? 7 : 14 - i, on);
  }
  set(n - 8, 8, true);
  if (v >= 7) {
    const info = bch(v, 0x1f25, 12);
    for (let i = 0; i < 18; i++) { const on = ((info >>> i) & 1) === 1; set(Math.floor(i / 3), n - 11 + (i % 3), on); set(n - 11 + (i % 3), Math.floor(i / 3), on); }
  }
  const bits = words.flatMap((w) => [7, 6, 5, 4, 3, 2, 1, 0].map((k) => (w >>> k) & 1));
  let k = 0;
  for (let c = n - 1, up = true; c > 0; c -= 2, up = !up) {
    if (c === 6) c = 5;
    for (let i = 0; i < n; i++) {
      const r = up ? n - 1 - i : i;
      for (const cc of [c, c - 1]) if (m[r][cc] === null) { const bit = k < bits.length ? bits[k++] === 1 : false; m[r][cc] = bit !== MASKS[mask](r, cc); }
    }
  }
  return m;
}

function penalty(m) {
  const n = m.length; let p = 0;
  const lines = [...m, ...m[0].map((_, c) => m.map((row) => row[c]))];
  for (const line of lines) {
    for (let i = 0, run = 1; i < n; i++) { if (i + 1 < n && line[i + 1] === line[i]) run++; else { if (run >= 5) p += run - 2; run = 1; } }
    const s = `0000${line.map((x) => (x ? 1 : 0)).join('')}0000`;
    for (let i = s.indexOf('1011101'); i >= 0; i = s.indexOf('1011101', i + 1)) if (s.slice(i - 4, i) === '0000' || s.slice(i + 7, i + 11) === '0000') p += 40;
  }
  for (let r = 0; r < n - 1; r++) for (let c = 0; c < n - 1; c++) if (m[r][c] === m[r + 1][c] && m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c + 1]) p += 3;
  const dark = m.flat().filter(Boolean).length;
  return p + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

export function qr(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = EC.findIndex((e, i) => e && bytes.length + (i < 10 ? 2 : 3) <= e.slice(1).reduce((a, [count, size]) => a + count * size, 0));
  if (v < 1) throw new Error('Too long for a QR code here');
  const words = codewords(bytes, v);
  let best = null; let score = Infinity;
  for (let mask = 0; mask < 8; mask++) { const m = build(v, words, mask); const s = penalty(m); if (s < score) { best = m; score = s; } }
  return best;
}

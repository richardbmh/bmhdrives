// Run in the page: text whose colour is too close to what's behind it (WCAG contrast under 4.5, or 3 for
// large or bold text), the page being wider than the window, and tables or tab rows that scroll sideways. Used by screenshots.mjs with AUDIT=1.
export const AUDIT_JS = `(() => {
  const parse = (c) => { const m = /rgba?\\(([^)]+)\\)/.exec(c); if (!m) return null; const p = m[1].split(/[ ,\\/]+/).filter(Boolean).map(Number); return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 }; };
  const conv = document.createElement('canvas').getContext('2d');
  const rgb = (c) => { if (/^rgb/.test(c)) return parse(c); conv.fillStyle = '#000'; conv.fillStyle = c; const v = conv.fillStyle; if (/^#/.test(v)) return { r: parseInt(v.slice(1, 3), 16), g: parseInt(v.slice(3, 5), 16), b: parseInt(v.slice(5, 7), 16), a: 1 }; return parse(v); };
  const over = (top, bot) => ({ r: top.r * top.a + bot.r * (1 - top.a), g: top.g * top.a + bot.g * (1 - top.a), b: top.b * top.a + bot.b * (1 - top.a), a: 1 });
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); };
  const ratio = (a, b) => { const x = lum(a); const y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  const bgOf = (el) => { const layers = []; for (let e = el; e; e = e.parentElement) { const cs = getComputedStyle(e); if (cs.backgroundImage !== 'none' && !/gradient/.test(cs.backgroundImage)) return null; const c = rgb(cs.backgroundColor); if (c && c.a > 0) { layers.push(c); if (c.a >= 1) break; } } let b = { r: 0, g: 0, b: 0, a: 1 }; const root = rgb(getComputedStyle(document.body).backgroundColor); if (root && root.a) b = root; for (let i = layers.length - 1; i >= 0; i--) b = over(layers[i], b); return b; };
  const bad = []; const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n; (n = walker.nextNode());) {
    const t = n.textContent.trim(); if (!t) continue;
    const el = n.parentElement; if (!el || !el.offsetParent && getComputedStyle(el).position !== 'fixed') continue;
    const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
    if (el.closest('.sr-only,[aria-hidden=true],svg,.skeleton')) continue;
    const fg = rgb(cs.color); const bg = bgOf(el); if (!fg || !bg) continue;
    let op = 1; for (let e = el; e; e = e.parentElement) op *= Number(getComputedStyle(e).opacity) || 1;
    const col = over({ ...fg, a: fg.a * op }, bg);
    const size = parseFloat(cs.fontSize); const bold = Number(cs.fontWeight) >= 600;
    const need = size >= 24 || (bold && size >= 18.66) ? 3 : 4.5;
    const disabled = el.closest('button:disabled,[aria-disabled=true],.disabled');
    const k = ratio(col, bg);
    if (k < need && !disabled) { const key = el.className + '|' + t.slice(0, 30); if (seen.has(key)) continue; seen.add(key); bad.push({ text: t.slice(0, 50), cls: String(el.className).slice(0, 50), tag: el.tagName.toLowerCase(), ratio: Math.round(k * 100) / 100, need, size }); }
  }
  const cut = [...document.querySelectorAll('.table-wrap, .tabs, .seg')].filter((e) => e.offsetParent && e.scrollWidth > e.clientWidth + 2).map((e) => ({ cls: String(e.className).slice(0, 40), by: e.scrollWidth - e.clientWidth, cols: [...(e.querySelector('tr')?.children || [])].map((c) => Math.round(c.getBoundingClientRect().width)) }));
  return { wide: document.documentElement.scrollWidth > innerWidth + 1 ? document.documentElement.scrollWidth : null, cut, bad: bad.slice(0, 40) };
})()`;

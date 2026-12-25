// Small, dependency-free SVG charts with hover tooltips.
// Rules (dataviz method): one y-axis per chart, thin marks, 4px rounded bar ends,
// 2px gaps between stacked segments, 2px lines, recessive grid, legend for 2+ series,
// colours from the fixed categorical order (--s1..--s8), text in text colours.
import { useEffect, useRef, useState } from 'preact/hooks';
import { monthLabel } from './ui.jsx';

export const SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)', 'var(--s6)', 'var(--s7)', 'var(--s8)'];

function useWidth() {
  const ref = useRef();
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return undefined;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function niceTicks(min, max, count = 4, minStep = 0) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) { const pad = Math.abs(min) * 0.1 || 1; min -= pad; max += pad; }
  const span = max - min;
  const step0 = span / count;
  const mag = 10 ** Math.floor(Math.log10(step0));
  // Whole numbers (degrees, counts) never get ticks between them: 24°, 24° would repeat a label.
  const step = Math.max(minStep, [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) || 10 * mag);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const out = [];
  for (let v = lo; v <= hi + step / 2; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}

const short = (v) => {
  const a = Math.abs(v);
  if (a >= 1e6) return `${(v / 1e6).toFixed(1).replace(/\.0$/, '')}M`;
  if (a >= 1e4) return `${Math.round(v / 1e3)}k`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(v * 100) / 100);
};

export function Legend({ series }) {
  if (series.length < 2) return null;
  return <div class="legend">{series.map((s) => <span key={s.name}><i style={{ '--c': s.color }} />{s.name}</span>)}</div>;
}

// ---- bars ------------------------------------------------------------------------------------------
// A text summary for screen readers: each series' latest value and its total over the chart.
function barSummary(series, labels, fmtVal, months) {
  const last = labels.length - 1;
  const at = months && labels[last] ? monthLabel(labels[last], true) : labels[last];
  return series.map((s) => `${s.name}: ${fmtVal(s.values[last] || 0)} in ${at}, ${fmtVal(s.values.reduce((a, b) => a + (b || 0), 0))} in total`).join('; ');
}

export function BarChart({ labels, series, stacked = true, height = 220, fmtVal = (v) => short(v), months = true, empty = 'No data yet' }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState(null);
  const n = labels.length;
  const totals = labels.map((_, i) => series.reduce((a, s) => a + (s.values[i] || 0), 0));
  const maxV = stacked ? Math.max(0, ...totals) : Math.max(0, ...series.flatMap((s) => s.values.map((v) => v || 0)));
  const hasData = maxV > 0;
  const ticks = niceTicks(0, maxV || 1, 4);
  const top = ticks[ticks.length - 1];
  const left = Math.max(28, Math.max(...ticks.map((t) => short(t).length)) * 7 + 10);
  const pad = { l: left, r: 4, t: 8, b: 24 };
  const pw = Math.max(0, width - pad.l - pad.r); const ph = height - pad.t - pad.b;
  const band = n ? pw / n : 0;
  const groupW = Math.min(stacked ? 34 : 44, band * 0.66);
  const barW = stacked ? groupW : Math.max(2, (groupW - (series.length - 1) * 2) / series.length);
  const y = (v) => pad.t + ph - (v / top) * ph;
  const every = Math.ceil(n / Math.max(1, Math.floor(pw / 44)));
  const label = (i) => (months ? monthLabel(labels[i]) : labels[i]);

  const roundedTop = (x, y0, w, h, r = 4) => {
    r = Math.min(r, h, w / 2);
    return `M${x},${y0 + h}V${y0 + r}Q${x},${y0} ${x + r},${y0}H${x + w - r}Q${x + w},${y0} ${x + w},${y0 + r}V${y0 + h}Z`;
  };

  return (
    <div class="chart" ref={ref}>
      <Legend series={series} />
      {!hasData ? <div class="chart-empty" style={{ height }}>{empty}</div> : width > 0 && (
        <svg width={width} height={height} role="img" aria-label={barSummary(series, labels, fmtVal, months)}>
          <g class="grid">{ticks.map((t) => <line key={t} x1={pad.l} x2={width - pad.r} y1={y(t)} y2={y(t)} />)}</g>
          {ticks.map((t) => <text key={t} x={pad.l - 8} y={y(t) + 4} text-anchor="end">{fmtVal(t, true)}</text>)}
          {labels.map((_, i) => {
            const cx = pad.l + band * i + band / 2;
            const segs = [];
            if (stacked) {
              let acc = 0; const nonzero = series.map((s) => s.values[i] || 0).map((v, k) => [v, k]).filter(([v]) => v > 0);
              nonzero.forEach(([v, k], j) => {
                const y1 = y(acc + v); const y0 = y(acc);
                const gap = j > 0 ? 2 : 0;
                const h = Math.max(0, y0 - y1 - gap);
                const x = cx - barW / 2;
                segs.push(j === nonzero.length - 1
                  ? <path key={k} d={roundedTop(x, y1, barW, h)} fill={series[k].color} opacity={hover == null || hover === i ? 1 : 0.45} />
                  : <rect key={k} x={x} y={y1} width={barW} height={h} fill={series[k].color} opacity={hover == null || hover === i ? 1 : 0.45} />);
                acc += v;
              });
            } else {
              series.forEach((s, k) => {
                const v = s.values[i] || 0; if (v <= 0) return;
                const x = cx - groupW / 2 + k * (barW + 2);
                segs.push(<path key={k} d={roundedTop(x, y(v), barW, y(0) - y(v))} fill={s.color} opacity={hover == null || hover === i ? 1 : 0.45} />);
              });
            }
            return (
              <g key={i}>
                {segs}
                {i % every === 0 && <text x={cx} y={height - 6} text-anchor="middle">{label(i)}</text>}
                <rect class="hit" x={pad.l + band * i} y={pad.t} width={band} height={ph} onPointerEnter={() => setHover(i)} onPointerLeave={() => setHover(null)} />
              </g>
            );
          })}
          <line class="base" x1={pad.l} x2={width - pad.r} y1={y(0)} y2={y(0)} />
        </svg>
      )}
      {hasData && hover != null && hover < n && (
        <div class="tip" style={{ left: Math.min(width - 90, Math.max(90, pad.l + band * hover + band / 2)), top: Math.max(30, y(stacked ? totals[hover] : Math.max(...series.map((s) => s.values[hover] || 0)))) + (series.length > 1 ? 24 : 0) }}>
          <b>{months ? monthLabel(labels[hover], true) : labels[hover]}</b>
          {series.map((s) => <div key={s.name}><span><i style={{ '--c': s.color }} />{s.name}</span><strong>{fmtVal(s.values[hover] || 0)}</strong></div>)}
          {stacked && series.length > 1 && <div><span>Total</span><strong>{fmtVal(totals[hover])}</strong></div>}
        </div>
      )}
    </div>
  );
}

// ---- lines over time -------------------------------------------------------------------------------
function timeTicks(from, to, max) {
  const span = to - from;
  const steps = [3600e3, 3 * 3600e3, 6 * 3600e3, 12 * 3600e3, 864e5, 2 * 864e5, 3 * 864e5, 7 * 864e5, 14 * 864e5, 30 * 864e5, 91 * 864e5, 182 * 864e5, 365 * 864e5];
  // Past two days the labels are dates, so a tick is at least a day apart (no "Dec 17, Dec 17");
  // the 3-day step gives a phone's week chart more than one date.
  const step = steps.find((s) => span / s <= max && (span <= 2 * 864e5 || s >= 864e5)) || steps[steps.length - 1];
  const out = [];
  const d = new Date(from);
  if (step < 864e5) { d.setMinutes(0, 0, 0); d.setHours(Math.ceil(d.getHours() / (step / 3600e3)) * (step / 3600e3)); }
  else if (step >= 30 * 864e5) { d.setDate(1); d.setHours(0, 0, 0, 0); d.setMonth(d.getMonth() + 1); }
  else { d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + 1); }
  for (let t = d.getTime(); t <= to && out.length < 40; ) {
    out.push(t);
    if (step >= 30 * 864e5) { const n = new Date(t); n.setMonth(n.getMonth() + Math.round(step / (30 * 864e5))); t = n.getTime(); } else t += step;
  }
  // Hour labels that cross midnight name the day at midnight, so "8 PM … 8 PM" says which day each is.
  const day = (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  const days = new Date(from).toDateString() !== new Date(to).toDateString();
  const fmtT = span <= 2 * 864e5 ? (t) => (days && new Date(t).getHours() === 0 ? day(t) : new Date(t).toLocaleTimeString(undefined, { hour: 'numeric' }))
    : span <= 120 * 864e5 ? day
      : (t) => new Date(t).toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
  return { ticks: out, fmtT };
}

let chartSeq = 0;
export function LineChart({ series: input, height = 200, fmtVal = (v) => short(v), yMin, yMax, step = false, area = true, from, to, dots, empty = 'No readings in this period' }) {
  const [ref, width] = useWidth();
  const [hx, setHx] = useState(null);
  const uid = useRef(`c${++chartSeq}`).current; // gradient ids must be unique on the page
  // Gaps (null readings) are skipped rather than drawn as zero.
  const series = input.map((s) => ({ ...s, points: (s.points || []).filter((p) => Number.isFinite(p[0]) && Number.isFinite(p[1])) }));
  const all = series.flatMap((s) => s.points);
  if (!all.length) return <div class="chart" ref={ref}><div class="chart-empty" style={{ height }}>{empty}</div></div>;
  const x0 = from ?? Math.min(...all.map((p) => p[0]));
  const x1 = to ?? Math.max(...all.map((p) => p[0]));
  const vals = all.map((p) => p[1]);
  const lo = yMin ?? Math.min(...vals); const hi = yMax ?? Math.max(...vals);
  const ticks = niceTicks(lo, hi, 4, vals.every((v) => Number.isInteger(v)) ? 1 : 0);
  // A given top is rounded up to the next tick, so the highest line never sits above the last label.
  const t0 = yMin ?? ticks[0]; const t1 = Math.max(yMax ?? -Infinity, ticks[ticks.length - 1]);
  const left = Math.max(28, Math.max(...ticks.map((t) => fmtVal(t, true).length)) * 7 + 10);
  const pad = { l: left, r: 8, t: 10, b: 24 };
  const pw = Math.max(1, width - pad.l - pad.r); const ph = height - pad.t - pad.b;
  const sx = (t) => pad.l + ((t - x0) / Math.max(1, x1 - x0)) * pw;
  const sy = (v) => pad.t + ph - ((v - t0) / Math.max(1e-9, t1 - t0)) * ph;
  const { ticks: xt, fmtT } = timeTicks(x0, x1, Math.max(2, Math.floor(pw / 80)));
  const showDots = dots ?? all.length < 30;

  const pathOf = (pts) => {
    if (!pts.length) return '';
    let d = `M${sx(pts[0][0])},${sy(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) {
      d += step ? `H${sx(pts[i][0])}V${sy(pts[i][1])}` : `L${sx(pts[i][0])},${sy(pts[i][1])}`;
    }
    if (step && to != null) d += `H${sx(x1)}`;
    return d;
  };
  const nearest = (pts, t) => {
    let lo2 = 0; let hi2 = pts.length - 1;
    while (lo2 < hi2) { const m = (lo2 + hi2) >> 1; if (pts[m][0] < t) lo2 = m + 1; else hi2 = m; }
    const a = pts[Math.max(0, lo2 - 1)]; const b = pts[lo2];
    if (step) return pts[lo2][0] <= t ? pts[lo2] : a;
    return !a ? b : Math.abs(a[0] - t) < Math.abs(b[0] - t) ? a : b;
  };
  const onMove = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const px = e.clientX - r.left;
    if (px < pad.l || px > width - pad.r) return setHx(null);
    setHx(x0 + ((px - pad.l) / pw) * (x1 - x0));
  };
  const hovered = hx != null ? series.map((s) => (s.points.length ? { s, p: nearest(s.points, hx) } : null)).filter(Boolean) : [];
  const anchor = hovered[0]?.p;

  return (
    <div class="chart" ref={ref}>
      <Legend series={series} />
      {width > 0 && (
        <svg width={width} height={height} onPointerMove={onMove} onPointerLeave={() => setHx(null)} role="img" aria-label={series.map((s) => (s.points.length ? `${s.name}, latest ${fmtVal(s.points[s.points.length - 1][1])}` : s.name)).join('; ')}>
          <defs>{series.map((s, i) => (
            <linearGradient key={i} id={`${uid}g${i}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stop-color={s.color} stop-opacity=".08" /><stop offset="1" stop-color={s.color} stop-opacity=".08" />
            </linearGradient>))}
          </defs>
          <g class="grid">{ticks.filter((t) => t >= t0 && t <= t1).map((t) => <line key={t} x1={pad.l} x2={width - pad.r} y1={sy(t)} y2={sy(t)} />)}</g>
          {ticks.filter((t) => t >= t0 && t <= t1).map((t) => <text key={t} x={pad.l - 8} y={sy(t) + 4} text-anchor="end">{fmtVal(t, true)}</text>)}
          {xt.map((t) => <text key={t} x={sx(t)} y={height - 6} text-anchor="middle">{fmtT(t)}</text>)}
          {series.map((s, i) => {
            if (!s.points.length) return null;
            const d = pathOf(s.points);
            const lastX = step && to != null ? sx(x1) : sx(s.points[s.points.length - 1][0]);
            return (
              <g key={s.name}>
                {area && series.length === 1 && <path d={`${d}L${lastX},${sy(t0)}L${sx(s.points[0][0])},${sy(t0)}Z`} fill={`url(#${uid}g${i})`} />}
                <path d={d} fill="none" stroke={s.color} stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
                {showDots && s.points.map((p, j) => <circle key={j} cx={sx(p[0])} cy={sy(p[1])} r="4" fill={s.color} stroke="var(--surface)" stroke-width="2" />)}
              </g>
            );
          })}
          {anchor && <line class="xhair" x1={sx(anchor[0])} x2={sx(anchor[0])} y1={pad.t} y2={pad.t + ph} />}
          {hovered.map(({ s, p }) => <circle key={s.name} cx={sx(p[0])} cy={sy(p[1])} r="5" fill={s.color} stroke="var(--surface)" stroke-width="2" />)}
        </svg>
      )}
      {anchor && (
        <div class="tip" style={{ left: Math.min(width - 90, Math.max(90, sx(anchor[0]))), top: Math.max(34, sy(Math.max(...hovered.map((h) => h.p[1])))) + (series.length > 1 ? 24 : 0) }}>
          <b>{new Date(anchor[0]).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</b>
          {hovered.map(({ s, p }) => <div key={s.name}><span><i style={{ '--c': s.color }} />{s.name}</span><strong>{fmtVal(p[1])}</strong></div>)}
        </div>
      )}
    </div>
  );
}

// Security posture on the Updates pages: the score (all hosts, and each host), its trend, the hosts whose
// patching would raise it most, each host's security checks with how to fix them, and the check of the new
// versions that runs before any install.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useApp, useLoad, Pill } from '../ui.jsx';

const GRADE_TONE = { A: 'good', B: 'good', C: 'fair', D: 'poor', F: 'bad' };
export const gradeTone = (g) => GRADE_TONE[g] || 'none';

export function ScoreRing({ score, grade, size = 112, label = 'Security Score' }) {
  const r = size / 2 - 8;
  const c = 2 * Math.PI * r;
  const shown = score == null ? 0 : Math.max(0, Math.min(100, score));
  return (
    <div class={`score-ring tone-${gradeTone(grade)}`} style={{ width: `${size}px`, height: `${size}px` }} role="img" aria-label={score == null ? `${label}: not scored yet` : `${label}: ${score} out of 100, grade ${grade}`}>
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} aria-hidden="true">
        <circle class="track" cx={size / 2} cy={size / 2} r={r} />
        <circle class="bar" cx={size / 2} cy={size / 2} r={r} stroke-dasharray={`${(c * shown) / 100} ${c}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
      </svg>
      <div class="ring-text"><strong>{score ?? '—'}</strong>{grade && <span>Grade {grade}</span>}</div>
    </div>
  );
}

export const GradeBadge = ({ p }) => (p?.scored ? <span class="score-cell"><span class={`grade tone-${gradeTone(p.grade)}`}>{p.grade}</span><span class="num">{p.score}</span></span> : <span class="faint">—</span>);

function Trend({ days }) {
  if (!days || days.length < 2) return <div class="trend empty-trend">The trend shows after a second day.</div>;
  const w = 220; const h = 54;
  const xs = days.map((_, i) => (i / (days.length - 1)) * w);
  const ys = days.map((d) => h - 4 - ((d.score / 100) * (h - 8)));
  return (
    <svg class="trend" viewBox={`0 0 ${w} ${h}`} width="100%" height={h} role="img" aria-label={`Score over the last ${days.length} days, from ${days[0].score} to ${days[days.length - 1].score}`}>
      <polyline points={xs.map((x, i) => `${x},${ys[i]}`).join(' ')} />
      <circle cx={xs[xs.length - 1]} cy={ys[ys.length - 1]} r="3.5" />
    </svg>
  );
}

// All hosts: the score, the trend, the streak, and the patches that would raise it most.
export function PostureHero({ posture: p, onInstall, alerts }) {
  const { can } = useApp();
  if (!p || p.score == null) {
    return (
      <div class="panel posture">
        <ScoreRing score={null} />
        <div class="posture-text"><h2>Security Score</h2><p class="muted">Each host gets a score once its agent (0.6.0 or newer) has checked its updates and its security settings.</p></div>
      </div>
    );
  }
  const first = p.days?.[0]?.score; const change = first != null ? p.score - first : 0;
  return (
    <div class="panel posture">
      <ScoreRing score={p.score} grade={p.grade} />
      <div class="posture-text">
        <h2>Security Score</h2>
        <p class="muted">Across {p.hosts} host{p.hosts === 1 ? '' : 's'}, from updates, vulnerabilities and each host’s security checks. The lowest host counts twice.</p>
        <Trend days={p.days} />
        <p class="posture-line">
          {p.days?.length > 1 && <span>{change > 0 ? `Up ${change} points` : change < 0 ? `Down ${-change} points` : 'No change'} in {p.days.length} days. </span>}
          {p.streak > 0 ? <strong class="good-ink">Every host fully patched {p.streak} day{p.streak === 1 ? '' : 's'} running.</strong>
            : <span>{p.fully_patched} of {p.hosts} host{p.hosts === 1 ? '' : 's'} fully patched.</span>}
        </p>
      </div>
      <div class="wins">
        <h3>Biggest Wins</h3>
        {!p.wins.length ? <p class="muted" style={{ margin: 0 }}><Icon name="check" size={15} /> Nothing waiting would raise the score. The rest is in each host’s security checks.</p> : (
          <>
            <ul>
              {p.wins.slice(0, 3).map((w) => (
                <li key={w.id}>
                  <a href={`#/updates/${w.id}`}><strong>{w.name}</strong><span class="muted">{w.security ? `${w.security} security update${w.security === 1 ? '' : 's'}` : `${w.pending} update${w.pending === 1 ? '' : 's'}`}, {w.score} → {w.after}</span></a>
                  <span class="gain">+{w.gain}</span>
                  {can('admin') && w.can_update && onInstall ? <button class="btn small" onClick={() => onInstall(w.id)}>Install…</button> : null}
                </li>
              ))}
            </ul>
            {p.after > p.score && <p class="muted small-note">{p.wins.length > 3 ? `And ${p.wins.length - 3} more. ` : ''}Installing every waiting update takes the score from <strong>{p.score}</strong> to <strong>{p.after}</strong>.</p>}
          </>
        )}
        {can('admin') && alerts != null && !alerts && <a class="btn small quiet alerts-link" href="#/alerts/telegram-updates"><Icon name="bell" size={15} />Get A Telegram Message When Updates Finish Or New Ones Arrive</a>}
      </div>
    </div>
  );
}

const STATUS = { pass: ['check', 'Passed', 'positive'], warn: ['alert', 'Could Be Better', 'warning'], fail: ['alert', 'Failed', 'negative'], na: ['eye', 'Not Checked', ''] };

// One host: its score and every check, failures first, each with why it matters and how to fix it.
export function HostPosture({ posture: p, onInstall, canInstall }) {
  const [open, setOpen] = useState(null);
  const [all, setAll] = useState(false);
  if (!p?.scored) return null;
  const rank = { fail: 0, warn: 1, pass: 2, na: 3 };
  const list = [...p.checks].sort((a, b) => rank[a.status] - rank[b.status] || b.points - a.points);
  const bad = list.filter((c) => c.status === 'fail' || c.status === 'warn');
  const shown = all ? list : bad.length ? bad : list.slice(0, 6);
  const passed = list.filter((c) => c.status === 'pass').length;
  return (
    <>
      <div class="section-row"><h2>Security Checks</h2>{bad.length > 0 && <button class="btn small quiet" onClick={() => setAll(!all)}>{all ? 'Show Only Problems' : `Show All ${list.length}`}</button>}</div>
      <div class="panel host-posture">
        <div class="host-score">
          <ScoreRing score={p.score} grade={p.grade} size={96} />
          <div>
            <strong>{passed} of {list.length} checks passed</strong>
            <p class="muted">{p.gain > 0 ? <>Installing the waiting updates would add <strong class="good-ink">+{p.gain}</strong>, to {p.after}.</> : bad.length ? 'What’s left is in how this host is set up: each line says how to fix it.' : 'Nothing to fix. Keep it that way with Automatic Updates.'}</p>
            {p.gain > 0 && canInstall && <button class="btn small primary" onClick={onInstall}><Icon name="download" size={15} />Install Updates…</button>}
          </div>
        </div>
        <ul class="checks">
          {shown.map((c) => {
            const [icon, word, tone] = STATUS[c.status];
            const isOpen = open === c.id;
            return (
              <li key={c.id} class={`check ${c.status}`}>
                <button type="button" class="check-row" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : c.id)}>
                  <span class={`check-ico ${tone}`}><Icon name={icon} size={15} /></span>
                  <span class="check-title"><strong>{c.title}</strong><span class="muted">{c.group}{c.detail ? ` · ${c.detail}` : ''}</span></span>
                  <span class="check-end">{c.cost ? <span class="cost">−{c.cost}</span> : null}<Pill tone={tone}>{word}</Pill></span>
                </button>
                {isOpen && <div class="check-more"><p>{c.why}</p>{c.status !== 'pass' && c.status !== 'na' && <p><strong>How to fix:</strong> {c.fix}</p>}</div>}
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

const vname = (v) => v.aliases?.find((a) => /^CVE-/.test(a)) || v.id;
const SEV_TONE = { critical: 'negative', high: 'negative', medium: 'warning', low: '' };

// Before an install: the new versions, checked against known vulnerabilities.
export function Precheck({ hostId, mode, onResult }) {
  const q = useLoad(() => api(`api/hosts/${hostId}/updates/precheck?mode=${mode}`).then((r) => { onResult?.(r.precheck); return r; }), [hostId, mode]);
  if (!q.data) return <div class="precheck loading"><span class="spinner" aria-hidden="true" />Checking the new versions for known vulnerabilities…</div>;
  const p = q.data.precheck;
  const f = p.fixes;
  const kevIn = p.introduced.filter((v) => v.kev);
  return (
    <div class={`precheck ${kevIn.length ? 'danger' : p.introduced.length ? 'warn' : 'ok'}`}>
      <strong>Vulnerability Check Of The New Versions</strong>
      <p>{f.total ? <>These updates fix <strong>{f.total}</strong> known vulnerabilit{f.total === 1 ? 'y' : 'ies'} on this host{f.kev || f.critical ? ` (${[f.kev && `${f.kev} exploited`, f.critical && `${f.critical} critical`, f.high && `${f.high} high`].filter(Boolean).join(', ')})` : ''}.</> : 'These updates fix no vulnerability BmhDrives knows of on this host.'}</p>
      {p.scanned ? (
        !p.remaining.length ? <p class="good-ink"><Icon name="check" size={14} /> The new versions of all {p.packages} package{p.packages === 1 ? '' : 's'} have no known vulnerabilities.</p> : (
          <>
            <p>{p.introduced.length ? <><strong>{p.introduced.length}</strong> known vulnerabilit{p.introduced.length === 1 ? 'y is' : 'ies are'} new in these versions{kevIn.length ? <>, <strong>{kevIn.length} exploited in the wild</strong></> : ''}. </> : ''}{p.remaining.length - p.introduced.length > 0 ? `${p.remaining.length - p.introduced.length} already on the host stay after the update (no fix out yet).` : ''}</p>
            <ul>{p.remaining.slice(0, 5).map((v) => <li key={`${v.id}|${v.package}`}><span class="mono">{vname(v)}</span> {v.kev && <Pill tone="negative">Exploited</Pill>}{v.severity && <Pill tone={SEV_TONE[v.severity]}>{v.severity[0].toUpperCase() + v.severity.slice(1)}</Pill>} <span class="muted">{v.package} {v.version}</span></li>)}</ul>
            {p.remaining.length > 5 && <p class="muted">And {p.remaining.length - 5} more.</p>}
          </>
        )
      ) : p.reason && <p class="muted">{p.reason}</p>}
      {kevIn.length > 0 && <p><strong>Scheduled updates hold these back.</strong> Installing by hand still works; it fixes {f.total} and brings in {kevIn.length} that attackers use, so check the advisories first.</p>}
    </div>
  );
}

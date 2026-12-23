// Security posture on the Updates pages: the score (all hosts, and each host), its trend, the hosts whose
// patching would raise it most, each host's security checks with how to fix them, and the check of the new
// versions that runs before any install.
import { useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { useLoad, Pill } from '../ui.jsx';

export const Grade = ({ g }) => <span class={`grade g-${g ? g.toLowerCase() : 'none'}`}>{g || '–'}</span>;
export const GradeBadge = ({ p, after }) => (p?.scored
  ? <span class="score-cell"><Grade g={p.grade} /><span class="num">{p.score}{after && p.gain > 0 ? <span class="faint"> → {p.after}</span> : null}</span></span>
  : <span class="score-cell"><Grade /><span class="faint">Not Scored</span></span>);
// The same cut-offs as server/src/posture.js.
const gradeFor = (n) => (n >= 90 ? 'A' : n >= 80 ? 'B' : n >= 65 ? 'C' : n >= 50 ? 'D' : 'F');

// All hosts: the score, how far the waiting updates would take it, and how it has moved.
export function ScoreLine({ posture: p }) {
  if (!p || p.score == null) return <p class="muted score-line">The security score shows once the agents have checked their hosts.</p>;
  const first = p.days?.[0]?.score; const change = first != null ? p.score - first : 0;
  const up = p.after > p.score;
  return (
    <section class="score-line" aria-label="Security score" title="From updates, vulnerabilities and each host’s security checks. The lowest host counts twice.">
      <div class="score-now"><strong class="num">{p.score}</strong><Grade g={p.grade} />
        <span>Security Score<br />{p.days?.length > 1 ? `${change > 0 ? `Up ${change}` : change < 0 ? `Down ${-change}` : 'No change'} ${p.days.length === 2 ? 'since yesterday' : `in ${p.days.length - 1} days`}` : `${p.hosts} host${p.hosts === 1 ? '' : 's'}`}</span></div>
      <div class="score-bar" role="img" aria-label={`${p.score} out of 100${up ? `, ${p.after} once everything is installed` : ''}`}>
        {up && <i class={`g-${gradeFor(p.after).toLowerCase()} later`} style={{ width: `${p.after}%` }} />}<i class={`g-${p.grade.toLowerCase()}`} style={{ width: `${p.score}%` }} />
      </div>
      {up && <span class="score-after"><Grade g={gradeFor(p.after)} /><span><strong class="num">{p.after}</strong> once everything is installed</span></span>}
    </section>
  );
}

const STATUS = { pass: ['check', 'Passed', 'positive'], warn: ['alert', 'Could Be Better', 'warning'], fail: ['alert', 'Failed', 'negative'], na: ['eye', 'Not Checked', ''] };

// One host: its score and every check, failures first, each with why it matters and how to fix it.
// Which known vulnerabilities a check is about, so it can name them and say what fixes each.
const MATCH = { exploited: (v) => v.kev, critical: (v) => v.fixed && v.severity === 'critical', high: (v) => v.fixed && v.severity === 'high' };
function fixFor(items, fallback) {
  if (!items.length) return fallback;
  if (items.every((v) => v.fix_pending)) return 'Install the updates waiting: they fix this.';
  if (items.some((v) => v.fixed && !v.fix_pending)) return 'A fix is out, but this host’s repositories don’t offer it yet. Check that the host gets its system’s security updates (on Debian and Proxmox, the debian-security repository under /etc/apt/sources.list.d), then Check Now.';
  return 'No fix is out yet. Limit who can reach this host until one is, and Check Now later.';
}
function VulnItems({ items, link }) {
  return (
    <ul class="check-vulns">
      {items.slice(0, 5).map((v) => {
        const name = vname({ ...v, id: v.vuln_id }); const href = link?.(v);
        return <li key={`${v.vuln_id}|${v.package}`}><span class="mono">{href ? <a href={href} target="_blank" rel="noreferrer">{name}</a> : name}</span> in <span class="mono">{v.package}</span> {v.version ? <span class="muted mono">{v.version}</span> : null}: {v.fixed ? <>fixed in <span class="mono">{v.fixed}</span>, {v.fix_pending ? 'in the updates waiting' : 'not offered by this host yet'}</> : 'no fix yet'}</li>;
      })}
      {items.length > 5 && <li class="muted">and {items.length - 5} more under Known Vulnerabilities</li>}
    </ul>
  );
}

export function HostPosture({ posture: p, vulns = [], link, pending = null }) {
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
          <div>
            <strong>{passed} of {list.length} checks passed</strong>
            <p class="muted">{p.gain > 0 ? <>{pending ? 'Installing the waiting updates adds' : 'Restarting adds'} <strong class="good-ink">+{p.gain}</strong>, to {p.after}.</> : bad.length ? 'Open a check to see how to fix it.' : 'Nothing to fix.'}</p>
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
                {isOpen && (() => { const items = MATCH[c.id] && c.status !== 'pass' ? vulns.filter(MATCH[c.id]) : []; return <div class="check-more"><p>{c.why}</p>{items.length > 0 && <VulnItems items={items} link={link} />}{c.status !== 'pass' && c.status !== 'na' && <p><strong>How to fix:</strong> {fixFor(items, c.fix)}</p>}</div>; })()}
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
      <strong>New Versions Checked</strong>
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

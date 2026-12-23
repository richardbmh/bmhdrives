// The Updates page's rules, kept apart from the page so tests can run them: which group a host goes
// in, which hosts the filters keep, the page's first sentence, and the filters' place in the address.
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
export const countOf = (n, one) => `${WORDS[n] || n} ${one}${n === 1 ? '' : 's'}`;

// Table rows under a heading each, every row in the first group that takes it. Empty groups don't show.
export function intoGroups(rows, groups) {
  const left = new Set(rows);
  return groups.map(([id, label, test]) => { const mine = rows.filter((r) => left.has(r) && test(r)); mine.forEach((r) => left.delete(r)); return { id, label, rows: mine }; }).filter((g) => g.rows.length);
}

export const byRisk = (a, b) => (b.vulns.kev - a.vulns.kev) || (b.vulns.critical - a.vulns.critical) || ((a.posture?.score ?? 101) - (b.posture?.score ?? 101));
export const GROUPS = [
  ['vulnerable', 'Vulnerable', (h) => h.state === 'vulnerable'],
  ['waiting', 'Updates Waiting', (h) => h.pending > 0],
  ['hand', 'Needs A Hand', (h) => h.reboot?.required || h.state === 'agent_old' || h.state === 'waiting'],
  ['unchecked', 'Not Checked', (h) => h.state === 'unsupported'],
  ['current', 'Up To Date', () => true],
];
// Worst first: vulnerable hosts by risk, the rest by security updates, then all updates, then name.
const order = (a, b) => (a.state === 'vulnerable' && b.state === 'vulnerable' ? byRisk(a, b) : (b.security || 0) - (a.security || 0) || (b.pending || 0) - (a.pending || 0) || a.name.localeCompare(b.name));
export const groupHosts = (hosts) => intoGroups([...hosts].sort(order), GROUPS);

// The page's first sentence: the most urgent thing, and where to start.
export function headline(hosts) {
  const vulnerable = hosts.filter((h) => h.state === 'vulnerable').sort(byRisk);
  const first = vulnerable[0];
  const exploited = vulnerable.filter((h) => h.vulns.kev > 0);
  // Every one has an exploited hole: no single place to start, so say what they share.
  // Install their fixes only when a fix is waiting: often the exploited hole has none for this release yet.
  const fixes = exploited.some((h) => h.vulns.kev_pending > 0);
  if (vulnerable.length > 1 && exploited.length === vulnerable.length) return `${countOf(vulnerable.length, 'host')} have vulnerabilities that attackers already use. ${fixes ? 'Install their fixes first.' : 'No fix is out for them yet.'}`;
  if (first) return `${countOf(vulnerable.length, 'host')} ${vulnerable.length === 1 ? 'has' : 'have'} urgent vulnerabilities.${vulnerable.length > 1 ? ` Start with ${first.name}${first.vulns.kev ? `, where ${first.vulns.kev === 1 ? 'one is' : `${first.vulns.kev} are`} already being exploited` : ''}.` : first.vulns.kev ? ` ${first.vulns.kev === 1 ? 'One is' : `${first.vulns.kev} are`} already being exploited.` : ''}`;
  const waiting = hosts.filter((h) => h.pending > 0).length;
  if (waiting) return `${countOf(waiting, 'host')} ${waiting === 1 ? 'has' : 'have'} updates waiting.`;
  return hosts.some((h) => h.checked_at) ? 'Every checked host is up to date.' : '';
}

// The filters, all together: a type, any of the grades, and words found in the name, system or host name.
export const NO_FILTERS = { kind: 'all', grades: [], search: '' };
export const isFiltering = (f) => f.kind !== 'all' || f.grades.length > 0 || Boolean(f.search.trim());
export function matches(h, f) {
  const words = f.search.trim().toLowerCase();
  return (f.kind === 'all' || h.kind === f.kind)
    && (!f.grades.length || f.grades.includes(h.posture?.grade))
    && (!words || `${h.name} ${h.os || ''} ${h.hostname || ''}`.toLowerCase().includes(words));
}

// In the address, so a filtered list can be bookmarked or sent: #/updates?type=vm&grade=C,D&q=pve
const KINDS = ['machine', 'vm', 'container'];
const GRADES = ['A', 'B', 'C', 'D', 'F'];
export function readFilters(hash) {
  const p = new URLSearchParams(String(hash || '').split('?')[1] || '');
  const kind = KINDS.includes(p.get('type')) ? p.get('type') : 'all';
  const grades = GRADES.filter((g) => (p.get('grade') || '').toUpperCase().split(',').includes(g));
  return { kind, grades, search: p.get('q') || '' };
}
export function filtersHash(f, base = '#/updates') {
  const p = new URLSearchParams();
  if (f.kind !== 'all') p.set('type', f.kind);
  if (f.grades.length) p.set('grade', GRADES.filter((g) => f.grades.includes(g)).join(','));
  if (f.search.trim()) p.set('q', f.search.trim());
  const s = p.toString().replace(/%2C/g, ',');
  return s ? `${base}?${s}` : base;
}

// How many hosts Install On N Hosts starts with: one run uses one mode, so the hosts that can take
// security updates, or, when none can, the hosts that can take any updates.
const takes = (h, mode) => h.can_update && h.modes?.includes(mode) && (!h.allowed_modes || h.allowed_modes.includes(mode)) && (mode === 'all' ? h.pending : h.security) > 0;
export const readyCount = (hosts) => hosts.filter((h) => takes(h, 'security')).length || hosts.filter((h) => takes(h, 'all')).length;
// Which kind that run installs, for the button's label: security updates when any host can take them.
export const readyMode = (hosts) => (hosts.some((h) => takes(h, 'security')) ? 'security' : 'all');

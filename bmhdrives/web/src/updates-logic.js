// The Updates page's rules, kept apart from the page so tests can run them: which group a host goes
// in, which hosts the filters keep, the page's first sentence, and the filters' place in the address.
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine'];
export const countOf = (n, one) => `${WORDS[n] || n} ${one}${n === 1 ? '' : 's'}`;

// Table rows under a heading each, every row in the first group that takes it. Empty groups don't show.
export function intoGroups(rows, groups) {
  const left = new Set(rows);
  return groups.map(([id, label, test]) => { const mine = rows.filter((r) => left.has(r) && test(r)); mine.forEach((r) => left.delete(r)); return { id, label, rows: mine }; }).filter((g) => g.rows.length);
}

// Ties go by name, so hosts keep their order whichever filter is on.
export const byRisk = (a, b) => (b.vulns.kev - a.vulns.kev) || (b.vulns.critical - a.vulns.critical) || ((a.posture?.score ?? 101) - (b.posture?.score ?? 101)) || a.name.localeCompare(b.name);
// A host that installs its own updates (Home Assistant, TrueNAS with no way in): not unchecked, it updates itself.
export const selfUpdating = (s) => s.state === 'unsupported' && (s.manager === 'homeassistant' || ['homeassistant', 'truenas_api'].includes(s.reason));
export const GROUPS = [
  ['vulnerable', 'Vulnerable', (h) => h.state === 'vulnerable'],
  ['waiting', 'Updates Waiting', (h) => h.pending > 0],
  ['hand', 'Needs A Hand', (h) => h.reboot?.required || h.state === 'agent_old' || h.state === 'waiting'],
  ['self', 'Updates Itself', selfUpdating],
  ['unchecked', 'Not Checked', (h) => h.state === 'unsupported' || h.state === 'failed'],
  ['current', 'Up To Date', () => true],
];
// Worst first: vulnerable hosts by risk, the rest by security updates, then all updates, then name.
// Vulnerable hosts come before the rest in the sort itself: comparing one with an up-to-date host by
// updates waiting made the order depend on which hosts the sort happened to compare.
const vulnerable = (h) => h.state === 'vulnerable';
export const order = (a, b) => (vulnerable(b) - vulnerable(a)) || (vulnerable(a) ? byRisk(a, b) : (b.security || 0) - (a.security || 0) || (b.pending || 0) - (a.pending || 0) || a.name.localeCompare(b.name));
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

// An update run's output, read for the run window: the steps it went through, the packages it changed
// (apt, apk and dnf say so in their own words), and the lines that warn or fail. The output itself is
// shown too, as it was written.
const PKG_PATTERNS = [
  // apt: "Unpacking openssl (3.0.15-1~deb12u1) over (3.0.14-1~deb12u2) ..." and "Setting up openssl (3.0.15-1~deb12u1) ..."
  [/^Unpacking (\S+?)(?::\w+)? \(([^)]+)\) over \(([^)]+)\)/, (m) => ({ name: m[1], to: m[2], from: m[3] })],
  [/^Setting up (\S+?)(?::\w+)?(?: \(([^)]+)\))? \.\.\./, (m) => ({ name: m[1], to: m[2] })],
  // apk: "(1/3) Upgrading musl (1.2.4-r2 -> 1.2.4-r3)"
  [/^\(\d+\/\d+\) (?:Upgrading|Installing) (\S+) \(([^)]+?)(?: -> ([^)]+))?\)/, (m) => (m[3] ? { name: m[1], from: m[2], to: m[3] } : { name: m[1], to: m[2] })],
  // dnf: "  Upgrading        : openssl-libs-1:3.0.7-27.el9.x86_64       1/4"
  [/^\s*Upgrading\s+:\s+(\S+)/, (m) => ({ name: m[1].replace(/-\d.*$/, ''), to: m[1].replace(/^.*?-(?=\d)/, '').replace(/\.(x86_64|aarch64|noarch|i686)$/, '') })],
];
const PROBLEM = /^(?:E:|Err:|W:)|^(?:error|warning|fatal|failed)\b|\b(?:errors? were encountered|could not|couldn't|unable to)\b/i;

// One line of a run's output as a terminal would leave it: progress redrawn with carriage returns
// (dpkg's "(Reading database ... 5%") keeps only its last state.
export function cleanLogLine(l) {
  let x = String(l ?? '').split('\r').filter((s) => s.trim()).pop() ?? '';
  if (/^\(Reading database \.\.\./.test(x)) x = x.slice(x.lastIndexOf('(Reading database'));
  return x;
}

export function readRunLog(log = '') {
  const lines = String(log).split('\n');
  const packages = new Map();
  const problems = [];
  let downloading = false; let installing = false;
  for (const raw of lines) {
    const l = raw.replace(/\r$/, '');
    if (/^(Get:|Hit:|Fetched |Downloading|fetch https?:)/.test(l)) downloading = true;
    for (const [re, take] of PKG_PATTERNS) {
      const m = re.exec(l);
      if (m) { installing = true; const p = take(m); packages.set(p.name, { ...packages.get(p.name), ...Object.fromEntries(Object.entries(p).filter(([, v]) => v)) }); break; }
    }
    if (PROBLEM.test(l.trim()) && !/^W: (Some index files failed|Target .* is configured multiple times)/.test(l)) problems.push(l.trim());
  }
  return { packages: [...packages.values()], problems: problems.slice(0, 20), downloading, installing };
}

// The step a run is at: 0 waiting, 1 checking, 2 downloading, 3 installing, 4 finished.
export function runStep(status, log) {
  if (['waiting', 'queued', 'cancelled'].includes(status)) return 0;
  if (status === 'done') return 4;
  const r = readRunLog(log);
  return r.installing ? 3 : r.downloading ? 2 : 1;
}

// The agent's "== 2026-12-22T04:00:00Z sh -c apt-get update … && apt-get … upgrade" marker, as a heading.
export function logHeading(line) {
  const m = /^== (?:(\d{4}-\d\d-\d\dT[\d:]+Z)\s+)?(.*)$/.exec(line);
  if (!m) return null;
  const cmd = m[2];
  const tool = /apt-get|apt\b/.test(cmd) ? 'apt' : /\bdnf\b/.test(cmd) ? 'dnf' : /\byum\b/.test(cmd) ? 'yum' : /\bapk\b/.test(cmd) ? 'apk' : /softwareupdate/.test(cmd) ? 'Software Update' : /shutdown|reboot/.test(cmd) ? null : null;
  const what = /shutdown|reboot/.test(cmd) ? 'Restarting' : tool ? `Installing with ${tool}` : 'Running';
  return { at: m[1] ? Date.parse(m[1]) : null, what, cmd };
}

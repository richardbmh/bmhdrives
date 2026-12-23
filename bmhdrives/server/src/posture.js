// Security posture: one score from 0 to 100 for each host and for all of them, from what BmhDrives knows
// (updates waiting, vulnerabilities, a restart, the agent) and from the agent's read-only checks of how the
// machine is set up (SSH, accounts, firewall, encryption and the like, as hardening guides such as the CIS
// benchmarks start with). Each check that fails takes its points off; a warning takes half.
import { db } from './db.js';

// What each check means, why it matters and how to fix it. `points` is what a failure costs.
export const CHECKS = {
  // From BmhDrives' own data, for every host that checks updates.
  patched: { group: 'Patching', title: 'No Security Updates Waiting', points: 12, why: 'Security updates close holes that are already public.', fix: 'Install the security updates from this page, or turn on Automatic Updates.' },
  patched_late: { group: 'Patching', title: 'Security Updates Installed Within A Week', points: 8, why: 'Most attacks use holes that had a fix for weeks.', fix: 'Install the waiting security updates now, then turn on Automatic Updates so they don’t wait again.' },
  exploited: { group: 'Vulnerabilities', title: 'No Known Exploited Vulnerabilities', points: 25, why: 'These are on CISA’s list of holes that attackers use right now.', fix: 'Install the updates that fix them. If no fix is out yet, limit who can reach this host.' },
  critical: { group: 'Vulnerabilities', title: 'No Critical Vulnerabilities With A Fix', points: 12, why: 'A critical hole with a fix out is the easiest way in.', fix: 'Install the updates that fix them.' },
  high: { group: 'Vulnerabilities', title: 'No High Vulnerabilities With A Fix', points: 6, why: 'High-severity holes are often chained with others.', fix: 'Install the updates that fix them.' },
  restart: { group: 'Patching', title: 'No Restart Waiting', points: 4, why: 'Until it restarts, the host still runs the old kernel or libraries.', fix: 'Restart the host, or turn on Restart Afterwards If Needed.' },
  agent: { group: 'BmhDrives', title: 'Agent Current And Over HTTPS', points: 3, why: 'An old agent or plain HTTP leaves checks and updates out.', fix: 'Update the agent on its Settings tab, or install it again with the HTTPS command from Add Host.' },
  fresh: { group: 'BmhDrives', title: 'Checked In The Last Two Days', points: 3, why: 'An old check can hide new updates and vulnerabilities.', fix: 'Make sure the host is on and its agent is running, then Check For Updates.' },
  // From the agent's checks of the machine.
  auto_updates: { group: 'Patching', title: 'Security Updates Install On Their Own', points: 5, why: 'Holes get closed even when nobody is watching.', fix: 'Turn on Automatic Updates under Remote Updates below (or unattended-upgrades, dnf-automatic, or Windows and macOS automatic updates).' },
  ssh_root: { group: 'Access', title: 'SSH Doesn’t Take Root’s Password', points: 10, why: 'Root is the first account every attacker tries.', fix: 'Set PermitRootLogin prohibit-password (or no) in /etc/ssh/sshd_config, then restart ssh.' },
  ssh_password: { group: 'Access', title: 'SSH Uses Keys, Not Passwords', points: 5, why: 'Passwords can be guessed; keys can’t.', fix: 'Add your SSH key, then set PasswordAuthentication no in /etc/ssh/sshd_config and restart ssh.' },
  ssh_empty: { group: 'Access', title: 'SSH Refuses Empty Passwords', points: 10, why: 'An account without a password would let anyone in.', fix: 'Set PermitEmptyPasswords no in /etc/ssh/sshd_config, then restart ssh.' },
  empty_passwords: { group: 'Access', title: 'Every Account Has A Password Or Is Locked', points: 15, why: 'An account with an empty password can be signed in to by anyone at the console.', fix: 'Lock each one with passwd -l (sudo awk -F: \'$2==""{print $1}\' /etc/shadow lists them).' },
  extra_root: { group: 'Access', title: 'Only Root Has Root’s Powers', points: 15, why: 'A second account with user id 0 is a common way to hide a back door.', fix: 'Remove the account or give it its own user id, and find out who added it.' },
  firewall: { group: 'Network', title: 'Firewall On', points: 8, why: 'A firewall keeps services you didn’t mean to share off the network.', fix: 'Turn on ufw, firewalld or the Proxmox firewall (Windows Firewall or the macOS firewall on those), allowing only what you use.' },
  time_sync: { group: 'System', title: 'Clock In Sync', points: 2, why: 'Certificates and logs need the right time.', fix: 'Turn on time sync: timedatectl set-ntp true.' },
  mac_framework: { group: 'System', title: 'AppArmor Or SELinux Enforcing', points: 4, why: 'They limit what a broken-into service can reach.', fix: 'Turn on AppArmor (Debian, Ubuntu) or set SELinux to enforcing (Fedora, RHEL, Rocky, Alma).' },
  aslr: { group: 'System', title: 'Memory Address Randomization On', points: 8, why: 'It makes memory bugs much harder to exploit.', fix: 'Set kernel.randomize_va_space = 2 in /etc/sysctl.conf, then run sysctl -p.' },
  disk_encryption: { group: 'System', title: 'System Disk Encrypted', points: 5, why: 'A stolen disk or laptop gives nothing away.', fix: 'Turn on BitLocker (Windows) or FileVault (macOS).' },
  win_defender: { group: 'System', title: 'Microsoft Defender On', points: 12, why: 'It stops known malware as it arrives.', fix: 'Turn on real-time protection in Windows Security, or check that your own antivirus is running.' },
  win_uac: { group: 'Access', title: 'User Account Control On', points: 8, why: 'It stops programs from taking administrator rights quietly.', fix: 'Turn on User Account Control in Control Panel → User Accounts.' },
  win_smb1: { group: 'Network', title: 'SMBv1 Off', points: 10, why: 'The 30-year-old file sharing protocol that WannaCry spread through.', fix: 'Run Disable-WindowsOptionalFeature -Online -FeatureName SMB1Protocol in an administrator PowerShell.' },
  mac_gatekeeper: { group: 'System', title: 'Gatekeeper On', points: 8, why: 'It refuses apps that Apple hasn’t checked.', fix: 'Run sudo spctl --master-enable.' },
  mac_sip: { group: 'System', title: 'System Integrity Protection On', points: 10, why: 'It protects macOS itself from being changed, even by root.', fix: 'Start in Recovery and run csrutil enable.' },
};
const AGENT_CHECKS = new Set(Object.keys(CHECKS).filter((k) => !['patched', 'patched_late', 'exploited', 'critical', 'high', 'restart', 'agent', 'fresh'].includes(k)));
const STATUSES = new Set(['pass', 'warn', 'fail', 'na']);

// What an agent sent, kept to known checks.
export function cleanChecks(list) {
  const out = [];
  const seen = new Set();
  for (const c of Array.isArray(list) ? list.slice(0, 50) : []) {
    const id = String(c?.id || '');
    if (!AGENT_CHECKS.has(id) || seen.has(id) || !STATUSES.has(c.status)) continue;
    seen.add(id);
    out.push({ id, status: c.status, detail: c.detail ? String(c.detail).slice(0, 160) : null });
  }
  return out;
}

// Why a restart is needed, short: Debian lists every package that asked for one, often several kernels.
export function shortRestart(reason) {
  const m = /^Updated: (.+)$/.exec(String(reason || ''));
  if (!m) return reason || null;
  const items = [...new Set(m[1].split(/,\s*/).filter(Boolean))];
  const kernels = items.filter((x) => /kernel|linux-image|-pve(-signed)?$/i.test(x));
  const rest = items.filter((x) => !kernels.includes(x));
  const others = (n) => `${n} other package${n === 1 ? '' : 's'}`;
  if (kernels.length) return `A new kernel is installed${rest.length ? `, and ${rest.length <= 2 ? rest.join(' and ') : others(rest.length)} updated` : ''}`;
  return items.length <= 3 ? `Updated: ${items.join(', ')}` : `Updated: ${items.slice(0, 2).join(', ')} and ${others(items.length - 2)}`;
}

export const grade = (s) => (s == null ? null : s >= 90 ? 'A' : s >= 80 ? 'B' : s >= 65 ? 'C' : s >= 50 ? 'D' : 'F');
// Which checks installing the waiting updates (and restarting) would pass.
const BY_PATCHING = new Set(['patched', 'patched_late', 'exploited', 'critical', 'high', 'restart']);

// A host's posture. `s` is its update summary (state, security, reboot, stale, agent), `v` its vulnerability
// counts, `u` its last check, `policy` its update settings, `p` the preferences.
export function hostPosture({ s, v, u, policy, info, p }) {
  if (!u || !u.supported || s.state === 'agent_old' || s.state === 'failed') return { score: null, grade: null, checks: [], gain: 0, scored: false };
  const res = [];
  const add = (id, status, detail = null) => res.push({ id, status, detail });
  const age = u.security_since ? (Date.now() - u.security_since) / 86400000 : 0;
  add('patched', u.security ? 'fail' : 'pass', u.security ? `${u.security} waiting` : null);
  add('patched_late', u.security && age > p.securityWarnDays ? 'fail' : 'pass', u.security && age >= 1 ? `waiting ${Math.floor(age)} day${Math.floor(age) === 1 ? '' : 's'}` : null);
  add('exploited', v.kev ? 'fail' : 'pass', v.kev ? `${v.kev} known exploited` : null);
  add('critical', v.critical_fix ? 'fail' : 'pass', v.critical_fix ? `${v.critical_fix} with a fix` : null);
  add('high', v.high_fix ? 'warn' : 'pass', v.high_fix ? `${v.high_fix} with a fix` : null);
  add('restart', u.reboot?.required ? 'warn' : 'pass', u.reboot?.required ? shortRestart(u.reboot.reason) : null);
  if (!s.local) add('agent', String(info.url || '').startsWith('https:') && info.trusted !== false ? 'pass' : 'warn'); // the server itself has no agent
  add('fresh', s.stale ? 'warn' : 'pass');
  for (const c of cleanChecks(u.checks)) {
    // BmhDrives' own Automatic Updates count as updates that install on their own.
    if (c.id === 'auto_updates' && policy.allow && policy.auto?.enabled) add(c.id, 'pass', 'Automatic Updates in BmhDrives');
    else add(c.id, c.status, c.detail);
  }
  if (!res.some((c) => c.id === 'auto_updates') && policy.allow && policy.auto?.enabled) add('auto_updates', 'pass', 'Automatic Updates in BmhDrives');
  let lost = 0; let fixable = 0;
  const checks = res.map((c) => {
    const d = CHECKS[c.id];
    const cost = c.status === 'fail' ? d.points : c.status === 'warn' ? Math.ceil(d.points / 2) : 0;
    lost += cost;
    // Only the part fixed by updates that are waiting: a vulnerability with no fix in them stays.
    if (BY_PATCHING.has(c.id)) fixable += c.id === 'exploited' ? (v.kev_pending ? cost : 0) : c.id === 'critical' ? (v.critical_pending ? cost : 0) : c.id === 'high' ? (v.high_pending ? cost : 0) : cost;
    return { ...c, ...d, cost };
  });
  const score = Math.max(0, 100 - lost);
  const gain = Math.min(fixable, 100 - score);
  return { score, grade: grade(score), checks, gain, scored: true, after: Math.min(100, score + gain) };
}

// All hosts together: the average, weighted so one bad host isn't hidden by many good ones (the lowest
// counts twice), what patching would bring it to, and the hosts that would raise it most.
export function fleetPosture(list) {
  const scored = list.filter((h) => h.posture?.scored);
  if (!scored.length) return { score: null, grade: null, hosts: 0, after: null, wins: [], fully_patched: 0 };
  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const weigh = (xs) => { const lo = Math.min(...xs); return Math.round(avg([...xs, lo])); };
  const now = scored.map((h) => h.posture.score);
  const after = scored.map((h) => h.posture.after);
  const score = weigh(now);
  const wins = scored.filter((h) => h.posture.gain > 0).sort((a, b) => b.posture.gain - a.posture.gain || a.name.localeCompare(b.name)).slice(0, 5)
    .map((h) => ({ id: h.id, name: h.name, gain: h.posture.gain, score: h.posture.score, after: h.posture.after, security: h.security, pending: h.pending, can_update: h.can_update }));
  const fully = scored.filter((h) => !h.security && !h.vulns?.kev && !h.reboot?.required).length;
  return { score, grade: grade(score), hosts: scored.length, after: weigh(after), wins, fully_patched: fully };
}

// One row a day: the score, and whether every host was fully patched, for the trend and the streak.
export async function recordDay(fleet) {
  if (fleet.score == null) return;
  const day = new Date().toISOString().slice(0, 10);
  await db.run('INSERT INTO posture_history(day, score, hosts, fully_patched, ts) VALUES(?,?,?,?,?) ON CONFLICT(day) DO UPDATE SET score = excluded.score, hosts = excluded.hosts, fully_patched = excluded.fully_patched, ts = excluded.ts',
    [day, fleet.score, fleet.hosts, fleet.fully_patched, Date.now()]);
  await db.run('DELETE FROM posture_history WHERE day < ?', [new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10)]);
}

export async function history(days = 30) {
  const rows = await db.all('SELECT day, score, hosts, fully_patched FROM posture_history WHERE day >= ? ORDER BY day', [new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)]);
  // Days in a row, up to today, when every scored host was fully patched.
  const all = await db.all('SELECT day, hosts, fully_patched FROM posture_history ORDER BY day DESC LIMIT 400');
  let streak = 0;
  for (const r of all) { if (r.hosts && r.fully_patched === r.hosts) streak++; else break; }
  return { days: rows, streak };
}

// Agents: every machine that reports here, how its agent is doing (connected, encrypted, up to
// date), one-click updates, and Add Agent: pick the system, copy one line, paste it there. The line
// carries the setup token and, with HTTPS, the server's key pin, so the machine sets itself up and
// talks to BmhDrives encrypted from its first byte.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { Brand, HostLogo } from '../brands.jsx';
import { JoinRequests } from '../joins.jsx';
import { useApp, useLoad, Field, Text, CodeBlock, Pill, toast, confirmAsk, dateStr, Section, PLATFORM, osLine, SwitchRow, Empty, ago, bytes, age, BusyButton } from '../ui.jsx';

export const SYSTEMS = [
  { id: 'linux', label: 'Linux', sub: 'Debian, Ubuntu, Fedora, Arch', brand: 'linux' },
  { id: 'proxmox', label: 'Proxmox VE', sub: 'In the node’s Shell', brand: 'proxmox' },
  { id: 'vm', label: 'VM, CT Or VPS', sub: 'Updates only, no drives', brand: 'linux' },
  { id: 'macos', label: 'macOS', sub: 'Apple silicon and Intel', brand: 'apple' },
  { id: 'windows', label: 'Windows', sub: '10, 11, Server 2019+', brand: 'windows' },
  { id: 'docker', label: 'Docker', sub: 'Any Linux with Docker', brand: 'docker' },
  { id: 'truenas', label: 'TrueNAS SCALE', sub: 'As a custom app', brand: 'truenas' },
  { id: 'unraid', label: 'Unraid', sub: 'From the terminal', brand: 'unraid' },
  { id: 'homeassistant', label: 'Home Assistant', sub: 'The BmhDrives Agent app', brand: 'homeassistant' },
];

export function serverGuess(meta) {
  // Opened through Home Assistant, the page's own address is Home Assistant's: agents need BmhDrives' port.
  if (meta?.addon || /\/api\/hassio_ingress\//.test(location.pathname)) return `http://${location.hostname}:8097`;
  return location.origin + location.pathname.replace(/\/[^/]*$/, '');
}

// The address and pin an agent uses. With HTTPS on, the same machine name or IP on the HTTPS port,
// checked against BmhDrives' own key; an https:// address on another port (a reverse proxy with its
// own trusted certificate) is used as it is, without a pin.
export function agentConn(address, tls, encrypt = true) {
  const clean = address.trim().replace(/\/+$/, '');
  let u;
  try { u = new URL(clean); } catch { return { url: clean, pin: null, cert: null, secure: clean.startsWith('https:') }; }
  if (tls?.enabled && encrypt && (u.protocol === 'http:' || String(u.port) === String(tls.port))) {
    const url = `https://${u.hostname}:${tls.port}${u.pathname.replace(/\/+$/, '')}`;
    return { url, pin: tls.pin, cert: tls.cert_sha256, secure: true };
  }
  return { url: clean, pin: null, cert: null, secure: u.protocol === 'https:' };
}

// How to take the agent off a machine again: stop it and delete everything it installed and kept
// (its key, its setup and its log). Tools it installed that other programs may use are left, with
// the command to remove them too.
const PS_TASK = "'BmhDrives Agent'";
export const UNINSTALL = {
  linux: {
    where: 'On the machine, as root:',
    code: 'systemctl disable --now bmhdrives-agent 2>/dev/null; rm -f /etc/systemd/system/bmhdrives-agent.service; systemctl daemon-reload 2>/dev/null; rc-service bmhdrives-agent stop 2>/dev/null; rc-update del bmhdrives-agent 2>/dev/null; rm -f /etc/init.d/bmhdrives-agent; pkill -f "[/]opt/bmhdrives-agent/agent[.]js"; rm -rf /opt/bmhdrives-agent /var/lib/bmhdrives-agent /etc/bmhdrives-agent.env /var/log/bmhdrives-agent.log; echo "BmhDrives agent removed"',
    extra: 'smartmontools stays installed. To remove it too, use your package manager (apt remove smartmontools, for example).',
  },
  macos: {
    where: 'In Terminal, as yourself (it asks for your password):',
    code: 'sudo launchctl bootout system/com.bmhsmart.bmhdrives-agent 2>/dev/null; sudo rm -rf /Library/LaunchDaemons/com.bmhsmart.bmhdrives-agent.plist /usr/local/bmhdrives-agent /var/log/bmhdrives-agent.log* /etc/newsyslog.d/bmhdrives-agent.conf && echo "BmhDrives agent removed"',
    extra: 'smartmontools stays installed. To remove it too: brew uninstall smartmontools',
  },
  windows: {
    where: 'In PowerShell as administrator:',
    code: `Stop-ScheduledTask -TaskName ${PS_TASK} -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName ${PS_TASK} -Confirm:$false -ErrorAction SilentlyContinue; Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*BmhDrives\\Agent*' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; Remove-Item -Recurse -Force "$env:ProgramData\\BmhDrives" -ErrorAction SilentlyContinue; 'BmhDrives agent removed'`,
    extra: 'smartmontools and Node.js stay installed. To remove them too: winget uninstall smartmontools.smartmontools; winget uninstall OpenJS.NodeJS.LTS',
  },
  docker: {
    where: 'On the machine:',
    code: 'docker rm -f bmhdrives-agent; docker volume rm bmhdrives-agent; docker rmi ghcr.io/richardbmh/bmhdrives-agent:latest',
    extra: 'With Docker Compose: docker compose down -v in its folder.',
  },
  truenas: {
    where: 'In TrueNAS, open Apps, select bmhdrives-agent and choose Delete. Then, in System → Shell:',
    code: 'sudo docker volume ls -q | grep bmhdrives-agent | xargs -r sudo docker volume rm',
  },
  unraid: {
    where: 'In the Unraid terminal:',
    code: 'docker rm -f bmhdrives-agent; docker volume rm bmhdrives-agent; docker rmi ghcr.io/richardbmh/bmhdrives-agent:latest',
  },
  homeassistant: {
    where: 'In Home Assistant, open Settings → Apps → BmhDrives Agent and choose Uninstall. Turn on “Also permanently delete this app’s data” when it’s offered.',
  },
};

// Which uninstall applies to a host, from what its agent reported.
export const uninstallFor = (host) => {
  const p = String(host?.platform || '').toLowerCase();
  if (p === 'homeassistant') return 'homeassistant';
  if (host?.system?.docker) return 'docker';
  if (p === 'macos') return 'macos';
  if (p === 'windows') return 'windows';
  return 'linux';
};

export function RemoveSteps({ system }) {
  const u = UNINSTALL[system];
  if (!u) return null;
  return (
    <div class="remove-steps">
      <p>{u.where}</p>
      {u.code && <CodeBlock code={u.code} />}
      {u.extra && <p class="muted">{u.extra}</p>}
      <p class="muted">Then delete the host on its page in BmhDrives to remove its drives and history here.</p>
    </div>
  );
}

// Which systems can take updates from BmhDrives (the switch adds BMHDRIVES_UPDATES=allow to the command).
export const UPDATABLE_SYSTEMS = new Set(['linux', 'proxmox', 'vm', 'windows', 'macos']);
export function InstallSteps({ system, conn, token, allowUpdates = false }) {
  const { url, pin, cert } = conn;
  const extra = `${system === 'vm' ? ' BMHDRIVES_DRIVES=off' : ''}${allowUpdates && UPDATABLE_SYSTEMS.has(system) ? ' BMHDRIVES_UPDATES=allow' : ''}`;
  const IMAGE = 'ghcr.io/richardbmh/bmhdrives-agent:latest';
  const curl = pin ? `curl -fsSLk --pinnedpubkey ${pin}` : 'curl -fsSL';
  const envs = `BMHDRIVES_URL=${url}${pin ? ` BMHDRIVES_PIN=${pin}` : ''} BMHDRIVES_ENROLL=${token}${extra}`;
  const docker = `docker run -d --name bmhdrives-agent --restart unless-stopped --privileged \\\n  -v /dev:/dev:ro -v /run/udev:/run/udev:ro -v /etc/hostname:/etc/host-hostname:ro \\\n  -v /etc/os-release:/etc/host-os-release:ro -v bmhdrives-agent:/state \\\n  -e BMHDRIVES_URL=${url} \\\n${pin ? `  -e BMHDRIVES_PIN=${pin} \\\n` : ''}  -e BMHDRIVES_ENROLL=${token} \\\n  ${IMAGE}`;
  const compose = `services:\n  bmhdrives-agent:\n    image: ${IMAGE}\n    container_name: bmhdrives-agent\n    restart: unless-stopped\n    privileged: true\n    volumes:\n      - /dev:/dev:ro\n      - /run/udev:/run/udev:ro\n      - /etc/hostname:/etc/host-hostname:ro\n      - /etc/os-release:/etc/host-os-release:ro\n      - bmhdrives-agent:/state\n    environment:\n      BMHDRIVES_URL: ${url}\n${pin ? `      BMHDRIVES_PIN: "${pin}"\n` : ''}      BMHDRIVES_ENROLL: ${token}\nvolumes:\n  bmhdrives-agent:`;
  const step = (n, body) => <li key={n}>{body}</li>;
  if (system === 'vm') return (
    <ol class="steps">
      {step(1, <><p>In the VM, container or VPS, as root, paste (on a Proxmox CT: select it, then <strong>Console</strong>, or run <code>pct enter</code> with its ID on the node):</p><CodeBlock code={`${curl} ${url}/agent/install.sh | ${envs} sh`} /></>)}
      {step(2, <p class="muted">It skips smartmontools (virtual disks have no SMART data), uses Node.js 22+ or downloads its own copy, and runs as the <code>bmhdrives-agent</code> service. It reports its OS and package updates and known vulnerabilities. Not root? Put <code>sudo</code> right after the <code>|</code>.{allowUpdates ? ' Updates can be installed from BmhDrives once you also allow them on its Updates page.' : ''}</p>)}
    </ol>
  );
  if (system === 'linux' || system === 'proxmox') return (
    <ol class="steps">
      {step(1, <><p>{system === 'proxmox' ? <>On the Proxmox node, open <strong>Shell</strong> (select the node, then Shell) and paste:</> : <>On the host, as root, paste:</>}</p><CodeBlock code={`${curl} ${url}/agent/install.sh | ${envs} sh`} /></>)}
      {step(2, <p class="muted">It installs smartmontools if needed, uses Node.js 22+ or downloads its own copy, and runs as the <code>bmhdrives-agent</code> service. {system === 'proxmox' ? 'Each node in a cluster needs it once. ' : <>Not root? Put <code>sudo</code> right after the <code>|</code>, before <code>BMHDRIVES_URL</code>. </>}Later updates are one click on this page.</p>)}
    </ol>
  );
  if (system === 'macos') return (
    <ol class="steps">
      {step(1, <><p>Open <strong>Terminal</strong> on the Mac and paste (as yourself, not with sudo; it asks for your password once):</p><CodeBlock code={`${curl} ${url}/agent/install-macos.sh | ${envs} sh`} /></>)}
      {step(2, <p class="muted">It installs smartmontools with <a href="https://brew.sh" target="_blank" rel="noreferrer">Homebrew</a> (install Homebrew first if you don’t have it) and runs the agent at startup. Internal drives report fully; Apple’s own SSDs can’t run self-tests, and USB drives need a SAT-capable enclosure.</p>)}
    </ol>
  );
  if (system === 'windows') {
    const trust = pin ? `$env:BMHDRIVES_PIN='${pin}'; $env:BMHDRIVES_CERT='${cert}'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; if(-not('BmhPin' -as [type])){Add-Type 'using System.Net;using System.Net.Security;using System.Security.Cryptography.X509Certificates;public static class BmhPin{public static string Cert;public static void Use(string c){Cert=c;ServicePointManager.ServerCertificateValidationCallback=Check;}static bool Check(object s,X509Certificate c,X509Chain h,SslPolicyErrors e){return System.BitConverter.ToString(System.Security.Cryptography.SHA256.Create().ComputeHash(c.GetRawCertData())).Replace("-","")==Cert;}}'}; [BmhPin]::Use($env:BMHDRIVES_CERT); ` : '';
    return (
      <ol class="steps">
        {step(1, <><p>Open <strong>Windows PowerShell as administrator</strong> (right-click Start → Terminal (Admin)) and paste:</p><CodeBlock code={`$env:BMHDRIVES_URL='${url}'; $env:BMHDRIVES_ENROLL='${token}'; ${allowUpdates ? "$env:BMHDRIVES_UPDATES='allow'; " : ''}${trust}irm ${url}/agent/install.ps1 | iex`} /></>)}
        {step(2, <p class="muted">It installs smartmontools and Node.js with winget if they’re missing, and runs the agent at startup as the task “BmhDrives Agent”.{pin ? ' The download is accepted only from the server with this certificate.' : ''}</p>)}
      </ol>
    );
  }
  if (system === 'docker') return (
    <ol class="steps">
      {step(1, <><p>On the host, paste:</p><CodeBlock code={docker} /></>)}
      {step(2, <><p>Or with Docker Compose:</p><CodeBlock code={compose} /></>)}
      {step(3, <p class="muted"><code>--privileged</code> lets it read SMART data; it only reads the drives and runs the self-tests you start. The <code>bmhdrives-agent</code> volume keeps its identity, so recreating the container keeps the same host.</p>)}
    </ol>
  );
  if (system === 'truenas') return (
    <ol class="steps">
      {step(1, <><p>In TrueNAS, open <strong>Apps → Discover Apps → ⋮ → Install via YAML</strong>, name it <code>bmhdrives-agent</code> and paste:</p><CodeBlock code={compose} /></>)}
      {step(2, <p class="muted">Save. ZFS pool health shows through the drives in them.</p>)}
    </ol>
  );
  if (system === 'unraid') return (
    <ol class="steps">
      {step(1, <><p>Open the Unraid terminal (top right, <strong>&gt;_</strong>) and paste:</p><CodeBlock code={docker} /></>)}
      {step(2, <p class="muted">It appears under <strong>Docker</strong> and starts with the array. Spun-down disks stay asleep: BmhDrives reads them while they’re awake.</p>)}
    </ol>
  );
  return (
    <ol class="steps">
      {step(1, <p>In Home Assistant, open <strong>Settings → Apps → App Store</strong>, add the repository <code>https://github.com/richardbmh/bmhdrives</code> if you haven’t, and install <strong>BmhDrives Agent</strong>.</p>)}
      {step(2, <><p>In its <strong>Configuration</strong> tab, paste (switch to <strong>Edit in YAML</strong>):</p><CodeBlock code={`server_url: ${url}\n${pin ? `server_pin: "${pin}"\n` : ''}setup_token: ${token}`} /></>)}
      {step(3, <p class="muted">In the <strong>Info</strong> tab, turn off <strong>Protection Mode</strong>, then start it. Only needed when BmhDrives itself runs somewhere else: the BmhDrives app already reads its own machine’s drives.</p>)}
    </ol>
  );
}

// ---- how an agent is doing ------------------------------------------------------------------------------
export function agentState(h, latest) {
  const a = h.agent || {};
  const version = a.version || h.agent_version || null;
  return {
    status: h.disabled ? 'off' : !h.last_seen ? 'waiting' : h.offline ? 'offline' : h.error ? 'problem' : 'ok',
    version,
    outdated: Boolean(version && latest && version !== latest),
    canUpdate: Array.isArray(a.caps) && a.caps.includes('update'),
    secure: h.secure,
    pinned: Boolean(a.pinned),
    viaApp: a.managed === 'homeassistant' || h.platform === 'homeassistant' || a.managed === 'docker',
    viaImage: a.managed === 'docker',
  };
}

const STATUS = {
  ok: ['positive', 'check', 'Connected'], waiting: ['warning', 'clock', 'Waiting'], offline: ['negative', 'alert', 'Not Reporting'],
  problem: ['warning', 'alert', 'Problem'], off: ['', 'close', 'Turned Off'],
};
export const AgentStatus = ({ s }) => { const [tone, icon, label] = STATUS[s.status]; return <Pill tone={tone} icon={icon}>{label}</Pill>; };

export function Encryption({ s, short }) {
  if (s.secure == null) return <span class="faint">—</span>;
  if (s.secure) return <span class="enc on"><Icon name="lock" size={14} />Encrypted</span>;
  return <Pill tone="warning" icon="alert">Not Encrypted</Pill>;
}

async function sendUpdate(h, done) {
  try {
    const out = await api(`api/hosts/${h.id}/update`, { method: 'POST', body: {} });
    toast(`Sent to ${h.name}: ${[out.version && `update to ${out.version}`, out.url && 'switch to HTTPS'].filter(Boolean).join(' and ')}`, 'positive');
    done?.();
  } catch (e) { toast(e.message, 'negative'); }
}

function UpdateCell({ h, s, latest, last, onChange, admin }) {
  // Silent since the update was asked for (or since it said it was restarting): the agent stopped
  // instead of coming back, so "Updating" would never end.
  const quiet = (since) => since && (h.last_seen || 0) < since && Date.now() - since > 3 * 60000;
  const waiting = last && ['pending', 'sent'].includes(last.status);
  if (last && ((waiting && quiet(last.created_at)) || (last.status === 'done' && s.outdated && quiet(last.done_at)))) {
    const hint = h.platform === 'windows'
      ? 'On the PC, run Start-ScheduledTask \'BmhDrives Agent\' in PowerShell as administrator, or run the install command again.'
      : 'Restart the agent on the host (for example systemctl restart bmhdrives-agent), or run the install command again.';
    return <span class="neg-text" title={hint}>Not back after updating</span>;
  }
  const pending = waiting && Date.now() - last.created_at < 10 * 60000;
  if (pending) return <span class="muted updating"><span class="dot" />Updating…</span>;
  const needs = (s.outdated && !s.viaApp) || s.secure === false;
  if (!needs || !admin || s.status === 'off') {
    if (s.outdated && s.viaApp) return <span class="muted">{s.viaImage ? 'Pull the new image' : 'Update in Home Assistant'}</span>;
    return last?.status === 'error' && Date.now() - (last.done_at || 0) < 86400000 ? <span class="neg-text" title={last.result}>Last update failed</span> : <span class="faint">Up to date</span>;
  }
  if (!s.canUpdate) return <a class="btn small" href={`#/agents/add?system=${h.platform || 'linux'}`} onClick={(e) => e.stopPropagation()}>Reinstall Once</a>;
  return <BusyButton class="btn small" onClick={(e) => { e.stopPropagation(); return sendUpdate(h, onChange); }}><Icon name="download" size={15} />{s.outdated ? `Update to ${latest}` : 'Switch To HTTPS'}</BusyButton>;
}

export function AgentList() {
  const { can } = useApp();
  const [fast, setFast] = useState(false);
  const q = useLoad(() => api('api/hosts'), [], { every: fast ? 3000 : 20000, live: ['drives', 'tests'] });
  const d = q.data;
  const hosts = (d?.hosts || []).filter((h) => !h.local);
  const latest = d?.agent_latest;
  const states = hosts.map((h) => [h, agentState(h, latest)]);
  const pendingAny = Object.values(d?.updates || {}).some((u) => ['pending', 'sent'].includes(u.status) && Date.now() - u.created_at < 10 * 60000);
  useEffect(() => setFast(pendingAny), [pendingAny]);
  const n = (f) => states.filter(([, s]) => f(s)).length;
  const connected = n((s) => s.status === 'ok');
  const encrypted = n((s) => s.secure);
  const current = n((s) => s.version && !s.outdated);
  const updatable = states.filter(([, s]) => s.canUpdate && s.status !== 'off' && ((s.outdated && !s.viaApp) || s.secure === false));
  const go = (h) => { location.hash = `#/h/${h.id}`; };
  const updateAll = async () => {
    if (!confirmAsk(`Update ${updatable.length} agent${updatable.length === 1 ? '' : 's'}? Each one downloads the new version from this server, checks it, and restarts.`)) return;
    for (const [h] of updatable) await sendUpdate(h);
    q.reload();
  };
  return (
    <>
      <JoinRequests declined />
      <div class="title-row">
        <div>
          <h1>Agents</h1>
          {d && <p>{hosts.length ? `The machines that report their drives here. Latest version ${latest}.` : 'Machines that run the BmhDrives agent and report their drives here.'}</p>}
        </div>
        {can('admin') && <div class="actions">
          {updatable.length > 0 && <BusyButton class="btn" onClick={updateAll}><Icon name="download" size={16} />Update All ({updatable.length})</BusyButton>}
          <a class="btn primary" href="#/agents/add"><Icon name="plus" size={16} />Add Agent</a>
        </div>}
      </div>

      {hosts.length > 0 && (
        <div class="strip" style={{ '--n': 4 }}>
          <div><span>Agents</span><strong>{hosts.length}</strong></div>
          <div><span>Connected</span><strong class={connected === hosts.length ? '' : 'unhealthy'}>{connected}</strong>{connected < hosts.length ? <em>{hosts.length - connected} not reporting</em> : null}</div>
          <div><span>Encrypted</span><strong class={encrypted === hosts.length ? '' : 'replace_soon'}>{encrypted}</strong>{encrypted < hosts.length ? <em>{hosts.length - encrypted} on plain HTTP</em> : null}</div>
          <div><span>Up To Date</span><strong class={current === hosts.length ? '' : 'replace_soon'}>{current}</strong>{current < hosts.length ? <em>{hosts.length - current} to update</em> : null}</div>
        </div>
      )}

      <div class="panel">
        {d && !hosts.length ? (
          <Empty icon="server" title="No Agents Yet" action={can('admin') && <a class="btn primary" href="#/agents/add"><Icon name="plus" size={16} />Add Agent</a>}>Add Agent to connect your first host.</Empty>
        ) : (
          <div class="table-wrap">
            <table class="rows agents-table">
              <thead><tr><th>Agent</th><th>Status</th><th>Connection</th><th>Version</th><th class="right hide-sm">Drives</th><th /></tr></thead>
              <tbody>
                {states.map(([h, s]) => (
                  <tr key={h.id} class="link" tabIndex={0} onClick={() => go(h)} onKeyDown={(e) => e.key === 'Enter' && go(h)}>
                    <td><span class="drive-cell"><HostLogo h={h} /><span><span class="main">{h.name}</span><span class="sub">{[osLine(h), h.system?.docker ? 'in Docker' : null].filter(Boolean).join(' · ') || 'Not reported yet'}</span></span></span></td>
                    <td><AgentStatus s={s} />{s.status !== 'ok' && <span class="sub cell-sub">{h.last_seen ? `Seen ${ago(h.last_seen)}` : 'Never seen'}</span>}</td>
                    <td><Encryption s={s} /></td>
                    <td><span class={`num ${s.outdated ? 'warn-text' : ''}`}>{s.version ? `v${s.version}` : '—'}</span></td>
                    <td class="right num hide-sm">{h.drive_count}</td>
                    <td class="right"><UpdateCell h={h} s={s} latest={latest} last={d.updates?.[h.id]} onChange={q.reload} admin={can('admin')} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {can('admin') && d && <HttpsSection https={d.https} plain={hosts.length - encrypted} />}
    </>
  );
}

function HttpsSection({ https, plain }) {
  const t = useLoad(() => api('api/enroll'), []);
  const tls = t.data?.tls;
  const setOnly = async (v) => {
    if (v && plain > 0 && !confirmAsk(`${plain} agent${plain === 1 ? ' still connects' : 's still connect'} over plain HTTP and will stop reporting. Switch ${plain === 1 ? 'it' : 'them'} to HTTPS first (${tls?.own ? 'Update' : 'the HTTPS install command'}). Turn it on anyway?`)) return;
    try { await api('api/settings/prefs', { method: 'PUT', body: { agentsHttpsOnly: v } }); t.reload(); toast(v ? 'Agents must use HTTPS now' : 'Agents may use HTTP again', 'positive'); } catch (e) { toast(e.message, 'negative'); }
  };
  const setWeb = async (v) => {
    try { await api('api/settings/prefs', { method: 'PUT', body: { webHttpsOnly: v } }); t.reload(); toast(v ? 'The web app now moves to HTTPS' : 'The web app may use plain HTTP again', 'positive'); } catch (e) { toast(e.message, 'negative'); }
  };
  if (!tls) return null;
  return (
    <div style={{ marginTop: 30 }}>
      <Section title="Encryption" desc={tls.enabled ? `HTTPS on port ${tls.port}. Agents check the server’s key on every connection, so nobody on the network can read their traffic or pose as BmhDrives.` : 'HTTPS is off (HTTPS_PORT=0), so agents connect over plain HTTP.'}>
        {tls.enabled && (
          <>
            <div class="facts">
              <div><span>Certificate</span><strong style={{ fontSize: 16 }}>{tls.own ? 'Your own' : 'BmhDrives’ own'}</strong><em>{tls.own ? 'From TLS_CERT' : 'Made on first start'}</em></div>
              <div><span>Key Pin</span><strong class="mono pin" style={{ fontSize: 13 }} title={tls.pin}>{tls.pin ? tls.pin.slice(8, 24) + '…' : 'Not used'}</strong><em>{tls.pin ? 'In every install command' : 'Your certificate is checked normally'}</em></div>
              <div><span>Plain HTTP Agents</span><strong>{plain}</strong><em>{plain ? (tls.own ? 'Use Update to move them' : 'Run the HTTPS install command on each') : 'None left'}</em></div>
            </div>
            <SwitchRow title="Only Accept Agents Over HTTPS" desc="Refuse agent reports and agent downloads over plain HTTP. Turn on once every agent shows Encrypted." checked={Boolean(tls.only)} onChange={setOnly} />
            <SwitchRow title="Use HTTPS For The Web App" desc={tls.web_forced_off ? 'Turned off with WEB_HTTPS_ONLY=off.' : `On (recommended): a browser that opens BmhDrives over plain HTTP from another machine moves to HTTPS on port ${tls.port}, so passwords and sessions are never sent in the clear. Scripts with an API key can still use HTTP.`} checked={Boolean(tls.web_only)} onChange={tls.web_forced_off ? () => {} : setWeb} />
            {!tls.own && (
              <div class="notice">
                Browsers warn about BmhDrives’ own certificate because no public authority signed it. You can accept the warning at your own risk, or put BmhDrives behind a reverse proxy with a trusted certificate. If you trust the certificate instead, check that its fingerprint matches <span class="mono">{tls.fingerprint}</span> (also in the server log). Some browsers may still warn.
                <div class="toolbar" style={{ marginTop: 8 }}><a class="btn small" href="api/tls/certificate" download="bmhdrives.crt"><Icon name="download" size={15} />Download Certificate</a></div>
              </div>
            )}
          </>
        )}
      </Section>
    </div>
  );
}

// The agent's panel on a host's page.
export function AgentPanel({ h, onChange }) {
  const { can } = useApp();
  const l = useLoad(() => api('api/hosts'), [h.id], { every: 15000 });
  const latest = l.data?.agent_latest;
  const s = agentState(h, latest);
  const a = h.agent || {};
  const last = l.data?.updates?.[h.id];
  const facts = [
    ['Status', <AgentStatus s={s} />, h.last_seen ? `Last contact ${ago(h.last_seen)}` : 'Never'],
    ['Connection', <Encryption s={s} />, a.url ? a.url.replace(/^https?:\/\//, '') : null],
    ['Version', s.version ? `v${s.version}` : '—', s.outdated ? `v${latest} available` : latest ? 'Up to date' : null],
    ['Running For', a.started_at ? (Date.now() - a.started_at < 3600000 ? `${Math.max(1, Math.round((Date.now() - a.started_at) / 60000))} min` : age((Date.now() - a.started_at) / 3600000)) : '—', a.managed ? `Kept running by ${MANAGED[a.managed] || a.managed}` : null],
    ['Memory', a.rss ? bytes(a.rss, 0) : '—', a.node ? `Node.js ${a.node}` : null],
    ['Last Reading Took', a.report_ms ? `${(a.report_ms / 1000).toFixed(1)} s` : '—', h.smartctl ? `smartctl ${h.smartctl}` : null],
  ];
  return (
    <div style={{ marginTop: 30 }}>
      <div class="section-row"><h2>Agent</h2>{can('admin') && <UpdateCell h={h} s={s} latest={latest} last={last} onChange={() => { l.reload(); onChange?.(); }} admin />}</div>
      <div class="facts agent-facts">
        {facts.map(([k, v, sub]) => <div key={k}><span>{k}</span><strong>{v}</strong>{sub && <em>{sub}</em>}</div>)}
      </div>
      {last?.status === 'error' && <div class="notice warning" style={{ marginBottom: 'var(--gap)' }}>The last update failed: {last.result}</div>}
    </div>
  );
}
const MANAGED = { systemd: 'systemd', launchd: 'launchd', openrc: 'OpenRC', docker: 'Docker', task: 'Task Scheduler', homeassistant: 'Home Assistant' };

// ---- Add Agent -----------------------------------------------------------------------------------------
export function AddAgent() {
  const { meta } = useApp();
  const tok = useLoad(() => api('api/enroll'), []);
  const wanted = new URLSearchParams(location.hash.split('?')[1] || '').get('system');
  const [system, setSystem] = useState(() => (SYSTEMS.some((s) => s.id === wanted) ? wanted : /Windows/.test(navigator.userAgent) ? 'windows' : /Mac OS X/.test(navigator.userAgent) ? 'macos' : 'linux'));
  // The address agents use: the one typed here last time, or a guess from how this page was opened.
  const [url, setUrlState] = useState(() => localStorage.getItem('bmhdrives.agentUrl') || serverGuess(meta));
  const setUrl = (v) => { setUrlState(v); localStorage.setItem('bmhdrives.agentUrl', v); };
  const [encrypt, setEncrypt] = useState(true);
  const [allowUpdates, setAllowUpdates] = useState(false);
  // Machines that appear (or come back) while this page is open.
  const since = useRef(Date.now());
  const hosts = useLoad(() => api('api/hosts'), [], { every: 4000, live: ['drives'] });
  const [arrived, setArrived] = useState([]);
  const known = useRef(null);
  useEffect(() => {
    const list = hosts.data?.hosts;
    if (!list) return;
    if (!known.current) { known.current = new Map(list.map((h) => [h.id, h.last_report || 0])); return; }
    const fresh = list.filter((h) => !h.local && (h.last_report || 0) > since.current && (!known.current.has(h.id) || known.current.get(h.id) < since.current));
    setArrived(fresh);
  }, [hosts.data]);

  const t = tok.data;
  const rotate = async () => {
    if (!confirmAsk('Replace the Enrollment Token? Commands with the old one stop working. Hosts already added keep working.')) return;
    try { await api('api/enroll/new', { method: 'POST' }); tok.reload(); toast('Enrollment Token replaced', 'positive'); } catch (e) { toast(e.message, 'negative'); }
  };
  const toggle = async () => {
    try { await api('api/enroll', { method: 'PUT', body: { enabled: !t.enabled } }); tok.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  const conn = agentConn(url, t?.tls, encrypt);
  const localhost = /^https?:\/\/(localhost|127\.|\[::1\])/i.test(conn.url);
  return (
    <>
      <a class="back" href="#/agents"><Icon name="back" size={16} />Agents</a>
      <div class="title-row"><div><h1>Add Agent</h1><p>Run one command on the host. It asks to join, and you approve it right here, or on the Drives page.</p></div></div>
      <JoinRequests />

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2>What does the host run?</h2></div>
        <div class="os-pick" role="group" aria-label="System">
          {SYSTEMS.map((s) => <button key={s.id} type="button" aria-pressed={system === s.id} onClick={() => setSystem(s.id)}><span class="os-logo"><Brand name={s.brand} size={28} /></span>{s.label}<small>{s.sub}</small></button>)}
        </div>
      </div>

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2>Run this on the host</h2></div>
        {!t ? null : !t.enabled ? (
          <div class="notice warning">The Enrollment Token is off, so new agents can’t join. <button class="btn small" onClick={toggle}>Turn On</button></div>
        ) : (
          <>
            <Field label="BmhDrives Address" help="The address the host uses to reach BmhDrives. Use the IP address if names don’t resolve.">{(id) => <Text id={id} value={url} onInput={setUrl} />}</Field>
            {t.tls?.enabled && <SwitchRow title="Encrypt With HTTPS" desc={encrypt ? <>The agent connects to <code>{conn.url}</code> and accepts only this server’s key. Recommended.</> : 'The agent connects over plain HTTP: anyone on the network could read its reports. Use only if port ' + t.tls.port + ' can’t be reached.'} checked={encrypt} onChange={setEncrypt} />}
            {localhost && <div class="notice warning"><strong>localhost</strong> only works for an agent on this same computer. For any other machine, put this computer’s network address here, such as <code>http://192.168.1.10:8097</code>.</div>}
            {!conn.secure && t.tls?.only && <div class="notice warning">This server only accepts agents over HTTPS, so this command won’t work. Turn on Encrypt With HTTPS.</div>}
            {UPDATABLE_SYSTEMS.has(system) && <SwitchRow title="Allow Updates From BmhDrives" desc={allowUpdates ? <>Administrators can install this machine’s OS updates from BmhDrives, once they also allow them on its Updates page. Updates run only over HTTPS{conn.secure ? '' : ', so turn on Encrypt With HTTPS'}.</> : 'Off: this machine reports its updates and vulnerabilities, but never installs anything for BmhDrives. You can allow it later by running the command again.'} checked={allowUpdates} onChange={setAllowUpdates} />}
            <InstallSteps system={system} conn={conn} token={t.token} allowUpdates={allowUpdates} />
            <details class="remove-agent">
              <summary>Remove an agent</summary>
              <RemoveSteps system={system === 'proxmox' || system === 'vm' ? 'linux' : system} />
            </details>
          </>
        )}
      </div>

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2>See it here</h2></div>
        {arrived.length ? (
          <div class="arrivals">
            {arrived.map((h) => (
              <a class="arrival" key={h.id} href={`#/h/${h.id}`}>
                <HostLogo h={h} />
                <span class="grow"><strong>{h.name}</strong> is reporting {h.drive_count} drive{h.drive_count === 1 ? '' : 's'}{h.secure ? ', encrypted' : ''}{h.platform ? ` · ${PLATFORM[h.platform] || h.platform}` : ''}</span>
                <span>Open<Icon name="chevron" size={16} /></span>
              </a>
            ))}
          </div>
        ) : null}
        <div class="waiting"><span class="dot" />{arrived.length ? 'Waiting for more machines… Use the same command on each one.' : 'Waiting for the first machine… When it asks to join, approve it at the top of this page.'}</div>
      </div>

      {t && (
        <Section title="Enrollment Token" desc="Lets a new machine ask to join; you still approve each one. It’s in the commands above; keep it secret.">
          <div class="toolbar">
            <Pill tone={t.enabled ? 'positive' : ''}>{t.enabled ? 'On' : 'Off'}</Pill>
            <span class="muted">Made {dateStr(new Date(t.created_at).toISOString().slice(0, 10))}</span>
            <span class="grow" />
            <button class="btn small" onClick={rotate}><Icon name="refresh" size={15} />Replace Enrollment Token</button>
            <button class="btn small" onClick={toggle}>{t.enabled ? 'Turn Off' : 'Turn On'}</button>
          </div>
          <p class="muted" style={{ margin: 0 }}>Hosts already added keep working with their own Agent Keys if you replace or turn off this token.</p>
        </Section>
      )}
    </>
  );
}

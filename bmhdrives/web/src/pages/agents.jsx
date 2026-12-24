// Agents: every machine that reports here, how its agent is doing (connected, encrypted, up to
// date), one-click updates, and Add Host: pick the system, copy one line, paste it there. The line
// carries the setup token and, with HTTPS, the server's key pin, so the machine sets itself up and
// talks to BmhDrives encrypted from its first byte.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon } from '../icons.jsx';
import { Brand, HostLogo } from '../brands.jsx';
import { JoinRequests } from '../joins.jsx';
import { useApp, useLoad, Field, Text, CodeBlock, Pill, Seg, toast, confirmAsk, dateStr, Section, PLATFORM, osLine, SwitchRow, Empty, ago, bytes, age, BusyButton } from '../ui.jsx';

export const SYSTEMS = [
  { id: 'linux', label: 'Linux', sub: 'Debian, Ubuntu, Fedora, Arch', brand: 'linux' },
  { id: 'proxmox', label: 'Proxmox VE', sub: 'In the node’s Shell', brand: 'proxmox' },
  { id: 'vm', label: 'VM, CT Or VPS', sub: 'Updates only, no drives', brand: 'linux' },
  { id: 'macos', label: 'macOS', sub: 'Apple silicon and Intel', brand: 'apple' },
  { id: 'windows', label: 'Windows', sub: '10, 11, Server 2019+', brand: 'windows' },
  { id: 'docker', label: 'Docker', sub: 'Any Linux with Docker', brand: 'docker' },
  { id: 'truenas', label: 'TrueNAS', sub: 'As a custom app', brand: 'truenas' },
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

// Which systems can take updates from BmhDrives. updates: 'ask' (the installer asks on the machine),
// 'allow' or 'off' (put in the command, so it doesn't ask).
export const UPDATABLE_SYSTEMS = new Set(['linux', 'proxmox', 'vm', 'windows', 'macos']);
export function InstallSteps({ system, conn, token, updates = 'ask' }) {
  const { url, pin, cert } = conn;
  const set = UPDATABLE_SYSTEMS.has(system) && updates !== 'ask' ? updates : null;
  const allowUpdates = set === 'allow';
  const extra = `${system === 'vm' ? ' BMHDRIVES_DRIVES=off' : ''}${set ? ` BMHDRIVES_UPDATES=${set}` : ''}`;
  const IMAGE = 'ghcr.io/richardbmh/bmhdrives-agent:latest';
  const curl = pin ? `curl -fsSLk --pinnedpubkey ${pin}` : 'curl -fsSL';
  const envs = `BMHDRIVES_URL=${url}${pin ? ` BMHDRIVES_PIN=${pin}` : ''} BMHDRIVES_ENROLL=${token}${extra}`;
  const docker = `docker run -d --name bmhdrives-agent --restart unless-stopped --privileged \\\n  -v /dev:/dev:ro -v /run/udev:/run/udev:ro -v /etc/hostname:/etc/host-hostname:ro \\\n  -v /etc/os-release:/etc/host-os-release:ro -v bmhdrives-agent:/state \\\n  -e BMHDRIVES_URL=${url} \\\n${pin ? `  -e BMHDRIVES_PIN=${pin} \\\n` : ''}  -e BMHDRIVES_ENROLL=${token} \\\n  ${IMAGE}`;
  const compose = `services:\n  bmhdrives-agent:\n    image: ${IMAGE}\n    container_name: bmhdrives-agent\n    restart: unless-stopped\n    privileged: true\n    volumes:\n      - /dev:/dev:ro\n      - /run/udev:/run/udev:ro\n      - /etc/hostname:/etc/host-hostname:ro\n      - /etc/os-release:/etc/host-os-release:ro\n      - bmhdrives-agent:/state\n    environment:\n      BMHDRIVES_URL: ${url}\n${pin ? `      BMHDRIVES_PIN: "${pin}"\n` : ''}      BMHDRIVES_ENROLL: ${token}\nvolumes:\n  bmhdrives-agent:`;
  // On TrueNAS the agent also reads TrueNAS's own update status, through its middleware socket.
  const truenasCompose = compose.replace('      - bmhdrives-agent:/state\n', '      - bmhdrives-agent:/state\n      - /var/run/middleware:/var/run/middleware\n');
  const step = (n, body) => <li key={n}>{body}</li>;
  if (system === 'vm') return (
    <ol class="steps">
      {step(1, <><p>In the VM, container or VPS, as root (a Proxmox CT: <strong>Console</strong>, or <code>pct enter</code> on the node):</p><CodeBlock code={`${curl} ${url}/agent/install.sh | ${envs} sh`} /></>)}
      {step(2, <p class="muted">It reports updates and vulnerabilities only, with no drives. Not root? Put <code>sudo</code> right after the <code>|</code>.</p>)}
    </ol>
  );
  if (system === 'linux' || system === 'proxmox') return (
    <ol class="steps">
      {step(1, <><p>{system === 'proxmox' ? <>In the node’s <strong>Shell</strong>:</> : <>On the host, as root:</>}</p><CodeBlock code={`${curl} ${url}/agent/install.sh | ${envs} sh`} /></>)}
      {step(2, <p class="muted">It adds smartmontools and Node.js if needed and runs as the <code>bmhdrives-agent</code> service. {system === 'proxmox' ? 'Run it on each node.' : <>Not root? Put <code>sudo</code> right after the <code>|</code>.</>}</p>)}
    </ol>
  );
  if (system === 'macos') return (
    <ol class="steps">
      {step(1, <><p>In <strong>Terminal</strong>, as yourself (it asks for your password):</p><CodeBlock code={`${curl} ${url}/agent/install-macos.sh | ${envs} sh`} /></>)}
      {step(2, <p class="muted">It needs <a href="https://brew.sh" target="_blank" rel="noreferrer">Homebrew</a> for smartmontools. Apple SSDs can’t run self-tests.</p>)}
    </ol>
  );
  if (system === 'windows') {
    const trust = winTrust(pin, cert);
    return (
      <ol class="steps">
        {step(1, <><p>In <strong>PowerShell as administrator</strong> (right-click Start → Terminal (Admin)):</p><CodeBlock code={`$env:BMHDRIVES_URL='${url}'; $env:BMHDRIVES_ENROLL='${token}'; ${set ? `$env:BMHDRIVES_UPDATES='${set}'; ` : ''}${trust}irm ${url}/agent/install.ps1 | iex`} /></>)}
        {step(2, <p class="muted">It adds smartmontools and Node.js with winget if needed, and runs as the task “BmhDrives Agent”.</p>)}
      </ol>
    );
  }
  if (system === 'docker') return (
    <ol class="steps">
      {step(1, <><p>On the host:</p><CodeBlock code={docker} /></>)}
      {step(2, <><p>Or with Docker Compose:</p><CodeBlock code={compose} /></>)}
      {step(3, <p class="muted"><code>--privileged</code> lets it read SMART data. The volume keeps it the same host when the container is recreated.</p>)}
    </ol>
  );
  if (system === 'truenas') return (
    <ol class="steps">
      {step(1, <><p>In TrueNAS: <strong>Apps → Discover Apps → ⋮ → Install via YAML</strong>, named <code>bmhdrives-agent</code>:</p><CodeBlock code={truenasCompose} /></>)}
      {step(2, <p class="muted">The <code>/var/run/middleware</code> line lets the agent read TrueNAS’s own update status. Already installed? Edit the app’s YAML, add that line under <code>volumes</code>, and save.</p>)}
    </ol>
  );
  if (system === 'unraid') return (
    <ol class="steps">
      {step(1, <><p>In the Unraid terminal (top right, <strong>&gt;_</strong>):</p><CodeBlock code={docker} /></>)}
      {step(2, <p class="muted">It starts with the array. Spun-down disks stay asleep.</p>)}
    </ol>
  );
  return (
    <ol class="steps">
      {step(1, <p>In Home Assistant: <strong>Settings → Apps → App Store</strong>, add the repository <code>https://github.com/richardbmh/bmhdrives</code>, and install <strong>BmhDrives Agent</strong>.</p>)}
      {step(2, <><p>In its <strong>Configuration</strong> tab, in <strong>Edit in YAML</strong>:</p><CodeBlock code={`server_url: ${url}\n${pin ? `server_pin: "${pin}"\n` : ''}setup_token: ${token}`} /></>)}
      {step(3, <p class="muted">In the <strong>Info</strong> tab, turn off <strong>Protection Mode</strong> and start it. Not needed where the BmhDrives app itself runs.</p>)}
    </ol>
  );
}

// Windows PowerShell 5 has no pinned download: this accepts the install script only from the server
// whose certificate has this fingerprint.
const winTrust = (pin, cert) => (pin && cert ? `$env:BMHDRIVES_PIN='${pin}'; $env:BMHDRIVES_CERT='${cert}'; [Net.ServicePointManager]::SecurityProtocol='Tls12'; if(-not('BmhPin' -as [type])){Add-Type 'using System.Net;using System.Net.Security;using System.Security.Cryptography.X509Certificates;public static class BmhPin{public static string Cert;public static void Use(string c){Cert=c;ServicePointManager.ServerCertificateValidationCallback=Check;}static bool Check(object s,X509Certificate c,X509Chain h,SslPolicyErrors e){return System.BitConverter.ToString(System.Security.Cryptography.SHA256.Create().ComputeHash(c.GetRawCertData())).Replace("-","")==Cert;}}'}; [BmhPin]::Use($env:BMHDRIVES_CERT); ` : '');

// The installer run again on a host that already has the agent: it keeps the host's address, key and
// pin, so the only thing in the command is what changes (vars, such as { BMHDRIVES_UPDATES: 'allow' }).
// Null for agents that aren't installed by a script (Docker, Home Assistant).
export function hostCommand(h, tls, vars) {
  const a = h.agent || {};
  const url = String(a.url || '').replace(/\/+$/, '');
  if (!url || a.managed === 'docker' || a.managed === 'homeassistant' || h.system?.docker || h.platform === 'homeassistant') return null;
  const pin = a.pinned && tls?.pin ? tls.pin : null;
  const curl = pin ? `curl -fsSLk --pinnedpubkey ${pin}` : 'curl -fsSL';
  const env = Object.entries(vars);
  if (h.platform === 'windows') return { where: 'In PowerShell as administrator on the PC:', code: `${env.map(([k, v]) => `$env:${k}='${v}'; `).join('')}${winTrust(pin, tls?.cert_sha256)}irm ${url}/agent/install.ps1 | iex` };
  const sets = env.map(([k, v]) => `${k}=${v}`).join(' ');
  if (h.platform === 'macos') return { where: 'In Terminal on the Mac:', code: `${curl} ${url}/agent/install-macos.sh | ${sets} sh` };
  const root = ['proxmox', 'truenas', 'unraid'].includes(h.platform);
  return { where: root ? 'In the host’s shell, as root:' : 'On the host:', code: `${curl} ${url}/agent/install.sh | ${root ? '' : 'sudo '}${sets} sh` };
}

// ---- how an agent is doing ------------------------------------------------------------------------------
// '1.0.9' is older than '1.0.10'. An agent newer than this server's (its app updated first) isn't out of date.
const nums = (v) => String(v || '').replace(/^v/i, '').split('-')[0].split('.').map((n) => Number(n) || 0);
export function older(a, b) {
  const x = nums(a); const y = nums(b);
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0);
  return false;
}
export function agentState(h, latest) {
  const a = h.agent || {};
  const version = a.version || h.agent_version || null;
  return {
    status: h.disabled ? 'off' : !h.last_seen ? 'waiting' : h.offline ? 'offline' : h.error ? 'problem' : 'ok',
    version,
    outdated: Boolean(!h.local && version && latest && older(version, latest)), // the server itself is "Built In": it has no agent
    canUpdate: Array.isArray(a.caps) && a.caps.includes('update'),
    secure: h.secure,
    pinned: Boolean(a.pinned),
    // A Docker agent from 1.0.4 on updates itself from here (into its /state volume); older ones need the new image.
    viaApp: a.managed === 'homeassistant' || h.platform === 'homeassistant' || (a.managed === 'docker' && !a.caps?.includes('self-update')),
    viaImage: a.managed === 'docker' && !a.caps?.includes('self-update'),
    // As a Home Assistant app (agent 1.0.8 on): the newer version Home Assistant has waiting, if any.
    appWaiting: a.addon?.update_available && a.addon.latest && a.addon.latest !== a.addon.version ? a.addon.latest : null,
    appAuto: Boolean(a.addon?.auto_update),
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

export async function sendUpdate(h, done, { quiet = false } = {}) {
  try {
    const out = await api(`api/hosts/${h.id}/update`, { method: 'POST', body: {} });
    if (!quiet) toast(`Updating the agent on ${h.name}${out.version ? ` to ${out.version}` : ''}${out.url ? `${out.version ? ' and' : ''} moving it to HTTPS` : ''}. Its row shows how it’s going.`, 'positive');
    done?.();
    return true;
  } catch (e) { toast(quiet ? `${h.name}: ${e.message}` : e.message, 'negative'); return false; }
}

// An agent's update as it goes: asked, picked up and downloading, restarting, and back on the new version.
const AGENT_STEPS = ['Sent', 'Downloading', 'Restarting', 'Updated'];
function AgentProgress({ step, version }) {
  const label = step === 0 ? 'Sent, waiting for the agent' : step === 1 ? 'Downloading and checking' : step === 2 ? 'Restarting' : `On ${version}`;
  return (
    <span class={`agent-progress ${step === 3 ? 'done' : ''}`} role="status" aria-label={`Agent update: ${label}`}>
      <span class="steps" aria-hidden="true">{AGENT_STEPS.map((x, i) => <span key={x} class={i < step || step === 3 ? 'on' : i === step ? 'now' : ''} />)}</span>
      <span class="label">{label}</span>
    </span>
  );
}
// Why a Docker agent before 1.0.4 is left out of Update Agents: it can't take updates from BmhDrives.
export const imageNote = (s) => `Agent ${s.version} can’t update from BmhDrives. Pull the new image once, and later updates come from here.`;

// A newer version of the Home Assistant app is waiting: where to install it.
export const appNote = (s) => `Home Assistant has version ${s.appWaiting} of the BmhDrives Agent app ready. Install it in Home Assistant: Settings, Add-ons, BmhDrives Agent.${s.appAuto ? ' Auto update is on, so Home Assistant installs it by itself.' : ''}`;

export function UpdateCell({ h, s, latest, last, onChange, admin, quiet: hush }) {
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
  // Its progress, from the command's state and the version the agent reports once it's back.
  if (last && last.status !== 'error' && Date.now() - last.created_at < 10 * 60000) {
    const step = last.status === 'pending' ? 0 : last.status === 'sent' ? 1 : s.outdated ? 2 : 3;
    if (step < 3 || Date.now() - (last.done_at || last.created_at) < 3 * 60000) return <AgentProgress step={step} version={s.version} />;
  }
  const needs = (s.outdated && !s.viaApp) || s.secure === false;
  if (!needs || !admin || s.status === 'off') {
    if (s.appWaiting) return <span class="warn-text" title={appNote(s)}>{s.appWaiting} Ready In Home Assistant</span>;
    if (s.outdated && s.viaApp) return s.viaImage ? <span class="muted" title={imageNote(s)}>Pull The Image Once</span> : <span class="muted">Update in Home Assistant</span>;
    return last?.status === 'error' && Date.now() - (last.done_at || 0) < 86400000 ? <span class="neg-text" title={last.result}>Last Update Failed</span> : hush ? null : <span class="faint">Up To Date</span>;
  }
  if (!s.canUpdate) return <a class="btn small" href={`#/hosts/add?system=${h.platform || 'linux'}`} onClick={(e) => e.stopPropagation()}>Reinstall Once</a>;
  return <BusyButton class="btn small" onClick={(e) => { e.stopPropagation(); return sendUpdate(h, onChange); }}><Icon name="download" size={15} />{s.outdated ? `Update To ${latest}` : 'Switch To HTTPS'}</BusyButton>;
}

// Settings → Connections → HTTPS: how agents and browsers connect.
export function HttpsSection() {
  const t = useLoad(() => api('api/enroll'), []);
  const hq = useLoad(() => api('api/hosts'), []);
  const tls = t.data?.tls;
  const plain = (hq.data?.hosts || []).filter((h) => !h.local && h.secure === false).length;
  const setOnly = async (v) => {
    if (v && plain > 0 && !(await confirmAsk(`${plain} agent${plain === 1 ? ' still uses' : 's still use'} plain HTTP and will stop reporting. Turn it on anyway?`, { title: 'Accept Only HTTPS?', yes: 'Turn On' }))) return;
    try { await api('api/settings/prefs', { method: 'PUT', body: { agentsHttpsOnly: v } }); t.reload(); toast(v ? 'Agents must use HTTPS now' : 'Agents may use HTTP again', 'positive'); } catch (e) { toast(e.message, 'negative'); }
  };
  const setWeb = async (v) => {
    try { await api('api/settings/prefs', { method: 'PUT', body: { webHttpsOnly: v } }); t.reload(); toast(v ? 'The web app now moves to HTTPS' : 'The web app may use plain HTTP again', 'positive'); } catch (e) { toast(e.message, 'negative'); }
  };
  if (!tls) return null;
  if (!tls.enabled) return <Section title="HTTPS"><p class="muted" style={{ margin: 0 }}>Off (HTTPS_PORT=0): agents and browsers use plain HTTP.</p></Section>;
  return (
    <Section title="HTTPS" desc={`Port ${tls.port}. Agents check this server’s key on every connection.`}>
      <div class="facts">
        <div><span>Certificate</span><strong style={{ fontSize: 16 }}>{tls.own ? 'Your own' : 'BmhDrives’ own'}</strong><em>{tls.own ? 'From TLS_CERT' : 'Made on first start'}</em></div>
        <div><span>Key Pin</span><strong class="mono pin" style={{ fontSize: 13 }} title={tls.pin}>{tls.pin ? tls.pin.slice(8, 24) + '…' : 'Not used'}</strong><em>{tls.pin ? 'In every install command' : 'Checked normally'}</em></div>
        <div><span>Agents On Plain HTTP</span><strong class={plain ? 'replace_soon' : ''}>{plain}</strong>{plain ? <em>Update moves them</em> : null}</div>
      </div>
      <SwitchRow title="Only Accept Agents Over HTTPS" desc={plain ? 'Turn on once every agent is encrypted.' : null} checked={Boolean(tls.only)} onChange={setOnly} />
      <SwitchRow title="Use HTTPS For The Web App" desc={tls.web_forced_off ? 'Turned off with WEB_HTTPS_ONLY=off.' : 'Browsers on other machines move to HTTPS. Scripts with an API key can still use HTTP.'} checked={Boolean(tls.web_only)} onChange={tls.web_forced_off ? () => {} : setWeb} />
      {!tls.own && (
        <details class="remove-agent">
          <summary>Why browsers warn, and the certificate</summary>
          <p class="muted">No public authority signed BmhDrives’ own certificate. Accept the warning, trust the certificate (fingerprint <span class="mono">{tls.fingerprint}</span>), or use a reverse proxy with a trusted one.</p>
          <a class="btn small" href="api/tls/certificate" download="bmhdrives.crt"><Icon name="download" size={15} />Download Certificate</a>
        </details>
      )}
    </Section>
  );
}

// The agent's facts on a host's Settings tab: version (with its update), connection, how long it has run.
export function AgentPanel({ h, latest, last, onChange, title = 'Agent', more = null }) {
  const { can } = useApp();
  const s = agentState(h, latest);
  const a = h.agent || {};
  const facts = [
    ['Version', s.version ? `v${s.version}` : '—', s.appWaiting ? `App ${s.appWaiting} ready in Home Assistant` : s.outdated ? `v${latest} out` : latest ? 'Latest' : null],
    ['Connection', <Encryption s={s} />, a.url ? a.url.replace(/^https?:\/\//, '') : null],
    ['Last Contact', h.last_seen ? ago(h.last_seen) : 'Never', a.managed ? `Run by ${MANAGED[a.managed] || a.managed}` : null],
    ['Running For', a.started_at ? (Date.now() - a.started_at < 3600000 ? `${Math.max(1, Math.round((Date.now() - a.started_at) / 60000))} min` : age((Date.now() - a.started_at) / 3600000)) : '—', [a.rss && `${bytes(a.rss, 0)} memory`, a.report_ms && `reads in ${(a.report_ms / 1000).toFixed(1)} s`].filter(Boolean).join(', ') || null],
  ];
  return (
    <>
      <div class="section-row"><span style={{ display: 'flex', alignItems: 'center', gap: 10 }}><h2>{title}</h2>{more}</span>{can('admin') && <UpdateCell h={h} s={s} latest={latest} last={last} onChange={onChange} admin />}</div>
      <div class="facts agent-facts">
        {facts.map(([k, v, sub]) => <div key={k}><span>{k}</span><strong>{v}</strong>{sub && <em>{sub}</em>}</div>)}
      </div>
      {last?.status === 'error' && <div class="notice warning" style={{ marginBottom: 'var(--gap)' }}>The last update failed: {last.result}</div>}
    </>
  );
}
const MANAGED = { systemd: 'systemd', launchd: 'launchd', openrc: 'OpenRC', docker: 'Docker', task: 'Task Scheduler', homeassistant: 'Home Assistant' };

// ---- Add Host -----------------------------------------------------------------------------------------
export function AddAgent() {
  const { meta } = useApp();
  const tok = useLoad(() => api('api/enroll'), []);
  const wanted = new URLSearchParams(location.hash.split('?')[1] || '').get('system');
  const [system, setSystem] = useState(() => (SYSTEMS.some((s) => s.id === wanted) ? wanted : 'linux')); // Linux first: most hosts are servers, whatever computer the page is opened on
  // The address agents use: the one typed here last time, or a guess from how this page was opened.
  const [url, setUrlState] = useState(() => localStorage.getItem('bmhdrives.agentUrl') || serverGuess(meta));
  const setUrl = (v) => { setUrlState(v); localStorage.setItem('bmhdrives.agentUrl', v); };
  const [encrypt, setEncrypt] = useState(true);
  const [updates, setUpdates] = useState('allow');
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
    if (!(await confirmAsk('Replace the Enrollment Token? Commands with the old one stop working. Hosts already added keep working.', { title: 'Replace Enrollment Token?', yes: 'Replace', danger: true }))) return;
    try { await api('api/enroll/new', { method: 'POST' }); tok.reload(); toast('Enrollment Token replaced', 'positive'); } catch (e) { toast(e.message, 'negative'); }
  };
  const toggle = async () => {
    try { await api('api/enroll', { method: 'PUT', body: { enabled: !t.enabled } }); tok.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  const conn = agentConn(url, t?.tls, encrypt);
  const localhost = /^https?:\/\/(localhost|127\.|\[::1\])/i.test(conn.url);
  return (
    <>
      <a class="back" href="#/hosts"><Icon name="back" size={16} />Hosts</a>
      <div class="title-row"><div><h1>Add Host</h1><p>Run one command on it, then approve it here.</p></div></div>
      <JoinRequests />

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2>System</h2></div>
        <div class="os-pick" role="group" aria-label="System">
          {SYSTEMS.map((s) => <button key={s.id} type="button" aria-pressed={system === s.id} onClick={() => setSystem(s.id)}><span class="os-logo"><Brand name={s.brand} size={28} /></span>{s.label}<small>{s.sub}</small></button>)}
        </div>
      </div>

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2>Command</h2></div>
        {!t ? null : !t.enabled ? (
          <div class="notice warning">Adding hosts is off. <button class="btn small" onClick={toggle}>Turn On</button></div>
        ) : (
          <>
            <Field label="BmhDrives Address" help="As the host reaches it. Use the IP address if names don’t resolve">{(id) => <Text id={id} value={url} onInput={setUrl} />}</Field>
            {t.tls?.enabled && <SwitchRow title="Encrypt With HTTPS" desc={encrypt ? <>Connects to <code>{conn.url}</code>, accepting only this server’s key.</> : `Plain HTTP: anyone on the network can read its reports. Only if port ${t.tls.port} can’t be reached.`} checked={encrypt} onChange={setEncrypt} />}
            {localhost && <div class="notice warning"><strong>localhost</strong> works only on this computer. For other hosts, use its network address, such as <code>http://192.168.1.10:8097</code>.</div>}
            {!conn.secure && t.tls?.only && <div class="notice warning">This server accepts agents over HTTPS only. Turn on Encrypt With HTTPS.</div>}
            {UPDATABLE_SYSTEMS.has(system) && (
              <div class="field"><span class="label">Remote Updates</span>
                <Seg value={updates} onChange={setUpdates} label="Remote Updates" options={[{ value: 'allow', label: 'Allow' }, { value: 'ask', label: 'Ask On The Host' }, { value: 'off', label: 'Don’t Allow' }]} />
                <p class="help">{updates === 'ask' ? 'The command asks on the host whether BmhDrives may install its updates (yes is the default).' : updates === 'allow' ? `BmhDrives may install this host’s updates${conn.secure ? '' : ' (over HTTPS only)'}.` : 'It reports its updates but never installs them.'}</p>
              </div>
            )}
            <InstallSteps system={system} conn={conn} token={t.token} updates={updates} />
            <details class="remove-agent">
              <summary>Remove an agent</summary>
              <RemoveSteps system={system === 'proxmox' || system === 'vm' ? 'linux' : system} />
            </details>
          </>
        )}
      </div>

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2>New Hosts</h2></div>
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
        <div class="waiting"><span class="dot" />{arrived.length ? 'Waiting for more. The same command works on each one.' : 'Waiting… When it asks to join, approve it at the top.'}</div>
      </div>

      {t && (
        <Section title="Enrollment Token" desc="Used by the install commands above. New hosts still need your approval, and replacing it leaves added hosts as they are.">
          <div class="toolbar">
            <Pill tone={t.enabled ? 'positive' : ''}>{t.enabled ? 'On' : 'Off'}</Pill>
            <span class="muted">Made {dateStr(new Date(t.created_at).toISOString().slice(0, 10))}</span>
            <span class="grow" />
            <button class="btn small" onClick={rotate}><Icon name="refresh" size={15} />Replace</button>
            <button class="btn small" onClick={toggle}>{t.enabled ? 'Turn Off' : 'Turn On'}</button>
          </div>
        </Section>
      )}
    </>
  );
}

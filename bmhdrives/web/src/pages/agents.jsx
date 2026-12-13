// Add Agent: pick the machine's system, copy one command, paste it there. The command carries the
// setup token, so the machine sets itself up and appears here with its drives: nothing else to do.
import { useEffect, useRef, useState } from 'preact/hooks';
import { api } from '../api.js';
import { Icon, hostIcon } from '../icons.jsx';
import { useApp, useLoad, Field, Text, CodeBlock, Pill, toast, confirmAsk, dateStr, Section, PLATFORM } from '../ui.jsx';

export const SYSTEMS = [
  { id: 'linux', label: 'Linux', sub: 'Debian, Ubuntu, Proxmox VE, Fedora, Arch', icon: 'linux' },
  { id: 'macos', label: 'macOS', sub: 'Apple silicon and Intel', icon: 'apple' },
  { id: 'windows', label: 'Windows', sub: '10, 11, Server 2019+', icon: 'windows' },
  { id: 'docker', label: 'Docker', sub: 'Any Linux with Docker', icon: 'docker' },
  { id: 'truenas', label: 'TrueNAS SCALE', sub: 'As a custom app', icon: 'server' },
  { id: 'unraid', label: 'Unraid', sub: 'From the terminal', icon: 'server' },
  { id: 'homeassistant', label: 'Home Assistant', sub: 'The BmhDrives Agent app', icon: 'ha' },
];

export function serverGuess(meta) {
  // Opened through Home Assistant, the page's own address is Home Assistant's: agents need BmhDrives' port.
  if (meta?.addon || /\/api\/hassio_ingress\//.test(location.pathname)) return `http://${location.hostname}:8097`;
  return location.origin + location.pathname.replace(/\/[^/]*$/, '');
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
    code: 'sudo launchctl bootout system/com.bmhsmart.bmhdrives-agent 2>/dev/null; sudo rm -rf /Library/LaunchDaemons/com.bmhsmart.bmhdrives-agent.plist /usr/local/bmhdrives-agent /var/log/bmhdrives-agent.log && echo "BmhDrives agent removed"',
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

export function InstallSteps({ system, url, token }) {
  const IMAGE = 'ghcr.io/richardbmh/bmhdrives-agent:latest';
  const docker = `docker run -d --name bmhdrives-agent --restart unless-stopped --privileged \\\n  -v /dev:/dev:ro -v /run/udev:/run/udev:ro -v /etc/hostname:/etc/host-hostname:ro \\\n  -v /etc/os-release:/etc/host-os-release:ro -v bmhdrives-agent:/state \\\n  -e BMHDRIVES_URL=${url} \\\n  -e BMHDRIVES_ENROLL=${token} \\\n  ${IMAGE}`;
  const compose = `services:\n  bmhdrives-agent:\n    image: ${IMAGE}\n    container_name: bmhdrives-agent\n    restart: unless-stopped\n    privileged: true\n    volumes:\n      - /dev:/dev:ro\n      - /run/udev:/run/udev:ro\n      - /etc/hostname:/etc/host-hostname:ro\n      - /etc/os-release:/etc/host-os-release:ro\n      - bmhdrives-agent:/state\n    environment:\n      BMHDRIVES_URL: ${url}\n      BMHDRIVES_ENROLL: ${token}\nvolumes:\n  bmhdrives-agent:`;
  const step = (n, body) => <li key={n}>{body}</li>;
  if (system === 'linux') return (
    <ol class="steps">
      {step(1, <><p>On the machine, as root (on Proxmox, in the node’s <strong>Shell</strong>), paste:</p><CodeBlock code={`curl -fsSL ${url}/agent/install.sh | BMHDRIVES_URL=${url} BMHDRIVES_ENROLL=${token} sh`} /></>)}
      {step(2, <p class="muted">It installs smartmontools if needed, uses Node.js 22+ or downloads its own copy, and runs as the <code>bmhdrives-agent</code> service. Paste the same line again later to update it. Not root? Put <code>sudo</code> before <code>sh</code>.</p>)}
    </ol>
  );
  if (system === 'macos') return (
    <ol class="steps">
      {step(1, <><p>Open <strong>Terminal</strong> on the Mac and paste (as yourself, not with sudo; it asks for your password once):</p><CodeBlock code={`curl -fsSL ${url}/agent/install-macos.sh | BMHDRIVES_URL=${url} BMHDRIVES_ENROLL=${token} sh`} /></>)}
      {step(2, <p class="muted">It installs smartmontools with <a href="https://brew.sh" target="_blank" rel="noreferrer">Homebrew</a> (install Homebrew first if you don’t have it) and runs the agent at startup. Internal drives report fully; Apple’s own SSDs can’t run self-tests, and USB drives need a SAT-capable enclosure.</p>)}
    </ol>
  );
  if (system === 'windows') return (
    <ol class="steps">
      {step(1, <><p>Open <strong>PowerShell as administrator</strong> (right-click Start → Terminal (Admin)) and paste:</p><CodeBlock code={`$env:BMHDRIVES_URL='${url}'; $env:BMHDRIVES_ENROLL='${token}'; irm ${url}/agent/install.ps1 | iex`} /></>)}
      {step(2, <p class="muted">It installs smartmontools and Node.js with winget if they’re missing, and runs the agent at startup as the task “BmhDrives Agent”.</p>)}
    </ol>
  );
  if (system === 'docker') return (
    <ol class="steps">
      {step(1, <><p>On the machine with the drives, paste:</p><CodeBlock code={docker} /></>)}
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
      {step(2, <p class="muted">It appears under <strong>Docker</strong> and starts with the array. Parked disks stay asleep: BmhDrives reads them when they wake, and at least once a day.</p>)}
    </ol>
  );
  return (
    <ol class="steps">
      {step(1, <p>In Home Assistant, open <strong>Settings → Apps → App Store</strong>, add the repository <code>https://github.com/richardbmh/bmhdrives</code> if you haven’t, and install <strong>BmhDrives Agent</strong>.</p>)}
      {step(2, <><p>In its <strong>Configuration</strong> tab, paste (switch to <strong>Edit in YAML</strong>):</p><CodeBlock code={`server_url: ${url}\nsetup_token: ${token}`} /></>)}
      {step(3, <p class="muted">In the <strong>Info</strong> tab, turn off <strong>Protection Mode</strong>, then start it. Only needed when BmhDrives itself runs somewhere else: the BmhDrives app already reads its own machine’s drives.</p>)}
    </ol>
  );
}

export function Agents() {
  const { meta } = useApp();
  const tok = useLoad(() => api('api/enroll'), []);
  const [system, setSystem] = useState(() => (/Windows/.test(navigator.userAgent) ? 'windows' : /Mac OS X/.test(navigator.userAgent) ? 'macos' : 'linux'));
  // The address agents use: the one typed here last time, or a guess from how this page was opened.
  const [url, setUrlState] = useState(() => localStorage.getItem('bmhdrives.agentUrl') || serverGuess(meta));
  const setUrl = (v) => { setUrlState(v); localStorage.setItem('bmhdrives.agentUrl', v); };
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
    if (!confirmAsk('Make a new setup token? Commands with the old one stop working. Machines already set up keep working.')) return;
    try { await api('api/enroll/new', { method: 'POST' }); tok.reload(); toast('New setup token made', 'positive'); } catch (e) { toast(e.message, 'negative'); }
  };
  const toggle = async () => {
    try { await api('api/enroll', { method: 'PUT', body: { enabled: !t.enabled } }); tok.reload(); } catch (e) { toast(e.message, 'negative'); }
  };
  const cleanUrl = url.trim().replace(/\/+$/, '');
  return (
    <>
      <a class="back" href="#/hosts"><Icon name="back" size={16} />Hosts</a>
      <div class="title-row"><div><h1>Add Agent</h1><p>Copy one line, paste it on the machine with the drives, and it shows up here with all its drives.</p></div></div>

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2><span class="step-num">1</span>What does the machine run?</h2></div>
        <div class="os-pick" role="group" aria-label="System">
          {SYSTEMS.map((s) => <button key={s.id} type="button" aria-pressed={system === s.id} onClick={() => setSystem(s.id)}><Icon name={s.icon} />{s.label}<small>{s.sub}</small></button>)}
        </div>
      </div>

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2><span class="step-num">2</span>Copy and paste this on the machine</h2></div>
        {!t ? null : !t.enabled ? (
          <div class="notice warning">Adding agents with the setup token is turned off. <button class="btn small" onClick={toggle}>Turn On</button></div>
        ) : (
          <>
            <Field label="BmhDrives Address" help="How the machine reaches this server. Use the IP address if names don’t work on your network.">{(id) => <Text id={id} value={url} onInput={setUrl} />}</Field>
            {/^https?:\/\/(localhost|127\.|\[::1\])/i.test(cleanUrl) && (
              <div class="notice warning"><strong>localhost</strong> only works for an agent on this same computer. For any other machine, put this computer’s network address here, such as <code>http://192.168.1.10:8097</code>: the address you’d open BmhDrives at from your phone.</div>
            )}
            <InstallSteps system={system} url={cleanUrl} token={t.token} />
            <details class="remove-agent">
              <summary>Remove the agent from a machine</summary>
              <RemoveSteps system={system} />
            </details>
          </>
        )}
      </div>

      <div class="panel" style={{ marginBottom: 'var(--gap)' }}>
        <div class="panel-head"><h2><span class="step-num">3</span>See it here</h2></div>
        {arrived.length ? (
          <div class="arrivals">
            {arrived.map((h) => (
              <a class="arrival" key={h.id} href={`#/h/${h.id}`}>
                <Icon name={hostIcon(h.platform)} size={20} />
                <span class="grow"><strong>{h.name}</strong> is reporting {h.drive_count} drive{h.drive_count === 1 ? '' : 's'}{h.platform ? ` · ${PLATFORM[h.platform] || h.platform}` : ''}</span>
                <span>Open<Icon name="chevron" size={16} /></span>
              </a>
            ))}
          </div>
        ) : null}
        <div class="waiting"><span class="dot" />{arrived.length ? 'Waiting for more machines… Use the same command on each one.' : 'Waiting for the first machine… It appears here a few seconds after the command finishes.'}</div>
      </div>

      {t && (
        <Section title="Setup Token" desc="The commands above contain it. Anyone with it can add machines to BmhDrives, so treat it like a password.">
          <div class="toolbar">
            <Pill tone={t.enabled ? 'positive' : ''}>{t.enabled ? 'On' : 'Off'}</Pill>
            <span class="muted">Made {dateStr(new Date(t.created_at).toISOString().slice(0, 10))}</span>
            <span class="grow" />
            <button class="btn small" onClick={rotate}><Icon name="refresh" size={15} />New Token</button>
            <button class="btn small" onClick={toggle}>{t.enabled ? 'Turn Off' : 'Turn On'}</button>
          </div>
          <p class="muted" style={{ margin: 0 }}>After setting up your machines, you can make a new token or turn it off: machines already set up keep working with their own keys.</p>
        </Section>
      )}
    </>
  );
}

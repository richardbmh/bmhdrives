<p align="center"><img src="docs/logo.png" alt="BmhDrives by Bmh Smart Systems" width="400"></p>

# BmhDrives

**Drive health for every host you own, by [Bmh Smart Systems LLC](https://smartbmh.com/).**

BmhDrives reads the SMART data of every hard drive, SSD and NVMe drive on your network, and turns it into a clear grade: **Healthy**, **Replace Soon** or **Unhealthy**, with the reasons in plain words. It keeps each drive's history, runs short and long self-tests when you ask or on a schedule, tracks warranties, and notifications you through Home Assistant, email, Discord, Telegram or a webhook. In Home Assistant, every drive is a device with sensors and self-test buttons, and every schedule is a switch.

It builds on the ideas and data of [Scrutiny](https://github.com/AnalogJ/scrutiny) (see [Credits](#credits)) and adds:

- **Replace Soon.** A grade for drives that aren't failing yet but are close: sectors being reallocated now, SSDs near the end of their rated life, drives running hot, and attributes in the range where many drives fail within a year. Fewer false alarms than a raw threshold: a single odd reading on a brand-new drive is a note, not a warning.
- **Self-tests from anywhere.** Start or stop a short or long self-test from BmhDrives or Home Assistant, watch its progress, and see its result in the drive's history. Schedule them (daily, weekly, or every 1 to 12 months on a date or the first chosen weekday) for all drives, chosen hosts, kinds of drive or single drives. Recommended: a short self-test weekly or monthly, and a long self-test every 3 to 4 months, since a long self-test reads the whole drive and adds wear.
- **No agent on the server's own host.** The BmhDrives server reads its own drives directly.
- **Agents that need no open port.** Agents connect out to BmhDrives and pick up commands by long-polling, so nothing listens on the hosts with the drives.
- **Warranty and ownership.** Purchase date, seller, price, warranty end, location (bay, slot) and notes per drive, with a reminder before the warranty ends.
- **Pools, RAID and volumes.** ZFS pools, Linux RAID arrays and how full each volume is, per host.

<p align="center"><img src="docs/screenshot-drives.png" alt="All drives, with the drives that need attention" width="800"></p>

## How it fits together

```
 hosts with drives                             BmhDrives server (Node, SQLite)        Home Assistant
 ┌───────────────────────────┐  HTTPS/HTTP    ┌──────────────────────────────┐ REST ┌───────────────────────┐
 │ agent (Linux, Proxmox,    │ ─────────────► │ grades · history · tests     │◄─────│ BmhDrives integration │
 │ TrueNAS, Unraid, Windows, │  reports, and  │ schedules · notify · web app │      │ devices, sensors,     │
 │ Docker, Home Assistant)   │  long-poll for │ reads its own drives too     │      │ buttons, switches,    │
 └───────────────────────────┘  commands      └──────────────────────────────┘      │ events                │
                                                                                     └───────────────────────┘
```

This repository holds:

| Folder | |
|---|---|
| `bmhdrives/` | The server and web app. A Home Assistant app, or a Docker container on its own. |
| `bmhdrives/agent/` | The agent, its Dockerfile, and the Linux and Windows installers (the server hands these out). |
| `bmhdrives-agent/` | The agent as a Home Assistant app, for a Home Assistant host reporting to a BmhDrives server elsewhere. |
| `custom_components/bmhdrives/` | The Home Assistant integration. |

## Install the server

### Option 1: Home Assistant app (recommended with Home Assistant)

1. In Home Assistant, open **Settings → Apps → App Store**, then **⋮ → Repositories**, and add `https://github.com/richardbmh/bmhdrives`.
2. Install **BmhDrives**. In its **Info** tab, turn off **Protection Mode** (reading drives needs raw access), then start it.
3. Open **Drives** in the sidebar. The first Home Assistant user to open it becomes the administrator.
4. Home Assistant offers the integration under **Settings → Devices & services → Discovered**. Select **Add**: no key to copy.

The integration is installed with HACS (**HACS → ⋮ → Custom repositories**, add this repository as an *Integration*), or by copying `custom_components/bmhdrives` into Home Assistant's `config/custom_components/` and restarting.

### Option 2: Docker, without Home Assistant

```sh
git clone https://github.com/richardbmh/bmhdrives.git
cd bmhdrives
docker compose up -d
docker compose logs bmhdrives | grep "setup code"
```

Open `http://THIS-MACHINE:8097`, enter the 8-digit setup code from the log, and create the administrator account.

The container reads the host's own drives, so it runs with `--privileged` and `/dev` mounted. If it shouldn't, remove those lines from `docker-compose.yml` and set `LOCAL_DRIVES=off`.

To connect Home Assistant to a BmhDrives server running in Docker, create an API key in BmhDrives (**Settings → API Keys**, access *View And Run Self-Tests*), then add the BmhDrives integration in Home Assistant with the server's address and that key.

### Option 3: Node.js directly

Node.js 22.13 or newer and smartmontools 7 or newer:

```sh
cd bmhdrives/web && npm ci && npx vite build
cd ../server && npm ci --omit=dev && sudo npm start
```

## Add hosts (agents)

Open **Agents → Add Agent** (administrators). Pick what the host runs (each system has its logo), copy the one command shown, and paste it on that host. The command carries the server's address, a **Enrollment Token** (`bde_…`) and, with HTTPS on (the default), the **key pin** of BmhDrives' certificate. The agent uses the token once to add itself as a host and gets its own key. A few seconds later the host and its drives appear on the same page.

| Platform | How |
|---|---|
| Linux, Proxmox VE | As root (on Proxmox, in the node's **Shell**): `curl -fsSLk --pinnedpubkey sha256//… https://SERVER:8443/agent/install.sh \| BMHDRIVES_URL=https://SERVER:8443 BMHDRIVES_PIN=sha256//… BMHDRIVES_ENROLL=bde_… sh`. It installs smartmontools if needed, uses Node.js 22+ or downloads a private copy (checked against its published checksum), and runs the `bmhdrives-agent` systemd service. |
| macOS | In Terminal, as yourself: the same line with `install-macos.sh`. It installs smartmontools with Homebrew, downloads Node.js if needed (checksum checked), and runs the agent at startup as a LaunchDaemon. Apple's own SSDs report health but can't run self-tests; USB drives need an enclosure that passes SMART through. |
| Windows | In Windows PowerShell as administrator: the line from the page. It accepts the download only from the server with BmhDrives' certificate, installs smartmontools and Node.js with winget, and runs the agent at startup. |
| Docker, Unraid | `docker run -d --name bmhdrives-agent --restart unless-stopped --privileged -v /dev:/dev:ro -v /run/udev:/run/udev:ro -v /etc/os-release:/etc/host-os-release:ro -v /etc/hostname:/etc/host-hostname:ro -v bmhdrives-agent:/state -e BMHDRIVES_URL=https://SERVER:8443 -e BMHDRIVES_PIN=sha256//… -e BMHDRIVES_ENROLL=bde_… ghcr.io/richardbmh/bmhdrives-agent`. Keep the `/state` volume: it holds the agent's key. |
| TrueNAS SCALE | A custom app with the same image (the page gives the YAML). |
| Home Assistant | Install the **BmhDrives Agent** app and enter the address, pin and Enrollment Token. |

Running a command again on the same host reconnects it (with a new key), so there are no duplicates. After setting up your hosts you can make a new Enrollment Token, or turn it off, on the Add Agent page; hosts already set up keep working. A host's own key (`BMHDRIVES_KEY=bda_…`, from the host's page) still works in place of the Enrollment Token.

The agent only connects out to BmhDrives. It reads drives with `smartctl`, and runs or stops a self-test when asked. Drives behind RAID cards can be added per host (for example `/dev/sda:megaraid,0`), and sleeping drives are left asleep.

### Encryption

BmhDrives serves HTTPS on port **8443** with its own certificate, made on first start and kept in the data folder. The install commands carry the certificate's key pin (`sha256//…`, the form curl uses), and the agent checks it on every connection: its reports, commands and downloads are encrypted, and it talks only to the server holding that key, so nobody on the network can read the traffic or pose as BmhDrives. An agent given the wrong pin refuses the server before sending anything, its Enrollment Token included. Port 8097 stays plain HTTP for the web app; you can open the app over HTTPS on 8443 too (your browser asks you to trust the certificate once).

Once every agent shows **Encrypted**, turn on **Only Accept Agents Over HTTPS** on the Agents page: plain-HTTP reports and agent downloads are then refused. To use your own certificate instead, set `TLS_CERT` and `TLS_KEY`; agents then check it against the system's certificate authorities and no pin is used.

### The Agents page

**Agents** lists every host with its agent: whether it's connected and when it was last seen, whether its connection is encrypted, its version, and its drives. A host's page shows the same agent in more detail: its address, how long it has run and what keeps it running (systemd, launchd, Docker, Task Scheduler), its memory, its Node.js and smartctl versions, and how long its last reading took.

**Update** sends the agent this server's version. The agent downloads each file, checks it against the checksum the server sent, replaces its files only when all of them match, and restarts. An agent on plain HTTP is moved to HTTPS by the same button: it tries the new address and pin first and keeps the old one if that fails. **Update All** does every agent that needs it. Agents from 0.2.0 can't update themselves: run the new install command on them once. The Home Assistant agent app updates through Home Assistant.

## Remove an agent

Each command stops the agent and deletes everything it installed and kept: the service, its files, its key and its log. They're also on the **Add Agent** page and on each host's page, under *Remove the agent*. Afterwards, delete the host on its page in BmhDrives to remove its drives and history there too.

**Linux, Proxmox VE.** On the host, as root:

```sh
systemctl disable --now bmhdrives-agent 2>/dev/null; rm -f /etc/systemd/system/bmhdrives-agent.service; systemctl daemon-reload 2>/dev/null; rc-service bmhdrives-agent stop 2>/dev/null; rc-update del bmhdrives-agent 2>/dev/null; rm -f /etc/init.d/bmhdrives-agent; pkill -f "[/]opt/bmhdrives-agent/agent[.]js"; rm -rf /opt/bmhdrives-agent /var/lib/bmhdrives-agent /etc/bmhdrives-agent.env /var/log/bmhdrives-agent.log; echo "BmhDrives agent removed"
```

smartmontools stays installed. To remove it too, use your package manager (apt remove smartmontools, for example).

**macOS.** In Terminal, as yourself (it asks for your password):

```sh
sudo launchctl bootout system/com.bmhsmart.bmhdrives-agent 2>/dev/null; sudo rm -rf /Library/LaunchDaemons/com.bmhsmart.bmhdrives-agent.plist /usr/local/bmhdrives-agent /var/log/bmhdrives-agent.log && echo "BmhDrives agent removed"
```

smartmontools stays installed. To remove it too: brew uninstall smartmontools

**Windows.** In PowerShell as administrator:

```powershell
Stop-ScheduledTask -TaskName 'BmhDrives Agent' -ErrorAction SilentlyContinue; Unregister-ScheduledTask -TaskName 'BmhDrives Agent' -Confirm:$false -ErrorAction SilentlyContinue; Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object CommandLine -like '*BmhDrives\Agent*' | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; Remove-Item -Recurse -Force "$env:ProgramData\BmhDrives" -ErrorAction SilentlyContinue; 'BmhDrives agent removed'
```

smartmontools and Node.js stay installed. To remove them too: winget uninstall smartmontools.smartmontools; winget uninstall OpenJS.NodeJS.LTS

**Docker, Unraid.** On the host:

```sh
docker rm -f bmhdrives-agent; docker volume rm bmhdrives-agent; docker rmi ghcr.io/richardbmh/bmhdrives-agent:latest
```

With Docker Compose: docker compose down -v in its folder.

**TrueNAS SCALE.** In TrueNAS, open Apps, select bmhdrives-agent and choose Delete. Then, in System → Shell:

```sh
sudo docker volume ls -q | grep bmhdrives-agent | xargs -r sudo docker volume rm
```

**Home Assistant.** In Home Assistant, open Settings → Apps → BmhDrives Agent and choose Uninstall. Turn on “Also permanently delete this app’s data” when it’s offered.

To remove BmhDrives itself: with Docker, `docker compose down` in its folder, then delete the `data` folder; in Home Assistant, uninstall the BmhDrives app (and remove the BmhDrives integration).

## Bays

<p align="center"><img src="docs/screenshot-bays.png" alt="A host's bays, each lit by its drive's health" width="800"></p>

On a host's page, **Edit Bays** draws the host as it looks: pick a preset (desktop NAS with 2 to 8 bays, 1U to 4U racks, a PC) or set the bays, bays per row, upright or flat trays, 3.5″ or 2.5″, numbering, and M.2 slots for NVMe drives. Then click each bay and choose the drive in it (check the serial on the drive's label), or **Fill Empty Bays In Order**.

Each bay's light shows its drive's health: green Healthy, amber Replace Soon, red (blinking) Unhealthy or missing, blue while a self-test runs. The dashboard shows every host with bays, and a drive's page names its bay. Notifications about a drive end with its location (*Location: Bay 2 of NAS.*), and the Home Assistant Health sensor has a `bay` attribute, so a notification can say which tray to pull.

## Grades

**Unhealthy**: back up the data and replace the drive.
- The drive's own SMART health check failed
- A critical attribute is below the maker's failure limit now
- The last self-test failed
- NVMe: media errors, a critical warning, spare space below its limit, or Life Used at 100%
- A critical attribute is at a value where 10% or more of drives fail within a year

**Replace Soon**: plan a replacement.
- Reallocated or pending sectors above 0 on a critical attribute, or more reallocated sectors in the last 30 days
- An attribute was below its failure limit in the past
- SSD Life Used at 90% or more (adjustable)
- Spare space within 10 points of its limit
- New SATA cable errors in the last 30 days
- A non-critical attribute at a value where 20% or more of drives fail within a year
- Hotter than the heat limit: 55 °C for hard drives, 70 °C for SSDs (adjustable)
- Older than the age limit (off by default)

**Healthy**: none of the above.

Any attribute can be ignored on one drive, for models that report it oddly.

## Home Assistant

Each drive is a device under its host, with:

- **Health** (`Healthy`, `Replace Soon`, `Unhealthy`; the reasons and the bay are attributes), **Needs attention** (on when the drive is Replace Soon, Unhealthy or missing), **Temperature**, **Power-on time** (hours), **Life used** and **Data written** (SSDs), **Last self-test** and when it finished, **Self-test progress**
- **Run short self-test**, **Run long self-test** and **Stop self-test** buttons

Each host has **Agent connection** (Connected or Disconnected) and **Drives on host**; the BmhDrives device has **Total drives** and **Drives needing attention**. **Health** gives the grade; **Needs attention** is the same thing as on/off, for simple automations. Entity IDs didn't change with these names, so existing automations keep working. Each self-test schedule is a switch. New notifications are fired as events (`bmhdrives_grade_worse`, `bmhdrives_grade_better`, `bmhdrives_test_failed`, `bmhdrives_test_passed`, `bmhdrives_host_offline`, `bmhdrives_host_back`, `bmhdrives_drive_missing`, `bmhdrives_drive_new`, `bmhdrives_warranty`; `bmhdrives_host_new` too when turned on) for automations.

## Backup and restore

**Settings → Backup And Restore** (administrators):

- **Download Backup** makes one `.bmhbak` file with every setting, host, drive and its history, user, channel and the server's own HTTPS key. Give it a password (at least 8 characters) to encrypt it with AES-256-GCM. Without one, anyone with the file can read saved passwords and tokens. A lost password can't be recovered.
- **Daily backups** are saved in the data folder (`backups/`), 7 kept by default (**Keep Daily Backups**, 0 turns them off). They sit on the same disk as BmhDrives, so download one now and then. A failed daily backup sends a notification.
- **Restore** checks the file first (format, password, database integrity, version), saves the current data as a **Before Restore** backup, then swaps the backup in without a restart. An older backup is brought up to date. Restoring the HTTPS key from the backup keeps agents set up before it connected.
- As a Home Assistant app, Home Assistant's own backups include BmhDrives too.

## Security

- The first account needs the setup code printed in the server log, unless it's created from the server itself; or set `ADMIN_PASSWORD` to create `admin` at the first start (it must then be changed at first sign-in).
- Roles: **Viewer** views drives, hosts, self-tests and notifications. **Operator** also runs self-tests and edits drive details and schedules. **Administrator** also manages hosts, agents, notifications, settings and users.
- The Enrollment Token (`bde_…`) can only add a host or reconnect one; it is checked in constant time, failed tries are throttled, and it can be replaced or turned off. Agent keys (`bda_…`) work only for their own host's agent endpoints. API keys (`bdk_…`) are read-only or *View And Run Self-Tests*. Keys are stored as hashes and can be revoked.
- Device names reach `smartctl` as separate arguments with no shell, and only after a strict check.
- Agents talk to the server over HTTPS with a pinned key (see *Encryption*); the server can refuse plain-HTTP agents. Agent updates are checked file by file against SHA-256 checksums before anything is replaced.
- Behind a reverse proxy, set `TRUST_PROXY=1` so sign-in throttling sees the real client address (and `X-Forwarded-Proto` counts as HTTPS).

## Settings

| Environment variable | Default | |
|---|---|---|
| `HTTP_PORT` | `8097` | |
| `HTTPS_PORT` | `8443` | HTTPS with BmhDrives' own certificate. `0` turns it off. |
| `TLS_CERT`, `TLS_KEY` | | Your own certificate and key (PEM) instead. |
| `TLS_NAMES` | | Extra names for BmhDrives' own certificate, such as `nas.home.lan`. |
| `DATA_DIR` | `./data` (`/data` in Docker) | The SQLite database. |
| `LOCAL_DRIVES` | `on` | `off` if this server shouldn't read its own drives. |
| `EXTRA_DEVICES` | | Drives the scan can't find, separated by `;`: `/dev/sda:megaraid,0; /dev/sda:megaraid,1` |
| `ADMIN_PASSWORD` | | Creates the `admin` user at the first start. |
| `SMARTCTL` | `smartctl` | Path to smartctl. |
| `TRUST_PROXY` | off | Read the client address from `X-Forwarded-For`. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |

Health rules, how often hosts read their drives, and how long history is kept are under **Settings** in the app. With **Leave Sleeping Drives Asleep** on (the default), a spun-down drive is skipped and read the next time it's awake; **Look For New Drives Every** (6 hours) limits how often the drive list is refreshed, since listing can wake drives, and **Wake A Sleeping Drive Every** (24 hours) makes sure an always-sleeping drive is still checked. **Read Hard Drives Only While Spinning** never wakes a drive to read it. **Run Self-Tests Only While Spinning** (on by default) makes a scheduled self-test on a sleeping hard drive wait until the drive spins up on its own, for up to 7 days; a self-test you start by hand runs right away. Each host can change the reading settings on its own page. **About And Drive Care** checks your settings against these recommendations.

## Development

```sh
cd bmhdrives/server && npm ci && npm test   # grading engine and end-to-end server tests
node tools/sync-collector.mjs               # after changing server/src/collector.js
```

`tools/fake-smartctl.mjs` stands in for smartctl with real drive data (`SMARTCTL=tools/fake-smartctl.mjs`), including self-tests that pass or fail, so everything can be tried without real drives.

## Credits

BmhDrives builds on [Scrutiny](https://github.com/AnalogJ/scrutiny) by Jason Kulatunga (MIT license): its SMART attribute descriptions, its failure-rate thresholds from [Backblaze's drive statistics](https://www.backblaze.com/cloud-storage/resources/hard-drive-test-data), and its smartctl test data. See [NOTICE](NOTICE).

## License

MIT. See [LICENSE](LICENSE).

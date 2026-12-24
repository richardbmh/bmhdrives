<p align="center"><img src="docs/logo.png" alt="BmhDrives" width="400"></p>

# BmhDrives

**Drive health for every host you own. Free and open source.**

BmhDrives reads the SMART data of every hard drive, SSD and NVMe drive on your network and grades each one **Healthy**, **Replace Soon** or **Unhealthy**, with the reasons in plain words. It keeps each drive's history, runs short and long self-tests when you ask or on a schedule, shows each drive in the bay it sits in, and tracks warranties. Notifications go out through email, Discord, Telegram, a webhook or Home Assistant.

BmhDrives runs on its own and doesn't need Home Assistant. If you do use Home Assistant, it fits in too: every drive becomes a device with sensors and self-test buttons, and every schedule becomes a switch.

The server runs in Docker (recommended), with Node.js, or as a Home Assistant app. Small agents report to it from:

- Linux, Proxmox VE, TrueNAS and Unraid
- Windows and macOS
- Docker and Home Assistant

<p align="center"><img src="docs/screenshot-drives.png" alt="The Drives page: 14 drives on 5 hosts, two of them needing attention, with the NAS bays and recent activity below" width="900"></p>

<p align="center"><sub>Every screenshot comes from the demo in <code>tools/demo.mjs</code>. Its hosts, drives, people and serial numbers are made up.</sub></p>

## Contents

- [What BmhDrives does](#what-bmhdrives-does)
- [Get started](#get-started)
  1. [Install the server](#1-install-the-server): with [Docker](#option-1-docker-recommended), [Node.js](#option-2-nodejs-directly) or [from Home Assistant](#option-3-install-from-home-assistant)
  2. [Sign in for the first time](#2-sign-in-for-the-first-time)
  3. [Add your hosts](#3-add-your-hosts)
  4. [Schedule self-tests](#4-schedule-self-tests)
  5. [Get notified](#5-get-notified)
  6. [Add users](#6-add-users)
  7. [Back up](#7-back-up)
- [Using BmhDrives](#using-bmhdrives): every page, what it shows and what you can do there
- [Grades](#grades) and [Trends](#trends): how BmhDrives judges a drive
- [Self-tests and schedules](#self-tests-and-schedules)
- [Drive care and recommended settings](#drive-care-and-recommended-settings)
- [Bays](#bays), the [Replacement plan](#replacement-plan) and [Warranty and drive details](#warranty-and-drive-details)
- [Host updates and vulnerabilities](#host-updates-and-vulnerabilities): OS updates, CVEs, the security score and checks, Update All and Automatic Updates, and VMs, containers and VPSes
- [Notification channels](#notification-channels)
- [Home Assistant](#home-assistant)
- [Backup and restore](#backup-and-restore)
- [Encryption](#encryption), [Keep agents up to date](#keep-agents-up-to-date), [Ports and connections](#ports-and-connections) and [Security](#security)
- [Settings reference](#settings-reference)
- [Troubleshooting](#troubleshooting)
- [Remove an agent](#remove-an-agent)
- [Support, credits and license](#support)

## What BmhDrives does

BmhDrives builds on the ideas and data of [Scrutiny](https://github.com/AnalogJ/scrutiny) (see [Credits](#credits)). Here's what it gives you:

- **Trends that look ahead.** From each drive's own history, BmhDrives works out how fast an SSD is using up its rated life, whether damaged sectors keep growing, and whether a drive runs warmer than it did. At that pace, it says when the drive will cross into Replace Soon or Unhealthy: *Unhealthy in about 5 weeks at this pace*. A new warning trend sends a notification.
- **A Replace Soon grade.** It flags drives that aren't failing yet but are getting close:
  - sectors being reallocated right now
  - SSDs near the end of their rated life
  - drives running hot
  - attributes in the range where many drives fail within a year

  It raises fewer false alarms than a raw threshold. One odd reading on a brand-new drive is a note, not a warning.
- **Reasons, not numbers.** Every grade lists why, for example *Reallocated Sectors Count: 8 more replaced sectors in 30 days (8 total)*, and what to do next.
- **Self-tests from anywhere.** Start or stop a short or long self-test from BmhDrives or Home Assistant. Watch its progress and see its result in the drive's history. Schedule self-tests daily, weekly, or every 1 to 12 months, for all drives, chosen hosts, kinds of drive or single drives.
- **Easy on your drives.**
  - By default, a hard drive is read only while it's already spinning. BmhDrives never wakes one up just to read it.
  - A scheduled self-test can wait until a hard drive spins up on its own.
  - **Settings → About** checks your settings against the recommendations.
- **Bays.** Draw each host as it looks: a desktop NAS, a rack server or a PC. Each bay lights up with its drive's health, and notifications say which tray to pull.
- **Warranty and ownership.** Each drive keeps its purchase date, seller, price, warranty, location and notes. You get a reminder before the warranty ends.
- **Pools, RAID and volumes.** Each host shows its ZFS pools, its Linux RAID arrays and how full each volume is. A pool or array that turns degraded shows at the top of the Drives page with the drive at fault, and sends a **Pool Degraded** notification.
- **No agent on the server's own host.** The BmhDrives server reads its own drives directly.
- **Agents that need no open port.** Agents connect out to BmhDrives and long-poll for commands, so nothing listens on the hosts with the drives.
- **Encrypted agents with one-click updates.** Agent connections are encrypted and pinned to the server's key by default. Updates are one click and are checked against checksums.
- **Backup and restore.** Download one file, encrypted if you like, and keep daily backups. Restoring needs no restart.
- **Host updates and vulnerabilities, in one place.** Every host's OS and package updates, which are security updates, which known vulnerabilities (CVEs) affect what it runs, and whether it needs a restart. Update one host, Update All in turn, or set Automatic Updates, on hosts you allow. VMs, Proxmox containers and VPSes join too, for their updates alone.
- **Eleven themes.** Petrol by default, seven more dark ones and three light ones, picked under **Settings → Appearance** or set to follow your device. Every page looks the same in each, and all text is checked to be easy to read.
- **Two-factor sign-in.** Anyone can add a code from an authenticator app to their password, with one-time recovery codes. Steps a stolen session shouldn't take alone, like the first install on a host, making an API key or downloading a backup, ask for the password again.
- **A security score for every host.** Updates, vulnerabilities and two dozen read-only checks of how each machine is set up (SSH, accounts, firewall, encryption, Defender, Gatekeeper and more) add up to a score and a grade, with the patches that would raise it most, a 30-day trend, and how to fix each failed check. Before anything installs, the new versions are checked for known vulnerabilities.

## Get started

Setting up takes seven steps. Only the first three are needed to see your drives:

1. [Install the server](#1-install-the-server) on one machine, with Docker (recommended), Node.js or a Home Assistant app.
2. [Sign in for the first time](#2-sign-in-for-the-first-time) and create the administrator.
3. [Add your hosts](#3-add-your-hosts): copy one command onto each machine with drives, then approve it.
4. [Schedule self-tests](#4-schedule-self-tests) with one button.
5. [Get notified](#5-get-notified) when a drive needs you.
6. [Add users](#6-add-users) for the people who should see or run BmhDrives.
7. [Back up](#7-back-up) BmhDrives itself.

### 1. Install the server

The server keeps the database, grades the drives, runs schedules, sends notifications and serves the web app. It also reads the drives of the machine it runs on, so that machine needs no agent. Pick one way to run it.

#### Option 1: Docker (recommended)

Docker is the simplest way to run BmhDrives, on any Linux machine, NAS or server that runs Docker. You need Docker with Docker Compose.

```sh
git clone https://github.com/richardbmh/bmhdrives.git
cd bmhdrives
docker compose up -d
docker compose logs bmhdrives | grep "setup code"
```

Then open `http://THIS-MACHINE:8097` and [sign in for the first time](#2-sign-in-for-the-first-time).

The container reads the host's own drives, so it runs with `--privileged` and with `/dev` mounted. If it shouldn't read them, remove those lines from `docker-compose.yml` and set `LOCAL_DRIVES=off`. The database, the HTTPS key and the daily backups are in the `data` folder next to `docker-compose.yml`.

If you use Home Assistant and want your drives in it too (optional):

1. In BmhDrives, create an API key under **Settings → Connections → API Keys**, with access *View And Run Self-Tests*.
2. Install the integration in Home Assistant (see [Home Assistant](#home-assistant)), then add it with the server's address and that key.

To update, run `git pull && docker compose up -d --build`.

#### Option 2: Node.js directly

This needs Node.js 22.13 or newer and smartmontools 7 or newer:

```sh
cd bmhdrives/web && npm ci && npx vite build
cd ../server && npm ci --omit=dev && sudo npm start
```

`sudo` is needed only to read this machine's own drives. With `LOCAL_DRIVES=off`, any user can run it.

#### Option 3: Install from Home Assistant

Use this if you run Home Assistant OS or Supervised and want BmhDrives inside it. BmhDrives doesn't need Home Assistant, and Docker works with Home Assistant too.

**1. Open Settings, then Apps.**

<p align="center"><img src="docs/ha-install-1-apps.png" alt="Home Assistant's Settings, with Apps selected" width="600"></p>

**2. Select Install app, at the bottom right.** The app store opens.

<p align="center"><img src="docs/ha-install-2-install-app.png" alt="The Install app button" width="300"></p>

**3. Open the ⋮ menu at the top right, and select Repositories.**

<p align="center"><img src="docs/ha-install-3-repositories.png" alt="The menu with Check for updates, Repositories and Registry credentials" width="300"></p>

**4. Add this repository:** paste `https://github.com/richardbmh/bmhdrives`, select **Add**, and close the window once it shows in the list.

<p align="center"><img src="docs/ha-install-4-added.png" alt="The BmhDrives repository in the list of repositories" width="300"></p>

**5. Search the app store for BmhDrives**, and select the **BmhDrives** app.

<p align="center"><img src="docs/ha-install-5-search.png" alt="Two apps found: BmhDrives and BmhDrives Agent" width="600"></p>

- **BmhDrives** is the server. Pick it if BmhDrives should run inside Home Assistant.
- **BmhDrives Agent** is only for when the server already runs somewhere else, such as in Docker. It sends this Home Assistant machine's drives to that server. See [Add your hosts](#3-add-your-hosts).

**6. Select Install.** Then, in the app's **Info** tab:

1. Turn off **Protection Mode**. Reading drives needs raw access to them.
2. Make sure **Show in sidebar** is on, then select **Start**.

**7. Open Drives in the sidebar.** Home Assistant signs you in, and the first Home Assistant administrator to open it becomes BmhDrives' administrator (see [Sign in for the first time](#2-sign-in-for-the-first-time)).

**8. To see your drives as Home Assistant devices (optional)**, install the integration (see [Home Assistant](#home-assistant)). Home Assistant then offers it under **Settings → Devices & services → Discovered**. Select **Add**. There's no key to copy.

To update, open the app in **Settings → Apps** and select **Update** when one is offered. Home Assistant's own backups include the BmhDrives app and its data.

### 2. Sign in for the first time

**With Docker or Node.js**, open `http://THIS-MACHINE:8097` in a browser:

1. The browser moves to `https://THIS-MACHINE:8443`, and warns that the certificate isn't trusted. That's BmhDrives' own certificate; see [Encryption](#encryption) for why and how to avoid the warning.
2. The **Set Up BmhDrives** page asks you to create the administrator account:
   - **Setup Code**: 8 digits printed in the server's log. With Docker, `docker compose logs bmhdrives | grep "setup code"` shows it. Anyone who could reach the page first would otherwise own the server, so the code is needed even on the server itself.
   - **Username**, **Your Name**, **Password** (at least 8 characters) and **Confirm Password**.
3. You're signed in, on the **Drives** page, in the Petrol theme. The server's own drives appear after its first reading. Pick another theme under **Settings → Appearance**, and turn on two-factor sign-in under **Account** (see [Two-factor sign-in](#two-factor-sign-in)).

Or set `ADMIN_PASSWORD` before the first start. That creates the user `admin` (or `ADMIN_USERNAME`) with that password, and asks you to choose a new one at the first sign-in.

**In the Home Assistant app**, open **Drives** in Home Assistant's sidebar. Home Assistant signs you in, so there's no password to make:

- The first Home Assistant **administrator** to open it becomes BmhDrives' administrator.
- Everyone else who opens it joins as a **viewer**. An administrator can give them another role under **Settings → Users** (see [Add users](#6-add-users)).
- To make the first administrator another way, set `admin_password` in the app's **Configuration** tab before the first start.

### 3. Add your hosts

A *host* is any machine whose drives BmhDrives watches. The server's own machine is already one. For every other machine, you install a small agent with one command, and approve it.

Administrators add hosts with **Hosts → Add Host**:

1. Pick what the host runs.
2. Copy the one command shown.
3. Paste it on that host.

The command carries three things:

- the server's address
- an **Enrollment Token** (`bde_…`)
- the **key pin** of BmhDrives' certificate, when HTTPS is on (the default)

The token only lets a machine **ask** to join. Nothing joins until an administrator says yes:

1. The agent starts and asks to join. At the top of the **Drives**, **Hosts** and **Add Host** pages, administrators see a card such as **pve-01 wants to join BmhDrives with 4 drives**, with what it runs, the address it asked from, and when.
2. Select **Approve**, and it joins within seconds: it gets its own **Agent Key** (`bda_…`), and the host and its drives appear. Select **Decline**, and it gets no key and can't join.
3. Declined machines are listed under **Declined** on the Hosts page. **Allow Again** lets one ask again.

While it waits, the agent asks again every few seconds and reads nothing. A request that nobody answers is dropped once its agent has stopped asking for a week. The notification **A machine asks to join BmhDrives** (on by default) tells you when one is waiting.

A host that BmhDrives already knows, such as one where you run the command again or recreate its container without its state, asks too. The request names the host it matches, and **Approve** gives that host a new key instead of adding a second one. The setup token and a machine's id alone never get a key.

| Platform | How |
|---|---|
| **Linux, Proxmox VE** | Run this as root. On Proxmox, use the node's **Shell**:<br>`curl -fsSLk --pinnedpubkey sha256//… https://SERVER:8443/agent/install.sh \| BMHDRIVES_URL=https://SERVER:8443 BMHDRIVES_PIN=sha256//… BMHDRIVES_ENROLL=bde_… sh`<br>The script installs smartmontools if needed. It uses Node.js 22 or newer if installed, or downloads a private copy and checks it against its published checksum. The agent runs as the `bmhdrives-agent` service (systemd, or OpenRC on Alpine). In a Proxmox cluster, run it once on each node. |
| **macOS** | Run the same line with `install-macos.sh` in Terminal, as yourself. The script installs smartmontools with Homebrew if needed and keeps its own root-owned copies of `smartctl` and Node.js (checked against its published checksum) in `/usr/local/bmhdrives-agent`, so the service, which runs as root, never runs a program your user account can change. Run it again to pick up a newer smartmontools. The agent runs at startup as a LaunchDaemon. Apple's own SSDs report health but can't run self-tests. USB drives need an enclosure that passes SMART through. |
| **Windows** | Run the line from the page in Windows PowerShell as administrator. It downloads the agent only from a server that has BmhDrives' certificate. It installs smartmontools and Node.js with winget if needed, and runs the agent at startup with Task Scheduler, as `node.exe` by its full path, from Program Files only. Before writing anything, it makes `%ProgramData%\BmhDrives` belong to administrators alone, and removes a folder that another account made there first. The agent's settings are in `%ProgramData%\BmhDrives\Agent\settings.json`, which only administrators can read. The installer waits until the PC has asked to join, and tells you to approve it. Needs Windows 10 or 11, or Windows Server 2019 or newer. |
| **Docker, Unraid** | `docker run -d --name bmhdrives-agent --restart unless-stopped --privileged -v /dev:/dev:ro -v /run/udev:/run/udev:ro -v /etc/os-release:/etc/host-os-release:ro -v /etc/hostname:/etc/host-hostname:ro -v bmhdrives-agent:/state -e BMHDRIVES_URL=https://SERVER:8443 -e BMHDRIVES_PIN=sha256//… -e BMHDRIVES_ENROLL=bde_… ghcr.io/richardbmh/bmhdrives-agent`<br>Keep the `/state` volume. It holds the agent's key. |
| **TrueNAS** | A custom app with the same image. The page gives the YAML to paste under **Apps → Discover Apps → ⋮ → Install via YAML**. Its `/var/run/middleware` line lets the agent read TrueNAS's own update status (see [TrueNAS updates](#truenas-updates)). |
| **Home Assistant** | Install the **BmhDrives Agent** app from this repository. Enter the address, pin and Enrollment Token. |

Good to know:

- **No duplicates.** Running a command again on the same host asks to join again, and approving it gives that host a new key.
- **You can replace or turn off the Enrollment Token** on the Add Host page once your hosts are set up. Hosts already set up keep working.
- **Hosts from before 0.5.0 stay connected.** Approval applies only to machines that join from now on. Agents older than 0.5.0 can't ask for approval, so a new machine needs the current install command.
- **The Home Assistant agent updates in Home Assistant.** When Home Assistant has a newer BmhDrives Agent app ready, its row on Hosts says so (agent 1.0.8 and later). Install it in **Settings → Apps**, or turn on the app's **Auto update** there.
- **A host's own key also works.** Use `BMHDRIVES_KEY=bda_…`, from the host's page, in place of the Enrollment Token.
- **The agent only connects out.** It reads drives with `smartctl`, and starts or stops a self-test when asked. It never writes to a drive.
- **Drives behind a RAID card** can be added on the host's page under **Extra Drives**, for example `/dev/sda:megaraid,0`.
- **Drives you don't want** can be left out under **Skip These Drives** on the host's page.

### 4. Schedule self-tests

A self-test asks the drive to check itself. Open **Schedules**. While it's empty, it offers **Add Recommended Schedules**, which adds:

- **Weekly Short Self-Test**: every Sunday at 03:00, on all drives
- **Quarterly Long Self-Test**: every 3 months on the first Saturday at 01:00, on all drives

Both wait for a sleeping hard drive to spin up on its own instead of waking it. To make your own, select **Add Schedule**. See [Self-tests and schedules](#self-tests-and-schedules) for every option.

### 5. Get notified

Open **Settings → Notifications** and select **Add Channel**:

1. Under **Send To**, pick Home Assistant, Email, Discord, Telegram or Webhook, and fill in what it needs (see [Notification channels](#notification-channels)).
2. Under **Send When**, tick what this channel should send. The important ones are ticked for you.
3. Select **Save And Send Test**. A test message should arrive within seconds. If it doesn't, the channel shows why.

In Home Assistant, every notification is also an event you can automate on, even without a channel (see [Home Assistant](#home-assistant)).

### 6. Add users

Administrators add people under **Settings → Users**. Each person gets one of three roles:

| Role | Can |
|---|---|
| **Viewer** | View drives, hosts, self-tests, schedules and notifications. |
| **Operator** | Everything a viewer can, plus run and stop self-tests, read drives now, and edit drive details and schedules. |
| **Administrator** | Everything, including hosts, agents, bays, notification channels, settings, API keys, backups and users. |

<p align="center"><img src="docs/screenshot-users.png" alt="Users: an administrator, an operator with two-factor sign-in on and a viewer, their last sign-ins, and what each role can do" width="900"></p>

To add someone:

1. Select **Add User**.
2. Fill in **Username**, **Name** and, if you like, **Email (Optional)**.
3. Choose a **Role**. The form says what that role can do.
4. Set a **Temporary Password** of at least 8 characters, and tell the person.
5. Select **Add User**.

The person signs in at BmhDrives' address with that username and password, and is asked to choose their own password right away. Nothing else opens until they do.

To change someone later, select them in the list:

- change their name, email or role
- set a **New Password** for them, if they forgot theirs
- turn on **Block Sign-In** to stop them signing in without deleting them
- turn off **Two-Factor Sign-In** for someone who lost their phone and their recovery codes (it asks for your password; they sign in with their password and can turn it on again)
- **Delete User**: their activity history is kept

In the Home Assistant app, people who open BmhDrives from the sidebar get an account by themselves, as viewers, and they appear in this list. Change their role here. Every user can change their own name, photo, password and two-factor sign-in under **Account**, and their theme under **Settings → Appearance**.

### 7. Back up

Open **Settings → Backups** and select **Download Backup**. Give it a password, so the file is encrypted and holds everything, including the server's HTTPS key. Keep the file somewhere other than this server. BmhDrives also saves a backup each night at 1 AM on the server itself. See [Backup and restore](#backup-and-restore).

### Then, when you have a minute

- **Draw your bays.** On each host's page, **Edit Bays** draws the machine as it looks, and notifications then say which tray to pull. See [Bays](#bays).
- **Fill in warranties** on each drive's **Details & Warranty** tab, to get a reminder before one ends.
- **Check your settings.** **Settings → About** compares your settings with the recommended ones.

## Using BmhDrives

The sidebar on the left has **Drives**, **Updates** (operators and administrators), **Hosts**, **Schedules** and **Activity** (administrators), each with a count when something needs you. Below them, **Settings** holds **Appearance**, **General**, **Connections** and **Backups**, then **Notifications**, **Users** and **About**, as tabs on one page. At the bottom, your name opens **Account** and **Sign Out**. Every page updates by itself as reports come in, so there's nothing to refresh.

### The Drives page

The home page, **Drives**, tells you first whether any drive needs you:

- **The summary row** counts **Drives** (with any missing or running a self-test), **Healthy**, **Replace Soon** and **Unhealthy**. Select **Drives**, **Replace Soon** or **Unhealthy** to show those drives in the list below.
- **Needs Attention** lists every drive that isn't Healthy, with its first reason, plus Healthy drives that are **Trending Worse**. When a trend projects the next grade, the row says when: *Unhealthy in about 5 weeks at this pace*.
- **Virtual Disks**: a virtual machine's own disks (QEMU, VirtualBox, VMware, Hyper-V) are listed apart. They have no SMART data of their own and are often a drive another host already reports, so they don't count toward the drives' health.
- **All Drives** lists every drive with its host, health, temperature, power-on time, size and last self-test.
  - **Search Drives** finds a drive by name, model, serial number, device, host or location. Press `/` to jump to the search box, and `Esc` to clear it.
  - **Show** narrows the list to **Needs Attention**, **HDD**, **SSD** or **NVMe**.
  - Select a column's heading to sort by it, and again to reverse it. The sort is remembered in this browser.
  - A row flashes when its drive's health changes. Select a row, or press `Enter` on it, to open the drive.
- **Bays** draws every host whose bays you've set up, each bay lit by its drive's health.
- **Recent Activity** shows the latest notifications. **See All** opens the Notifications page.

**Read All Now** (operators and administrators) asks every host for a fresh reading. Administrators also see a card at the top of the page when a new machine asks to join.

### A drive

<p align="center"><img src="docs/screenshot-drive.png" alt="An Unhealthy drive: why, its temperature history, and its wear and errors over time" width="900"></p>

A drive's page has six tabs:

- **Overview** shows the grade with every reason, the temperature (and the highest seen), power-on time, power cycles and the drive's own SMART health check. It also has two charts:
  - **Temperature** over a day, week, month or year.
  - **Wear And Errors**: reallocated, pending and uncorrectable sectors, and cable errors. These readings most often come before a failure. Flat lines are good.

  Between the grade and the figures, **Trends** says where the drive is heading (see [Trends](#trends)).
- **Attributes** lists every SMART attribute with its value, normalized value, worst value and threshold. Each attribute also shows a status (**OK**, **Watch** or **Failing**) and the failure rate that Backblaze's drive statistics show for that value. Select an attribute for its history and its meaning. Any attribute can be ignored on one drive, for models that report it oddly.
- **Self-Tests** has the drive's own self-test log and every self-test BmhDrives ran: when it ran, who or which schedule started it, and the result.
- **Details & Warranty** has the name, location, purchase date, seller, price, warranty and notes.
- **Notifications** lists everything that happened to this drive.
- **Raw Output** has the full `smartctl` JSON, so you can see exactly what the drive reported.

**Run Short Self-Test**, **Run Long Self-Test** and **Read Now** are on every drive's page, for operators and administrators.

<p align="center"><img src="docs/screenshot-attributes.png" alt="SMART attributes with status, normalized values, thresholds and failure rates" width="900"></p>

### Hosts and a host's page

<p align="center"><img src="docs/screenshot-hosts.png" alt="Hosts: eight hosts, whether each is connected, their drives' health, whether the connection is encrypted, and the agent version, with one agent to update" width="900"></p>

**Hosts** lists every machine, VM and container BmhDrives watches: whether it's connected, how many drives it has and how healthy they are, its type, whether its agent's connection is **Encrypted**, and the agent's version. Filter by type and sort by any column. Administrators see **Update** beside an agent that's out of date or on plain HTTP, **Update Agents** to update all of them, and **Add Host**. Select a host to open its page.

<p align="center"><img src="docs/screenshot-host.png" alt="A TrueNAS host's Drives tab: its drives with warranty status, its ZFS pools, and its six bays and two M.2 slots lit by drive health" width="900"></p>

A host's page shows whether it's connected, what it runs, its processor and memory and how long it has been up, then three tabs:

- **Drives**: every drive on the host with its warranty, then **Pools And Arrays** (ZFS pools and Linux RAID with their health, drives and last scrub or rebuild), **Volumes** (how full each is) and **Bays** (its chassis, drawn as it looks). **Read Now** asks for a fresh reading, and **Edit Bays** draws its bays (see [Bays](#bays)). A VM, container or VPS with drives turned off has no Drives tab.
- **Updates** (operators and administrators): its security score, updates, vulnerabilities, update history and **Remote Updates**. See [Host updates and vulnerabilities](#host-updates-and-vulnerabilities).
- **Settings** (administrators): the **Agent** (its version with **Update**, its connection, last contact, how long it has run and its memory), the **Host** reading options for this host only (name, how often to read it, sleeping drives, pools, and under **Extra And Skipped Drives**, drives behind a RAID card and drives to skip; empty fields use the defaults from Settings), and **Manage**: **Turn Off** to stop reading it for a while, **Replace Agent Key**, **Delete Host** to remove it with its drives and history (type the host's name to confirm), and the command to remove the agent from the machine.

When an agent is out of date, the host's page says so at the top, with **Update**.

<p align="center"><img src="docs/screenshot-host-settings.png" alt="A host's Settings tab: its agent, out of date and on plain HTTP, with Update; its reading options; and Turn Off, Replace Agent Key and Delete Host" width="900"></p>

#### Add Host

<p align="center"><img src="docs/screenshot-add-host.png" alt="Add Host: pick the system, then copy one command" width="900"></p>

Pick what the host runs, then copy the one command shown and paste it on that host. **Remote Updates** decides whether BmhDrives may install the host's updates: **Allow** (the default), **Ask On The Host** (the command asks whoever runs it, and yes is the default) or **Don't Allow**. The host then asks to join, and you approve it at the top of the page. See [Add your hosts](#3-add-your-hosts).

### Updates

<p align="center"><img src="docs/screenshot-updates.png" alt="The Updates page: eight hosts, four vulnerable, one up to date, with their updates and vulnerabilities" width="900"></p>

**Updates** (operators and administrators) opens with one sentence on what's most urgent and where to start, then the **Security Score** of all your hosts: its grade, how it moved in 30 days, and what it would be once everything is installed. Hosts come in groups, worst first: **Vulnerable** (exploited, then critical, then the lowest score), **Updates Waiting**, **Needs A Hand** (a restart, an old agent, or a first check), **Not Checked**, and **Up To Date**, folded away. Each row has the host's grade and what it would become, what's waiting, and **Install**, or why there's none (**Allow On Host**, **Install In TrueNAS**, **Update Agent**).

Search by name or system, pick a type and press any grades: they combine, and they stay in the address, so a filtered list can be bookmarked (`#/updates?type=vm&grade=D,F`). **Check Again** asks every agent to check, and **Install On N Hosts…** (administrators) updates every host one run can take, security updates first. Select a host to open its updates, where you install them and see its packages, checks and history. The eye at the end of each row is a quick look: its score, vulnerabilities, updates, restart, package manager and remote updates, with **Install Updates…** and **Open Updates**. **Escape** or a press outside closes it.

<p align="center"><img src="docs/screenshot-updates-drawer.png" alt="The quick look at pve-01 on the Updates page: its score 45 rising to 87, one exploited and two high vulnerabilities, three security updates of eight, a restart needed, and Install Updates" width="900"></p> See [Host updates and vulnerabilities](#host-updates-and-vulnerabilities).

<p align="center"><img src="docs/screenshot-updates-host.png" alt="A Proxmox host's security score of 45 with its failed checks, its eight waiting updates, an exploited vulnerability, a restart needed, and weekly security updates" width="900"></p>

### Schedules

<p align="center"><img src="docs/screenshot-schedules.png" alt="Three self-test schedules: weekly short, quarterly long, and a daily one turned off, with their next and last runs" width="900"></p>

Each schedule shows its kind, how often it runs, its drives, its next and last run, a **Run Now** button and an on/off switch. The switch is also a Home Assistant switch. Select a schedule to change or delete it.

<p align="center"><img src="docs/screenshot-add-schedule.png" alt="Add Schedule: short or long, daily, weekly or monthly, all drives or chosen ones" width="700"></p>

### Notifications

<p align="center"><img src="docs/screenshot-notifications.png" alt="Notification channels and history" width="900"></p>

**Channels** (administrators) lists where notifications go, how many kinds each one sends, and whether its last message got through. Select one to change it, test it, pause it or delete it. **History** keeps every notification: what happened, what to do, and where the drive is.

### Users

Administrators manage people under **Settings → Users**. See [Add users](#6-add-users).

### Activity

<p align="center"><img src="docs/screenshot-activity.png" alt="Activity: a week of sign-ins, self-tests started and changes, with who did each and from which address" width="900"></p>

**Activity** (administrators) is the log of everything people did in BmhDrives: sign-ins, failed sign-ins, self-tests started, and every change to a setting, host, drive, schedule, channel or user. Each line says who, from which address and when. Select a line to see exactly what changed. **Search Activity** finds lines by user or action. **Activity Log** under **Settings → General → Keep History** sets how long it's kept (forever by default).

### Your account and theme

**Account**, under your name at the bottom of the sidebar, is where anyone changes their own:

- **Profile**: name, email and photo
- **Password**: current password, then the new one twice
- **Two-Factor Sign-In**: a code from an authenticator app as well as the password (see [Two-factor sign-in](#two-factor-sign-in))

<p align="center"><img src="docs/screenshot-account.png" alt="Your account: profile, theme, password, and two-factor sign-in with Turn On" width="900"></p>

**Settings → Appearance** has eleven themes, eight dark and three light, each shown as a small picture of the app. **Petrol** is the default. **Match This Device** uses Petrol when your device is dark and Daylight when it's light. The choice follows your account to every browser.

<p align="center"><img src="docs/screenshot-themes.png" alt="Settings, Appearance: eleven theme cards, Petrol picked, and Match This Device" width="900"></p>

#### Two-factor sign-in

Anyone with a BmhDrives password can add a second step: a six-digit code from an authenticator app such as 1Password, Google Authenticator or Microsoft Authenticator.

1. Under **Account → Two-Factor Sign-In**, select **Turn On…** and enter your password.
2. Scan the QR code with the app, or type the key under it. The QR code is drawn in your browser, so the key goes nowhere else.
3. Enter the code the app shows, and select **Turn On**. Your other devices are signed out.
<p align="center"><img src="docs/screenshot-two-factor.png" alt="Turn On Two-Factor Sign-In: a QR code, the key to type by hand with Copy, and Code From The App" width="700"></p>

4. Save the ten **recovery codes**: copy them or **Download As A File**. Each one signs in once in place of a code, if you lose your phone. They show only this once; **New Recovery Codes…** makes a fresh set and the old ones stop working.

From then on, signing in asks for the password and then the code. Five wrong codes end that try, so the password is needed again. **Turn Off…** asks for your password and a code. If someone loses both their phone and their recovery codes, an administrator turns it off for them under **Settings → Users**, with the administrator's own password. When nobody else can, because they're the only administrator, set `RESET_TWO_FACTOR` to their username (in the Home Assistant app, `reset_two_factor` in the **Configuration** tab) and restart BmhDrives: their two-factor sign-in is turned off and they sign in with their password. Remove the setting again afterwards, or it's turned off at every start. People who open BmhDrives from Home Assistant sign in through Home Assistant, and its own two-factor sign-in covers them. API keys don't sign in, so they aren't affected.

### About and drive care

<p align="center"><img src="docs/screenshot-about.png" alt="About: what BmhDrives does to your drives, your settings against the recommended ones, and whether a newer BmhDrives is out" width="900"></p>

**Settings → About** lists everything BmhDrives does to your drives, what each costs, and what BmhDrives never does. It also checks your settings against the recommendations, with **Recommended** or **Review** beside each (see [Drive care](#drive-care-and-recommended-settings)).

#### New versions

Administrators see under **Settings → About** whether a newer BmhDrives is out, with **Check For Updates** to ask now. BmhDrives asks GitHub for the latest release twice a day. When there's a new one, a line at the top of every page says so after you sign in, with **What's New** (its release notes) until you dismiss it, and the channels that want **A new version of BmhDrives is out** get one notification. Nothing installs by itself: update the way you installed, in Home Assistant or by pulling the new image. **Check For New Versions** turns the check off.

<p align="center"><img src="docs/screenshot-new-version.png" alt="A line at the top of the Drives page: BmhDrives 1.1.0 is available, with What's New, Details and Dismiss" width="900"></p>

After an update, the first time each person opens BmhDrives it shows **What's New**: what changed since the version they last saw, by topic, with **OK** to close it. It shows once per person, on any device, and someone added later starts from the version they joined on.

### Settings

<p align="center"><img src="docs/screenshot-settings.png" alt="Settings, General: health rules, readings, updates and history" width="900"></p>

**Settings** is one page with tabs. Everyone has **Appearance**, **Notifications** and **About**; administrators also have:

- **General**: **Health Rules** (temperature unit, heat limits, SSD life used limit, age limit and warranty reminder), **Readings** (how often hosts are read, when a host counts as not reporting, and sleeping drives), **Updates** (osv.dev lookups, exploited-vulnerability marks, how often hosts check, and the security updates reminder) and **Keep History** (how long attribute history, temperatures and the activity log are kept). A change shows a **Save Settings** bar at the bottom, with **Undo**.
- **Connections**: **HTTPS** (the certificate and key pin, how many agents still use plain HTTP, **Only Accept Agents Over HTTPS** and **Use HTTPS For The Web App**), **Home Assistant** (the connection used for Home Assistant notifications) and **API Keys** (for the Home Assistant integration and your own scripts).
- **Backups**: see [Backup and restore](#backup-and-restore).
- **Users**: see [Add users](#6-add-users).

<p align="center"><img src="docs/screenshot-connections.png" alt="Settings, Connections: HTTPS with the key pin and agents on plain HTTP, Home Assistant, and a view-only API key for Home Assistant" width="900"></p>

Every setting is listed under [In the app (Settings)](#in-the-app-settings).

### Themes, and on a phone

<table>
<tr>
<td width="70%"><img src="docs/screenshot-updates-plum.png" alt="The Updates page in the Plum theme"><br><img src="docs/screenshot-updates-daylight.png" alt="The Updates page in the Daylight theme"></td>
<td width="30%"><img src="docs/screenshot-updates-phone.png" alt="The Updates page on a phone"></td>
</tr>
</table>

Every page comes in all eleven themes (Petrol, Plum, Moss, Harbor, Ember, Graphite, Forest, Midnight, Daylight, Blossom and Linen), with the same layout. Each theme is checked so all text, and every grade letter on its tint, is at least 4.5:1 against what's behind it. On a phone, tables become cards and the sidebar folds into the **Menu** button. In Home Assistant's own app, BmhDrives opens from the sidebar like any other panel.

<p align="center"><img src="docs/screenshot-phone.png" alt="The Drives page on a phone" width="320"></p>

## Grades

**Unhealthy**: back up the data and replace the drive. A drive is Unhealthy when:

- the drive's own SMART health check failed
- a critical attribute is below the maker's failure limit now
- the last self-test failed
- an NVMe drive reports media errors, a critical warning, spare space below its limit, or Life Used at 100%
- a critical attribute is at a value where 10% or more of drives fail within a year

**Replace Soon**: plan a replacement. A drive is Replace Soon when:

- more sectors were reallocated in the last 30 days, or a critical attribute with no published failure rate counts reallocated or pending sectors
- an attribute was below its failure limit in the past
- an SSD's Life Used is 90% or more (adjustable)
- spare space is within 10 points of its limit
- there are new SATA cable errors in the last 30 days (often just a loose or faulty cable)
- a non-critical attribute is at a value where 20% or more of drives fail within a year
- it's hotter than the heat limit: 55 °C for hard drives, 70 °C for SSDs (adjustable)
- it's older than the age limit (off by default)

**Healthy**: none of the above.

Some values only mark the attribute as **Watch**, without changing the grade:

- a value where 10% to 20% of drives fail within a year
- a value no drive in the statistics had, often because a vendor packs several counters into one number

Any attribute can be ignored on one drive.

The failure rates come from Backblaze's drive statistics, as collected by Scrutiny. Grades are worked out again at every reading. A drive that recovers, for example when cable errors stop, goes back to Healthy, and you can be notified of that too.

## Trends

<p align="center"><img src="docs/screenshot-trends.png" alt="A drive's trends: reallocated sectors rising, Unhealthy in about 5 weeks at this pace" width="900"></p>

The grade says how a drive is now. **Trends** say where it's heading. BmhDrives works them out again at every reading, from the drive's own history (up to 180 days):

| Trend | What it looks at | Example |
|---|---|---|
| **Life used rising** | SSD and NVMe wear over up to 6 months | *0.9% a month (now 7%). At this pace it reaches 90% (Replace Soon) in about 8 years (Feb 2035).* |
| **Damage rising** | Reallocated, pending and uncorrectable sectors, uncorrectable errors and spin retries (hard drives); media errors (NVMe); grown defects (SAS) | *8 more in the last 30 days (now 8). At this pace it reaches 17, where 24% of drives fail within a year (Unhealthy) in about 5 weeks.* |
| **Running warmer** | The last 7 days of temperature against the 30 days before | *Running 5 °C warmer than the month before: averaging 41 °C this week, peaking at 45 °C (limit 55 °C).* |
| **Close to its heat limit** | The hottest reading of the last 7 days, within 3 °C of the limit | |
| **Nearing the age limit** | Power-on time, when an age limit is set | *Reaches 5 years of power-on time in about 2 months.* |

How a projection works:
- **The pace is measured, then extended in a straight line.** For damaged sectors, the target is the lowest count at which Backblaze's statistics put the yearly failure rate at 10% or more. That's where the drive becomes Unhealthy.
- **A trend is a warning when** damage is growing, the next grade is projected within 90 days, or the drive is running close to its heat limit. Otherwise it's information.
- **A trend never changes the grade.** It's a projection, and real drives don't always keep a steady pace.

Where trends appear:
- On the drive's **Overview**, under **Trends**. A drive with nothing heading toward a problem says *Steady*. A drive with less than two weeks of history says it's too early to tell.
- On the Drives page, under **Needs Attention**: Healthy drives with a warning trend show **Trending Worse**, and any drive with a projected next grade shows when, for example *Unhealthy in about 5 weeks at this pace*.
- As a notification, **A drive is heading toward Replace Soon or Unhealthy**. It's sent when a warning trend first appears, at most once in 30 days for each drive and trend.
- In Home Assistant, as the `trends` and `trending_worse` attributes of the drive's Health sensor, and as the `bmhdrives_trend` event.

Trends need history. They start with readings and grow more useful as weeks pass. Temperature trends need about five weeks of readings, and SSD wear needs a month, or a change of at least two points.

## Self-tests and schedules

| | Short self-test | Long self-test |
|---|---|---|
| What it does | Checks the drive's electronics and reads a sample of the surface | Reads every sector of the drive |
| How long | About 2 minutes | Several hours; the drive gives its own estimate |
| Wear | Light | Heavy: heat and hours of reading |
| How often | Weekly or monthly | Every 3–4 months |

Start a self-test from a drive's page, or with the buttons in Home Assistant. You can watch its progress and stop it from either place.

- While the test runs, the drive shows **Testing** and its progress, and its host reports every minute.
- The result goes to the drive's **Self-Tests** tab.
- A failed self-test makes the drive **Unhealthy** and sends a notification.

When a self-test started from BmhDrives, a schedule or Home Assistant finishes, a notice at the bottom left of the screen says whether it **passed**, **failed** or **stopped**, on whatever page you're on. **Open Self-Tests** goes to the drive's results. A passed test fades away after 15 seconds; a failed or stopped one stays until you dismiss it. If BmhDrives wasn't open when a test finished, its notice shows the next time you open it, for up to a day.

<p align="center"><img src="docs/screenshot-test-results.png" alt="Three notices at the bottom left: a short self-test passed, one failed and one stopped" width="900"></p>

**Schedules** (operators and administrators) run self-tests for you. Each schedule has:

- **A kind:** short or long.
- **A frequency:** daily, weekly or monthly. A monthly schedule can repeat every 1 to 12 months, on a date or on the first chosen weekday. For example: *Every 3 months on the first Saturday at 1:00 AM*.
- **Drives:** all drives, or chosen hosts, kinds of drive (HDD, SSD, NVMe) or single drives.
- **What to do with a sleeping hard drive:** wait for it, wait then wake it, or wake it now (see below).
- **A switch** to turn it on or off, in BmhDrives and in Home Assistant.

The form warns you when a long self-test would run more often than every 3 months.

Each schedule chooses what happens **When A Hard Drive Is Asleep**:

- **Wait For It** (the default, and recommended): the self-test waits for the drive to spin up on its own. The drive shows **Waits For Spin-Up**, the test starts at the first reading that finds the drive awake, and it's skipped if the drive stays asleep for 7 days.
- **Wait, Then Wake**: the same, but if the drive is still asleep after 1 to 6 days (you choose), BmhDrives wakes it and runs the test. The drive shows **Waits Until** and the date.
- **Wake It Now**: the self-test wakes the drive and runs on time.

Every wake-up is a spin-up, and spin-ups wear a hard drive over time. Wake drives as rarely as you can, or schedule tests for a time when your drives are usually spinning anyway.

A self-test you start by hand, or **Run Now** on a schedule, first checks whether its drives are spinning, without waking them. If one is asleep, BmhDrives asks: **Wake And Continue** runs it, **Stop** leaves the drive asleep. In Home Assistant, the first press on a sleeping drive's test button says so; press again within 60 seconds to wake it.

You can cancel a waiting test yourself on the drive's page. A drive that is already testing is skipped, so schedules never stack. A run missed by more than 2 hours while BmhDrives was off waits for its next time.

## Drive care and recommended settings

Reading SMART data doesn't wear a drive: it only asks the drive for its own health report. A few other things BmhDrives does have a cost, so it keeps them rare:

| What BmhDrives does | Effect on the drive |
|---|---|
| Reading SMART data | None. Nothing is written. |
| Listing drives | Can wake a drive, so it runs only as often as **Look For New Drives Every**. |
| Waking a sleeping drive | One spin-up, which wears a hard drive. By default BmhDrives never does it: a sleeping drive is read the next time it spins. |
| Short self-test | Light: about 2 minutes of reading inside the drive. |
| Long self-test | Heavy: it reads the whole drive for hours, which adds heat and wear. Every 3 to 4 months is enough. |

BmhDrives never does any of these:

- write to a drive or change its data
- change drive settings: power, cache or firmware
- run a self-test unless you or a schedule start one
- start a long self-test on an Unhealthy drive without asking first
- wake a sleeping hard drive to read it, while **Leave Sleeping Drives Asleep** is on and **Wake Sleeping Drives** is off (the default)
- wake a sleeping hard drive for a self-test without your say: a test you start asks first, and a schedule wakes drives only if you choose that for it

**Settings → About** checks each of these settings against yours:

| Setting | Recommended | Default |
|---|---|---|
| Read Every | 15–60 minutes | 60 minutes |
| Leave Sleeping Drives Asleep | On | On |
| Look For New Drives Every | 6 hours or more | 6 hours |
| Wake Sleeping Drives | Off (or every 24 hours or more) | Off |
| Schedules That Wake Sleeping Drives | None | None |
| Short self-test | Weekly or monthly | Not scheduled |
| Long self-test | Every 3–4 months (3 or 4 times a year) | Not scheduled |
| Hard Drive Heat Limit | 55 °C | 55 °C |
| SSD Heat Limit | 70 °C | 70 °C |
| SSD Life Used Limit | 90% | 90% |

### Sleeping drives

By default, BmhDrives reads a hard drive only while it's already spinning:

- **Leave Sleeping Drives Asleep** (on) skips a drive that has spun down. The drive keeps its last reading, its page says *Asleep*, and it's read the next time it spins, for example when something uses it.
- With **Wake Sleeping Drives** off (the default), a sleeping drive is never woken to be read. Turn it on to set **Wake Sleeping Drives Every**, for example 24 hours, so that a drive that is always asleep still gets checked.
- **Look For New Drives Every** (6 hours) sets how often the list of drives is refreshed, because listing drives can wake some models. **Read Now** always refreshes the list.

The agent follows the same rule from the moment it starts, before it hears from the server, so restarting a host or an agent doesn't wake its drives.

A drive that never spins up is never read, and a drive that was asleep when its agent was installed appears the first time it spins. If a backup disk sleeps for weeks at a time and you want it checked anyway, set **Wake Sleeping Drives Every** on that host's Settings tab only.

Each host can change these settings on its own page, for example for a backup NAS whose disks sleep all week.

## Bays

On a host's page, **Edit Bays** draws the host as it looks:

1. Pick a preset (a desktop NAS with 2 to 8 bays, a 1U to 4U rack, or a PC), or set up the bays yourself:
   - number of bays and bays per row
   - upright or flat trays, 3.5″ or 2.5″
   - numbering
   - M.2 slots for NVMe drives
2. Click each bay and choose the drive in it. Check the serial number on the drive's label. Or use **Fill Empty Bays In Order**.

Each bay's light shows its drive's health:

| Light | Meaning |
|---|---|
| Green | Healthy |
| Amber | Replace Soon |
| Red, blinking | Unhealthy, or missing |
| Blue | Self-test running |
| Off | Empty bay |

Every host with bays appears on the Drives page, and a drive's page names its bay. Notifications about a drive end with its location, for example *Location: Bay 4 of garage-nas.* The Home Assistant Health sensor has a `bay` attribute, so a notification can say which tray to pull.

## Replacement plan

**Replacement Plan** on the Drives page lists every drive by when it will likely need replacing, soonest first: **Replace Now** (Unhealthy or Replace Soon), **Within A Year**, **Later**, and **No Estimate Yet**. The date comes from, in this order:

1. The drive's grade now.
2. A trend that reaches a worse grade at its current rate, such as reallocated sectors rising or an SSD's life used.
3. For a hard drive, 5 years powered on, when failure rates start to climb (or the **Age Limit** you set in Settings).

Each drive shows its warranty beside the date, and **Claim Under Warranty** when it's likely to need replacing before the warranty ends. The line at the top adds up the storage to buy.

## Warranty and drive details

Each drive's **Details & Warranty** tab holds:

- a **name** such as *Tank A*, shown instead of the model everywhere
- a **location**
- the **purchase date**, **seller** and **price**
- the **warranty**, in months or as an end date
- **notes**

The host's drive table shows when each warranty ends. A drive gets an amber badge with the days left when its warranty ends within the **Warranty Reminder** (30 days by default). A **Warranty** notification is sent once at that point.

## Host updates and vulnerabilities

Each agent (0.6.0 or newer) checks its machine every 6 hours with the system's own tools, and **Check Now** on a host's Updates tab checks at once:

| System | Updates | Security updates | Vulnerabilities | Install from BmhDrives |
|---|---|---|---|---|
| Debian, Ubuntu, Raspberry Pi OS | APT | From the security repository | osv.dev | Yes |
| Proxmox VE | APT (`dist-upgrade`, as Proxmox needs) | From the security repository | osv.dev, for the Debian packages | Yes. Running VMs and containers are shut down for the restart and start again if set to start at boot |
| Fedora, RHEL, Rocky, Alma | DNF | DNF's security advisories | DNF's advisories | Yes |
| Alpine | APK | | osv.dev | Yes (all updates) |
| Arch, openSUSE | `checkupdates` (pacman-contrib), zypper | openSUSE's security patches | | No, report only |
| Windows 10, 11, Server | Windows Update (no drivers, no feature upgrades) | Windows' security updates | Windows Update's CVEs | Yes |
| macOS | Software Update | Apple's security responses and macOS updates | | Only the ones that need no restart; macOS itself installs from System Settings |
| TrueNAS, Unraid | Their own system updates | | | No: they update themselves |
| Home Assistant, with the BmhDrives app | Home Assistant's own: Core, OS, Supervisor and apps | | | Yes, once allowed in the app (see below) |
| Home Assistant with only the agent app, the Docker agent | Not checked: a container can't see its host's packages | | | No |

**Vulnerabilities** come from [osv.dev](https://osv.dev) for Debian, Ubuntu and Alpine: BmhDrives sends the names and versions of the installed packages, never a host name, and keeps the answers a day so a fleet of similar hosts asks once. Turn it off with **Look Up Vulnerabilities On osv.dev** in Settings. CISA's [Known Exploited Vulnerabilities](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) list, fetched once a day, marks the ones attackers use. Each vulnerability shows whether a fix is out, and whether that fix is among the updates waiting: most arrive with the system's own updates.

### The machine BmhDrives runs on

The server's own machine is on **Updates** too, marked **This Server**.

- **Home Assistant app:** BmhDrives reads Home Assistant's own updates (Core, OS, Supervisor and each app) and installs them in a safe order: apps first, then Supervisor, Core, BmhDrives itself and, last, the OS. Each one makes a backup first where Home Assistant offers it. Installing needs two yeses, like any host: **Allow Updates** in the BmhDrives app's **Configuration** tab in Home Assistant (on by default), and **Install From BmhDrives** under its Remote Updates (on for a new install; an install from before 1.0.3 turns it on there, and Allow Updates too). Home Assistant's updates install by hand from BmhDrives, never on a schedule. Home Assistant restarts while Core or the OS updates; BmhDrives checks again when it's back and finishes the run.
- **Docker or Node.js:** the machine's updates come through BmhDrives' updates-only agent on it, and BmhDrives installs that agent for you. **Set Up Updates** on the row asks for your password and runs the installer on the machine as root: it adds the `bmhdrives-agent` service (with Node.js 22 if the machine has none), allows updates from BmhDrives and reads no drives. Once the agent reports, its host takes the row's place. With the `docker-compose.yml` here, BmhDrives does this by itself at first start (`HOST_UPDATES: auto`).
  - In Docker this needs `pid: host` and privileged mode, as in `docker-compose.yml`: together they let the container run commands on the machine as root. Remove `pid: host` and `HOST_UPDATES` to keep the container away from the machine's processes; **Set Up Updates** then shows the one command to run on the machine instead, with a key made for it, so there's nothing to approve.
  - As a Node.js service, it needs the service to run as root; otherwise it shows the command too.

### Leaving a host off Updates

A host whose updates come from somewhere else, like the BmhDrives Agent app in Home Assistant or a NAS that updates itself, can be left off the Updates page and its security score: turn off **Show On The Updates Page** at the bottom of its Updates tab. The page then names it at the bottom, and it comes back the same way.

### The security score and security checks

Every host that checks its updates gets a **score from 0 to 100** and a grade (A from 90, B from 80, C from 65, D from 50, then F). It starts at 100, and each check that fails takes its points off; one that could be better takes half:

| Check | Points | From |
|---|---|---|
| No known exploited vulnerabilities (CISA's list) | 25 | BmhDrives |
| No security updates waiting, and none waiting over a week (Settings) | 12 + 8 | BmhDrives |
| No critical vulnerabilities with a fix; no high ones with a fix | 12; 6 | BmhDrives |
| No restart waiting; agent current and over HTTPS; checked in the last two days | 4; 3; 3 | BmhDrives |
| Every account has a password or is locked; only root has user id 0 | 15; 15 | Linux |
| SSH doesn't take root's password; refuses empty passwords; uses keys | 10; 10; 5 | Linux |
| Firewall on (ufw, firewalld, Proxmox, nftables or iptables; Windows and macOS firewalls) | 8 | Linux, Windows, macOS |
| Memory address randomization on; AppArmor or SELinux enforcing; clock in sync | 8; 4; 2 | Linux |
| Security updates install on their own (BmhDrives' Automatic Updates count) | 5 | All |
| Microsoft Defender on; SMBv1 off; User Account Control on; BitLocker | 12; 10; 8; 5 | Windows |
| System Integrity Protection on; Gatekeeper on; FileVault | 10; 8; 5 | macOS |

The agent's checks only read: fixed commands (`sshd -T`, `ufw status`, `Get-MpComputerStatus`, `fdesetup status` and the like) and files, and they send yes or no and counts, never a password hash or an account name from `/etc/shadow`. Containers skip the checks that belong to their host (firewall, kernel), and the Docker agent sends none. Each check on a host's page says why it matters and, when it fails, how to fix it.

All hosts together get the average, with the lowest host counted twice so one weak host isn't hidden. **Biggest Wins** lists what installing the waiting updates would add to each host, and what the whole score would become. A day when every host is fully patched starts a streak.

The host page above shows them: pve-01 scores 45 (F), and installing its waiting updates would add 42.

### Checking the new versions before installing

Before any update installs, by hand, with Update All or on a schedule, BmhDrives asks osv.dev about the **new versions** of the packages it would install (Debian, Ubuntu and Alpine), and compares them with what the host has now. The update dialog shows what the update fixes (with how many are exploited or critical) and whether the new versions still carry, or newly bring, a known vulnerability. Each run keeps what it found in its output. A run **holds back** (by hand, Update All or scheduled) when the new versions would bring in a vulnerability at the level set under **Hold Updates That Bring** in **Settings → General → Updates**: a known exploited one (the default), an exploited or critical one, or an exploited, critical or high one. Nothing installs: the run fails, names the vulnerabilities and packages, and sends a notification. **Also Hold For Ones Already Installed** also holds when the new versions still carry such a vulnerability (on Debian this can hold most updates, since many holes have no fix yet). **Install Anyway** in the install window goes ahead.

### When hosts check, and Automatic Updates on many hosts

Under **Settings → General → Updates**, **Check Every Host For Updates** sets when hosts check: Every Hour, Every 6 Hours, Twice A Day, Every Day, or Custom (every so many hours, or at up to 8 set times, server time). At set times BmhDrives asks every host to check, and each agent also checks once a day on its own. **Automatic Updates** on the Updates page sets one schedule on the hosts you choose, from a preset (security updates every night, with or without restarts; all updates every Sunday) or your own; each host keeps it on its own Updates tab afterwards.

<p align="center"><img src="docs/screenshot-update-now.png" alt="Installing updates on a VPS: the new versions checked first, fixing three known vulnerabilities, with no known holes in the new versions" width="600"></p>

### Updating from BmhDrives

Updates install only on a host allowed twice:

1. **On the machine itself.** The command from Add Host allows it by default (**Remote Updates: Allow**). Choose **Don't Allow** there for a machine that should only report, or **Ask On The Host** to ask in the terminal: *Let BmhDrives install this machine's OS updates when an administrator asks? [Y/n]*, where yes is the default. Run with no setting at all, the installer allows it too. `BMHDRIVES_UPDATES=off` turns it off. For a host that's already installed, its **Updates** tab shows the one command to run on it, with **Copy**: it runs the installer again with `BMHDRIVES_UPDATES=allow`, keeping the agent's address, key and pin, and restarts the agent. By hand, set `BMHDRIVES_UPDATES=allow` in the agent's settings (`/etc/bmhdrives-agent.env` on Linux, `settings.json` on Windows with `"updates": "allow"`) and restart it. With `BMHDRIVES_UPDATES=off`, the machine reports its updates and never installs any for BmhDrives. The machine can hold BmhDrives to less: `BMHDRIVES_UPDATES=security` allows security updates only, and `BMHDRIVES_REBOOT=never` means BmhDrives never restarts it, whatever is asked from here.
2. **In BmhDrives**, with **Install From BmhDrives** under the host's **Remote Updates** (administrators). It's on for every host added from 1.0.3; hosts added before keep their setting.

Both are on by default, so a new host can take updates from BmhDrives right away. Installing still needs an administrator and the host's name typed. The first time each administrator installs on a host, BmhDrives also asks for their password (a stolen session alone isn't enough); after that, the name is enough, until Install From BmhDrives is turned off and on again. Automatic Updates stay off until you turn them on. BmhDrives never turns on the machine's side itself: a machine installed with **Don't Allow** or `BMHDRIVES_UPDATES=off` only reports its updates until whoever runs it changes that.

The agent must connect over HTTPS set up by the install command, like agent updates. BmhDrives sends only which updates (security or all) and whether to restart if needed, never a command or a package name. The agent runs a fixed command for its package manager, from the repositories the machine already uses and keeping its configuration files, in a systemd unit of its own so that restarting services can't stop it halfway. Its output streams to the host's **Update History**. Updates can't be stopped once they start; one that is still waiting can be cancelled.

Each dialog says in one line what will happen before anything starts: how many updates on which hosts, in what order, and whether any host will restart.

- **Install Updates** on a host: you type the host's name to confirm (for Update All, the number of hosts). No password is asked: installs come from each host's own repositories, and only on a host whose owner allowed them there. Allowing installs on a host, or a wider schedule, still asks for your password. When nothing is waiting but the host needs a restart, the button reads **Restart…** and restarts it.
- **Update All** (**Install On N Hosts…** on the Updates page): pick the hosts (all, or only machines, VMs or containers), one at a time (or 2, 3 or 5), stopping at the first failure if you like. You type the number of hosts to confirm, and your password if one of them hasn't had an install from you before.
- **Automatic Updates** under a host's Remote Updates: security or all updates, every day, week or month at a set time (the server's time). A run skips a host that has nothing to install, and says why it skipped one it couldn't update.
- **Restart If Needed** restarts the host a minute after its updates, only when they need it, even with VMs or containers running: Proxmox shuts them down cleanly first and starts the ones set to start at boot again. The host shows as restarting rather than not reporting. (Agents before 1.0.1 still skip the restart while guests run.) `BMHDRIVES_REBOOT=never` on the machine still stops any restart.

The **Remote Updates** column on the Updates page shows for each host whether it takes updates from here: **Automatic** (on a schedule), **Manual**, **Host Must Allow** (allowed here but not on the machine: its page has the command), **Off** or **Report Only** (TrueNAS and Unraid update themselves).

<p align="center"><img src="docs/screenshot-remote-updates.png" alt="A VM's Updates tab: its score, updates and vulnerabilities, and Remote Updates with the command that allows updates on the machine, with Copy" width="900"></p>

Only people can install updates: API keys can't, even with control access. The same password check guards adding an administrator, giving more access, resetting a password, making an API key and restoring a backup, so a stolen session can't make a second admin to get around it. Installing updates, Update All, and turning on remote updates or a wider schedule ask for the administrator's password again (people signed in through Home Assistant have none, so the typed confirmation stands alone); five wrong passwords pause it for a few minutes. Turning anything off never asks. Viewers don't see the Updates page, since it lists which hosts are vulnerable. Every update, scheduled ones included, every wrong password and every change to these settings is in the Activity log with who did it.

<p align="center"><img src="docs/screenshot-update-all.png" alt="Update All: the hosts that can take security updates, by type, one at a time, stop at the first failure" width="700"></p>

**Notifications for updates.** Send them anywhere a channel goes; under **Settings → Notifications**, **Set Up Telegram** opens a Telegram channel with every update notification on: updates finished or failed (or held back), new updates available, security updates waiting, a new critical or exploited vulnerability, and a restart needed. **Find My Chat** fills in the chat once you've messaged your bot.

<p align="center"><img src="docs/screenshot-telegram.png" alt="Adding a Telegram channel: three steps, Find My Chat, and the update notifications" width="600"></p>
<p align="center"><img src="docs/screenshot-update-run.png" alt="An update run's output: an automatic run on a Proxmox container" width="900"></p>

### Test one host first, snapshots and quiet times

- **Test One Host First** in Update All updates one host you choose, then waits (1, 2, 4 or 8 hours, a day, or until it reports again). The rest start only if that host installed its updates and has reported since, so a bad update stops at one host. If it fails, or doesn't report within two hours of the wait, the rest don't start and you're notified.
- **Snapshot Before Updating** (Settings → General → Updates, on by default) takes a ZFS snapshot of the system disk just before installing, on any host whose system disk is on ZFS, such as Proxmox installed on ZFS. It needs agent 1.0.9. The snapshot's name shows in the update's output, with the command to roll back: `zfs rollback -r rpool/ROOT/pve-1@bmhdrives-20261224-221000`, from a rescue shell, then restart. BmhDrives keeps its 3 newest snapshots of each system disk and removes older ones of its own; snapshots you made aren't touched. If the snapshot can't be taken, nothing installs. Hosts not on ZFS install as before.
- **Quiet Times** (Settings → General → Updates) are hours, on days you choose, when no host installs or restarts on its own: every day, weekdays, weekends or days you pick, from one time to another (past midnight too). Scheduled updates that come due wait until the quiet time ends, and so does the rest of an Update All that tests one host first. An install you start by hand still runs. The Updates page says when a quiet time is on.

### VMs, containers and VPSes

A VM, a Proxmox CT or LXC container, or a VPS has no drives to watch: pick **VM, CT Or VPS** on Add Host. The command runs the agent with `BMHDRIVES_DRIVES=off`: it installs no smartmontools and reports only its updates, vulnerabilities and system. On a Proxmox CT, run it in the CT's **Console** (or `pct enter` with its ID on the node). CTs cloned from one template join as separate hosts.

<p align="center"><img src="docs/screenshot-add-host-vm.png" alt="Add Host for a VM, CT or VPS: updates only, with Remote Updates" width="900"></p>

### Restarts and kernels

A host needs a restart when its package manager says so (`/var/run/reboot-required` on Debian and Ubuntu, `needs-restarting` on Fedora and RHEL), or when a newer kernel is installed than the one running. A machine that has restarted since that kernel came but still runs the older one boots that older kernel: it's pinned (`proxmox-boot-tool kernel pin` on Proxmox) or isn't the boot loader's default. Another restart wouldn't change that, so BmhDrives doesn't count it as a restart waiting. When a host needs only a restart, Restart Now restarts it without running the package manager (agent 1.0.7 and later), and the run's window shows Sent, Restarting and Back Up. Its Updates tab says which kernel it boots and which is installed, and on Proxmox gives the command to see or change it.

### TrueNAS updates

TrueNAS installs its own updates (**System → Update**), and BmhDrives shows whether one is out. The agent asks TrueNAS's middleware for `update.status`, read-only. Run as a TrueNAS custom app, it needs one of these:

- **The middleware socket** (simplest): the line `- /var/run/middleware:/var/run/middleware` under `volumes` in the app's YAML. Add Host includes it. For an agent installed before 1.0.9, edit the app's YAML, add the line and save. The socket is root's, so no key is needed, and nothing leaves the machine. The agent is already privileged to read the drives, so this gives it no more than it has.
- **An API key**: `BMHDRIVES_TRUENAS_URL` (`https://` or `wss://` and TrueNAS's address) and `BMHDRIVES_TRUENAS_API_KEY`. TrueNAS revokes a key sent unencrypted, so plain `http://` is refused. With TrueNAS's own self-signed certificate, add `BMHDRIVES_TRUENAS_PIN` (`sha256//…` of its key).

With neither, the host reads **Updated in TrueNAS** on the Updates page and isn't scored. A check that fails reads **Check Failed**, with the reason, and isn't scored either.

## Notification channels

Administrators add channels under **Notifications → Add Channel**:

| Channel | What you need |
|---|---|
| **Home Assistant** | A notify action such as `notify.mobile_app_pixel_9`, or `persistent_notification`. It uses the connection under **Settings → Connections → Home Assistant**, which the Home Assistant app sets up for you. |
| **Email** | The mail server, port, security (TLS, STARTTLS or none), sign-in, and the From and To addresses. |
| **Discord** | A channel's webhook URL. |
| **Telegram** | A bot token from @BotFather, and a chat ID or `@channel`. |
| **Webhook** | Any URL. It receives a JSON `POST`. With a secret set, each request carries `X-BmhDrives-Signature: sha256=<HMAC-SHA256 of the body>`. |

Each channel chooses what it sends. These are on by default for a new channel:

| Notification | On by default |
|---|---|
| A drive's health gets worse | Yes |
| A drive is healthy again | |
| A self-test fails | Yes |
| A self-test passes | |
| A host stops reporting | Yes |
| A host is back | |
| A machine asks to join BmhDrives | Yes |
| A new host is set up | |
| An agent is updated, or its update fails | |
| A drive goes missing | Yes |
| A new drive is found | |
| A drive is heading toward Replace Soon or Unhealthy (a trend) | Yes |
| A warranty is about to end | Yes |
| A daily backup fails | Yes |

Each notification has three parts:

- **a title** that says what happened, for example *Old Archive on garage-nas: Unhealthy*
- **the reasons**
- **what to do**, plus the drive's location if its bays are set up

Notifications that arrive together are sent as one message, so a host coming back with ten drives doesn't send ten. **Save And Send Test** checks a channel, and each channel shows when it last sent or why it failed. A host that stops reporting is noticed after three missed readings, or after **Host Not Reporting After** minutes if you set it.

### The weekly summary

Turn on **Send A Weekly Summary** under **Settings → General → Weekly Summary**, and pick the day and time. Once a week, one notification says how the drives are, the critical and exploited vulnerabilities, where updates installed, failed or were held back, and which drives to replace next. It goes to the channels that send **The weekly summary** (every channel that sends the defaults). **Send One Now** sends one straight away, to see how it reads.

## Home Assistant

Home Assistant is optional. BmhDrives works the same without it. If you use it, the BmhDrives integration shows your drives there too.

Install the integration in one of two ways:

- **With HACS**: open **HACS → ⋮ → Custom repositories** and add this repository as an *Integration*.
- **By hand**: copy `custom_components/bmhdrives` into Home Assistant's `config/custom_components/`, then restart Home Assistant.

With the Home Assistant app, Home Assistant then finds the integration on its own. With Docker or Node.js, add it with the server's address and an API key from **Settings → Connections → API Keys**. It adds the following.

**For each drive**, a device under its host, with:

- **Health** (`Healthy`, `Replace Soon` or `Unhealthy`), with the reasons, the bay, the `trends` and `trending_worse` as attributes
- **Needs attention**: on when the drive is Replace Soon, Unhealthy or missing
- **Temperature** and **Power-on time** (hours)
- **Life used** and **Data written** (SSDs)
- **Last self-test**, when it finished, and **Self-test progress**
- buttons: **Run short self-test**, **Run long self-test** and **Stop self-test**

**For each host**: **Agent connection** (Connected or Disconnected), **Drives on host**, **Updates waiting** (with how many are security updates), **Urgent vulnerabilities**, **Security score** (0 to 100, with the grade) and **Restart needed**.

**For BmhDrives itself**: **Total drives** and **Drives needing attention**.

**For each schedule**: a switch.

**Health** gives the grade. **Needs attention** gives the same thing as on/off, for simple automations. Entity IDs didn't change when these names did, so existing automations keep working.

Every new notification is also fired as an event, whether or not a Home Assistant channel is set up:

- `bmhdrives_grade_worse`, `bmhdrives_grade_better`
- `bmhdrives_test_failed`, `bmhdrives_test_passed`
- `bmhdrives_host_join`, `bmhdrives_host_offline`, `bmhdrives_host_back`, `bmhdrives_host_new` (when turned on)
- `bmhdrives_drive_missing`, `bmhdrives_drive_new`
- `bmhdrives_trend`, `bmhdrives_warranty`, `bmhdrives_agent_update`, `bmhdrives_backup_failed`

Each event carries `title`, `message`, `level` (`critical`, `warning`, `positive` or `info`), `drive_id` and `host_id`. For example, this automation flashes a light and sends a message to a phone when a drive's health gets worse:

```yaml
triggers:
  - trigger: event
    event_type: bmhdrives_grade_worse
actions:
  - action: light.turn_on
    target:
      entity_id: light.office
    data:
      flash: long
      color_name: red
  - action: notify.mobile_app_pixel_9
    data:
      title: "{{ trigger.event.data.title }}"
      message: "{{ trigger.event.data.message }}"
```

## Backup and restore

Administrators find these under **Settings → Backups**:

<p align="center"><img src="docs/screenshot-backups.png" alt="Settings, Backups: Download Backup, a week of nightly backups on the server, and Restore" width="900"></p>

- **Download Backup** (it asks for your password again) saves everything in one `.bmhbak` file: every setting, host, drive and its history, user and channel, plus the server's own HTTPS key.
  - A password (at least 8 characters) encrypts the file with AES-256-GCM.
  - Without a password, anyone with the file can read the saved passwords and tokens in it.
  - A lost password can't be recovered.
- **Daily backups** are saved each night at 1 AM (this server's time) in the data folder under `backups/`.
  - **Keep Daily Backups** sets how many are kept (7 by default; 0 turns them off).
  - They sit on the same disk as BmhDrives, so download one now and then.
  - A failed daily backup sends a notification.
  - **Save On Server** makes one right away.
- **Restore** works from the list or from **Restore From File**:
  1. It checks the file first: format, password, database integrity and version.
  2. It saves the current data as a **Before Restore** backup.
  3. It swaps in the backup without a restart.

  An older backup is brought up to date. The HTTPS key is restored too, so agents set up before the backup keep connecting.
- As a Home Assistant app, BmhDrives is also included in Home Assistant's own backups.

## Encryption

BmhDrives serves HTTPS on port **8443** with its own certificate. It makes the certificate on first start and keeps it in the data folder. The install commands carry the certificate's key pin (`sha256//…`, the form curl uses), and the agent checks it on every connection. The result:

- The agent's reports, commands and downloads are encrypted.
- The agent talks only to the server that holds that key. Nobody on the network can read the traffic or pose as BmhDrives.
- An agent given the wrong pin refuses the server before sending anything, including its Enrollment Token.

**The web app uses HTTPS too.** A browser that opens BmhDrives over plain HTTP (port 8097) from another machine moves to HTTPS on 8443, so passwords and sessions never cross the network in the clear. Sign-in and sessions over plain HTTP are refused. Scripts and the Home Assistant integration can still use HTTP with an API key, and agents follow their own setting (below). Opening BmhDrives on the server itself (`localhost`) and Home Assistant's panel stay on HTTP.

Browsers warn about BmhDrives' own certificate, because no public authority signed it. Accept the warning at your own risk, or put BmhDrives behind a reverse proxy with a trusted certificate (see [Security](#security)): a proxy that tells BmhDrives the request came over HTTPS (`X-Forwarded-Proto: https`) is never moved. **Download Certificate** under **HTTPS** in Settings (in **Why browsers warn, and the certificate**) gives you the certificate and its SHA-256 fingerprint, if you'd rather trust it in your system; some browsers may still warn. To turn this off, use **Use HTTPS For The Web App** on the same page. If HTTPS can't be reached, set `WEB_HTTPS_ONLY=off` to get back in. When Docker publishes 8443 on another port, set `HTTPS_PUBLIC_PORT` to it.

Once every agent shows **Encrypted**, turn on **Only Accept Agents Over HTTPS** under **HTTPS** in Settings. BmhDrives then refuses plain-HTTP reports and agent downloads.

To use your own certificate, set `TLS_CERT` and `TLS_KEY`. Agents then check the certificate against the system's certificate authorities instead of a pin. To add names such as `nas.home.lan` to BmhDrives' own certificate, set `TLS_NAMES`.

## Keep agents up to date

A host's **Settings** tab shows its agent:

- its address
- how long it has been running
- what keeps it running: systemd, OpenRC, launchd, Docker or Task Scheduler
- its memory use
- its Node.js and smartctl versions
- how long its last reading took

**Update** sends the agent this server's version. The agent then:

1. downloads each file
2. checks each one against the checksum the server sent
3. replaces its files only if all of them match
4. restarts

If the agent uses plain HTTP and BmhDrives uses your own trusted certificate, the same button moves it to HTTPS. The agent tries the new address first, and keeps the old one if that fails. With BmhDrives' own certificate, run the HTTPS install command on that machine once instead: a key pin sent over plain HTTP could come from anyone on the network, so agents refuse it, and they take new code only over HTTPS that the install command set up.

**Update Agents** on the Hosts page updates every agent that needs it. Agents from 0.2.0 can't update themselves, so run the new install command on those hosts once. The Docker image (Docker, Unraid and TrueNAS) updates from here too from agent 1.0.4 on: the update is kept in its `/state` volume, and a newer image takes over again once it's pulled. Pull the image once to get 1.0.4. The Home Assistant agent app updates in Home Assistant.

## Ports and connections

BmhDrives listens on two ports, both on the server. Agents open no port: they connect out to the server, so nothing listens on the machines with the drives.

**On the BmhDrives server**

| Port | Protocol | What uses it | Why it's open |
|---|---|---|---|
| **8443** | HTTPS | Browsers, agents, the install commands | The web app, encrypted with BmhDrives' own certificate. Agents report and pick up commands here, checking the server's pinned key. The install commands download the agent from here. |
| **8097** | HTTP | Browsers (moved to 8443), Home Assistant, scripts, older agents, health checks | Browsers that open it from another machine are moved to 8443, and sign-in over plain HTTP is refused. It stays open for the Home Assistant integration and scripts that use an API key, agents set up before HTTPS (until they're installed again with the HTTPS command), the app's own health check (`/health`), and a reverse proxy in front of BmhDrives. |

Both listen on every network interface. Change them with `HTTP_PORT` and `HTTPS_PORT`; `HTTPS_PORT=0` turns HTTPS off. When Docker publishes 8443 on another port, set `HTTPS_PUBLIC_PORT` to that port so browsers are sent to the right one.

What you can close:

- **8097 from other machines**, once every agent shows **Encrypted** on the Hosts page and nothing else uses it: you then reach BmhDrives on 8443 only, like Proxmox on 8006. Keep it open if the Home Assistant integration (outside the app) or a script talks to BmhDrives over HTTP, or a reverse proxy points at it.
- **8443**, in the Home Assistant app, if BmhDrives only reads Home Assistant's own drives and you open it from the sidebar: the sidebar panel and the integration reach the app inside Home Assistant. Keep 8097: Home Assistant's watchdog checks the app through it. Agents on other machines need 8443.
- Never publish either port to the internet. BmhDrives is built for a local network; put it behind a VPN or a reverse proxy with sign-in if you need it from outside.

**On the machines with drives (agents)**

No listening port. Each agent connects out to the server's port 8443 (or 8097 for an agent still on HTTP) and holds one long-polling request open, so commands such as **Run Short Self-Test** reach it at once without a port being opened on that machine.

**Connections BmhDrives makes**

| From | To | When |
|---|---|---|
| The server | The mail server you set (usually port 587 or 465) | Email notifications |
| The server | `discord.com`, `api.telegram.org` (443) | Discord and Telegram notifications |
| The server | The webhook address you set | Webhook notifications |
| The server | Home Assistant (for example port 8123), or the Supervisor inside the app | Home Assistant notifications, and offering the integration |
| The server | `api.osv.dev` (443) | Vulnerability lookups: package names and versions only, cached a day; off in Settings |
| The server | `www.cisa.gov` (443) | CISA's known exploited list, once a day; off in Settings |
| The server | `api.github.com` (443) | Whether a newer BmhDrives is out, twice a day: it sends only its own version; off under **Settings → About** |
| The install commands | The server (8443), your package manager, `nodejs.org` | Installing: smartmontools comes from apt, dnf, Homebrew or winget, and Node.js from `nodejs.org` or winget when the machine has no Node.js 22 |

The server makes no other connections: it sends no usage data.

## Security

**Signing in**
- Creating the first account needs the setup code from the server log, also on the server itself, unless `ADMIN_PASSWORD` is set. The Home Assistant app creates it only from Home Assistant's panel, never from its open port.
- Passwords and sessions travel only over HTTPS from other machines (see [Encryption](#encryption)).
- Passwords are hashed with scrypt.
- Two-factor sign-in (optional, per person) adds a code from an authenticator app (TOTP, RFC 6238). A right password then gives only a five-minute ticket, tied to the address, for the code step: five wrong codes end it, and wrong codes are also throttled per account. Each code works once. Recovery codes are kept as hashes and each works once. Turning it on signs out the account's other sessions; turning it off needs the password and a code, or an administrator with their own password.
- Failed sign-ins are throttled per address and per account. The right password from an address the account signed in from before still gets in during the account pause.
- Steps a stolen session shouldn't take alone ask for the administrator's password again: installing updates, Update All, allowing updates or a wider schedule, adding an administrator or giving someone more access, resetting a password, making an API key, downloading a backup, changing the password for saved backups, turning off someone's two-factor sign-in and restoring a backup. Five wrong tries pause it, and each is in the Activity log. API keys can do none of these. People signed in through Home Assistant have no BmhDrives password, so for them the typed confirmation stands alone.
- A saved secret goes only where it was saved for: changing Home Assistant's address needs its token again, and changing an email channel's server or account needs its password again. Webhooks don't follow redirects, don't show what the far end answered, and can't point at a cloud metadata address.
- Viewers see drives and hosts but not the Updates pages, or update and vulnerability notifications, since those say which hosts are vulnerable.

**Codes, tokens and keys**

| Secret | Format | What it allows |
|---|---|---|
| Setup Code | 8 digits | Creating the first administrator. It's shown only in the server log. |
| Enrollment Token | `bde_…` | Asking to join, which an administrator must approve, or reconnecting a known host, and nothing else. It's checked in constant time, failed tries are throttled, and it can be replaced or turned off. A request is tied to a secret its agent keeps, so only the machine that asked gets the key once approved. |
| Agent Key | `bda_…` | Only its own host's agent endpoints. It's made when the agent joins, and can be replaced on the host's page. |
| API Key | `bdk_…` | Read only, or *View And Run Self-Tests*. For the Home Assistant integration and scripts. |

All of them are stored as hashes and can be revoked.

**Agents and drives**
- Device names are checked strictly, then passed to `smartctl` as separate arguments, never through a shell.
- Agents talk to the server over HTTPS with a pinned key (see [Encryption](#encryption)). The server can refuse plain-HTTP agents.
- Agent updates come only over HTTPS (with the pinned key, or a trusted certificate), and each file is checked against its SHA-256 checksum before any file is replaced. The server can move an agent from HTTP to HTTPS only on the same machine.
- Device names that start with `-` are refused, so they can't become `smartctl` options.
- A host can report up to 256 drives, and Markdown in drive names stays literal in notifications.
- Installing OS updates needs the machine's own consent (`BMHDRIVES_UPDATES=allow`, or `security` for security updates only; `BMHDRIVES_REBOOT=never` blocks restarts) and HTTPS set up by the install command. BmhDrives sends only which updates and whether to restart; package names come from the agent's own check and go to the package manager as arguments, never through a shell.
- The security checks only read, and send yes or no and counts: no password hashes or account names from `/etc/shadow`.
- The Enrollment Token stays on each agent host, so an agent can set itself up again after losing its key. After installing a batch of agents, select **Replace** under Enrollment Token on the Add Host page: hosts already set up keep their keys.

**Behind a reverse proxy**
- Set `TRUST_PROXY=1`. Sign-in throttling then sees the real client address, and `X-Forwarded-Proto` counts as HTTPS.
- A proxy that serves HTTPS should send `X-Forwarded-Proto: https`. BmhDrives then doesn't move the browser to its own HTTPS port, even without `TRUST_PROXY`. Point the proxy at port 8097.
- Set it only behind a proxy that sets `X-Forwarded-For` and `X-Forwarded-Proto` itself. Without one, any client could claim another address (escaping sign-in throttling) or claim HTTPS (getting past **Only Accept Agents Over HTTPS** and the move to HTTPS).

**Backups**
- Saved backups are readable only by the server's user (mode 600).
- A backup with a password is encrypted and holds everything. A backup without one leaves out the HTTPS private key, saved tokens (the Home Assistant token, the integration key and the Enrollment Token), password hashes, two-factor secrets and recovery codes, sessions, and the secrets of notification channels (mail password, Telegram bot token, Discord webhook, and a webhook’s address and secret). After restoring one, accounts that also exist on the server keep their current password and two-factor sign-in, and so does the administrator restoring it; enter the channel secrets again under **Settings → Notifications**. Set **Password For Saved Backups** under **Settings → Backups** so daily backups hold everything too. Treat Home Assistant backups that include the app as secret.

## Settings reference

### Environment variables

| Variable | Default | Description |
|---|---|---|
| `HTTP_PORT` | `8097` | The web app and plain-HTTP agents. |
| `HTTPS_PORT` | `8443` | HTTPS with BmhDrives' own certificate. `0` turns it off. |
| `TLS_CERT`, `TLS_KEY` | | Your own certificate and key (PEM), used instead. |
| `TLS_NAMES` | | Extra names for BmhDrives' own certificate, such as `nas.home.lan`. |
| `HTTPS_PUBLIC_PORT` | `HTTPS_PORT` | The HTTPS port as browsers reach it, when Docker publishes 8443 on another port. |
| `WEB_HTTPS_ONLY` | on | `off` keeps the web app on plain HTTP whatever Settings say: a way back in when HTTPS can't be reached. |
| `DATA_DIR` | `./data` (`/data` in Docker) | The database, the HTTPS key and daily backups. |
| `LOCAL_DRIVES` | `on` | `off` if this server shouldn't read its own drives. |
| `EXTRA_DEVICES` | | Drives the scan can't find, separated by `;`, such as `/dev/sda:megaraid,0; /dev/sda:megaraid,1`. |
| `ADMIN_PASSWORD` | | Creates the first administrator at the first start (it must change its password when it first signs in). |
| `ADMIN_USERNAME` | `admin` | The username of the administrator `ADMIN_PASSWORD` creates. |
| `RESET_TWO_FACTOR` | | A username (or several, with commas) whose two-factor sign-in is turned off at start, for someone who lost their phone and recovery codes. Their sessions end, and it's in the Activity log. Remove it once they're signed in. |
| `HA_URL`, `HA_TOKEN` | | Home Assistant's address and a long-lived token, for Home Assistant notifications outside the app. Also settable under **Settings → Connections**. |
| `BMHDRIVES_HOSTNAME` | the machine's name | The name this server's own host shows under Hosts. |
| `OSV_URL`, `KEV_URL` | osv.dev, CISA | Where vulnerability data comes from, for a mirror. |
| `RELEASES_URL` | GitHub | Where Check For Updates asks for the latest release. |
| `HOST_UPDATES` | (not set) | `auto`: install the updates agent on this machine once, at first start, where BmhDrives can (see [The machine BmhDrives runs on](#the-machine-bmhdrives-runs-on)). `docker-compose.yml` sets it. |
| `SMARTCTL` | `smartctl` | The path to smartctl. |
| `TRUST_PROXY` | off | Reads the client address from `X-Forwarded-For`. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn` or `error`. |

### In the app (Settings)

Most of these are under **Settings → General**; the table says where the others are. The theme is under **Settings → Appearance**, and is each person's own.

| Setting | Default | Description |
|---|---|---|
| Temperature Unit | °C | °C or °F, used everywhere. |
| Hard Drive Heat Limit / SSD Heat Limit | 55 °C / 70 °C | A hotter drive is Replace Soon. |
| SSD Life Used Limit | 90% | The share of its rated writes an SSD has used. |
| Age Limit | 0 (off) | Years of power-on time after which a drive is Replace Soon. |
| Warranty Reminder | 30 days | 0 turns it off. |
| Read Every | 60 min | Each host can change it. |
| Host Not Reporting After | 0 | 0 means after three missed readings. |
| Leave Sleeping Drives Asleep | On | See [Sleeping drives](#sleeping-drives). |
| Wake Sleeping Drives | Off | A sleeping drive is never woken to be read. |
| Use HTTPS For The Web App | On | Under **Connections → HTTPS**. Browsers on plain HTTP from another machine move to HTTPS. |
| Password For Saved Backups | None | Under **Backups**; it asks for your password. With one, daily and saved backups are encrypted and keep the HTTPS key and tokens. |
| Look For New Drives Every | 6 hours | |
| Wake Sleeping Drives Every | 24 hours | Shown when Wake Sleeping Drives is on. |
| Attribute History / Temperatures / Activity Log | 730 / 365 / 0 days | Older history is deleted each night. 0 keeps it forever. |
| Keep Daily Backups | 7 | 0 turns daily backups off. |
| Look Up Vulnerabilities On osv.dev | On | Sends installed package names and versions, never host names. |
| Mark Exploited Vulnerabilities | On | CISA's list, once a day. |
| Check Every Host For Updates | Every 6 hours | Every so many hours (1 to 168), or at set times of day. |
| Hold Updates That Bring | A known exploited vulnerability | Or exploited or critical, or exploited, critical or high, or never. |
| Snapshot Before Updating | On | A ZFS snapshot of the system disk before each install, where the disk is on ZFS. |
| Quiet Times | None | When no host installs or restarts on its own. |
| Send A Weekly Summary | Off | Monday at 9:00 AM when on. |
| Flag A Check Older Than | 2 days | |
| Security Updates Reminder | 7 days | 0 turns it off. |
| Check For New Versions | On | Under **About**. Asks GitHub for the latest BmhDrives release twice a day. |

## Troubleshooting

**A drive is missing from a host.**
- Drives behind a RAID card or in a USB enclosure may not show up in the scan. Add them under **Extra Drives** on the host's page with their `smartctl` type, such as `/dev/sda:megaraid,0` or `/dev/sdb:sat`.
- Some USB enclosures don't pass SMART through at all.

**A new machine asks to join as a host that already exists.**
- It has the same machine id, usually because it was cloned from a template or copied from another disk. The request says which host it matches. Decline it, then give the machine its own id and run the install command again: on Linux, `sudo rm /etc/machine-id && sudo systemd-machine-id-setup`; for a Docker agent, give the copy its own `/state` volume.
- Approving it moves the existing host's key to the new machine.

**The Home Assistant app shows no drives.**
- Turn off **Protection Mode** in the app's **Info** tab, then restart the app.

**A host shows Disconnected.**
- Check that the agent is running: `systemctl status bmhdrives-agent` on Linux, or in Task Scheduler on Windows.
- Check that the host can reach the server's address and port.
- Read the agent's log: `/var/log/bmhdrives-agent.log` on Linux and macOS, `%ProgramData%\BmhDrives\Agent\agent.log` on Windows.

**Windows: "The underlying connection was closed: An unexpected error occurred on a send."**
- Copy the Windows command again from **Add Host**. Since 0.4.0, the command checks the server's certificate with a small compiled check. In older commands, the check was a PowerShell script block, which Windows PowerShell can run on a thread where it fails, and the download stopped before it began.
- Use **Windows PowerShell** (as administrator), not PowerShell 7.
- If it still fails, the BmhDrives log shows the reason, for example `HTTPS handshake with 10.0.0.25 failed: …`.

**A new host doesn't appear.**
- It's waiting for approval. Approve it at the top of the **Drives** or **Hosts** page. The agent's log says `waiting for approval`.
- If it isn't listed there, it may have been declined: look under **Declined** on the Hosts page and select **Allow Again**.

**Windows: "'""' is not recognized as an internal or external command", or "Cannot index into a null array".**
- Both came from installers before 0.5.0. Run the install command again: the agent now runs as `node.exe` directly, with its settings in `settings.json`, and a reinstall reads the old settings back safely.
- If the agent still doesn't start, the installer shows the scheduled task's result and the end of the agent's log, and the command to run the agent by hand to see the error.

**An agent shows Not Encrypted.**
- Run the install command from **Add Host** again on that host.
- With your own trusted certificate, **Update** on the Hosts page moves it to HTTPS too.

**Agents stopped connecting after the server was reinstalled.**
- The server made a new HTTPS key, so the pin changed. Restore a backup to bring the old key back, or run the new install command on each host.

**A drive's readings are days old.**
- It's asleep. By default a sleeping hard drive is read only the next time it spins. Its page says *Asleep* and shows when it was last read. To check it on a schedule, set **Wake Sleeping Drives Every** on its host's Settings tab.

**A scheduled self-test doesn't start.**
- A schedule set to **Wait For It** (the default) waits for a sleeping hard drive to spin up, and the drive shows **Waits For Spin-Up**. Start a self-test by hand and choose **Wake And Continue** to run it right away, or set the schedule to **Wait, Then Wake**.
- Apple's internal SSDs can't run self-tests.

## Remove an agent

Each host's page in BmhDrives has the command that removes its agent, under **Remove the agent**. It stops the agent and deletes its service, files, key and log. Then choose **Delete Host** on the same page to remove its drives and history from BmhDrives.

## Support

BmhDrives is free. If it saved a drive, or your data, you can [buy me a coffee](https://buymeacoffee.com/richardbmh). The link is also at the bottom of the app's sidebar.

## Credits

BmhDrives builds on [Scrutiny](https://github.com/AnalogJ/scrutiny) by Jason Kulatunga (MIT license). It uses Scrutiny's SMART attribute descriptions, its failure-rate thresholds from [Backblaze's drive statistics](https://www.backblaze.com/cloud-storage/resources/hard-drive-test-data), and its smartctl test data. See [NOTICE](NOTICE).

## License

MIT. See [LICENSE](LICENSE).

<sub>Made by [Bmh Smart Systems LLC](https://smartbmh.com/).</sub>

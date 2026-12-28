<p align="center"><img src="docs/logo.png" alt="BmhDrives" width="400"></p>

# BmhDrives

**Drive health and OS updates for every machine you own. Free and open source.**

BmhDrives watches the hard drives, SSDs and NVMe drives on your network, and the updates and known vulnerabilities of the machines they sit in. It grades each drive **Healthy**, **Replace Soon** or **Unhealthy** with the reasons in plain words, runs self-tests on a schedule, and tells you which drive to replace next. It installs OS updates on the hosts you allow, manually or on a schedule, and checks the new versions for known vulnerabilities first.

It runs on its own, in Docker, with Node.js, or as a Home Assistant app. Small agents report to it from Linux, Proxmox VE, TrueNAS, Unraid, Windows, macOS, Docker and Home Assistant, and from VMs, containers and VPSes for their updates.

## Overview

<p align="center"><img src="docs/live/drives.jpg" alt="The Drives page on a real setup: 17 of 18 drives healthy, a degraded pool on truenas and a pool 97% full, and one SSD to replace soon" width="900"><br><sub><b>Drives.</b> Every drive on every host, graded in plain words, with the one to look at first.</sub></p>

<table>
<tr>
<td width="50%"><img src="docs/live/drive.jpg" alt="A drive's page: healthy, its temperature, power-on time and a week of temperatures"><br><sub><b>A drive.</b> Its grade and why, trends, temperatures and wear over time.</sub></td>
<td width="50%"><img src="docs/live/host.jpg" alt="A TrueNAS host with a degraded pool and the drive at fault"><br><sub><b>A host.</b> Its drives, pools, volumes and bays, with the drive at fault named.</sub></td>
</tr>
<tr>
<td><img src="docs/live/updates.jpg" alt="The Updates page: a security score of 69 and the vulnerable hosts first"><br><sub><b>Updates.</b> Every host's updates and known vulnerabilities, worst first, with a security score.</sub></td>
<td><img src="docs/live/host-updates.jpg" alt="A Proxmox host's updates: its score, vulnerabilities and security checks"><br><sub><b>A host's updates.</b> Its score, what's waiting, and the security checks it fails.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshot-update-all.png" alt="Update All, testing one host first (demo)"><br><sub><b>Update All.</b> Many hosts in turn, testing one host first (demo).</sub></td>
<td><img src="docs/live/automatic-updates.jpg" alt="Automatic Updates on ten hosts"><br><sub><b>Automatic Updates.</b> Security updates every night, on the hosts you choose.</sub></td>
</tr>
<tr>
<td><img src="docs/screenshot-plan.png" alt="The Replacement Plan (demo)"><br><sub><b>Replacement Plan.</b> Which drive to replace next, with its warranty (demo).</sub></td>
<td><img src="docs/live/themes.jpg" alt="Eleven themes"><br><sub><b>Eleven themes,</b> eight dark and three light, and a layout for phones.</sub></td>
</tr>
</table>

<p align="center"><sub>Most screenshots come from a real home lab running BmhDrives, with serial numbers, addresses and keys blurred. The ones from the made-up demo in <code>tools/demo.mjs</code> say so.</sub></p>

## Contents

Start at Part 1 and stop when you have what you need. The first part takes about fifteen minutes.

**Part 1. Get started**
1. [Install the server](#1-install-the-server): [Docker](#docker-recommended), [Node.js](#nodejs) or [Home Assistant](#home-assistant-app)
2. [Sign in for the first time](#2-sign-in-for-the-first-time)
3. [Add your first host](#3-add-your-first-host)
4. [Five minutes more](#4-five-minutes-more): self-tests, a notification channel and a backup

**Part 2. Your drives**
- [The Drives page](#the-drives-page), [a drive's page](#a-drives-page) and [its SMART data](#smart-attributes)
- [Self-tests and schedules](#self-tests-and-schedules) and [burn-in for new drives](#burn-in-for-new-drives)
- [Grades](#grades) and [trends](#trends)
- [Hosts, pools and bays](#hosts-pools-and-bays)
- [The Replacement Plan](#the-replacement-plan) and [warranties](#warranty-and-drive-details)
- [Spares and warranty returns](#spares-and-warranty-returns), [failure rates by model](#failure-rates-by-model) and [power and spin-down](#power-and-spin-down)

**Part 3. Updates and security**
- [The Updates page](#the-updates-page) and [a host's updates](#a-hosts-updates)
- [Install updates manually](#install-updates-manually)
- [Update All](#update-all), with [Test One Host First](#test-one-host-first)
- [Automatic Updates](#automatic-updates)
- [The safety nets](#the-safety-nets): held updates, snapshots and quiet times
- [The security score](#the-security-score)

**Part 4. Stay informed**
- [Notifications](#notifications) and [the weekly summary](#the-weekly-summary)
- [Home Assistant](#home-assistant)
- [Prometheus and Grafana](#prometheus-and-grafana)

**Part 5. Run it well**
- [Users, roles and two-factor sign-in](#users-roles-and-two-factor-sign-in)
- [Backups](#backups)
- [Themes and phones](#themes-and-phones), [Activity](#activity) and [new versions](#new-versions)

**Part 6. Advanced**
- [Every platform's install command](#every-platforms-install-command)
- [VMs, containers and VPSes](#vms-containers-and-vpses), [the server's own machine](#the-servers-own-machine) and [TrueNAS](#truenas-updates)
- [How remote updates work](#how-remote-updates-work), [restarts and kernels](#restarts-and-kernels)
- [Drive care and sleeping drives](#drive-care-and-sleeping-drives)
- [Encryption](#encryption), [ports and connections](#ports-and-connections), [keeping agents up to date](#keeping-agents-up-to-date) and [security](#security)
- [Settings reference](#settings-reference)
- [Troubleshooting](#troubleshooting) and [removing an agent](#removing-an-agent)

[Support BmhDrives](#support-bmhdrives) · [Credits](#credits) · [License](#license)

## What it does

**For your drives**
- **Plain-word grades.** Every drive is Healthy, Replace Soon or Unhealthy, with each reason spelled out, for example *Reallocated Sectors Count: 8 more replaced sectors in 30 days (8 total)*, and what to do next.
- **Trends that look ahead.** From each drive's own history, BmhDrives works out when it will cross into a worse grade at its current pace: *Unhealthy in about 5 weeks at this pace*.
- **Self-tests from anywhere,** manually or on a schedule, without waking a sleeping hard drive unless you say so.
- **Burn in new drives** with a short self-test, a surface scan and a long self-test, and get a pass or fail.
- **A Replacement Plan** that lists every drive by when it will likely need replacing, with its warranty and the storage to buy.
- **Pools, RAID and bays.** ZFS pools and Linux RAID with their health, how full each volume is, and each host drawn as it looks, with every bay lit by its drive's health.
- **Rebuild watch.** A resilver or RAID rebuild shows how far it has got and about when it ends, and you're told when it's done.
- **Spares and warranty returns.** Keep a list of the drives on the shelf, see which one fits a drive to replace, and follow a return to its maker from To Send to Replaced.
- **Failure rates by model.** Each hard drive is compared with its model in Backblaze's published Drive Stats, so a model that fails often stands out before the drive does.
- **Power and spin-down.** How much of the time each hard drive sleeps, how often it spins up, and roughly what your drives draw and cost to run.

**For your machines**
- **Updates and vulnerabilities in one place.** Every host's waiting updates, which are for security, which known vulnerabilities (CVEs) affect it, and whether it needs a restart.
- **Install from BmhDrives** on hosts that allow it: one host, Update All in turn with a test host first, or Automatic Updates on a schedule.
- **Safety nets.** New versions are checked for known vulnerabilities before anything installs, Proxmox and other ZFS hosts can take a snapshot first, and quiet times keep installs out of your working hours.
- **A security score** for every host, from its updates and two dozen read-only checks of how it's set up.

**For you**
- **Notifications** by email, Discord, Telegram, ntfy, Gotify, webhook or Home Assistant, and **a weekly summary**.
- **Home Assistant devices** for every drive, with sensors and self-test buttons, if you use it.
- **Prometheus metrics** for Grafana dashboards, read with an API key.
- **Users and roles,** optional two-factor sign-in, an Activity log, encrypted backups and eleven themes.
- **Nothing listens on your hosts.** Agents connect out to the server over HTTPS pinned to its key, and never write to a drive unless the host allows a burn-in's write scan.

BmhDrives builds on the ideas and data of [Scrutiny](https://github.com/AnalogJ/scrutiny); see [Credits](#credits).

---

# Part 1. Get started

## 1. Install the server

The server keeps the database, grades the drives, runs schedules, sends notifications and serves the web app. It also reads the drives of the machine it runs on, so that machine needs no agent. Pick one way to run it.

### Docker (recommended)

You need a Linux machine, NAS or server with Docker and Docker Compose.

```sh
git clone https://github.com/richardbmh/bmhdrives.git
cd bmhdrives
docker compose up -d
docker compose logs bmhdrives | grep "setup code"
```

The last line prints an 8-digit **setup code**. Keep it for the next step, then open `http://THIS-MACHINE:8097`.

Good to know:
- The container reads the machine's own drives, so it runs privileged with `/dev` mounted. If it shouldn't, remove those lines from `docker-compose.yml` and set `LOCAL_DRIVES=off`.
- It also sets up updates for the machine it runs on (`HOST_UPDATES: auto` with `pid: host`). Remove both to keep the container away from the machine's processes; see [the server's own machine](#the-servers-own-machine).
- Everything lives in the `data` folder next to `docker-compose.yml`: the database, the HTTPS key and the nightly backups.
- **To update BmhDrives**, run `git pull && docker compose up -d --build`.

### Node.js

You need Node.js 22.13 or newer and smartmontools 7 or newer:

```sh
git clone https://github.com/richardbmh/bmhdrives.git
cd bmhdrives/bmhdrives/web && npm ci && npx vite build
cd ../server && npm ci --omit=dev && sudo npm start
```

`sudo` is needed only to read this machine's own drives. With `LOCAL_DRIVES=off`, any user can run it. The setup code is printed in its output.

### Home Assistant app

Use this if you run Home Assistant OS or Supervised and want BmhDrives inside it. BmhDrives doesn't need Home Assistant, and Docker works alongside Home Assistant too.

1. **Open Settings, then Apps.**

   <img src="docs/ha-install-1-apps.png" alt="Home Assistant's Settings, with Apps selected" width="560">

2. **Select Install app**, at the bottom right.

   <img src="docs/ha-install-2-install-app.png" alt="The Install app button" width="280">

3. **Open the ⋮ menu at the top right, and select Repositories.**

   <img src="docs/ha-install-3-repositories.png" alt="The menu with Check for updates, Repositories and Registry credentials" width="280">

4. **Add** `https://github.com/richardbmh/bmhdrives`, then close the window once it's in the list.

   <img src="docs/ha-install-4-added.png" alt="The BmhDrives repository in the list of repositories" width="280">

5. **Search for BmhDrives** and pick the **BmhDrives** app.

   <img src="docs/ha-install-5-search.png" alt="Two apps found: BmhDrives and BmhDrives Agent" width="560">

   - **BmhDrives** is the server. Pick it to run BmhDrives inside Home Assistant.
   - **BmhDrives Agent** is only for when the server runs somewhere else, such as in Docker. It sends this Home Assistant machine's drives to that server.

6. **Select Install.** Then, in the app's **Info** tab, turn off **Protection Mode** (reading drives needs raw access to them), make sure **Show in sidebar** is on, and select **Start**.
7. **Open Drives in the sidebar.** Home Assistant signs you in.

To update, open the app in **Settings → Apps** and select **Update** when one is offered. Home Assistant's own backups include the app and its data.

## 2. Sign in for the first time

**With Docker or Node.js**, open `http://THIS-MACHINE:8097`:

1. The browser moves to `https://THIS-MACHINE:8443` and warns that the certificate isn't trusted. That's BmhDrives' own certificate, made on first start; accept it, or see [Encryption](#encryption) to avoid the warning.
2. **Set Up BmhDrives** asks for the **Setup Code** from the log, then a **Username**, **Your Name** and a **Password** of at least 8 characters, twice. The code is there so that nobody else on your network can claim the server first.
3. You land on **Drives**. The server's own drives appear after its first reading, within a minute or two.

Or set `ADMIN_PASSWORD` (and `ADMIN_USERNAME`, `admin` by default) before the first start. That account must choose a new password at its first sign-in.

**In the Home Assistant app**, open **Drives** in the sidebar. There's no password to make: the first Home Assistant administrator to open it becomes BmhDrives' administrator, and everyone after joins as a viewer. To make the first administrator another way, set `admin_password` in the app's **Configuration** tab before the first start.

## 3. Add your first host

A **host** is any machine BmhDrives watches. The server's own machine is already one. For every other machine, you run one command on it, then approve it.

<p align="center"><img src="docs/live/add-host.jpg" alt="Add Host: nine systems to pick from, the server's address, Encrypt With HTTPS, Remote Updates, and the one command to copy" width="900"></p>

1. Open **Hosts → Add Host**.
2. **Pick what the host runs:** Linux, Proxmox VE, a VM, CT or VPS (updates only), macOS, Windows, Docker, TrueNAS, Unraid or Home Assistant.
3. **Check the BmhDrives Address.** It's the address the host uses to reach the server; use the IP address if names don't resolve on your network. Leave **Encrypt With HTTPS** on.
4. **Choose Remote Updates.** **Allow** (the default) lets BmhDrives install this host's OS updates when you ask. **Ask On The Host** asks whoever runs the command. **Don't Allow** makes it report only. You can change this later.
5. **Copy the command and run it on the host.** On Linux and Proxmox, run it as root (on Proxmox, in the node's **Shell**). On Windows, in Windows PowerShell as administrator. On macOS, in Terminal as yourself. Docker, TrueNAS and Home Assistant get their own steps on the page.
6. **Approve it.** Within seconds a card appears at the top of Drives, Hosts and Add Host, such as **pve-01 wants to join BmhDrives with 4 drives**, with what it runs and the address it asked from. Select **Approve**.

The host and its drives appear right away. **You should now see** the host on **Hosts**, its drives on **Drives**, and its updates on **Updates** once it has checked them.

<p align="center"><img src="docs/live/hosts.jpg" alt="Hosts: 13 hosts, all connected and encrypted, two needing a hand: a TrueNAS with a degraded pool and a Home Assistant agent to update" width="900"></p>

Why the approval? The command carries an **Enrollment Token** (`bde_…`) that only lets a machine *ask* to join. Nothing joins until an administrator says yes, and each approved host gets its own **Agent Key** (`bda_…`). **Decline** keeps a machine out; it's listed under **Declined**, where **Allow Again** lets it ask again. The command also carries the server's **key pin**, so the agent talks only to your server. See [every platform's install command](#every-platforms-install-command) for the details of each system.

Repeat for each machine. A Proxmox cluster needs the command once on each node; its VMs and containers can join too, for their updates alone (see [VMs, containers and VPSes](#vms-containers-and-vpses)).

## 4. Five minutes more

These three steps make BmhDrives look after things without you.

**Schedule self-tests.** Open **Schedules** and select **Add Recommended Schedules**: a short self-test every Sunday at 3:00 AM and a long one every 3 months on the first Saturday at 1:00 AM, on all drives. Both wait for a sleeping hard drive to spin up on its own. See [Self-tests and schedules](#self-tests-and-schedules).

**Get notified.** Open **Settings → Notifications → Add Channel**, pick Email, Discord, Telegram, ntfy, Gotify, a webhook or Home Assistant, and select **Save And Send Test**. The important notifications are ticked for you. See [Notifications](#notifications).

**Back up.** Open **Settings → Backups**, select **Download Backup** and give it a password. Keep the file somewhere other than this server. BmhDrives also keeps a backup each night. See [Backups](#backups).

When you have another minute: draw your bays on each host's page with **Edit Bays**, fill in warranties on each drive's **Details & Warranty** tab, and check **Settings → About**, which compares your settings with the recommended ones.

---

# Part 2. Your drives

The sidebar has **Drives**, **Updates**, **Hosts**, **Schedules** and **Activity**, each with a count when something needs you. Below them are **Buy Me A Coffee**, **Settings**, and your name, which opens **Account** and **Sign Out**. Every page updates by itself as reports come in.

## The Drives page

The home page tells you first whether any drive needs you, and where to start.

- **The line under the title** names the one thing to look at first, such as *One drive needs attention. Start with Patriot P210 128GB on truenas.*
- **Pool cards** at the top say when a ZFS pool or RAID array is degraded or nearly full, with a link to its host.
- **The health bar** shows how many drives are healthy, with any to replace soon or that are unhealthy.
- **The list** puts **Needs Attention** first: every drive that isn't Healthy, with its first reason, and Healthy drives that are **Trending Worse**. Then come the rest, with host, health, temperature, size, power-on time and last self-test.
  - **Search Drives** finds a drive by name, model, serial, device, host or location. Press `/` to jump there and `Esc` to clear it.
  - **All**, **Needs Attention**, **HDD**, **SSD** and **NVMe** narrow the list. Select a column heading to sort.
- **Bays** shows every host whose bays you've drawn, and **Recent Activity** the latest notifications.
- **Replacement Plan** and **Read All Now** are at the top right. Read All Now asks every host for a fresh reading.

A VM's own virtual disks (QEMU, VirtualBox, VMware, Hyper-V) are listed apart, under **Virtual Disks**: they have no SMART data of their own and don't count toward the health.

## A drive's page

<p align="center"><img src="docs/live/drive.jpg" alt="A WD Red 4 TB on stanley: Healthy since Dec 22, trends too early to tell, 29 °C, 5 years 2 months powered on, 183 power cycles, SMART health check passed, and a week of temperatures" width="900"></p>

Select a drive to open it. At the top are its model, kind, size, device and serial, with **Read Now**, **Run Short Self-Test** and **Run Long Self-Test**. Six tabs follow:

- **Overview**: the grade with every reason, **Trends** (where the drive is heading), the temperature and the highest seen, power-on time, power cycles, the drive's own SMART health check, and two charts: **Temperature** over a day, week, month or year, and **Wear And Errors** (reallocated, pending and uncorrectable sectors and cable errors, which most often come before a failure; flat lines are good).
- **Attributes**: every SMART attribute (see below).
- **Self-Tests**: the drive's own self-test log and every test BmhDrives ran, who or which schedule started it, and the result.
- **Details & Warranty**: name, location, purchase date, seller, price, warranty and notes.
- **Notifications**: everything that happened to this drive.
- **Raw Output**: the full `smartctl` JSON, exactly as the drive reported it.

### SMART attributes

<p align="center"><img src="docs/live/attributes.jpg" alt="The Attributes tab: each SMART attribute with its status, value, normalized and worst values, threshold and failure rate" width="900"></p>

Each attribute shows its value, normalized value, worst value and threshold, a status (**OK**, **Watch** or **Failing**) and, where there's data, the yearly failure rate that Backblaze's drive statistics show at that value. Select one for its history and what it means. Any attribute can be ignored on one drive, for models that report it oddly.

## Self-tests and schedules

A self-test asks the drive to check itself.

| | Short self-test | Long self-test |
|---|---|---|
| What it does | Checks the electronics and reads a sample of the surface | Reads every sector |
| How long | About 2 minutes | Several hours; the drive gives its own estimate |
| Wear | Light | Heavy: heat and hours of reading |
| How often | Weekly or monthly | Every 3 to 4 months |

**Manually:** select **Run Short Self-Test** or **Run Long Self-Test** on a drive's page (operators and administrators). The drive shows **Testing** with its progress, and you can stop it. When it ends, a notice at the bottom left says whether it **passed**, **failed** or **stopped**, on whatever page you're on, and the result goes to the **Self-Tests** tab. A failed test makes the drive Unhealthy and sends a notification.

<p align="center"><img src="docs/screenshot-test-results.png" alt="Three notices at the bottom left (demo): a short self-test passed, one failed and one stopped" width="900"></p>

<p align="center"><img src="docs/live/self-tests.jpg" alt="A drive's Self-Tests tab: short and long tests that passed, one run manually from a schedule, and older ones the host stopped" width="900"></p>

**On a schedule:** open **Schedules**.

<p align="center"><img src="docs/live/schedules.jpg" alt="Schedules: a quarterly long self-test and a weekly short one, on all drives, with their next and last runs, Run Now and a switch" width="900"></p>

Each schedule has a kind (short or long), a frequency (daily, weekly, or every 1 to 12 months on a date or the first chosen weekday), its drives (all, chosen hosts, kinds of drive or single drives), and a switch. **Add Schedule** makes one; select one to change it.

<p align="center"><img src="docs/screenshot-add-schedule.png" alt="Add Schedule (demo): short or long, daily, weekly or monthly, all drives or chosen ones" width="700"></p>

Each schedule also chooses **When A Hard Drive Is Asleep**:
- **Wait For It** (the default, and recommended): the test waits for the drive to spin up on its own, and is skipped if it stays asleep for 7 days.
- **Wait, Then Wake**: the same, but after 1 to 6 days (you choose) BmhDrives wakes it.
- **Wake It Now**: the test wakes the drive and runs on time.

A test you start manually on a sleeping drive asks first: **Wake And Continue**, or **Stop**. A drive that's already testing is skipped, so schedules never stack. A run missed by more than 2 hours while BmhDrives was off waits for its next time.

## Burn-in for new drives

Before a new drive holds data, burn it in: open its **Self-Tests** tab and select **Start Burn-In** (operators and administrators). It runs, one after the other:

1. a **short self-test**
2. a **surface scan**, if you choose one
3. a **long self-test**

| Surface Scan | What it does | Erases the drive |
|---|---|---|
| **None: Self-Tests Only** | Only the two self-tests | No |
| **Read-Only** | Reads every block | No |
| **Write, One Pass** | Writes random data to every block and reads it back | **Yes** |
| **Write, Four Patterns** | Writes and reads back four patterns: the most thorough, and about four times as long | **Yes** |

The burn-in **fails** if a step fails or a block reads back wrong, or if the drive gets new reallocated, pending or uncorrectable sectors, or new NVMe media errors, on the way. New interface (CRC) errors, usually a cable, a run hotter than the drive's temperature limit, and bad sectors it already had are noted, and it can still pass. The Self-Tests tab shows each step with its progress and then the result, line by line. **A burn-in passes, fails or stops** sends a notification to your channels when it ends: it's ticked for new channels, and was turned on for the ones you had when you updated to 1.0.17. While a burn-in runs, no other self-test starts on that drive, and **Stop Burn-In** stops it.

**The write scan erases everything on the drive.** Only an administrator can start one, with their password and the drive's serial number typed in. BmhDrives refuses it on a drive its host's last report shows in a pool or array or mounted, and the host checks again just before it writes: it refuses a drive with anything mounted, part of a ZFS pool, RAID array, LVM or an encrypted volume, used as swap, or held by the system, and a drive whose serial number isn't the one you chose (a name like `/dev/sdb` can move to another drive after a restart). If an old drive still carries an earlier pool's label, clear it with `wipefs` first.

Surface scans use `badblocks` (part of e2fsprogs, on almost every Linux system) and run on Linux: on BmhDrives' own machine, or on a host with agent 1.0.12 or newer. **A machine must allow write scans itself**, so a BmhDrives server someone took over can't wipe your drives: on an agent's host, add `BMHDRIVES_WRITE_SCANS=allow` to `/etc/bmhdrives-agent.env` (or the container's environment) and restart the agent, or turn on `write_scans` in the Home Assistant agent app. On BmhDrives' own machine, set `WRITE_SCANS=allow` (or turn on `write_scans` in the Home Assistant app) and restart it. Read-only scans need nothing set. They need a drive the host reads directly, not one behind a RAID card. A hard drive's scan takes about a day per 12 TB per pass, so a four-pattern write scan of a large drive takes over a week. If the agent or the machine restarts during a scan, the burn-in stops and says so.


## Grades

**Unhealthy**: back up the data and replace the drive. A drive is Unhealthy when:
- its own SMART health check failed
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

Some values only mark an attribute **Watch**, without changing the grade: a value where 10% to 20% of drives fail within a year, or a value no drive in the statistics had (often a vendor packing several counters into one number). Grades are worked out again at every reading, so a drive that recovers, for example when cable errors stop, goes back to Healthy.

## Trends

<p align="center"><img src="docs/screenshot-trends.png" alt="A drive's trends (demo): reallocated sectors rising, Unhealthy in about 5 weeks at this pace" width="900"></p>

The grade says how a drive is now. **Trends** say where it's heading, from its own history of up to 180 days:

| Trend | What it looks at | Example |
|---|---|---|
| **Life used rising** | SSD and NVMe wear over up to 6 months | *0.9% a month (now 7%). At this pace it reaches 90% (Replace Soon) in about 8 years.* |
| **Damage rising** | Reallocated, pending and uncorrectable sectors, uncorrectable errors and spin retries; NVMe media errors; SAS grown defects | *8 more in the last 30 days (now 8). At this pace it reaches 17, where 24% of drives fail within a year (Unhealthy) in about 5 weeks.* |
| **Running warmer** | The last 7 days against the 30 days before | *Running 5 °C warmer than the month before.* |
| **Close to its heat limit** | The hottest reading of the last 7 days, within 3 °C of the limit | |
| **Nearing the age limit** | Power-on time, when an age limit is set | *Reaches 5 years of power-on time in about 2 months.* |

The pace is measured and extended in a straight line. A trend is a warning when damage is growing, the next grade is due within 90 days, or the drive runs close to its heat limit. A trend never changes the grade: real drives don't always keep a steady pace. A new warning trend sends a notification, at most once in 30 days for each drive and trend.

Trends need history: a drive with less than two weeks says it's too early to tell. Temperature trends need about five weeks, and SSD wear a month or a change of at least two points.

## Hosts, pools and bays

<p align="center"><img src="docs/live/host.jpg" alt="A TrueNAS host's page: the TheWarehouse pool degraded, with the drive at fault, and its ten drives with their health, temperature and last self-test" width="900"></p>

Select a host on **Hosts** to open it. Its page shows what it runs, its processor, memory and uptime, then three tabs:

- **Drives**: its drives with their warranties, then **Pools And Arrays** (ZFS pools and Linux RAID with their health, member drives and last scrub or rebuild), **Volumes** (how full each is) and **Bays**. A pool or array that turns degraded shows at the top of the Drives page with the drive at fault, and sends a **Pool Degraded** notification.
- **Updates** (operators and administrators): see [Part 3](#part-3-updates-and-security).
- **Settings** (administrators): its agent (version, connection, memory, with **Update**), its own reading options, drives behind a RAID card (**Extra Drives**, such as `/dev/sda:megaraid,0`) and **Skip These Drives**, and **Manage**: **Turn Off**, **Replace Agent Key**, **Delete Host** and the command to remove the agent.

<p align="center"><img src="docs/screenshot-host-settings.png" alt="A host's Settings tab (demo): its agent with Update, its reading options, and Turn Off, Replace Agent Key and Delete Host" width="900"></p>

**Rebuilds.** While a ZFS pool resilvers or a Linux RAID array rebuilds, a line at the top of the Drives page and of the host's page says how far it has got and about how long is left, with a bar under its pool: *The tank pool on garage-nas: resilvering, 42% done, about 3 hr 10 min left*. The estimate is the host's own (zpool's *to go*, mdadm's *finish*) with agent 1.0.13 or later; with an older agent, BmhDrives works it out from how fast the percent moves between readings, after five minutes. When the rebuild ends, a **Rebuild Finished** notification says how long it took, how many errors it found and whether the pool is healthy again. A scrub or a RAID check shows its progress too, but its end isn't news.

**Bays.** **Edit Bays** on a host's page draws the machine as it looks. Pick a preset (a desktop NAS with 2 to 8 bays, a 1U to 4U rack, or a PC) or set the bays yourself: how many, how many per row, upright or flat trays, 3.5″ or 2.5″, numbering and M.2 slots. Then click each bay and choose its drive (check the serial on the drive's label), or use **Fill Empty Bays In Order**.

| Light | Meaning |
|---|---|
| Green | Healthy |
| Amber | Replace Soon |
| Red, blinking | Unhealthy, or missing |
| Blue | Self-test running |
| Off | Empty |

A drive's page then names its bay, and notifications end with where it is, such as *Location: Bay 4 of garage-nas*, so you know which tray to pull.

## The Replacement Plan

<p align="center"><img src="docs/screenshot-plan.png" alt="Replacement Plan (demo): two drives to replace now, one under warranty, one within a year, then later ones by date" width="900"></p>

**Replacement Plan**, at the top of the Drives page, lists every drive by when it will likely need replacing:

- **Replace Now**: drives that are Unhealthy or Replace Soon, and drives a pool or array marks as failing, even when their own health reads fine.
- **Past 5 Years Of Use**: hard drives powered on longer than that, when failure rates climb. Worth planning for, not urgent. (The number follows the **Age Limit** in Settings, when set.)
- **Within A Year** and **Later**: dated by a trend that reaches a worse grade at its current pace, or by when a hard drive reaches 5 years of use.
- **No Estimate Yet**: drives with nothing to go on yet.

Each row shows why, and the warranty, with **Claim Under Warranty** when a drive will likely need replacing while it's still covered. The line at the top sums it up, and drives with the same model show their device so you can tell them apart.

## Warranty and drive details

Each drive's **Details & Warranty** tab holds a **name** (such as *Tank A*, shown instead of the model everywhere), a **location**, the **purchase date**, **seller** and **price**, the **warranty** in months or as an end date, and **notes**. When a warranty ends within the **Warranty Reminder** (30 days by default), the drive gets a badge with the days left and a **Warranty** notification goes out once.

## Condition report for selling a drive

**Condition Report** at the top of a drive's page makes a one-page summary for a buyer: the model and size, power-on time and power cycles, temperature, the grade and the drive's own SMART health check, the last self-test and whether it passed, a burn-in if it had one, the sector and error counts (reallocated, pending and uncorrectable sectors, or an NVMe drive's media errors), an SSD's life used, the firmware, the warranty, and when the drive was read. **Download Image** saves it as a PNG to post with a listing; **Download PDF** saves it as a one-page PDF (A4, or US Letter where that's the usual paper).

It's meant to be shared, so it leaves out the machine the drive is in, its device name, its pools and arrays, and your label, location, notes and price. The serial number shows only its last four characters unless you turn on **Show Full Serial Number**, which a buyer may want to check the warranty. Anyone who can see the drive can make one. The report shows the drive as it read then: run a long self-test first if you want it to show a recent one.

## Spares and warranty returns

**Spares**, in the sidebar, keeps two lists. Operators and administrators can change them; viewers see them.

- **On The Shelf**: the drives you keep ready, with their model, serial number, kind, size, where they are, and when and where you bought them. **Add Spare** adds one. When a host puts a drive with a spare's serial number in a pool or array, or mounts it, the spare moves to **In Use** by itself, with a link to the drive. Plugged in only (for a burn-in, say), it stays on the shelf, and the **New Drive** notification says it's a spare. Serial numbers match whatever their case and spaces. **Back On The Shelf** undoes that.
- **Warranty Returns**: a drive on its way back to its maker. Start one with **Start A Return** here, or from a drive's **Details & Warranty** tab, which fills in its model, serial number and why. Each return moves through **To Send**, **Sent**, **Received By Maker**, **Replacement Shipped** and **Replaced** (or **Refused**), and keeps each step's date, the return number, both tracking numbers and the replacement's serial number. When a host reports the replacement, the return is marked **Replaced** by itself. Marking it Replaced yourself can put the replacement on the shelf as a spare.

The **Replacement Plan** names the spare that fits each drive to replace now: the same kind, at least as large, the smallest such first, each spare offered once. Removing a spare or a return only removes the record: BmhDrives never touches a drive here.

## Failure rates by model

Backblaze publishes how often each hard drive model fails in its data centre. BmhDrives carries their lifetime table (through September 30, 2026: 27 models, 368,310 drives, a 1.41% yearly failure rate across all of them) and compares each of your hard drives with its model, matched by the model number smartctl reads:

- **Fails often**: the model failed at least twice as often as Backblaze's average. The drive's page says so, with the figures, and the Drives page marks it *Model fails often* under its health. Keep backups current and a spare at hand.
- **Reliable**: under half the average.
- **Near the average**, or **too few drives to compare yet** (fewer than a million drive-days in the table).

It never changes a drive's grade, since it's about the model, not your drive. Most consumer and NAS models (WD Red, IronWolf) aren't in Backblaze's fleet, so they show nothing. The figures are Backblaze's (see [Credits](#credits)); to bring in a newer table, see `tools/backblaze-rates.mjs`.

## Power and spin-down

A hard drive's **Overview** tab shows **Power**: how much of the last 7 days it was asleep, how many times a day it spins up (from its own Start/Stop Count), its estimated draw and what it costs a month. The Drives page adds up the draw and the cost for all your drives and counts the hard drives asleep now.

- **Asleep** is known only where BmhDrives leaves sleeping drives asleep (**Leave Sleeping Drives Asleep**, on by default, or the host's own setting): a reading then tells awake from asleep without waking the drive. Elsewhere a drive is counted as always spinning.
- **Spin-ups**: more than about 24 a day is marked as often, since each one wears a drive a little. A longer spin-down time on the host usually helps.
- **Draw and cost** are estimates from **Settings → General → Power**: 6 W for a 3.5-inch hard drive spinning and 0.8 W asleep (a 2.5-inch one counts as a third), 1.5 W for an SSD and 3 W for an NVMe SSD, and your **Electricity Price** per kWh in your currency. Costs show once the price is set.
- **Tell Me When A Hard Drive Stays Spinning For** (off by default) sends a notification when a watched hard drive hasn't spun down in that many days, once until it sleeps again. Turn it on if your hosts spin their drives down.

---

# Part 3. Updates and security

Each agent checks its machine's updates with the system's own tools: every 6 hours by default, or when you select **Check Again**. Operators and administrators see the results; viewers don't, since they say which hosts are vulnerable.

## The Updates page

<p align="center"><img src="docs/live/updates.jpg" alt="The Updates page on a real setup: a security score of 69, grade C, up 18 in 3 days, and nine hosts with an exploited vulnerability that has no fix yet" width="900"></p>

- **The line under the title** says what's most urgent and where to start.
- **The Security Score** of all your hosts: its grade, how it moved, and what it will be once everything is installed.
- **The hosts, worst first:** **Vulnerable** (exploited, then critical, then the lowest score), **Updates Waiting**, **Needs A Hand** (a restart, an old agent or a first check), **Not Checked**, and **Up To Date**, folded away. Each row has the host's grade and what it would become, what's waiting, and **Install**, or why there's none (**Allow On Host**, **Install In TrueNAS**, **Update Agent**).
- **Search, type and grade filters** combine, and stay in the address, so a filtered list can be bookmarked (`#/updates?type=vm&grade=D,F`).
- **The eye** at the end of a row is a quick look at that host, with **Install Updates…** and **Open Updates**.
- At the top: **Check Again**, **Automatic Updates**, and **Install … On N Hosts…** ([Update All](#update-all)) when updates are waiting.

<p align="center"><img src="docs/screenshot-updates-drawer.png" alt="The quick look at a host (demo): its score 45 rising to 87, one exploited and two high vulnerabilities, three security updates of eight, a restart needed, and Install Updates" width="900"></p>

What each system reports:

| System | Updates | Vulnerabilities | Install from BmhDrives |
|---|---|---|---|
| Debian, Ubuntu, Raspberry Pi OS | APT, with security updates from the security repository | osv.dev | Yes |
| Proxmox VE | APT (`dist-upgrade`, as Proxmox needs) | osv.dev, for the Debian packages | Yes |
| Fedora, RHEL, Rocky, Alma | DNF, with its security advisories | DNF's advisories | Yes |
| Alpine | APK | osv.dev | Yes (all updates) |
| Arch, openSUSE | `checkupdates` (pacman-contrib), zypper | | No, report only |
| Windows 10, 11, Server | Windows Update (no drivers or feature upgrades) | Windows Update's CVEs | Yes |
| macOS | Software Update | | Only those that need no restart |
| TrueNAS, Unraid | Their own system updates | | No: they update themselves |
| Home Assistant, with the BmhDrives app | Core, OS, Supervisor and apps | | Yes, once allowed in the app |
| Home Assistant with only the agent app; the Docker agent | Not checked: a container can't see its host's packages | | No |

**Vulnerabilities** come from [osv.dev](https://osv.dev) for Debian, Ubuntu and Alpine. BmhDrives sends package names and versions, never a host name, and keeps the answers a day. CISA's [Known Exploited Vulnerabilities](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) list, fetched daily, marks the ones attackers use. Each vulnerability shows whether a fix is out and whether it's among the updates waiting. Both lookups can be turned off in Settings.

## A host's updates

<p align="center"><img src="docs/live/host-updates.jpg" alt="A Proxmox host's Updates tab: score 55, grade D, nothing waiting, one exploited vulnerability with no fix yet, no restart needed, and 13 of 18 security checks passed" width="900"></p>

A host's **Updates** tab has:
- its **Security Score**, **Updates Waiting**, **Urgent Vulnerabilities** and whether a **Restart** is needed, with **Check Now**
- its **Security Checks**, each with why it matters and how to fix it (see [the security score](#the-security-score))
- the **Updates Waiting**, its **Vulnerabilities** and its **Update History**, with each run's full output
- **Remote Updates**: whether BmhDrives may install here, its Automatic Updates schedule, and **Show On The Updates Page**

<p align="center"><img src="docs/live/remote-updates.jpg" alt="The bottom of a host's Updates tab: vulnerabilities with no fix yet, three Update All runs that installed, and Remote Updates with Install From BmhDrives on" width="900"></p>

## Install updates manually

A host takes updates from BmhDrives only when it's allowed in two places: **on the machine** (Remote Updates: Allow in the install command, the default) and **in BmhDrives** (**Install From BmhDrives** under its Remote Updates, on for new hosts). See [how remote updates work](#how-remote-updates-work) to change either.

1. On the Updates page, select **Install** beside the host, or open it and select **Install Updates…**.
2. Choose **Security Updates** or **All Updates**, and whether to **Restart If Needed**.
3. Read the check of the new versions: what the update fixes, and whether the new versions still carry, or newly bring, a known vulnerability.
4. Type the host's name to confirm. Installing takes no password, but allowing installs on a host does.
5. Watch the output stream into **Update History**. Updates can't be stopped once they start.

<p align="center"><img src="docs/screenshot-update-now.png" alt="Installing updates on a VPS (demo): the new versions checked first, fixing three known vulnerabilities, with none in the new versions" width="600"></p>

When nothing is waiting but a restart is needed, the button reads **Restart…**, and restarts the host without running the package manager. **Restart If Needed** restarts a minute after the updates, only when they need it; on Proxmox, running VMs and containers shut down cleanly first, and those set to start at boot start again.

<p align="center"><img src="docs/screenshot-update-run.png" alt="An update run's output (demo): an automatic run on a Proxmox container" width="900"></p>

## Update All

**Install … On N Hosts…** on the Updates page updates many hosts in one run. Pick:

- **Security Updates** or **All Updates**, and which hosts: all, or machines, VMs or containers only. Hosts that can't take updates are listed with why.
- **At A Time**: one host at a time (the safest), or 2, 3 or 5.
- **Stop At The First Failure**, and **Restart If Needed**.

The line at the bottom says what will happen, in order, before you type the number of hosts to confirm.

### Test One Host First

<p align="center"><img src="docs/screenshot-update-all.png" alt="Update All (demo): security updates on three hosts, one at a time, testing office-pc first and waiting 2 hours, stopping at the first failure" width="700"></p>

Turn on **Test One Host First** to update one host, wait, and do the rest only if it came back well:

- **Test On**: the host to try first (it picks the one with the fewest updates waiting).
- **Then Wait**: 1, 2, 4 or 8 hours, a day, or until it reports again.

The rest start only if that host installed its updates and has reported since. If it fails, or doesn't report within two hours of the wait, the rest don't start and you're notified. A bad update stops at one host.

## Automatic Updates

<p align="center"><img src="docs/live/automatic-updates.jpg" alt="Automatic Updates: Security, Every Night picked, ten hosts ticked, and three that can't take updates from here" width="900"></p>

**Automatic Updates** on the Updates page sets one schedule on the hosts you choose:

- **Security, Every Night** (3:00 AM, no restarts)
- **Security, Every Night, Restart If Needed**
- **All, Every Sunday, Restart If Needed**
- **Custom**: security or all, every day, week or month, at a time you set
- **Turn Off**

Each host keeps its schedule on its own Updates tab afterwards, where you can change it for that host alone. A run skips a host with nothing to install, and says why it skipped one it couldn't update. A run missed by more than 3 hours while BmhDrives was off (counted from the end of a quiet time that held it) waits for its next time, so a 3:00 AM install and restart doesn't happen at midday. Times are the server's time. Home Assistant's own updates install manually only, never on a schedule.

## The safety nets

<p align="center"><img src="docs/live/settings-updates.jpg" alt="Settings, Updates: osv.dev lookups, exploited marks, checking every 6 hours, hold updates that bring a known exploited vulnerability, Snapshot Before Updating on, Quiet Times, and the Weekly Summary" width="900"></p>

Under **Settings → General → Updates**:

- **Hold Updates That Bring.** Before anything installs, manually, with Update All or on a schedule, BmhDrives asks osv.dev about the **new versions** (Debian, Ubuntu and Alpine). A run holds back when they would bring in a vulnerability at the level you pick: a known exploited one (the default), exploited or critical, or exploited, critical or high. Nothing installs; the run names what it found and you're notified. **Also Hold For Ones Already Installed** holds when the new versions still carry one (on Debian this can hold most updates, since many holes have no fix yet). **Install Anyway** in the install window goes ahead.
- **Snapshot Before Updating** (off by default). On a host whose system disk is on ZFS, such as Proxmox installed on ZFS, BmhDrives can take a snapshot just before installing. When you install on one host, the Take a Snapshot First switch chooses each time, and this setting sets whether it starts on. Update All and scheduled updates follow this setting. Its name shows in the run's output, with the command to roll back, such as `zfs rollback -r rpool/ROOT/pve-1@bmhdrives-20261224-221000`. Run it from a rescue shell with the pool imported, never on the running system, then restart. On Proxmox a rollback also takes `/etc/pve` (VM and container settings) back to that time, and a kernel installed since stays on the boot partition: run `proxmox-boot-tool refresh` once it's up. A run with nothing to install takes no snapshot, so it doesn't push out a useful one. It keeps its 3 newest snapshots of each system disk and never touches yours. If the snapshot can't be taken, nothing installs. Containers install without one, since only their host can take it. Needs agent 1.0.9 or newer.
- **Quiet Times.** Hours, on the days you choose (every day, weekdays, weekends or chosen days), when no host installs or restarts on its own, such as work hours or the evening. Scheduled updates that come due wait until it ends, and so does the rest of an Update All that tests one host first. An install you start manually still runs, and the Updates page says when a quiet time is on.
- **Check Every Host For Updates**: Every Hour, Every 6 Hours, Twice A Day, Every Day, or Custom (every so many hours, or up to 8 set times).
- **Security Updates Reminder**: a notification when security updates have waited this long (7 days by default).

## The security score

Every host that checks its updates gets a **score from 0 to 100** and a grade (A from 90, B from 80, C from 65, D from 50, then F). It starts at 100; each failed check takes its points off, and one that could be better takes half.

| Check | Points | On |
|---|---|---|
| No known exploited vulnerabilities (CISA's list) | 25 | All |
| No security updates waiting, and none waiting over a week | 12 + 8 | All |
| No critical vulnerabilities with a fix; no high ones with a fix | 12; 6 | All |
| No restart waiting; agent current and over HTTPS; checked in the last two days | 4; 3; 3 | All |
| Every account has a password or is locked; only root has user id 0 | 15; 15 | Linux |
| SSH doesn't take root's password; refuses empty passwords; uses keys | 10; 10; 5 | Linux |
| Firewall on | 8 | Linux, Windows, macOS |
| Memory address randomization on; AppArmor or SELinux enforcing; clock in sync | 8; 4; 2 | Linux |
| Security updates install on their own (Automatic Updates count) | 5 | All |
| Microsoft Defender on; SMBv1 off; User Account Control on; BitLocker | 12; 10; 8; 5 | Windows |
| System Integrity Protection on; Gatekeeper on; FileVault | 10; 8; 5 | macOS |

The checks only read, with fixed commands such as `sshd -T`, `ufw status`, `Get-MpComputerStatus` and `fdesetup status`, and send yes or no and counts, never a password hash or an account name. Containers skip the checks that belong to their host. All hosts together get the average, with the lowest host counted twice so one weak host isn't hidden. **Biggest Wins** lists what installing the waiting updates would add.

---

# Part 4. Stay informed

## Notifications

<p align="center"><img src="docs/live/notifications.jpg" alt="Settings, Notifications: a Telegram channel that sends 19 notifications, last sent 14 minutes ago, and the history of agent updates" width="900"></p>

Administrators add channels under **Settings → Notifications → Add Channel**:

| Channel | What you need |
|---|---|
| **Email** | The mail server, port, security (TLS, STARTTLS or none), sign-in, and the From and To addresses |
| **Discord** | A channel's webhook URL |
| **Telegram** | A bot token from @BotFather, and a chat ID or `@channel`. **Find My Chat** fills in the chat once you've messaged your bot |
| **Home Assistant** | A notify action such as `notify.mobile_app_pixel_9`, or `persistent_notification`, through the connection under **Settings → Connections → Home Assistant** (the Home Assistant app sets it up for you) |
| **ntfy** | The server (`https://ntfy.sh` or your own) and a topic. On ntfy.sh anyone who knows the topic can read it, so pick one that's hard to guess. A username and password, or an access token (`tk_…`), if your server needs one |
| **Gotify** | Your server's address and an app token (**Apps → Create Application** in Gotify) |
| **Webhook** | Any URL. It receives a JSON `POST`; with a secret set, each request carries `X-BmhDrives-Signature: sha256=<HMAC-SHA256 of the body>` |

**Set Up Telegram**, on the same page, opens a Telegram channel with every update notification already ticked.

On ntfy and Gotify each notification arrives with a title that says how serious it is (*Critical: Old Archive on garage-nas: Unhealthy*), the facts and the next step, and a tap opens the drive or host in BmhDrives. Critical ones come at the highest priority (ntfy 5, Gotify 8), warnings one step lower. A saved password or token goes only to the server it was saved with: change the server, or ntfy's username, and enter it again.

<p align="center"><img src="docs/screenshot-telegram.png" alt="Adding a Telegram channel (demo): three steps, Find My Chat, and the update notifications" width="600"></p>

Each channel picks what it sends. These are ticked for a new channel:

| Drives | Hosts and updates | BmhDrives |
|---|---|---|
| A drive's health gets worse | A host stops reporting | A daily backup fails |
| A burn-in passes, fails or stops | | |
| A self-test fails | A machine asks to join | A new version of BmhDrives is out |
| A drive goes missing | Security updates are waiting on a host | The weekly summary, when it's on |
| A drive is heading toward Replace Soon or Unhealthy | A host has a new critical or known exploited vulnerability | |
| A warranty is about to end | Updates finish or fail on a host | |
| A storage pool or RAID array is degraded | New updates are available on a host | |
| A storage pool is nearly full | | |

And these you can tick: a drive is healthy again, a self-test passes, a new drive is found, a pool is healthy again, a host is back, a new host is set up, an agent is updated, and a host needs a restart.

Each notification says what happened (*Old Archive on garage-nas: Unhealthy*), why, what to do, and where the drive sits if its bays are drawn. Notifications that arrive together go as one message, so a host coming back with ten drives doesn't send ten. A host that stops reporting is noticed after three missed readings, or after **Host Not Reporting After** minutes if you set it. **History** keeps every notification.

## The weekly summary

Turn on **Send A Weekly Summary** under **Settings → General → Weekly Summary**, and pick the day and time. Once a week, one message covers:

- how the drives are, and any unhealthy pools
- the critical and exploited vulnerabilities, and whether waiting updates fix them
- where updates installed, failed or were held back
- which drives to replace now, which soon, and how many hard drives are past 5 years of use

It goes to every channel that sends **The weekly summary**. **Send One Now** sends one right away, to see how it reads.

## Home Assistant

Home Assistant is optional. If you use it, the BmhDrives integration shows your drives and hosts there.

**Install the integration:**
- **With HACS**: **HACS → ⋮ → Custom repositories**, add this repository as an *Integration*, and install **BmhDrives**.
- **Manually**: copy `custom_components/bmhdrives` into Home Assistant's `config/custom_components/` and restart.

**Add it:**
- With the BmhDrives app, Home Assistant finds it by itself under **Settings → Devices & services → Discovered**. Select **Add**; there's no key to copy.
- With Docker or Node.js, create an API key under **Settings → Connections → API Keys** with access *View And Run Self-Tests*, then add the integration with the server's address and that key.

**What you get:**
- **For each drive**, a device under its host: **Health** (with the reasons, the bay, `trends` and `trending_worse` as attributes), **Needs attention** (on when Replace Soon, Unhealthy or missing), **Temperature**, **Power-on time**, **Life used** and **Data written** (SSDs), **Last self-test** and **Self-test progress**, and the buttons **Run short self-test**, **Run long self-test** and **Stop self-test**.
- **For each host**: **Agent connection**, **Drives on host**, **Updates waiting** (with how many are for security), **Urgent vulnerabilities**, **Security score** and **Restart needed**.
- **For BmhDrives**: **Total drives** and **Drives needing attention**.
- **For each schedule**: a switch.

**Every notification is also an event,** named `bmhdrives_` and its kind, whether or not a Home Assistant channel is set up: `bmhdrives_grade_worse`, `bmhdrives_test_failed`, `bmhdrives_pool_degraded`, `bmhdrives_update_run`, `bmhdrives_vuln_found`, `bmhdrives_trend` and the rest. Each carries `title`, `message`, `level` (`critical`, `warning`, `positive` or `info`), `drive_id` and `host_id`. This automation flashes a light and messages a phone when a drive gets worse:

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

## Prometheus and Grafana

BmhDrives serves Prometheus metrics at `/api/metrics`, so drive health can go on Grafana dashboards. Create an API key with access *View Only* under **Settings → Connections → API Keys**, then scrape with it as the bearer token:

```yaml
scrape_configs:
  - job_name: bmhdrives
    scheme: https
    metrics_path: /api/metrics
    authorization:
      credentials: bdk_your_key_here
    tls_config:
      ca_file: /etc/prometheus/bmhdrives.pem   # from https://YOUR-SERVER:8443/api/tls/certificate
    static_configs:
      - targets: ['YOUR-SERVER:8443']
```

The numbers change only with each host's report, so scrapes within 20 seconds of each other get the same answer.

A read key can't change anything, and over plain HTTP (`scheme: http`, port 8097) the key still works, as for scripts. What's there:

| Metric | Shows |
|---|---|
| `bmhdrives_drive_health` | 0 Healthy, 1 Replace Soon, 2 Unhealthy, for each drive |
| `bmhdrives_drive_temperature_celsius`, `_power_on_hours`, `_power_cycles`, `_capacity_bytes`, `_read_bytes`, `_written_bytes` | The drive's readings |
| `bmhdrives_drive_life_used_percent`, `_spare_percent` | SSD wear |
| `bmhdrives_drive_reallocated_sectors`, `_pending_sectors`, `_uncorrectable_sectors`, `_crc_errors`, `_media_errors` | Damage counters |
| `bmhdrives_drive_missing`, `_asleep`, `_self_test_running` | 1 or 0 |
| `bmhdrives_drive_model_failure_rate_percent` | The model's yearly failure rate in Backblaze's Drive Stats |
| `bmhdrives_drive_power_watts`, `_asleep_ratio`, `_spin_ups_per_day`, `_start_stop_count`, `_load_cycle_count` | Power and spin-down |
| `bmhdrives_drives{health="…"}` | How many drives in each grade |
| `bmhdrives_host_up`, `_last_report_timestamp_seconds`, `_updates_pending`, `_security_updates_pending`, `_restart_needed`, `_urgent_vulnerabilities` | Each host |
| `bmhdrives_pool_healthy`, `_size_bytes`, `_used_bytes`, `_rebuilding`, `_scrubbing`, `_progress_percent`, `_progress_remaining_seconds` | Each pool and array |
| `bmhdrives_spares_on_shelf`, `bmhdrives_warranty_returns_open`, `bmhdrives_power_watts`, `bmhdrives_power_cost_per_month` | Totals |

Each drive's metrics carry `drive` (its ID, which never changes), `name`, `host`, `model`, `serial`, `type` and `device`; each pool's carry `host`, `pool` and `kind`. Virtual disks are left out. An alert rule for a drive that gets worse:

```yaml
- alert: DriveNeedsAttention
  expr: bmhdrives_drive_health > 0
  labels: { severity: warning }
  annotations: { summary: "{{ $labels.name }} on {{ $labels.host }} needs attention" }
```

---

# Part 5. Run it well

## Users, roles and two-factor sign-in

<p align="center"><img src="docs/live/users.jpg" alt="Settings, Users: one administrator, signed in with a password, and what each of the three roles can do" width="900"></p>

Administrators add people under **Settings → Users → Add User**, with a **Username**, **Name**, an optional email, a **Role** and a **Temporary Password** that the person changes at their first sign-in.

| Role | Can |
|---|---|
| **Viewer** | See drives, hosts, self-tests, schedules and notifications |
| **Operator** | Also run and stop self-tests, read drives now, edit drive details and schedules, and see Updates |
| **Admin** | Everything: hosts, agents, bays, updates, channels, settings, API keys, backups and users |

Select someone to change their role, set a new password, **Block Sign-In**, turn off their two-factor sign-in, or **Delete User** (their activity is kept). In the Home Assistant app, people who open BmhDrives from the sidebar get an account by themselves, as viewers.

**Two-factor sign-in** is optional, for each person. Under **Account → Two-Factor Sign-In**, select **Turn On…**, scan the QR code with an authenticator app (1Password, Google Authenticator, Microsoft Authenticator and the like), enter its code, and save the ten one-time **recovery codes**. From then on, signing in asks for the password, then the code.

<p align="center"><img src="docs/screenshot-two-factor.png" alt="Turn On Two-Factor Sign-In (demo): a QR code, the key to type in manually, and the code from the app" width="600"></p>

Lost the phone and the recovery codes? An administrator turns it off for that person under **Settings → Users**. If they're the only administrator, set `RESET_TWO_FACTOR` to their username (`reset_two_factor` in the Home Assistant app's **Configuration** tab), restart, sign in, and remove the setting again.

Your own name, photo, password and two-factor sign-in are under **Account**, at your name in the sidebar.

<p align="center"><img src="docs/screenshot-account.png" alt="Your account (demo): profile, password, and two-factor sign-in with Turn On" width="900"></p>

## Backups

<p align="center"><img src="docs/live/backups.jpg" alt="Settings, Backups: Download Backup, Save On Server and Restore From File, keep 7 daily backups, and a week of nightly backups" width="900"></p>

Under **Settings → Backups**:

- **Download Backup** saves everything in one `.bmhbak` file: every setting, host, drive and its history, user and channel, and the server's HTTPS key. Give it a password (8 characters or more) to encrypt it with AES-256-GCM; without one, the secrets are left out. A lost password can't be recovered.
- **Daily backups** are saved each night at 1 AM, in the data folder under `backups/`. **Keep Daily Backups** sets how many (7 by default, 0 turns them off), and **Password For Saved Backups** makes them hold everything too. They share the server's disk, so download one now and then. A failed one sends a notification.
- **Restore**, from the list or **Restore From File**, checks the file first, saves the current data as a **Before Restore** backup, then swaps the backup in without a restart. An older backup is brought up to date, and the HTTPS key comes back, so agents keep connecting.

As a Home Assistant app, BmhDrives is also in Home Assistant's own backups.

## Themes and phones

<p align="center"><img src="docs/live/themes.jpg" alt="Settings, Appearance: eleven theme cards, Petrol picked" width="900"></p>

**Settings → Appearance** has eleven themes: Petrol (the default), Plum, Moss, Harbor, Ember, Graphite, Forest and Midnight, and the light Daylight, Blossom and Linen. **Match This Device** uses Petrol when your device is dark and Daylight when it's light. The choice follows your account to every browser, and every theme is checked so all text is easy to read.

<table>
<tr>
<td width="70%"><img src="docs/screenshot-updates-plum.png" alt="The Updates page in Plum (demo)"><br><img src="docs/screenshot-updates-daylight.png" alt="The Updates page in Daylight (demo)"></td>
<td width="30%"><img src="docs/screenshot-updates-phone.png" alt="The Updates page on a phone (demo)"></td>
</tr>
</table>

On a phone, tables become cards and the sidebar folds into the **Menu** button. In Home Assistant's app, BmhDrives opens from the sidebar like any other panel.

<p align="center"><img src="docs/screenshot-phone.png" alt="The Drives page on a phone (demo)" width="320"></p>

## Activity

<p align="center"><img src="docs/live/activity.jpg" alt="Activity: update checks, agent updates, Update All, the weekly summary and restarts, with who did each and from which address (blurred)" width="900"></p>

**Activity** (administrators) logs everything people did: sign-ins and failed sign-ins, self-tests, updates, and every change to a setting, host, drive, schedule, channel or user, with who, from which address and when. Select a line for exactly what changed. **Activity Log** under **Settings → General → Keep History** sets how long it's kept (forever by default).

## New versions

**Settings → About** shows whether a newer BmhDrives is out (it asks GitHub twice a day), with **Check For Updates**. When there's one, a line at the top of every page says so, with **What's New**. Nothing installs by itself: update the way you installed. After an update, each person sees **What's New** once.

<p align="center"><img src="docs/screenshot-new-version.png" alt="A line at the top of the Drives page (demo): a new BmhDrives is available, with What's New, Details and Dismiss" width="900"></p>

**Settings → About** also lists what BmhDrives does to your drives and checks your settings against the recommended ones (see [drive care](#drive-care-and-sleeping-drives)).

<p align="center"><img src="docs/screenshot-about.png" alt="About (demo): what BmhDrives does to your drives, your settings against the recommended ones, and whether a newer BmhDrives is out" width="900"></p>

---

# Part 6. Advanced

## Every platform's install command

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
- **The agent only connects out.** It reads drives with `smartctl`, and starts or stops a self-test when asked. It never writes to a drive, except a burn-in's write scan, which the host must allow (`BMHDRIVES_WRITE_SCANS=allow`) and an administrator must start.
- **Drives behind a RAID card** can be added on the host's page under **Extra Drives**, for example `/dev/sda:megaraid,0`.
- **Drives you don't want** can be left out under **Skip These Drives** on the host's page.

## VMs, containers and VPSes

A VM, a Proxmox CT or LXC container, or a VPS has no drives to watch: pick **VM, CT Or VPS** on Add Host. The command runs the agent with `BMHDRIVES_DRIVES=off`: it installs no smartmontools and reports only its updates, vulnerabilities and system. On a Proxmox CT, run it in the CT's **Console** (or `pct enter` with its ID on the node). CTs cloned from one template join as separate hosts.

<p align="center"><img src="docs/screenshot-add-host-vm.png" alt="Add Host for a VM, CT or VPS (demo): updates only, with Remote Updates" width="900"></p>

## The server's own machine

The server's own machine is on **Updates** too, marked **This Server**.

- **Home Assistant app:** BmhDrives reads Home Assistant's own updates (Core, OS, Supervisor and each app) and installs them in a safe order: apps first, then Supervisor, Core, BmhDrives itself and, last, the OS. Each one makes a backup first where Home Assistant offers it. Installing needs two yeses, like any host: **Allow Updates** in the BmhDrives app's **Configuration** tab in Home Assistant (on by default), and **Install From BmhDrives** under its Remote Updates (on for a new install; an install from before 1.0.3 turns it on there, and Allow Updates too). Home Assistant's updates install manually from BmhDrives, never on a schedule. Home Assistant restarts while Core or the OS updates; BmhDrives checks again when it's back and finishes the run.
- **Docker or Node.js:** the machine's updates come through BmhDrives' updates-only agent on it, and BmhDrives installs that agent for you. **Set Up Updates** on the row asks for your password and runs the installer on the machine as root: it adds the `bmhdrives-agent` service (with Node.js 22 if the machine has none), allows updates from BmhDrives and reads no drives. Once the agent reports, its host takes the row's place. With the `docker-compose.yml` here, BmhDrives does this by itself at first start (`HOST_UPDATES: auto`).
  - In Docker this needs `pid: host` and privileged mode, as in `docker-compose.yml`: together they let the container run commands on the machine as root. Remove `pid: host` and `HOST_UPDATES` to keep the container away from the machine's processes; **Set Up Updates** then shows the one command to run on the machine instead, with a key made for it, so there's nothing to approve.
  - As a Node.js service, it needs the service to run as root; otherwise it shows the command too.

## Leaving a host off Updates

A host whose updates come from somewhere else, like the BmhDrives Agent app in Home Assistant or a NAS that updates itself, can be left off the Updates page and its security score: turn off **Show On The Updates Page** at the bottom of its Updates tab. The page then names it at the bottom, and it comes back the same way.

## TrueNAS updates

TrueNAS installs its own updates (**System → Update**), and BmhDrives shows whether one is out. The agent asks TrueNAS's middleware for `update.status`, read-only. Run as a TrueNAS custom app, it needs one of these:

- **The middleware socket** (simplest): the line `- /var/run/middleware:/var/run/middleware` under `volumes` in the app's YAML. Add Host includes it. For an agent installed before 1.0.9, edit the app's YAML, add the line and save. The socket is root's, so no key is needed, and nothing leaves the machine. The agent is already privileged to read the drives, so this gives it no more than it has.
- **An API key**: `BMHDRIVES_TRUENAS_URL` (`https://` or `wss://` and TrueNAS's address) and `BMHDRIVES_TRUENAS_API_KEY`. TrueNAS revokes a key sent unencrypted, so plain `http://` is refused. With TrueNAS's own self-signed certificate, add `BMHDRIVES_TRUENAS_PIN` (`sha256//…` of its key).

With neither, the host reads **Updated in TrueNAS** on the Updates page and isn't scored. A check that fails reads **Check Failed**, with the reason, and isn't scored either.

## How remote updates work

Updates install only on a host allowed twice:

1. **On the machine itself.** The command from Add Host allows it by default (**Remote Updates: Allow**). Choose **Don't Allow** there for a machine that should only report, or **Ask On The Host** to ask in the terminal: *Let BmhDrives install this machine's OS updates when an administrator asks? [Y/n]*, where yes is the default. Run with no setting at all, the installer allows it too. `BMHDRIVES_UPDATES=off` turns it off. For a host that's already installed, its **Updates** tab shows the one command to run on it, with **Copy**: it runs the installer again with `BMHDRIVES_UPDATES=allow`, keeping the agent's address, key and pin, and restarts the agent. To do it yourself, set `BMHDRIVES_UPDATES=allow` in the agent's settings (`/etc/bmhdrives-agent.env` on Linux, `settings.json` on Windows with `"updates": "allow"`) and restart it. With `BMHDRIVES_UPDATES=off`, the machine reports its updates and never installs any for BmhDrives. The machine can hold BmhDrives to less: `BMHDRIVES_UPDATES=security` allows security updates only, and `BMHDRIVES_REBOOT=never` means BmhDrives never restarts it, whatever is asked from here.
2. **In BmhDrives**, with **Install From BmhDrives** under the host's **Remote Updates** (administrators). It's on for every host added from 1.0.3; hosts added before keep their setting.

Both are on by default, so a new host can take updates from BmhDrives right away. Installing still needs an administrator and the host's name typed. The first time each administrator installs on a host, BmhDrives also asks for their password (a stolen session alone isn't enough); after that, the name is enough, until Install From BmhDrives is turned off and on again. Automatic Updates stay off until you turn them on. BmhDrives never turns on the machine's side itself: a machine installed with **Don't Allow** or `BMHDRIVES_UPDATES=off` only reports its updates until whoever runs it changes that.

The agent must connect over HTTPS set up by the install command, like agent updates. BmhDrives sends only which updates (security or all) and whether to restart if needed, never a command or a package name. The agent runs a fixed command for its package manager, from the repositories the machine already uses and keeping its configuration files, in a systemd unit of its own so that restarting services can't stop it halfway. Its output streams to the host's **Update History**. Updates can't be stopped once they start; one that is still waiting can be cancelled.

Only people can install updates: API keys can't, even with control access. The same password check guards adding an administrator, giving more access, resetting a password, making an API key and restoring a backup, so a stolen session can't make a second admin to get around it. Installing updates, Update All, and turning on remote updates or a wider schedule ask for the administrator's password again (people signed in through Home Assistant have none, so the typed confirmation stands alone); five wrong passwords pause it for a few minutes. Turning anything off never asks. Viewers don't see the Updates page, since it lists which hosts are vulnerable. Every update, scheduled ones included, every wrong password and every change to these settings is in the Activity log with who did it.

## Restarts and kernels

A host needs a restart when its package manager says so (`/var/run/reboot-required` on Debian and Ubuntu, `needs-restarting` on Fedora and RHEL), or when a newer kernel is installed than the one running. A machine that has restarted since that kernel came but still runs the older one boots that older kernel: it's pinned (`proxmox-boot-tool kernel pin` on Proxmox) or isn't the boot loader's default. Another restart wouldn't change that, so BmhDrives doesn't count it as a restart waiting. When a host needs only a restart, Restart Now restarts it without running the package manager (agent 1.0.7 and later), and the run's window shows Sent, Restarting and Back Up. Its Updates tab says which kernel it boots and which is installed, and on Proxmox gives the command to see or change it.

## Drive care and sleeping drives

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

## Encryption

BmhDrives serves HTTPS on port **8443** with its own certificate. It makes the certificate on first start and keeps it in the data folder. The install commands carry the certificate's key pin (`sha256//…`, the form curl uses), and the agent checks it on every connection. The result:

- The agent's reports, commands and downloads are encrypted.
- The agent talks only to the server that holds that key. Nobody on the network can read the traffic or pose as BmhDrives.
- An agent given the wrong pin refuses the server before sending anything, including its Enrollment Token.

<p align="center"><img src="docs/screenshot-connections.png" alt="Settings, Connections (demo): HTTPS with the key pin, Home Assistant, and an API key" width="900"></p>

**The web app uses HTTPS too.** A browser that opens BmhDrives over plain HTTP (port 8097) from another machine moves to HTTPS on 8443, so passwords and sessions never cross the network in the clear. Sign-in and sessions over plain HTTP are refused. Scripts and the Home Assistant integration can still use HTTP with an API key, and agents follow their own setting (below). Opening BmhDrives on the server itself (`localhost`) and Home Assistant's panel stay on HTTP.

Browsers warn about BmhDrives' own certificate, because no public authority signed it. Accept the warning at your own risk, or put BmhDrives behind a reverse proxy with a trusted certificate (see [Security](#security)): a proxy that tells BmhDrives the request came over HTTPS (`X-Forwarded-Proto: https`) is never moved. **Download Certificate** under **HTTPS** in Settings (in **Why browsers warn, and the certificate**) gives you the certificate and its SHA-256 fingerprint, if you'd rather trust it in your system; some browsers may still warn. To turn this off, use **Use HTTPS For The Web App** on the same page. If HTTPS can't be reached, set `WEB_HTTPS_ONLY=off` to get back in. When Docker publishes 8443 on another port, set `HTTPS_PUBLIC_PORT` to it.

Once every agent shows **Encrypted**, turn on **Only Accept Agents Over HTTPS** under **HTTPS** in Settings. BmhDrives then refuses plain-HTTP reports and agent downloads.

To use your own certificate, set `TLS_CERT` and `TLS_KEY`. Agents then check the certificate against the system's certificate authorities instead of a pin. To add names such as `nas.home.lan` to BmhDrives' own certificate, set `TLS_NAMES`.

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
| The server | The ntfy or Gotify server you set (`ntfy.sh` on 443 by default for ntfy) | ntfy and Gotify notifications |
| The server | The webhook address you set | Webhook notifications |
| The server | Home Assistant (for example port 8123), or the Supervisor inside the app | Home Assistant notifications, and offering the integration |
| The server | `api.osv.dev` (443) | Vulnerability lookups: package names and versions only, cached a day; off in Settings |
| The server | `www.cisa.gov` (443) | CISA's known exploited list, once a day; off in Settings |
| The server | `api.github.com` (443) | Whether a newer BmhDrives is out, twice a day: it sends only its own version; off under **Settings → About** |
| The install commands | The server (8443), your package manager, `nodejs.org` | Installing: smartmontools comes from apt, dnf, Homebrew or winget, and Node.js from `nodejs.org` or winget when the machine has no Node.js 22 |

The server makes no other connections: it sends no usage data.

## Keeping agents up to date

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
- A burn-in's write scan, which erases a drive, needs the agent's machine to allow it (`BMHDRIVES_WRITE_SCANS=allow`), an administrator's password and the drive's serial number typed in. The agent refuses it on a drive that's mounted, in a pool or array, held by the system or swap, and on a drive whose serial number isn't the one chosen.
- Installing OS updates needs the machine's own consent (`BMHDRIVES_UPDATES=allow`, or `security` for security updates only; `BMHDRIVES_REBOOT=never` blocks restarts) and HTTPS set up by the install command. BmhDrives sends only which updates and whether to restart; package names come from the agent's own check and go to the package manager as arguments, never through a shell.
- The security checks only read, and send yes or no and counts: no password hashes or account names from `/etc/shadow`.
- The Enrollment Token stays on each agent host, so an agent can set itself up again after losing its key. After installing a batch of agents, select **Replace** under Enrollment Token on the Add Host page: hosts already set up keep their keys.

**Behind a reverse proxy**
- Set `TRUST_PROXY=1`. Sign-in throttling then sees the real client address, and `X-Forwarded-Proto` counts as HTTPS.
- A proxy that serves HTTPS should send `X-Forwarded-Proto: https`. BmhDrives then doesn't move the browser to its own HTTPS port, even without `TRUST_PROXY`. Point the proxy at port 8097.
- Set it only behind a proxy that sets `X-Forwarded-For` and `X-Forwarded-Proto` itself. Without one, any client could claim another address (escaping sign-in throttling) or claim HTTPS (getting past **Only Accept Agents Over HTTPS** and the move to HTTPS).

**Backups**
- Saved backups are readable only by the server's user (mode 600).
- A backup with a password is encrypted and holds everything. A backup without one leaves out the HTTPS private key, saved tokens (the Home Assistant token, the integration key and the Enrollment Token), password hashes, two-factor secrets and recovery codes, sessions, and the secrets of notification channels (mail password, Telegram bot token, Discord webhook, ntfy and Gotify tokens, an ntfy topic, and a webhook’s address and secret). After restoring one, accounts that also exist on the server keep their current password and two-factor sign-in, and so does the administrator restoring it; enter the channel secrets again under **Settings → Notifications**. Set **Password For Saved Backups** under **Settings → Backups** so daily backups hold everything too. Treat Home Assistant backups that include the app as secret.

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
| `WRITE_SCANS` | off | `allow` lets a burn-in run a write scan on this server's own drives, which erases the drive it scans. |
| `EXTRA_DEVICES` | | Drives the scan can't find, separated by `;`, such as `/dev/sda:megaraid,0; /dev/sda:megaraid,1`. |
| `ADMIN_PASSWORD` | | Creates the first administrator at the first start (it must change its password when it first signs in). |
| `ADMIN_USERNAME` | `admin` | The username of the administrator `ADMIN_PASSWORD` creates. |
| `RESET_TWO_FACTOR` | | A username (or several, with commas) whose two-factor sign-in is turned off at start, for someone who lost their phone and recovery codes. Their sessions end, and it's in the Activity log. Remove it once they're signed in. |
| `HA_URL`, `HA_TOKEN` | | Home Assistant's address and a long-lived token, for Home Assistant notifications outside the app. Also settable under **Settings → Connections**. |
| `BMHDRIVES_HOSTNAME` | the machine's name | The name this server's own host shows under Hosts. |
| `OSV_URL`, `KEV_URL` | osv.dev, CISA | Where vulnerability data comes from, for a mirror. |
| `RELEASES_URL` | GitHub | Where Check For Updates asks for the latest release. |
| `HOST_UPDATES` | (not set) | `auto`: install the updates agent on this machine once, at first start, where BmhDrives can (see [The machine BmhDrives runs on](#the-servers-own-machine)). `docker-compose.yml` sets it. |
| `SMARTCTL` | `smartctl` | The path to smartctl. |
| `BADBLOCKS` | `badblocks` | The path to badblocks, for a burn-in's surface scans of this server's own drives. |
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
| Snapshot Before Updating | Off | A ZFS snapshot of the system disk before Update All and scheduled installs, where the disk is on ZFS, and whether Take a Snapshot First starts on when you install on one host. |
| Quiet Times | None | When no host installs or restarts on its own. |
| Send A Weekly Summary | Off | Monday at 9:00 AM when on. |
| Electricity Price / Currency | 0 / USD | Under **Power**. Costs show once a price per kWh is set. |
| Hard Drive Spinning / Asleep, SSD, NVMe SSD | 6 W / 0.8 W, 1.5 W, 3 W | The estimates power is worked out from. A 2.5-inch hard drive counts as a third. |
| Tell Me When A Hard Drive Stays Spinning For | 0 (off) | Days a watched hard drive may go without spinning down before you're told. |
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
- If the agent still doesn't start, the installer shows the scheduled task's result and the end of the agent's log, and the command to run the agent manually to see the error.

**An agent shows Not Encrypted.**
- Run the install command from **Add Host** again on that host.
- With your own trusted certificate, **Update** on the Hosts page moves it to HTTPS too.

**Agents stopped connecting after the server was reinstalled.**
- The server made a new HTTPS key, so the pin changed. Restore a backup to bring the old key back, or run the new install command on each host.

**A drive's readings are days old.**
- It's asleep. By default a sleeping hard drive is read only the next time it spins. Its page says *Asleep* and shows when it was last read. To check it on a schedule, set **Wake Sleeping Drives Every** on its host's Settings tab.

**A scheduled self-test doesn't start.**
- A schedule set to **Wait For It** (the default) waits for a sleeping hard drive to spin up, and the drive shows **Waits For Spin-Up**. Start a self-test manually and choose **Wake And Continue** to run it right away, or set the schedule to **Wait, Then Wake**.
- Apple's internal SSDs can't run self-tests.

## Removing an agent

Each host's page in BmhDrives has the command that removes its agent, under **Remove the agent**. It stops the agent and deletes its service, files, key and log. Then choose **Delete Host** on the same page to remove its drives and history from BmhDrives.

---

## Support BmhDrives

BmhDrives is free and open source,. If it caught a failing drive, saved your data or patched a host before it mattered, you can buy me a coffee:

<p align="center"><a href="https://buymeacoffee.com/richardbmh"><img src="https://img.shields.io/badge/Buy%20Me%20A%20Coffee-support%20BmhDrives-FFDD00?logo=buymeacoffee&logoColor=000&style=for-the-badge" alt="Buy Me A Coffee"></a></p>

The same link is at the bottom of the app's sidebar, under **Buy Me A Coffee**. Bug reports and ideas are welcome as [GitHub issues](https://github.com/richardbmh/bmhdrives/issues), and a star on the repository helps others find it.

## Credits

BmhDrives builds on [Scrutiny](https://github.com/AnalogJ/scrutiny) by Jason Kulatunga (MIT license). It uses Scrutiny's SMART attribute descriptions, its failure-rate thresholds from [Backblaze's drive statistics](https://www.backblaze.com/cloud-storage/resources/hard-drive-test-data), and its smartctl test data. See [NOTICE](NOTICE).

The failure rates by model come from [Backblaze Drive Stats](https://www.backblaze.com/cloud-storage/resources/hard-drive-test-data), Backblaze's lifetime hard drive failure rates through September 30, 2026, as published in [Backblaze Drive Stats for Q3 2026](https://www.backblaze.com/blog/backblaze-drive-stats-for-q3-2026/). Backblaze gives the data away on condition that it's cited and not sold; BmhDrives is free, and the figures are theirs.

## License

MIT. See [LICENSE](LICENSE).

<sub>Made by [Bmh Smart Systems LLC](https://smartbmh.com/).</sub>

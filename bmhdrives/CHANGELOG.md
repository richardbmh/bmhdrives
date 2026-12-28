# Changelog

## 1.0.19 (2026-12-28)

A condition report for selling a drive, and fixes from a review of 1.0.18. Agent 1.0.14: update it from Hosts, and in Home Assistant, for the right rebuild times across time zones.

**New**
- **Condition report for selling a drive.** Condition Report on a drive's page makes a one-page summary for a buyer: its model and size, hours, temperature, grade and SMART health check, the last self-test and whether it passed, a burn-in, sector and error counts, SSD life used, firmware and warranty. Download it as an image (PNG) to post with a listing, or as a PDF. It leaves out the machine it's in, the device name, pools and arrays, and your label, location and notes, and shows only the serial number's last four characters unless you turn on Show Full Serial Number.

**Fixes**
- **Write scans on BmhDrives' own machine need that machine's say-so too.** Until now only an agent's host had to allow them. Set WRITE_SCANS=allow (write_scans in the Home Assistant app) and restart BmhDrives to run a write scan on its own drives. Read-only scans need nothing set. If you used write scans on this machine, set it before the next one.
- **A surface scan its host doesn't pick up is called off.** If the host stopped reporting just after a burn-in started, its scan waited and could start whenever the host came back, days later. Now a scan the host hasn't taken within 15 minutes is called off, nothing is written, and the burn-in says so. One the host took but never answered stops too, rather than showing Running.
- **The metrics are lighter to serve.** A scrape read a week of readings for every hard drive; now it reads two per drive, and scrapes within 20 seconds share one answer. The Drives page loads faster for the same reason.
- **A spare plugged in for a burn-in stays on the shelf.** It's marked In Use once its host puts it in a pool or array, or mounts it. The new drive's notification says it's a spare from the shelf.
- **Serial numbers match without case or spaces** for spares and warranty replacements, so one typed off a label is still recognised.
- **A rebuild's time taken is right across time zones.** zpool gives its start in the host's own time; with agent 1.0.14 BmhDrives reads it that way. A start time in the future is no longer trusted.
- **An ntfy topic's own address works as the server.** https://ntfy.sh/your-topic pasted as the server now sends to that topic, rather than posting to the wrong address.

## 1.0.18 (2026-12-28)

Five things for looking after drives over time: Prometheus metrics, spares and warranty returns, a rebuild watch, failure rates by model, and power and spin-down. Agent 1.0.13: update it from Hosts, and in Home Assistant, for the host's own estimate of when a rebuild ends.

**New**
- **Prometheus metrics for Grafana.** `/api/metrics` serves drive health, temperatures, damage counters, SSD wear, hosts, pools, rebuilds, spares and power in Prometheus's format. Scrape it with a View Only API key as the bearer token, like the rest of the API. The README has a scrape config and the list of metrics.
- **Spares and warranty returns.** A new Spares page keeps the drives on the shelf and the drives sent back to their maker. A return moves from To Send through Sent, Received By Maker and Replacement Shipped to Replaced (or Refused), with each step's date, the return number, tracking numbers and the replacement's serial number. Start one from a drive's Details & Warranty tab and its model, serial number and why come with it. A spare, or a replacement, whose serial number a host reports is marked In Use or Replaced by itself, and the Replacement Plan names the spare that fits each drive to replace now.
- **Rebuild watch.** While a ZFS pool resilvers or a Linux RAID array rebuilds, the Drives page and the host's page say how far it has got and about how long is left, with a bar. You're told when it ends: how long it took, its errors, and whether the pool is healthy again. A pool or array finishes rebuilding is turned on for every channel. Scrubs and RAID checks show their progress too.
- **Failure rates by model.** Each hard drive is compared with its model in Backblaze's published Drive Stats (their lifetime table, through September 30, 2026). A model that failed twice as often as their average is marked Model fails often, and the drive's page gives the figures. It never changes a drive's grade.
- **Power and spin-down.** A hard drive's page shows how much of the last 7 days it slept, its spin-ups a day, and its estimated draw and cost a month; the Drives page adds them up. Set the watts and your electricity price in Settings → General → Power. Tell Me When A Hard Drive Stays Spinning For, off until you set it, sends a notification for a hard drive that never spins down.

**Changes**
- **A degraded pool's notification** names the resilver under way, rather than calling it the last scrub.

## 1.0.17 (2026-12-28)

Two new alert channels and a burn-in for new drives. Agent 1.0.12: update it from Hosts, and in Home Assistant, to scan drives during a burn-in.

**New**
- **ntfy and Gotify channels.** Under Settings → Notifications → Add Channel. ntfy works with ntfy.sh or your own server, with an optional username and password or an access token; Gotify needs your server and an app token. Each notification arrives with a title that says how serious it is, the facts, the next step, and a tap that opens the drive or host in BmhDrives. Critical ones come through loudest. Save And Send Test checks the channel.
- **Burn-in for new drives.** On a drive's Self-Tests tab, Start Burn-In runs a short self-test, a surface scan, then a long self-test, one after the other, and gives a pass or fail: it fails if a step fails, or the drive gets new bad sectors, pending sectors or media errors on the way. Interface errors, a run hotter than the drive's limit and bad sectors it already had are noted. You're notified when it ends, whether it passed, failed or stopped: A burn-in passes, fails or stops is turned on for every channel, the ones you already have included, and a new drive's notification now suggests one.
- **Surface scans, read-only or write.** The read-only scan reads every block and keeps what's on the drive. The write scan, one pass or four patterns, erases the drive: it takes an administrator, your password and the drive's serial number typed in. BmhDrives refuses it on a drive that's mounted or in a pool or array, from the host's last report, and the host checks again just before it writes, including that the drive at that name still has that serial number. Scans run on Linux with badblocks, on BmhDrives' own machine or with agent 1.0.12. On an agent's host, write scans are off until the host allows them with BMHDRIVES_WRITE_SCANS=allow (write_scans in the Home Assistant agent app), so a server someone took over can't wipe its drives.

## 1.0.16 (2026-12-28)

Agent 1.0.11, unchanged.

**Changes**
- **You choose whether to take a snapshot.** Installing on one host now has a Take a Snapshot First switch, shown only where a snapshot can be taken: a host whose system disk is on ZFS, such as Proxmox. Containers never show it. Snapshot Before Updating in Settings now sets whether that switch starts on, and what Update All and scheduled updates do. It's now off by default: if you had left it on, it's off after this update, and you can turn it on again in Settings, under Updates.

## 1.0.15 (2026-12-28)

Fixes from a second review, two of them for changes in 1.0.14. Agent 1.0.11, unchanged.

**Fixes**
- **Update All answers at once.** Since 1.0.14 a host whose last update check is over an hour old checks again before it installs, and Update All waited for each of those hosts in turn, up to 90 seconds each: with many hosts the page could show an error though the updates had started. Now the page has its answer within 10 seconds, the hosts that start together check side by side, the wait for a check is a minute at most, and a host with update checks turned off goes ahead at once.
- **Hosts that start together really start together.** With 2 or more at a time, the hosts in the first group now all start, even when one of them is held back by Hold Updates. Stop At The First Failure stops the hosts after them.
- **A scheduled update starts once.** While one host checked again, the next minute's look for scheduled updates could try the same update a second time and send a "Scheduled updates skipped" warning. Now one look runs at a time, and the hosts due start side by side.
- **A late result in a stopped Update All says so.** When the test host, or another host, went quiet and its "installed" came later, the notification now says how many hosts weren't updated, and to start them again from Update All.
- **Scheduled updates don't run hours late.** After BmhDrives was off, a 03:00 update with Restart If Needed could install and restart at midday. One more than 3 hours late (counted from the end of a quiet time that held it) waits for its next time, and you're told.
- **Restoring an uploaded backup uses less memory.** The file is written to disk as it arrives, and a second upload during a restore is turned away before it's read.
- **The Docker images publish again.** The 1.0.13 and 1.0.14 images never published: building the web app under arm64 emulation crashed, and the build hung until GitHub stopped it. The web app and the server's packages are now built natively, so no Node.js runs under emulation, and a hung build stops after 30 minutes. Pull requests build both amd64 and arm64, so this shows up before a release.
- **Set Up Updates keeps the agent key out of the process list.** BmhDrives passes it to the installer in its environment, which only root reads. The command it shows to run by hand still has it.

## 1.0.14 (2026-12-27)

Fixes from a review of 1.0.13, mostly in how updates start, wait and end. Agent 1.0.11: update it from Hosts, and in Home Assistant.

**Fixes**
- **Update All two or more at a time starts each host once.** When a host was held back by Hold Updates, the next hosts could be sent the update twice, and with Stop At The First Failure on, a host marked Not Started still installed.
- **An update the agent took and never answered ends after an hour**, as one that was never picked up does, so the host can be updated again. Before, it waited forever and couldn't be cancelled.
- **Windows updates aren't marked failed while they install.** Windows Update shows nothing while it downloads and installs, so after an hour BmhDrives called the run failed. Agent 1.0.11 says it's still going every few minutes, and a result that comes after an hour still counts.
- **A machine that lost power mid-update takes updates again.** The agent waited for that update's result for good and turned every later one away. Agent 1.0.11 lets it go after 6 quiet hours.
- **Hold Updates leaves out what Debian rates unimportant** for the host's release, as the host's own vulnerability list does. At Critical or High it held updates for them. Its message now says "an exploited or critical vulnerability".
- **The versions checked are the ones that install.** When a host's last update check is over an hour old, it checks again before the new versions are checked against osv.dev.
- **Snapshot Before Updating takes a snapshot only when something installs.** A run with nothing to install took one and pushed out an older one, so the snapshot before a real update could be gone. The rollback advice now says to roll back from a rescue shell, and what a rollback means on Proxmox.
- **Updates on BmhDrives' own machine work with your own certificate.** Set Up Updates used plain HTTP with TLS_CERT and TLS_KEY, and the agent only installs over HTTPS. It uses HTTPS with the key pinned now. After a restart during Set Up Updates, setting up again is allowed.
- **No password field that's never asked for** in Install and Update All. The code for it is gone.

## 1.0.13 (2026-12-25)

Fixes from using 1.0.12 on a live setup. Agent 1.0.10: update it from Hosts, and in Home Assistant.

**Fixes**
- **No snapshot is asked of a container.** A Proxmox CT on ZFS reported its root as a ZFS dataset, so its updates would have stopped at a snapshot only its host can take. Containers now install without one, and agent 1.0.10 checks that zfs works before offering a snapshot.
- **Replacement Plan lists a drive its pool marks as failing under Replace Now**, such as a disk Degraded in a ZFS pool whose own health reads fine.
- **Hard drives past 5 years of use get their own group**, Past 5 Years Of Use, marked Plan Ahead, instead of a date this month.
- **Drives with the same model show their device**, such as /dev/sdc, so three of the same disk can be told apart.
- **The weekly summary reads better.** It names unhealthy pools, says whether waiting updates fix the vulnerabilities, lists drives to replace now first, and counts hard drives past 5 years of use in one line.
- **Settings → General keeps Check Every Host For Updates and Quiet Times on a row of their own**, so their choices aren't cut off on a wide screen.
- **Update All for one host** no longer offers At A Time or Stop At The First Failure.
- **A Windows update names its KB once** in notifications.
- **The browser tab names a host's tab plainly**, such as "truenas · Drives · BmhDrives".
- **Buy Me A Coffee sits in the sidebar**, above Settings.
- **"Manually", not "by hand".** A schedule run from Run Now reads "Schedule run manually", and the other places that said "by hand" say "manually" too.
- **Older update notifications read as new ones do**: "Installed. Restart it to finish." Activity calls a sent summary Weekly Summary.
- **What's New for 1.0.12 is shorter**, matching its release notes.

## 1.0.12 (2026-12-24)

Safer updates: test one host first, take a snapshot before installing, hold updates that bring vulnerabilities, and keep quiet times. This release also adds a weekly summary, a Replacement Plan for your drives, and clearer wording across the app. Agent 1.0.9: update it from Hosts, and in Home Assistant.

**New**
- **Test One Host First.** Update All can update one host, wait from 1 hour to a day (or until it reports again), and update the rest only if that host installed and is still reporting. If it fails or goes quiet, the rest don't start and you're told.
- **Snapshot Before Updating.** On a host whose system disk is on ZFS, such as Proxmox on ZFS, BmhDrives takes a snapshot just before installing. The update's output gives the command to roll back. It keeps its own 3 newest and never touches yours. If the snapshot can't be taken, nothing installs. On by default under Settings → General → Updates; needs agent 1.0.9.
- **Hold Updates.** Before anything installs, BmhDrives checks the new versions on osv.dev. If they bring a vulnerability at the level you choose (known exploited by default), nothing installs, and you're told which vulnerabilities and packages. This covers installs manually, Update All and schedules. Install Anyway goes ahead.
- **Quiet Times.** Hours on the days you choose when no host installs or restarts on its own. Scheduled updates wait until the quiet time ends. An install you start manually still runs.
- **Check every host on a schedule.** Every Hour, Every 6 Hours, Twice A Day, Every Day, or Custom: every so many hours, or at up to 8 set times.
- **Automatic Updates on many hosts at once**, from the Updates page: security updates every night, the same with restarts if needed, all updates every Sunday, your own, or off.
- **Weekly summary.** One notification a week on drive health, vulnerabilities, what installed and which drives to replace next. Turn it on under Settings → General → Weekly Summary, or select Send One Now.
- **Replacement Plan.** A page from Drives that lists when each drive will likely need replacing, why, and its warranty, with Claim Under Warranty where it's likely to fail first.
- **Notifications that read well.** Each opens with how serious it is and what it's about, then the host and drive, the message and one next step. Telegram adds an Open In BmhDrives button, and Discord shows an embed. The coloured dots are gone.
- **A newer Home Assistant app shows on Hosts**, as "1.0.13 Ready In Home Assistant". Installing it stays in Home Assistant.

**Wording and layout**
- Shorter, plainer text across Drives, Self-Tests, Bays, pools, About, Update History, Settings, Schedules and backups.
- Trends read "At this rate it's Unhealthy in about 5 weeks".
- Update History says "Installed. Restart it to finish."
- About folds Recommended Settings to one line when they all match.
- Bays cards on Drives are as big as their machine and sit side by side next to Recent Notifications, which shows one line under each title.
- Agent updates read "truenas agent updated to 1.0.9".
- A channel's row says "18 Notifications".

**Updates page**
- The riskiest host is listed first, by its critical vulnerabilities.
- Home Assistant is listed under Updates Itself, and its tab says so once.
- Check Again looks like a button.
- Updating several agents at once writes one line in Activity.

**Smaller fixes**
- Chart labels show the date at midnight, so each 8 PM says which day it is.
- A drive's numbers split into two even rows when they don't fit on one.
- The browser tab names the page, such as "stanley · Updates · BmhDrives".
- The Drives search and filter stay in the address, so Back and bookmarks keep them.
- On a phone, Hosts says why a host needs a hand, and a schedule's On label sits beside its switch.
- An address that doesn't exist says so, instead of showing Appearance.

## 1.0.11 (2026-12-23)

Restarts from BmhDrives say what they do and only restart, and fixes from testing every page in all 11 themes. Agent 1.0.7: update it from Hosts.

**New**

- **A restart only restarts.** When nothing is waiting and a host needs a restart, Restart Now no longer runs the package manager first, so nothing new installs without being shown. This needs agent 1.0.7; on an older agent the dialog says it installs anything that came out since the last check.
- **A restart's window follows the restart.** It shows Sent, Restarting and Back Up, and marks Back Up once the host reports again after starting up.

**Restarts**

- The restart dialog names the reason, such as a newer kernel, instead of saying the last updates need it.
- Starting a restart says Restarting (the host's name), not Updating.
- The Install Updates button no longer shows, greyed out, when nothing is waiting and no restart is needed.
- A host's line reads "up under an hour".

**Every theme**

- The Drives table and a host's drive list keep every column in view in a 1280-pixel window: the last self-test reads "Short, 40 min ago" there.
- Schedules keeps its Run Now buttons in view in a 1280-pixel window.
- A full or degraded pool's banner keeps the gap after its icon, and its second line starts under the text.
- Add Host's chosen system keeps its note readable in the light themes (Daylight, Blossom, Linen).
- Update Agents no longer spins behind its own question: it shows as busy only once you confirm.
- On a phone, Security Checks and its Show All button share one line.

**Vulnerabilities and Activity**

- Vulnerabilities that Debian rates unimportant for the host's release are left out of the list, the counts and the score, unless they're on the list of exploited vulnerabilities. A line under Known Vulnerabilities says how many were left out. The ratings come in as each vulnerability is looked up again, up to 2,000 per check.
- A vulnerability's description that's too long ends at a word, with "…".
- Activity logs a restart with nothing to install as "Restarted (the host), with nothing to install".

**From the deeper checks**

- The SSD filter on Drives lists SATA and SAS SSDs only: NVMe drives have their own filter, and a virtual machine's disks show only under All.
- On Updates, hosts with the same risk are listed by name, so their order stays the same with any filter on.
- Add Channel has a Cancel button, like every other dialog.
- A host's reading settings say what an empty field means, such as "Leave empty to use 60 min from Settings".
- Home Assistant's Updates tab says it updates itself, instead of Not Checked above an Up To Date box.
- A pool whose name already ends in "pool" reads "The BigPool", not "The BigPool pool".
- A drive's Month and Year charts start at its first reading, instead of squeezing its readings against the right edge.
- "Too early to tell" under Trends has a neutral clock instead of a green check.

## 1.0.10 (2026-12-23)

Agent updates show their progress, a machine that boots an older kernel no longer asks for another restart, and twelve fixes from testing 1.0.9. Agent 1.0.6: update it from Hosts.

**New**

- **Agent updates show how they're going.** Each agent's row shows Sent, Downloading, Restarting, then On 1.0.6 once the agent reports back on the new version. Update Agents tells you how many it started, instead of one note per agent.
- **Restarts on a machine that boots an older kernel.** When a host has restarted since a newer kernel was installed but still runs the older one, the older one is what it boots: pinned with proxmox-boot-tool, or not the boot loader's default. Another restart wouldn't change it, so it no longer reads Restart Needed. Its Updates tab says which kernel it boots and which is installed, and on Proxmox gives the command that changes it.

**TrueNAS**

- TrueNAS hosts show their version, such as TrueNAS 25.10.9, read from TrueNAS's middleware.
- A host whose Docker agent is older than 1.0.4 says why Update Agents leaves it out: pull the new image once, and later updates come from BmhDrives. Its row reads Pull The Image Once.
- An old agent's failed TrueNAS check says what fixes it (the newer agent and the middleware line), not "spawn midclt ENOENT".
- A failed check no longer shows Up To Date under Updates Waiting: what's waiting isn't known.
- The Install Updates button is gone from hosts that install their own updates, like TrueNAS.

**Smaller fixes**

- A restart with nothing to install is called Restart in its window and in Update History, and has no security check.
- A drive its pool marks degraded reads Degraded In (the pool's name), in red, with what the drive itself reads under it.
- Confirming a dialog can no longer open the row behind it.
- The Drives page's first sentence mentions a nearly full pool.
- Add Host's install steps have room under the switch above them.
- The sidebar's hidden count reads "1 needs attention".

## 1.0.9 (2026-12-23)

TrueNAS's own update status shows on Updates, a failed check no longer reads Up To Date, nearly full pools are flagged, and nine fixes from testing 1.0.8. Agent 1.0.5: update it from Hosts.

**New**

- **TrueNAS updates from TrueNAS itself.** The agent in its TrueNAS app asks TrueNAS's middleware for its update status, read-only, through the middleware socket or an API key. Add Host's YAML now has the socket line. For an agent installed before, edit the app's YAML, add `- /var/run/middleware:/var/run/middleware` under `volumes`, and save. Without either, the host reads Updated in TrueNAS and isn't scored.
- **A failed check reads Check Failed,** with its reason, and isn't scored. It used to read Up To Date with a score of 100.
- **Nearly full pools are flagged.** At 90% full, a pool gets a notice on its host and on Drives, and a notification (new: A storage pool is nearly full). It's told again only after the pool has had room.

**Drives and pools**

- A drive that its pool marks degraded says so in its row on the host, under its health.
- A host's Drives tab shows how many drives it has, with a warning mark when some need attention. The number used to count only those.
- Virtual disks show no self-tests: their self-test log is made up by the hypervisor, so they read Stopped.
- A virtual disk that leaves its VM is put away (archived), not reported missing. Ones already missing are put away too.
- A VM made only of virtual disks no longer offers to draw its bays.

**Update output**

- Progress that redraws itself on one line, like apt's "(Reading database ... 5%", shows only its last state.
- Update History's Left After column is now Updates Left: it counts updates, not vulnerabilities.
- Severities in the security check start with a capital letter.
- The note in the Restart and Update dialogs has its own background, so its text no longer looks indented.

## 1.0.8 (2026-12-23)

TrueNAS and other Docker agents update from BmhDrives, installs no longer ask for your password, and an update's window leads with its security check. Agent 1.0.4: pull its image once, then it updates from Hosts.

**New**

- **Docker agents update from BmhDrives.** On TrueNAS, Unraid and plain Docker, the agent now takes its updates from Update To and Update Agents on Hosts, like every other agent: it keeps the update in its /state volume, checked against BmhDrives' own copy, and starts from it. A newer image takes over again once it's pulled. Pull the image once to get agent 1.0.4; after that, no more image pulls for agent updates.
- **No password to install updates.** Typing the host's name (or the number of hosts for Update All) confirms an install. Allowing installs on a host, or a wider update schedule, still asks for your password.

**Following an update**

- **A host's row on Updates opens its updates,** where you install them. The eye at the end of the row shows a quick look (score, vulnerabilities, updates, remote updates) in a small popup, so no row ends empty.
- **The update's window opens when you start one,** so you can follow it.
- **The security check leads the window:** how many packages were checked, how many known vulnerabilities the update fixes and how many stay, each by its CVE, package and severity. The steps follow, then what changed, then the host's own output, open.
- Runs are called Manual, Scheduled or Update All, not By hand.

**Smaller fixes**

- TrueNAS hosts are called TrueNAS, not TrueNAS SCALE.
- A stuck self-test reads Test Stuck in its drive's header, and the Drives page counts it as stuck, not running.
- A degraded pool's sentence on its host starts with a capital letter.

## 1.0.7 (2026-12-23)

Fixes from the first look at 1.0.6 on a live install, a What's New screen, and easier-to-read update output. Agent 1.0.3: recognises TrueNAS when it runs in Docker there.

**New**

- **What's New after each update.** The first time you open BmhDrives after it's updated, it shows what changed since the version you last saw, laid out by topic, with OK to close it. Each person sees it once, on any device. Someone added later starts from the version they joined on.
- **Update output that's easy to read.** An update's window shows its steps (Checking, Downloading, Installing, Finished), the packages it changed from and to, any warnings or the reason it stopped, and how many updates were waiting before and after. The full output is still there, with each step as a heading and warnings and errors marked.

**After an update**

- **Drives are graded again when BmhDrives starts,** so a change in grading shows at once rather than at each drive's next reading.
- **A pool that was already degraded is news once.** Pool Degraded is sent for a degraded pool the first time BmhDrives sees it, not only when it turns degraded.
- About checks for a newer version within seconds of an update, instead of showing the last check from before it.

**TrueNAS and pools**

- **TrueNAS in Docker shows as TrueNAS,** with its logo, instead of the container's Debian. Updates says TrueNAS updates itself rather than "The agent runs in a container". Update the agent image to 1.0.3 to see it.
- **Hosts shows a bad pool and a drive that needs attention together;** one no longer hides the other.
- A pool whose name starts with The reads "TheWarehouse pool", not "The TheWarehouse pool".
- Pool members on a plain partition (/dev/sda3) or a by-id name show their drive's name, even from an older agent.
- RAID arrays reported as clean or active are healthy, not degraded.

**Self-tests**

- **Schedules leave out virtual disks** (QEMU and the like), which can't run a self-test of their own. One can still be chosen by name.
- **Several results at once are one notice:** "4 self-tests stopped, on truenas II", as passed ones already were. Failed ones come first.
- **A stuck self-test is found sooner** where the drive says how long its test takes: after a fifth of that plus half an hour without progress.

**Updates and agents**

- Update All opens on the kind of updates its button named: All Updates when no host has a security update.
- Hosts left out of Update All are named in the dialog, with Why to see the reasons.
- "1 update", not "1 updates"; each host shows its type (Machine, VM, Container) and its own system's logo.
- Update Agents names the hosts it updates, and says which agents update another way (pull the new image, or in Home Assistant).

**Drives page**

- A drive seen for less than two days opens its charts on Day, not a mostly empty Week.

## 1.0.6 (2026-12-23)

Fixes from testing the live app in a browser, a second pass over every page, and a detailed review of a live install. Agent 1.0.2: update agents to see which drive each pool member is on.

**Pools and drive health**

- **A degraded pool is news.** A ZFS pool or RAID array that is degraded, faulted or missing a member now shows at the top of the Drives page, on its host (with the drive and the last scrub's errors), and as a Pool Degraded pill in Hosts. It is a notification of its own (Pool Degraded, on by default; Pool Back Online, off by default), sent once, not at every reading.
- **Pools say which drive is which.** Each member shows the drive's name and state, and the last scrub reads "Last scrub Dec 16: 2 errors, took 5 hr 31 min" instead of zpool's own line.
- **SSDs are graded as SSDs.** A SATA SSD is no longer graded with hard-drive failure rates: one reallocated sector made a healthy SSD Unhealthy. Its errors still count (Replace Soon, "1 (should be 0)"), and no Unhealthy date is projected from a hard drive's odds.
- **No false past failure.** An attribute whose worst value reads 0 beside a perfect current value (Intel SSDs report it so) is noted, not graded Replace Soon.
- **Maker-specific attributes use smartctl's own name** (Percent Lifetime Remain on Crucial, Wear Leveling Count on Samsung) instead of a general name that meant something else, and life used and data written are read from them where the drive has no standard ones.
- **A stuck self-test says so.** A self-test that hasn't moved in half an hour (six hours for a long one) shows as Test Stuck on Drives and "seems stuck" on the drive, with when it last moved and what to do.
- **Self-test dates past 65,535 hours are right.** A drive whose power-on counter has gone past 65,535 hours listed its newest self-tests as years old, and stopped recording new ones. Both are fixed.

**Updates**

- The main button says what it installs: Install Security Updates On 3 Hosts or Install Updates On 3 Hosts.
- Each host's line reads "8 updates (3 for security)".
- A host opened from Updates goes back to Updates, and the sidebar keeps Hosts or Updates lit as you came.

**Hosts**

- **Delete Host asks you to type the host's name,** like other steps that can't be undone.
- A host whose drives are read by This Server shows Updates Only in the Drives column.
- The host's Drives table fits its Warranty column: the drive's type moves under its name.
- The Wake Hours help says what 0 and empty mean.

**Schedules, settings and the rest**

- **A schedule's last run lists what it skipped and why** (asleep, host offline, a test already running), under Last Run.
- **Wake Sleeping Drives** is one switch in Settings and About, instead of a setting worded as its opposite.
- About no longer shows "Not scheduled" for a moment while it loads.
- Users shows each person's role and how they sign in (Password only, Password and code) in their own columns.
- Activity names every kind of change (Sign-In, Two-Factor On, Schedule Run, Schedule Changed, API Key Added and the rest), marks only failures and deletions in red, and says when a search matches nothing.
- Alerts history shows 20 a page.
- Bays: the fields are labelled Layout and Name.
- Agents: Up To Date and Last Update Failed.
- A drive's attribute units read 98% and 41°C, without a space; an LBA error line ends its sentence before "First error at LBA".
- Warranty dates read Sep 14, 2027.
- A chart's top line is never below its highest value, and a week on a phone shows a date every three days.
- **Loading looks like the page.** While a page loads it shows a flat outline of its title, buttons, filters, tiles and rows, full width, instead of grey cards at half width. Activity no longer says "No activity yet" while it loads, and Hosts no longer shows empty headings.

**Drives page**

- **Self-test pop-ups stay current.** A passed self-test pops up only for half an hour after it ends, and several at once show as one line ("4 self-tests passed"). Failed and stopped ones still stay until dismissed. The pop-ups now sit at the bottom right, clear of the sidebar, and behind open dialogs and panels so they never cover a form.
- **The Drives table fits the page.** Its Type moves under each drive's name (the Show buttons still filter by it), so Last Self-Test is no longer cut off.
- **Virtual disks are listed apart.** A virtual machine's own disks (QEMU, VirtualBox, VMware, Hyper-V) show under Virtual Disks, with no 0°C temperature and no grade, and they don't count toward the health line. They are often a drive another host already reports.
- **Charts label each value once:** no "25°, 25°, 24°" on the side or "Dec 17, Dec 17" along the bottom, and counts go up in whole numbers.
- **A self-test BmhDrives didn't start** (another tool, or the drive's own schedule) is listed as running on the drive's Self-Tests tab, as the banner above it says.

**Updates**

- **The first sentence says when no fix is out.** When every vulnerable host's exploited hole has no fix yet, it says so instead of "Install their fixes first".
- **Vulnerability totals say when none has a fix,** with thousands separators ("1,339 known, no fixes yet").
- Lower-case "nothing waiting" in the middle of a line, and finished updates no longer end with "0 updates still waiting" (older ones are cleaned up too).
- **The update dialog lists the packages** when opened from the Updates page, and doesn't offer Security Updates (0) when other updates are waiting.

**Hosts and This Server**

- **This Server has one type:** when the updates agent runs on its machine, Hosts uses that machine's type (Container, VM or Machine), as Updates does.
- **This Server opens on Updates** when its container can't see the machine's drives, without the empty Drives tab, the bays prompt or the drive-reading settings.
- Manage sits next to the Updates Agent heading.
- **Update and Update Agents can't ask twice:** a second request for the same agent within ten minutes is refused while the first is on its way.

**Elsewhere**

- Activity labels read Update All, Agent Update, Host Settings, Joined, Approved and the like, instead of Run Many, Enroll or a plain Update.
- "New drive on …" notifications name the host the drive is on now.
- About shows the short self-test's schedule as Weekly or Monthly.
- In Settings, a field alone on its row keeps the width of its neighbours.
- A focused tab's outline is no longer clipped.
- A test that failed about once in 60 runs at the turn of a minute no longer does.

## 1.0.5 (2026-12-23)

Fixes from a full pass over the live app.

**Updates**

- **Vulnerabilities are matched to the host's own release.** A Debian 13 host was checked against Debian 12's fixes, so expat 2.9.0 on trixie showed the bookworm fix 2.5.0 as the answer. That inflated the counts, lowered grades and showed fixes as "Not offered here yet". A vulnerability with no fix for the host's release now shows as having no fix yet.
- **Your password is asked once per host.** The first time you install on a host, BmhDrives asks for your password; after that, typing the host's name is enough. Turning Install From BmhDrives off and on again asks again. Allowing installs and wider schedules still ask every time.
- **Restart If Needed restarts, even with VMs or containers running.** Proxmox shuts them down cleanly first and starts the ones set to start at boot again. This needs agent 1.0.1. `BMHDRIVES_REBOOT=never` on the machine still stops any restart.
- **A host that only needs a restart gets a Restart button,** on the Updates list and its Updates tab, instead of Install with nothing to install. With nothing waiting and no restart needed, the dialog's button reads Nothing To Install and stays greyed out, and the server refuses such a run, so it can't look stuck and get started twice.
- The update dialog's text matches its Restart If Needed switch.
- **The counts agree.** Each host's line on Updates gives its urgent vulnerabilities, the same number as its Updates tab. The panel gives the urgent and the known totals together.
- **The score's gain says where it comes from:** "Restarting adds +2" when nothing is waiting but a restart, not "The waiting updates add +2". On a phone, each row shows what its grade becomes, as on a computer.
- **Shorter restart reasons:** "A new kernel is installed" instead of four kernel package names in a row.
- Better first sentences: "Up 1 since yesterday" instead of "Up 1 in 1 days", and no "Start with" when every vulnerable host has an exploited hole.
- Schedule times read like the rest of the app ("at 3:00 AM").

**Hosts, activity and notifications**

- **This Server is one row on Hosts.** When the updates agent runs on the machine BmhDrives runs on, its version and Update button show on This Server's row and Settings tab, and This Server's Updates tab shows its updates.
- **A finished update says it once:** "Finished. A restart is needed to finish." no longer repeats the restart line.
- Activity labels spell OS, SSH, VM and the like in capitals ("OS Update").
- **Notifications history loads 50 at a time,** with Load Older, and forgets deleted hosts and drives (removed now, and on every delete from now on).
- A host's new name replaces its old one in past notifications, and a container's made-up name (like `9494028a-bmhdrives-agent`) is replaced by the host's name.
- A machine asking to join again within a day isn't listed twice, and its notification points to the Hosts page.
- The Drives page's Recent Activity is called Recent Notifications, like the page See All opens.
- Self-test notifications read "Short self-test passed: Samsung 990 PRO (/dev/nvme0) on pve-01", without two sets of brackets.
- **Questions use the app's own dialog,** not the browser's, for Run Now, deleting, replacing keys and the rest.

**Drives and self-tests**

- **Self-tests from the drive's own log show when they ran,** worked out from its power-on hours ("About Dec 20"), and the Drives page shows when each drive was last tested.
- A schedule's Run Now shows as "Schedule run by hand" with who ran it, not "Scheduled".
- The self-test progress bar moves steadily between readings, and the Drives table's columns no longer move when a test starts or ends.
- Pages no longer shift sideways when a tab is long enough to scroll.
- Long labels like Spare Blocks Left wrap instead of being cut off.
- The drive search box keeps its width while you type, so the filters beside it stay put.
- "All Healthy" instead of "No drives that need attention yet", and Edit Drive suggests "M.2 slot 1" for an M.2 drive.
- Drives shows a placeholder of its own shape while it loads.
- Links to a drive's tabs by other names work (`#/d/…/self-tests`), as do `#/settings/notifications`, `#/settings/users` and `#/settings/about`.

**Elsewhere**

- **Daily backups are saved at 1 AM each night** (this server's time), instead of drifting by a few hours each day.
- Add Host starts on Linux, whatever computer the page is opened on.
- Users shows when each person was last seen, not when they last typed their password.
- Agent 1.0.1: Restart If Needed no longer skips a restart while VMs or containers run.

## 1.0.4 (2026-12-22)

- **Set Up Updates installs the updates agent on the machine BmhDrives runs on.** In Docker or as a Node.js service, This Server's **Set Up Updates** asks for your password and runs the installer on that machine as root, then shows its output. The agent joins by itself (nothing to approve), reads no drives and allows updates, and its host takes This Server's place on Updates. In Docker this needs `pid: host`, which `docker-compose.yml` now has, and with `HOST_UPDATES: auto` (also in `docker-compose.yml`) a new deployment does it at first start. Where BmhDrives can't run it, Set Up Updates shows the one command to run on the machine, with a key made for it, instead of sending you to Add Host.
- **A run's output starts with its security check:** each package it installs with its old and new version, the known vulnerabilities the update fixes, and what the new versions still carry, before the package manager's own output.
- **Each host shows its own logo** (Proxmox, Home Assistant, Windows, Debian, Ubuntu…) in its own colour on Hosts, Updates and in the Drives table's Host column, as on its page.
- **Leave a host off Updates:** turn off **Show On The Updates Page** on a host's Updates tab for one whose updates come from elsewhere, like Home Assistant's agent app. It leaves the list and the security score, and the page names it at the bottom.
- **M.2 slots stand upright** in Bays, like the drives in the bays, with the name read along the stick.
- **Check For Updates, Check Again, Check Now and Read Now** show their ring for at least 2 seconds, so a quick answer still reads as done.
- The account row at the foot of the sidebar sits right under Settings, lined up with the links.
- Fixed: v1.0.3 reported its version as 1.0.2. This release says 1.0.4, so Home Assistant and Check For Updates see it as new.
- Agent 1.0.0, unchanged.

## 1.0.3 (2026-12-22)

- **New hosts take updates from BmhDrives by default.** Add Host's Remote Updates starts on **Allow**, the installers allow updates when nothing is set (asked in a terminal, yes is the default), and a new host starts with **Install From BmhDrives** on. Installing still needs an administrator, the host's name typed and the password; Automatic Updates stay off until turned on. Choose **Don't Allow**, or `BMHDRIVES_UPDATES=off`, for a machine that should only report. Hosts added before keep their settings.
- The Home Assistant app's **Allow Updates** is on by default.
- **Activity reads on a phone:** each entry shows when and who on one line and what happened below, instead of a squeezed column.
- Tests run once per pull request, not twice.
- Agent 1.0.0, unchanged.

## 1.0.2 (2026-12-22)

- **The machine BmhDrives runs on is on Updates,** marked This Server. With the Home Assistant app, BmhDrives shows Home Assistant's own updates (Core, OS, Supervisor and apps) and installs them in a safe order, each with a backup where Home Assistant offers one, once **Allow Updates** is on in the app's Configuration tab and **Install From BmhDrives** is on. With Docker or Node.js, the row explains that the updates-only agent is needed on that machine, with **Set Up Updates**, and steps aside once that agent reports.
- **Fixed: about 1 in 300 new HTTPS certificates was refused** by strict checkers (OpenSSL 3, Windows) when its random serial number began with a zero byte. A certificate that already works is unaffected.
- **Fixed: the server's own host asked for an agent update.** Since 1.0.1 its host page said "Agent v1.0.1 is out of date: v1.0.0 is out", and its Update button could only fail: the server reads its own drives and has no agent. The notice and the button are gone.
- **Fixed: an agent newer than the server was offered an update to the older version.** Update To now shows only when the agent is older than the one this server ships, and the server never sends an older agent.
- **A host's Install Updates… button says why it's greyed out.** When a host can't install from BmhDrives yet (Install From BmhDrives off, or the machine itself hasn't allowed it), its Updates tab now says so in a line above the numbers, with **Go To Remote Updates**. Before, the reason showed only on hover, so on a phone the button just didn't work.
- **The vulnerability checks name what they found.** Opening No Known Exploited Vulnerabilities, No Critical Vulnerabilities With A Fix or No High Vulnerabilities With A Fix lists each one (its CVE, package and version) and whether a fix is in the updates waiting, out but not offered by the host's repositories, or not out yet, and How To Fix says what to do for that case.
- **Fixed: the install commands refused `BMHDRIVES_UPDATES=security`**, which the agent and this README support (security updates only).
- Agent 1.0.0, unchanged.

## 1.0.1 (2026-12-22)

- **Fixed: dialogs and the host panel on Updates opened in the wrong place.** On a wide or scrolled page, Add Channel and Telegram For Updates showed only a dark blurred background (the dialog sat out of sight), and the host panel opened in the middle of the list. Every dialog now covers the window, centered, and the host panel docks to the right edge (full width on a phone).
- **Self-tests show at once:** Run Short Self-Test and Run Long Self-Test show the self-test as starting right away, with a moving bar, until the host reports its progress.
- **Check For Updates:** Settings → About shows whether a newer BmhDrives is out, with Check For Updates. BmhDrives asks GitHub for the latest release twice a day (it only reads; nothing installs by itself), tells administrators with a line at the top of the page after they sign in, and sends one notification per new version (**A new version of BmhDrives is out**, on by default for new channels). Check For New Versions turns it off.
- **Three more themes:** Forest and Midnight (dark) and Linen (light), eleven in all, each with all text at least 4.5:1.
- **Scrollbars in the theme's colours**, slim and without arrow buttons.
- **The Drives table fits its panel:** a long model name is cut with "…" (the full name shows on hover) instead of the table scrolling sideways.
- The agent's **Update To** button and an update run's title follow Title Case like the rest of the app, and Add Channel's Home Assistant hint points to **Settings → Connections**.
- Agent 1.0.0, unchanged.

## 1.0.0 (2026-12-22)

The first stable release: every screen cleaned up, with fewer words and fewer places to look.

- **A new look, in eight themes.** Petrol (the default), Plum, Moss, Harbor, Ember and Graphite are dark; Daylight and Blossom are light. Pick one under Settings → Appearance, where each is shown as a small picture of the app, or Match This Device (Petrol or Daylight). The choice follows your account. Every colour comes from the theme, and all text is at least 4.5:1 against what's behind it, and never under 12px.
- **Lists in groups**, worst first, with a count on each heading, on Drives and Updates.
- **Two-factor sign-in**, optional for each person: a code from an authenticator app after the password, ten one-time recovery codes, and an administrator can turn it off for someone who lost their phone. Turning it on signs out the account's other sessions. People signed in through Home Assistant use Home Assistant's own. If the only administrator loses their phone and codes, `RESET_TWO_FACTOR` (`reset_two_factor` in the app) turns it off for them at the next start.
- **Hosts and Agents are one page.** Hosts lists every host with its status, drives, connection and agent version, with Update Agents and Add Host. The Agents page and the Agents table on Drives are gone.
- **One page per host, with tabs:** Drives (drives, pools, volumes, bays), Updates (score, updates, vulnerabilities, history, remote updates) and Settings (agent, reading, manage). The separate host updates page is now the Updates tab; old links still work.
- **Remote updates without a visit where possible.** When a host hasn't allowed updates from BmhDrives, its Updates tab shows the one command to run on it, with a Copy button. It keeps the agent's settings. New installs ask on the machine whether BmhDrives may install its updates (no is the default), or Add Host puts Allow or Don't Allow in the command.
- **Updates:** one sentence on what's most urgent and where to start, a single score line, hosts in groups (Vulnerable, Updates Waiting, Needs A Hand, Not Checked, Up To Date), search, type and grade filters that combine and stay in the address, a panel beside the list for the selected host, and Install On N Hosts for every host one run can take. The install dialogs say what happens in one or two lines.
- **Settings is one page with tabs:** Appearance, General, Connections (HTTPS, moved from Agents, Home Assistant and API keys) and Backups, then Notifications, Users and About. One Save Settings bar appears when something changed. Shorter help everywhere, and backups have one Save.
- **Shorter wording on every page:** page subtitles that repeated the title are gone.
- **Your password again** to download a backup or change the password for saved backups, since a backup holds every account's password hash and secrets. Viewers no longer see update and vulnerability notifications.
- **New installs look finished:** Drives and Updates show only Add Host until there's something to list.
- **Fixed:** Download Backup failed with an error before it started.
- Agent 1.0.0.

## 0.7.0 (2026-12-21)

- **New: Updates.** One page shows every host's operating system and package updates: which hosts are up to date, which are behind and by how many updates, which have security updates waiting, which need a restart, and which run software with known vulnerabilities (CVEs). Agents check every 6 hours (adjustable) with the system's own tools: APT on Debian, Ubuntu and Proxmox VE, DNF on Fedora, RHEL, Rocky and Alma, APK on Alpine, Windows Update, and Software Update on macOS. TrueNAS and Unraid show their own system updates; Arch and openSUSE show theirs, report only.
- **Known vulnerabilities**, with severity, the package, the version that fixes it and whether that fix is in the updates waiting. They come from osv.dev for Debian, Ubuntu and Alpine (only package names and versions are sent, never host names; turn it off in Settings), and from Windows Update and DNF's security advisories. CISA's list of vulnerabilities used in attacks marks the ones to fix first: a host with one, or with a critical or high one that has a fix, shows as Vulnerable.
- **Update a host from BmhDrives**: security updates only, or all updates, with or without a restart if needed. It's off until it is allowed twice: on the machine itself (Allow Updates From BmhDrives in the install command, or `BMHDRIVES_UPDATES=allow`) and on the host's Updates page. BmhDrives sends only which updates and whether to restart, never a command; the agent runs a fixed command for its package manager, from the repositories the machine already uses, keeping its configuration files. Updates run only over HTTPS that the install command set up. You type the host's name to confirm, and the Activity log records who started it. The output streams to the host's Update History.
- **Update All**: the hosts you pick (all, or only machines, VMs or containers), one at a time (or a few), stopping at the first failure if you like. You type the number of hosts to confirm.
- **Every dialog says what will happen** before it runs: how many updates on which hosts, in what order, and whether any host restarts.
- **Security**: installing updates, Update All, and turning on remote updates or a wider schedule ask for your password again (five wrong tries pause it); API keys can't do any of it; viewers don't see the Updates page; scheduled runs and wrong passwords are in the Activity log; agent progress is rate limited. On the machine, `BMHDRIVES_UPDATES=security` allows security updates only and `BMHDRIVES_REBOOT=never` blocks restarts, whatever BmhDrives asks.
- **Security score** for every host and for all of them, from 0 to 100 with a grade: updates and vulnerabilities, plus 23 read-only checks of how each machine is set up (SSH root sign-in and passwords, accounts without a password, a second root, firewall, AppArmor or SELinux, memory address randomization, time sync, automatic updates; Defender, SMBv1, UAC and BitLocker on Windows; SIP, Gatekeeper, FileVault and the firewall on macOS). Each check says why it matters and how to fix it.
- **Biggest Wins** on the Updates page: the hosts whose waiting updates would raise the score most, with Install, the score a full patch would reach, a 30-day trend and a fully-patched streak.
- **The new versions are checked before installing**: what an update fixes, and whether the new versions still carry or bring a known vulnerability, in the update dialog and each run's output. Scheduled updates hold back when they would bring in a known exploited vulnerability.
- **Telegram for updates**: a new notification for new updates available, and on the Updates page a one-step Telegram channel with every update notification on; **Find My Chat** fills in the chat id.
- Home Assistant: a **Security score** sensor per host.
- Web build tools updated so `npm audit` reports nothing.
- **Your password again** also for adding an administrator, giving someone more access, resetting a password, making an API key and restoring a backup, so a stolen sign-in can't make itself a way around the update password.
- **Saved secrets stay with their address**: changing Home Assistant's address needs its token typed again, and changing an email channel's server, port, security or username needs its password again, so a changed address can't be used to collect a saved secret.
- **Restoring a backup** no longer starts updates that were only waiting when the backup was made.
- A host's vulnerability scan asks osv.dev about at most 5,000 new packages at a time.
- **Hosts by type**: machines, VMs and containers (LXC, Docker hosts excluded) are told apart on Updates and Hosts, with a filter by type and sortable columns.
- **Menu order**: Drives, then Updates, then the rest.
- **Automatic Updates** per host: security or all updates, daily, weekly or monthly at a set time, restarting if needed or not.
- **Restarts** happen only when asked for and needed, a minute after the updates; the host shows as restarting, not as not reporting. A Proxmox host with running VMs or containers isn't restarted.
- **VMs, containers and VPSes** join as hosts with no drives (**VM, CT Or VPS** on Add Agent, or `BMHDRIVES_DRIVES=off`): no smartmontools, updates only. Proxmox CTs cloned from one template join as separate hosts.
- **New notifications**: security updates waiting (and a reminder after 7 days), a new critical or known exploited vulnerability, updates finished or failed, a host needing a restart.
- Agent 0.6.0.

## 0.6.3 (2026-12-16)

- **Host page: Pools And Arrays and Volumes show how much is used out of the whole, then the share**, such as "15.2 GB of 247 GB (6%)", in place of "6% of 247 GB". A RAID array still shows its size alone, since how full it is isn't known.

## 0.6.2 (2026-12-16)

- **New: self-test results at the bottom left of the screen.** When a short or long self-test finishes, a notice says whether it passed, failed or stopped, on whichever page you're on, with a link to the drive's self-tests. A passed test fades away after 15 seconds; a failed or stopped one stays until you dismiss it. Results that finished while BmhDrives was closed show the next time you open it, up to a day back.
- **Fixed: some self-tests still showed "The drive stopped the test without logging a result."** after 0.6.1. The correction skipped a test when the drive logged its result in the same power-on hour that the test was started, which is the usual case for a short self-test. Those tests now get the drive's real result at its next reading.
- **Host page: Linux RAID arrays show their size**, not "0% of" their size and an empty bar, since how full an array is isn't known.
- **Home Assistant: the README has step-by-step pictures** for installing from Home Assistant. The app store lists the repository as BmhDrives.
- The Activity log names the host setting Read Every, as the app does.

## 0.6.1 (2026-12-16)

Fixes from the first production run:
- **Fixed: short and long self-tests on SATA drives ended as "The drive stopped the test without logging a result."** BmhDrives read only the drive's standard self-test log, but `smartctl -x` gives the extended log on drives that have one (most modern hard drives and many SSDs), so no result was ever found. Tests already recorded that way are corrected with the drive's real result at its next reading, and the drive's own test history now shows too. Results are also matched correctly on drives past 65,535 power-on hours, where the drive's log starts counting again from 0.
- **Hosts are read every hour by default** (was every 15 minutes). Settings now keep only what you changed, so a setting you never touched follows the new default. If you saved Settings before, Read Every stays at what was saved there.
- **Host page:** Pools And Arrays uses the full width, with each member device on its own line and the scrub result under them, so long device names no longer run into the usage bar. Bays now come after Pools And Arrays, before the agent. Reads Every shows hours when it's a whole number of hours.
- **A browser that refuses BmhDrives' own certificate is logged once an hour** per device instead of on every page load; the repeats go to the debug log.

## 0.6.0 (2026-12-14)

Security:
- **Everyone signs in once after updating:** browsers keep the session separately for the HTTP and HTTPS addresses.
- **Behind a reverse proxy with HTTPS** (`X-Forwarded-Proto: https`), the browser isn't moved, even without `TRUST_PROXY`.
- **The web app uses HTTPS with BmhDrives' own certificate.** Browsers that open it over plain HTTP from another machine move to HTTPS, so passwords and sessions never cross the network in the clear; sign-in and sessions over plain HTTP are refused. Browsers warn about the certificate: accept it at your own risk, or use a reverse proxy with a trusted certificate. API keys still work over HTTP. Turn it off with **Use HTTPS For The Web App**, or `WEB_HTTPS_ONLY=off`.
- **Home Assistant app: the first administrator is created only from Home Assistant's panel.** Before, anyone who could reach port 8097 could create it until someone opened the panel.
- **Agents take new code only over HTTPS that the install command set up, and refuse a key pin sent over plain HTTP.** Before, someone between an agent on plain HTTP and the server could send it a pin of their own and then code that runs as root or SYSTEM, or keep its key. An agent on plain HTTP now moves to HTTPS only with a certificate the system trusts; with BmhDrives' own certificate, run the HTTPS install command on it once. An agent that an older version moved to HTTPS over plain HTTP takes no new code until it's installed again with that command. Agents that are still on 0.5.2 or older don't have this protection: install them again with the HTTPS command. Agent 0.5.3.
- **Backups without a password leave out the HTTPS private key and saved tokens.** Set **Password For Saved Backups** to keep everything in daily backups, encrypted.
- The setup code is needed on the server itself too (a reverse proxy on the same machine made every visitor look local).
- Device names starting with `-` are refused; Markdown in drive names stays literal in notifications; a report can hold up to 256 drives.
- **Windows: the installer makes `%ProgramData%\BmhDrives` belong to administrators before it writes anything**, and removes a folder there that another account made first. Before, an ordinary user could create it beforehand and swap the agent's files for code that runs as SYSTEM. It also uses Node.js only from Program Files, never from a user's PATH.
- **macOS: the agent runs its own root-owned copies of Node.js and smartctl**, never the ones in Homebrew's folders, which the signed-in user can change. When the installer runs again to update, it keeps the old settings only if its folder belongs to root.
- **A machine BmhDrives already knows needs approval to get a new key too.** Before, the setup token and a host's machine id were enough to take the key of a host that had been quiet for 10 minutes.
- **Backups without a password also leave out password hashes, sessions and channel secrets** (mail password, Telegram bot token, Discord webhook, and a webhook’s address and secret). After restoring one, accounts that also exist on the server keep their current password, and so does the administrator restoring it.
- **Sign-in is also limited per account across all addresses** (30 failed tries, then a pause), so guesses spread over many addresses are slowed too. The pause doesn't lock the owner out: the right password from an address the account signed in from before still gets in.
- **An API key stops working when the administrator who made it is deleted, turned off or no longer an administrator.** The Home Assistant integration's own key is not affected.
- **Home Assistant app: only a Home Assistant administrator becomes the first BmhDrives administrator** through the panel, whether by signing in through Home Assistant or with the first-run setup form. Before, any Home Assistant user who opened the panel first did. Others start as viewers; `admin_password` in the app's configuration still creates an administrator.
- Limits against a misbehaving agent or setup token: 1,024 drives kept per host, 60 reports per 10 minutes per host, 5 waiting join requests per address and 100 in all, at most 10 join alerts an hour, and 200 join tries per address every 10 minutes. One account can hold 10 live pages open, not all 100. The agent refuses a reply from the server larger than 16 MB.

Self-tests, schedules and fixes:
- **A self-test never wakes a sleeping hard drive by surprise.** Starting one by hand, or **Run Now** on a schedule, first checks whether the drives are spinning, without waking them. If one is asleep, BmhDrives asks: **Wake And Continue** or **Stop**. In Home Assistant, press the test button a second time within 60 seconds to wake the drive. Agents check drives live from 0.5.1; older agents answer from their last reading.
- **Each schedule chooses what to do with a sleeping hard drive:** wait for it (the default), wait 1 to 6 days and then wake it, or wake it now. This replaces the global **Run Self-Tests Only While Spinning** setting; schedules made while it was off keep waking drives.
- Fixed: self-tests that were aborted or interrupted were recorded as passed, which could hide an earlier failed test. Each drive's own self-test log is read again after updating.
- Fixed: self-tests on the server's own drives could be started more than once at a time.
- Fixed: a self-test that a host never started stayed queued forever. It's now given up after 30 minutes, with a notification.
- Fixed: one failed drive scan on the server marked all of its drives missing.
- Fixed: stopping a self-test that the agent had already received didn't stop it.
- Fixed: re-running the install command turned a disabled host back on. A host that is still reporting now needs an administrator's approval to get a new key.
- Trends reach Home Assistant (`trends` and `trending_worse` on the health sensor), and bursts of more than 50 notifications all fire as Home Assistant events.
- Docker agents are updated by pulling the new image; the Agents page says so.
- A run missed by more than 2 hours while BmhDrives was off waits for its next time instead of starting late.
- Temperatures in grades follow the °C/°F setting. Failed notifications are tried again after 1, 5 and 30 minutes.
- A self-test for a host that isn't reporting, or is turned off, is refused at once instead of failing 30 minutes later. Schedules skip those drives, and a wake-later test waits for its host to come back.
- The wake prompt appears only for a self-test that can actually start (not for a drive that's missing, busy or can't run self-tests). **Run Now** shows *Starting…* while it checks the drives.
- Fixed: a failed drive scan on an agent cleared its host's name, system and logo until the next good report.
- Windows: after a one-click update, the agent starts its scheduled task again itself.
- macOS: the agent's log is rotated at 5 MB (3 old copies kept).
- Fixed: an agent name with a space ("Media Server") was cut short on macOS and lost on Alpine and other OpenRC systems.
- The Agents page says *Pull the new image* for outdated Docker agents, and Docker hosts keep showing their own OS.
- **Replace Agent Key** now locks the old agent out: it can't get a new key with the setup token until an administrator approves it.
- A machine asking to join with the same machine id as an existing host (a cloned VM, say) is flagged on the request, with what to do.
- Windows: the restart after a one-click update waits correctly when there is no console window.
- Changes to reading settings reach every host at once, instead of at its next report.
- Fixed: saving Settings could undo a Daily Backups change made since the page loaded.
- Fixed: commands queued together with an agent update were lost when the agent restarted.
- Notification retries skip a channel that was turned off. The warranty badge follows the Warranty Reminder setting. Run Now asks only about drives on hosts that are reporting.
- Note: after updating, test results that drives no longer reporting had in their own logs are gone; their other history is kept.
- Smaller fixes: warranty end dates at the end of a month, Linux RAID arrays with flags such as *(auto-read-only)*, drives renamed between boots, the sudo hint in the Linux install command, links from Home Assistant to the app, and SSD sensors in Home Assistant.

Web app:
- **The counts at the top of the Drives page can be pressed.** Drives shows the whole list, and Replace Soon or Unhealthy shows the drives that need attention; the page scrolls down to the list. The numbers count up when the page opens and when they change.
- **Press `/` to jump to the drive search.** The search box has an icon and a clear button, and Escape clears it.
- Smoother movement throughout: dialogs ease out when closed as well as in, notes at the bottom of the screen slide in and can be tapped away, a line slides under the current page in the header, the phone menu drops in, light and dark cross-fade, and usage bars fill in. All of it is turned off when the system asks for reduced motion.
- **Drive lists can be sorted** by drive, host, health, temperature, power-on time or size: press a column heading, again to reverse, a third time for the usual order. Rows glide to their new places, and the choice is remembered on this device.
- A drive whose health changes while the page is open lights up for a moment. Rows open with Space as well as Enter, and show clearly when they have keyboard focus.
- Switches spring across, and a copied command shows its check mark with a small pop.
- Fixed: the usage bars for pools, arrays and volumes on a host's page didn't show.
- About 100 style rules left over from an earlier app were removed, with no visible change.

## 0.5.0

- **New machines ask to join, and you approve them.** The install command no longer adds a host by itself. The agent asks to join, and administrators see **pve-01 wants to join BmhDrives with 4 drives** at the top of the Drives, Agents and Add Agent pages, with **Approve** and **Decline**. Approved, it joins within seconds; declined, it gets no key and can't join until you select **Allow Again** under Declined on the Agents page. Hosts already set up, and a known host running the command again, connect as before. A new notification, *A machine asks to join BmhDrives*, is on by default (Home Assistant event `bmhdrives_host_join`). Agents older than 0.5.0 can't ask, so new machines need the current install command.
- **Windows: the agent runs as `node.exe` directly.** The scheduled task no longer goes through a `run.cmd` batch file, whose empty Node.js path stopped the agent with *'""' is not recognized as an internal or external command*. The installer finds `node.exe` by its full path and checks its version, keeps the settings in `settings.json` (administrators only), and the agent writes its own log, kept under 5 MB. Reinstalling over an older install reads its settings back and stops the old agent.
- Windows: running the installer again no longer fails with *Cannot index into a null array*.
- The Windows installer waits until the agent has joined or asked to join, keeps its window open on a problem, and shows the task's result and the agent's log.
- Windows hosts show their edition, such as *Windows 11 Pro*.
- The agent closes its certificate check cleanly, so the server log no longer shows resets.
- SSD wear trends need at least a week of history.

## 0.4.0

- **Trends.** Each drive's history is turned into projections: SSD life used per month and when it reaches the limit, damaged sectors and media errors that keep growing and when the drive becomes Unhealthy at that pace, a drive running warmer than the month before or close to its heat limit, and the age limit. They're on the drive's page, under Needs Attention (*Unhealthy in about 5 weeks at this pace*, and **Trending Worse** for Healthy drives), in a new notification (*A drive is heading toward Replace Soon or Unhealthy*, on by default), and in Home Assistant (`trends` and `trending_worse` attributes, `bmhdrives_trend` event).
- **Hard drives are read only while spinning, by default.** **Read Hard Drives Only While Spinning** is now on for new installs: a sleeping drive is never woken to be read, and is read the next time it spins. Agents follow this from the moment they start, so restarting one no longer wakes its drives. Existing installs keep their saved setting; turn it on under Settings → Readings.
- An asleep drive's page shows when it was really last read.
- Windows: the install command checks the server's certificate with a compiled check instead of a PowerShell script block. This fixes *The underlying connection was closed: An unexpected error occurred on a send* in Windows PowerShell. Copy the command again from Add Agent.
- New certificates are strict DER (the Key Usage bits), for stricter TLS clients. Existing certificates and pins are kept.
- The server logs failed HTTPS handshakes with the client's address and the reason.
- The SSD wear history is kept with each reading, for trends.

## 0.3.0

- Schedules repeat every 1 to 12 months; the recommended schedules are a weekly short self-test and a long self-test every 3 months.
- Run Self-Tests Only While Spinning: a scheduled self-test on a sleeping hard drive waits until it spins up. Read Hard Drives Only While Spinning never wakes a drive to read it.
- Backup and restore: download a backup (optionally password-encrypted), daily backups on the server, and restore from a file or a saved backup, with the current data saved first.
- About And Drive Care page: what BmhDrives does to drives, and your settings checked against the recommended ones.
- Wording: Alerts are now Notifications, one name per thing (docs/WORDING.md).
- **HTTPS for agents.** BmhDrives serves HTTPS on port 8443 with its own certificate. Install commands carry its key pin, and agents accept only the server holding that key, so their traffic can't be read or redirected. Optional: refuse agents over plain HTTP. Your own certificate works too (`TLS_CERT`, `TLS_KEY`).
- **Agents** page (was Add Agent): every agent's connection, encryption, version and last contact; **Update** and **Update All** update agents remotely (each file checked against its checksum) and move plain-HTTP agents to HTTPS. A host's page shows its agent in detail.
- Logos for each system: Proxmox, macOS, Windows, Ubuntu, Debian, Fedora, Arch, Alpine, Raspberry Pi, TrueNAS, Unraid, Docker, Home Assistant.
- Reading drives: how often to look for new drives and how often to wake a drive that is always asleep (or never) are settings, for all hosts and per host.
- Proxmox VE is its own choice on Add Agent.

## 0.2.0

- **Add Agent** page: choose Linux, macOS, Windows, Docker, TrueNAS, Unraid or Home Assistant, copy one command, paste it on the machine, and watch it appear with its drives.
- Setup token: agents add themselves and get their own key. Running the command again on the same machine reconnects it to the same host.
- macOS agent (LaunchDaemon, smartmontools from Homebrew).
- **Bays**: draw each machine's bays and M.2 slots as they look, place the drives, and see each bay lit by its drive's health. Presets for desktop NAS, rack servers and PCs.
- Alerts about a drive say which bay it's in; the Home Assistant Health sensor has a `bay` attribute.
- Fixed: a self-test could stay "running" after the drive finished it, which blocked the next test on that drive.
- Fixed: extra drives with a comma in them (`/dev/sda:megaraid,0`) were split in two.
- macOS shows the startup disk and other disks instead of the system's internal volumes.

## 0.1.0

- First release.
- Reads this machine's drives without an agent; agents for Linux, Proxmox, TrueNAS, Unraid, Windows, Docker and Home Assistant.
- Healthy, Replace Soon and Unhealthy grades with the reasons for each, attribute history and temperature charts.
- Short and long self-tests started from BmhDrives or Home Assistant, and schedules (daily, weekly, monthly) for chosen drives.
- Warranty, purchase details, location and notes for each drive.
- Alerts to Home Assistant, email, Discord, Telegram and webhooks.
- Pools, RAID arrays and volume usage for each host.

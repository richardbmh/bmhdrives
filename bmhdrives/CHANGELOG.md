# Changelog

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

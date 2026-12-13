# Changelog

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

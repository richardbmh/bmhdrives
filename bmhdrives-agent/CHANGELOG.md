# Changelog

## 1.0.19 (2026-12-28)

Agent 1.0.14. It says how far its clock is from UTC, so BmhDrives reads zpool's resilver start in the host's own time. Released with BmhDrives 1.0.19: see the BmhDrives app's changelog.

## 1.0.18 (2026-12-28)

Agent 1.0.13. While a ZFS pool resilvers or scrubs, it sends zpool's whole progress (how far, and the time to go), and for a Linux RAID array which it is (recovery, resync, reshape or check) and mdadm's estimate, so BmhDrives can say when a rebuild ends. A RAID array's progress no longer picks up the next array's. Released with BmhDrives 1.0.18: see the BmhDrives app's changelog.

## 1.0.17 (2026-12-28)

Agent 1.0.12. It runs a burn-in's surface scan with badblocks on Linux: read-only, or, where BMHDRIVES_WRITE_SCANS=allow (write_scans here) allows it, a write scan that it starts only on a drive whose serial number matches and that isn't mounted, in a pool or array, or swap. The app's image now includes badblocks. Released with BmhDrives 1.0.17: see the BmhDrives app's changelog.

## 1.0.16 (2026-12-28)

Agent 1.0.11, unchanged. Released with BmhDrives 1.0.16: see the BmhDrives app's changelog.

## 1.0.15 (2026-12-28)

Agent 1.0.11, unchanged. Released with BmhDrives 1.0.15: see the BmhDrives app's changelog.

## 1.0.14 (2026-12-27)

Agent 1.0.11. While an update installs with nothing to show, such as Windows Update, it tells BmhDrives every few minutes that it's still going. An update that never finished, after a power cut, no longer stops later ones once it has been quiet for 6 hours. Snapshot Before Updating takes a snapshot only when something waits to install. Released with BmhDrives 1.0.14: see the BmhDrives app's changelog.

## 1.0.13 (2026-12-25)

Agent 1.0.10. Snapshot Before Updating now checks that zfs works on the machine first, so a Proxmox container on ZFS isn't asked for a snapshot only its host can take. Released with BmhDrives 1.0.13: see the BmhDrives app's changelog.

## 1.0.12 (2026-12-24)

Agent 1.0.9. It tells BmhDrives when Home Assistant has a newer version of this app waiting, so the Hosts page can say so, and on a machine whose system disk is on ZFS it takes a snapshot before installing updates when BmhDrives asks. It reads only this app's own info from Home Assistant, which needs no new permission. Released with BmhDrives 1.0.12: see the BmhDrives app's changelog.

## 1.0.11 (2026-12-23)

Agent 1.0.7. Released with BmhDrives 1.0.11: see the BmhDrives app's changelog.

## 1.0.10 (2026-12-23)

Agent 1.0.6. Released with BmhDrives 1.0.10: see the BmhDrives app's changelog.

## 1.0.9 (2026-12-23)

Agent 1.0.5. Released with BmhDrives 1.0.9: see the BmhDrives app's changelog.

## 1.0.8 (2026-12-23)

Agent 1.0.4: the Docker image (Docker, Unraid and TrueNAS) takes agent updates from BmhDrives and keeps them in its /state volume. The Home Assistant agent app still updates in Home Assistant. Released with BmhDrives 1.0.8: see the BmhDrives app's changelog.

## 1.0.7 (2026-12-23)

Agent 1.0.3: in Docker on TrueNAS SCALE it reports TrueNAS (from the kernel it shares with the host) instead of the container's Debian, and says that TrueNAS updates itself. Released with BmhDrives 1.0.7: see the BmhDrives app's changelog.

## 1.0.6 (2026-12-23)

Agent 1.0.2: it reports which drive each ZFS pool member is on, so a degraded pool names the drive (Tank B, /dev/sdb) instead of a partition ID. Released with BmhDrives 1.0.6: see the BmhDrives app's changelog.

## 1.0.5 (2026-12-23)

Agent 1.0.1: Restart If Needed restarts the machine even while VMs or containers run (Proxmox shuts them down cleanly first). Released with BmhDrives 1.0.5: see the BmhDrives app's changelog.

## 1.0.4 (2026-12-22)

Agent 1.0.0, unchanged. Released with BmhDrives 1.0.4: see the BmhDrives app's changelog.

## 1.0.3 (2026-12-22)

Agent 1.0.0, unchanged. Released with BmhDrives 1.0.3: see the BmhDrives app's changelog.

## 1.0.2 (2026-12-22)

Agent 1.0.0, unchanged. Released with BmhDrives 1.0.2: see the BmhDrives app's changelog.

## 1.0.1 (2026-12-22)

Agent 1.0.0, unchanged. Released with BmhDrives 1.0.1: see the BmhDrives app's changelog.

## 1.0.0 (2026-12-22)

Agent 1.0.0, released with BmhDrives 1.0.0. Its messages point to Add Host, where Add Agent was. The BmhDrives web app is cleaned up throughout: see the BmhDrives app's changelog.

## 0.7.0 (2026-12-21)

Agent 0.6.0. On the Updates page this machine shows as updating in Home Assistant: Home Assistant OS and its apps update there, so BmhDrives doesn't check or install them. The agent also reports whether it is a machine, VM or container, and honours `BMHDRIVES_UPDATES=security` (security updates only) and `BMHDRIVES_REBOOT=never` (never restarted from BmhDrives). It also runs read-only security checks (SSH, accounts, firewall, AppArmor or SELinux, address randomization, time sync, automatic updates; Defender, SMBv1, UAC, BitLocker; SIP, Gatekeeper, FileVault) for the security score. Released with BmhDrives 0.7.0.

## 0.6.3 (2026-12-16)

Agent 0.5.3, no change. Released with BmhDrives 0.6.3.

## 0.6.2 (2026-12-16)

Agent 0.5.3, no change. Released with BmhDrives 0.6.2.

## 0.6.1 (2026-12-16)

Agent 0.5.3, no change. Released with BmhDrives 0.6.1.

## 0.6.0 (2026-12-14)

Agent 0.5.3.

- **BmhDrives can move the agent only to the same machine, and never with a key pin sent over plain HTTP.** Before, someone between the agent on plain HTTP and the server could redirect it, and its key, to a server of their own. Over plain HTTP the agent now moves only to an HTTPS address with a certificate the system trusts; with BmhDrives' own certificate, enter the address and pin from Add Agent in this app's configuration instead.
- Refuses a reply from the server larger than 16 MB.
- Checks live whether a hard drive is spinning, without waking it, so BmhDrives can ask before a self-test wakes a sleeping drive.
- A failed drive scan keeps this host's name, system and logo in BmhDrives instead of clearing them until the next good report.
- Device names starting with `-` are refused.

## 0.5.0

- **Asks to join, and an administrator approves it.** With a setup token, the agent asks BmhDrives to join and waits; an administrator sees the request with **Approve** and **Decline**. A host that already joined reconnects as before.
- Closes its certificate check cleanly, so the BmhDrives log no longer shows resets.

## 0.4.0

- **Hard drives are read only while spinning by default**, from the moment the agent starts, so restarting it no longer wakes sleeping drives.

## 0.3.0

- Connects over HTTPS with BmhDrives' key pin (`server_pin`): encrypted, and only to your BmhDrives server.
- Reports its health (version, connection, memory) for the Agents page. Code updates come with the app; BmhDrives can still move it to HTTPS.

## 0.2.0

- Sets itself up with the setup token from Add Agent in BmhDrives, and keeps its own key in the app's data.
- Reports again every minute while a self-test runs.

## 0.1.0

- First release: reports this machine's drives to a BmhDrives server, and runs and stops self-tests on request.

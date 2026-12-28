# BmhDrives

Drive health for every host you own: SMART readings and history, a clear grade for each drive (**Healthy**, **Replace Soon** or **Unhealthy**), self-tests you can start or schedule, warranty dates, and notifications. It reads this Home Assistant host's drives on its own; other hosts (NAS, Proxmox, TrueNAS, Unraid, Windows, Docker) run the small BmhDrives agent.

## First start

1. Turn off **Protection Mode** in the **Info** tab, so BmhDrives can read this host's drives.
2. Start the app and open it from the sidebar (**Drives**). The first Home Assistant user to open it becomes the BmhDrives administrator.
3. Home Assistant finds BmhDrives on its own: accept it under **Settings → Devices & services**. Each drive becomes a device with its health, temperature and self-test buttons, and each schedule becomes a switch.

## Add other hosts

In BmhDrives, open **Add Host**, pick what the host runs (Linux and Proxmox, macOS, Windows, Docker, TrueNAS SCALE, Unraid or Home Assistant), copy the one command and paste it on the host. It appears with its drives a few seconds later. Agents connect to this app on port **8443** over HTTPS, checking this app's pinned key, so that port must be reachable from them (it's open by default, on this host's IP). Agents set up before HTTPS use port **8097** until you select **Update** for them on the Hosts page. Opening BmhDrives directly in a browser moves to HTTPS on 8443 too, so passwords aren't sent in the clear.

## Options

| Option | |
|---|---|
| `ingress_sso` | Sign Home Assistant users in to BmhDrives automatically when opened from the sidebar. |
| `local_drives` | Read this host's own drives. Turn off if only agents should report. |
| `allow_updates` | Let BmhDrives install Home Assistant's own updates (Core, OS, Supervisor and apps) from its Updates page. On by default; turn it off to only see them. Install From BmhDrives on this host's Updates tab must be on too. BmhDrives shows the updates either way. |
| `write_scans` | Optional: `true` lets a burn-in run a write scan on this host's own drives, which erases the drive it scans. Off unless set. |
| `extra_devices` | Drives the scan can't find, such as drives behind a RAID card. One per entry, as `device:type`: `/dev/sda:megaraid,0`, `/dev/sg1:cciss,0`. |
| `reset_two_factor` | Optional: a username whose two-factor sign-in is turned off when the app starts, for someone who lost their phone and recovery codes. Remove it again once they're signed in, or it's turned off at every start. |
| `admin_password` | Optional: the password of a first `admin` user, made at start. Without it, the first administrator is created when a Home Assistant administrator first opens BmhDrives from Home Assistant's sidebar; the open port can't be used for that. |
| `log_level` | `debug` shows every reading and command. |

## How grades work

- **Unhealthy**: the drive's own SMART check failed, a critical attribute is past its failure threshold or at a value where 10% or more of drives fail within a year, the last self-test failed, or an NVMe drive reports media errors or a critical warning. Back it up and replace it.
- **Replace Soon**: not failing yet, but close: reallocated or pending sectors are growing, a non-critical attribute is at a value where 20% or more of drives fail within a year (Backblaze data), an SSD has used 90% of its rated life, the drive is running too hot, or it's older than the age you set.
- **Healthy**: none of the above.

Each drive's page says exactly which readings caused its grade. An attribute that's wrong for a particular drive model can be ignored on that drive.

A hard drive's page also compares its model with Backblaze's published failure rates, and marks a model that fails often. That never changes the grade.

## Prometheus

Drive, host and pool metrics are at `/api/metrics`, for Grafana. Use a View Only API key (Settings → Connections → API Keys) as the bearer token. The scrape config is in the README.

## Credits

BmhDrives builds on [Scrutiny](https://github.com/AnalogJ/scrutiny) by Jason Kulatunga (MIT license): its SMART attribute descriptions and its failure rates from Backblaze's published drive data. The failure rates by model are from [Backblaze Drive Stats](https://www.backblaze.com/cloud-storage/resources/hard-drive-test-data) (source: Backblaze).

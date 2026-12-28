# BmhDrives wording

One name for each thing, used the same way in the web app, notifications, Home Assistant and these docs.

## Capitalization

- **Title Case**: buttons, page and section titles, tabs, menu items, table headers, field labels, status pills and grades.
- **Sentence case**: help text, descriptions, notifications, toasts, confirmations and errors.
- No period on labels, buttons or reason phrases. Help text that is one short phrase has no period.

## Fewer words

- A page title stands alone: no subtitle that repeats it.
- Say a thing once. If a label, a count or a button already says it, the help text doesn't.
- Help text is a phrase, not a paragraph. Details go in the README.
- Where something has to change on the host itself, show the exact command, with Copy, right there.

## Glossary

| Term | Means | Don't say |
|---|---|---|
| Host | A computer BmhDrives watches: this server, or one running the agent | machine, device, node |
| Agent | The small program installed on a host that reads its drives | client, collector |
| Drive | A hard drive, SSD or NVMe drive | disk, device |
| Hard Drive · SSD · NVMe Drive | The three drive types | HDD (in prose) |
| Healthy · Replace Soon · Unhealthy | The three grades, written exactly like this everywhere | OK, Warning, Failing, Bad |
| Missing | A drive that was in a host's earlier report but not its last one | gone, removed |
| Reading | One SMART read of a drive | scan, poll |
| Self-Test | A test the drive runs on itself: Short (about 2 minutes) or Long (several hours) | test, scan |
| Life Used | How much of an SSD's rated writes it has used, in % | life left, wear, rated life |
| Power-On Time | Hours the drive has been powered on | powered on, age |
| Notification | A message about a change: in the app, and sent through a channel | alert |
| Channel | Where notifications are sent: Home Assistant, email, Discord, Telegram, ntfy, Gotify, webhook | destination, target |
| Schedule | A self-test that runs on a timetable | job, task |
| Burn-In | A new drive's checks in turn: a short self-test, a surface scan, a long self-test, then Passed, Failed or Stopped | stress test, soak test |
| Surface Scan | A burn-in's read of every block: Read-Only, or Write (erases the drive) | badblocks (in the app), surface test |
| Bay | A slot in a host's case that holds a drive | slot, tray |
| Spare | A drive kept on the shelf, ready to replace one in a host: On The Shelf or In Use | backup drive, cold spare (in prose) |
| Warranty Return | A drive sent back to its maker: To Send, Sent, Received By Maker, Replacement Shipped, Replaced or Refused | RMA (in the app), claim |
| Rebuild | A pool or array copying data back onto a drive: a ZFS resilver, or a Linux RAID recovery, resync or reshape | repair, reconstruct |
| Model Failure Rate | How often the drive's model failed a year in Backblaze's Drive Stats: Fails Often, Reliable or near their average | AFR (in prose), reliability score |
| Updates · Security Updates | OS and package updates waiting on a host, and the ones its system marks as security fixes | patches, upgrades |
| Vulnerability | A known security flaw (a CVE) in software a host runs. Vulnerable: one attackers use, or a critical or high one with a fix out | CVE (in prose), exploit |
| Update All · Automatic Updates | Updating chosen hosts in turn; a host's own update timetable | bulk update, auto-patching |
| Remote Updates | Whether BmhDrives may install a host's updates: Automatic, Manual, Host Must Allow, Off or Report Only | remote patching |
| Theme | One of the eight colour sets: Petrol, Plum, Moss, Harbor, Ember, Graphite, Daylight, Blossom | skin, dark mode (for a theme) |
| Two-Factor Sign-In | A code from an authenticator app as well as the password | 2FA, MFA (in the app) |
| Recovery Code | One of ten one-time codes that sign in in place of the app's code | backup code |

## The secrets

| Name | Looks like | What it's for |
|---|---|---|
| Setup Code | 8 digits | Creates the first administrator account. Printed in the server log at first start |
| Enrollment Token | `bde_…` | Lets a new host's agent ask to join BmhDrives. It's in the commands on Add Host |
| Agent Key | `bda_…` | Each agent's own key, given to it when it joins |
| API Key | `bdk_…` | Lets the Home Assistant integration or a script use BmhDrives |
| Recovery Code | `4F7K-2M9Q-HX3B` | Signs in once in place of the authenticator app's code. Shown once when two-factor sign-in is turned on |

## Roles

| Role | Can |
|---|---|
| Viewer | View drives, hosts, self-tests and notifications |
| Operator | Viewer, plus run self-tests and edit drive details and schedules |
| Administrator | Operator, plus hosts and their agents, notifications, settings and users |

## Notifications

Line 1 says what happened. Line 2 says what to do. The last line gives the place:

> Self-test failed on WDC WD140EDFZ (Garage-NAS)
> Read failure. First error at LBA 1234.
> Back up its data and replace the drive.
> Location: Bay 2 of Garage-NAS.

## Home Assistant names

Entity IDs never change when a name changes, so automations keep working.

| Entity | Name | Shows |
|---|---|---|
| Drive sensor | Health | Healthy, Replace Soon or Unhealthy |
| Drive binary sensor | Needs attention | On when Replace Soon, Unhealthy or missing |
| Drive sensor | Power-on time | Hours (shown in days) |
| Drive sensor | Life used | % of rated writes (SSDs) |
| Host binary sensor | Agent connection | Connected or Disconnected |
| Host sensor | Drives on host | Count |
| Host sensor | Updates waiting | Count, with the security ones |
| Host sensor | Urgent vulnerabilities | Count: exploited, or critical or high with a fix |
| Host binary sensor | Restart needed | On or off |
| BmhDrives sensor | Total drives | Count |
| BmhDrives sensor | Drives needing attention | Count |

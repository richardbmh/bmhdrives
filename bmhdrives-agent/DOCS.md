# BmhDrives Agent

Use this app when **BmhDrives runs on another host** (a NAS, a server, Docker) and you also want this Home Assistant host's drives on it. If BmhDrives itself runs as a Home Assistant app here, you don't need the agent: BmhDrives reads this host's drives on its own.

## Set up

1. In BmhDrives, open **Add Host** and choose **Home Assistant**. It shows the settings to paste.
2. Here, open the **Configuration** tab, switch to **Edit in YAML**, and paste them. They look like this:
   ```yaml
   server_url: https://192.168.1.10:8443
   server_pin: "sha256//…"
   setup_token: bde_…
   ```
3. In the **Info** tab, turn off **Protection Mode**. Reading SMART data needs raw access to the drives.
4. Start the app. It asks BmhDrives to join: approve it at the top of the Drives or Hosts page in BmhDrives. The host shows as Reporting within a minute.

The agent only makes outgoing connections to BmhDrives. It reads the drives, and runs or stops self-tests and a burn-in's read-only surface scan when you ask from BmhDrives or Home Assistant. It changes nothing else, unless you allow write scans.

## Options

| Option | |
|---|---|
| `server_url` | BmhDrives' address. Use the HTTPS address (port 8443) from Add Host, so the connection is encrypted. |
| `server_pin` | BmhDrives' key pin from Add Host (it starts with `sha256//`). With it, the agent connects only to your BmhDrives server. |
| `setup_token` | The Enrollment Token from Add Host in BmhDrives. The agent uses it once to ask to join, and keeps its own key in the app's data once it's approved. |
| `agent_key` | Instead of the Enrollment Token: this host's own key, from the host's page in BmhDrives. |
| `name` | The name shown in BmhDrives (default: this host's name). |
| `write_scans` | `true` lets a burn-in in BmhDrives run a write scan here, which erases the drive it scans. Off unless set. |
| `log_level` | `debug` shows each command and report |

# BmhDrives Agent

Use this app when **BmhDrives runs on another host** (a NAS, a server, Docker) and you also want this Home Assistant host's drives on it. If BmhDrives itself runs as a Home Assistant app here, you don't need the agent: BmhDrives reads this host's drives on its own.

## Set up

1. In BmhDrives, open **Add Agent** and choose **Home Assistant**. It shows the address and Enrollment Token to use.
2. Here, open the **Configuration** tab and fill in:
   - **server_url**: BmhDrives' address as this host reaches it, such as `http://192.168.1.10:8097`
   - **setup_token**: the Enrollment Token (it starts with `bde_`)
3. In the **Info** tab, turn off **Protection Mode**. Reading SMART data needs raw access to the drives.
4. Start the app. In BmhDrives, the host shows as Reporting within a minute.

The agent only makes outgoing connections to BmhDrives. It reads the drives, and runs or stops self-tests when you ask from BmhDrives or Home Assistant. It changes nothing else.

## Options

| Option | |
|---|---|
| `server_url` | BmhDrives' address |
| `setup_token` | The Enrollment Token from Add Agent in BmhDrives. The agent uses it once to set itself up, and keeps its own key in the app's data. |
| `agent_key` | Instead of the Enrollment Token: this host's own key, from the host's page in BmhDrives. |
| `name` | The name shown in BmhDrives (default: this host's name). |
| `log_level` | `debug` shows each command and report |

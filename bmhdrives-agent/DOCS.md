# BmhDrives Agent

Use this app when **BmhDrives runs on another machine** (a NAS, a server, Docker) and you also want this Home Assistant machine's drives on it. If BmhDrives itself runs as a Home Assistant app here, you don't need the agent: BmhDrives reads this machine's drives on its own.

## Set up

1. In BmhDrives, open **Add Agent** and choose **Home Assistant**. It shows the address and setup token to use.
2. Here, open the **Configuration** tab and fill in:
   - **server_url**: BmhDrives' address as this machine reaches it, such as `http://192.168.1.10:8097`
   - **setup_token**: the setup token (it starts with `bde_`)
3. In the **Info** tab, turn off **Protection Mode**. Reading SMART data needs raw access to the drives.
4. Start the app. In BmhDrives, the host shows as Reporting within a minute.

The agent only makes outgoing connections to BmhDrives. It reads the drives, and runs or stops self-tests when you ask from BmhDrives or Home Assistant. It changes nothing else.

## Options

| Option | |
|---|---|
| `server_url` | BmhDrives' address |
| `setup_token` | The setup token from Add Agent in BmhDrives. The agent uses it once to set itself up, and keeps its own key in the app's data. |
| `agent_key` | Instead of the setup token: this host's own key, from the host's page in BmhDrives. |
| `name` | The name shown in BmhDrives (default: this machine's name). |
| `log_level` | `debug` shows each command and report |

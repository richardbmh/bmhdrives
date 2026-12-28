# Developing BmhDrives

## How it fits together

```
 hosts with drives                             BmhDrives server (Node, SQLite)        Home Assistant (optional)
 ┌───────────────────────────┐  HTTPS/HTTP    ┌──────────────────────────────┐ REST ┌───────────────────────┐
 │ agent (Linux, Proxmox,    │ ─────────────► │ grades · history · tests     │◄─────│ BmhDrives integration │
 │ TrueNAS, Unraid, Windows, │  reports, and  │ schedules · notify · web app │      │ devices, sensors,     │
 │ Docker, Home Assistant)   │  long-poll for │ reads its own drives too     │      │ buttons, switches,    │
 └───────────────────────────┘  commands      └──────────────────────────────┘      │ events                │
                                                                                     └───────────────────────┘
```

- **The server** (`bmhdrives/`) is a Node.js app with a SQLite database and a Preact web app. It grades drives, keeps their history, runs schedules, sends notifications and serves the web app. It also reads the drives of the machine it runs on.
- **Agents** run `smartctl` on each host every hour (adjustable) and send the results to the server. They pick up commands by long-polling, so the host needs no open port. Commands are: read now, start or stop a self-test, and update. While a self-test runs, the agent reports every minute.
- **The Home Assistant integration** (`custom_components/bmhdrives/`), optional, reads the server's API. It turns drives into devices, sensors, buttons and switches, and turns notifications into events.

| Folder | Contents |
|---|---|
| `bmhdrives/` | The server and web app. Runs on its own in Docker or Node.js, or as a Home Assistant app. |
| `bmhdrives/agent/` | The agent, its Dockerfile, and the installers for Linux, macOS and Windows. The server hands these out. |
| `bmhdrives-agent/` | The agent as a Home Assistant app, for a Home Assistant host reporting to a BmhDrives server elsewhere. |
| `custom_components/bmhdrives/` | The Home Assistant integration. |
| `tools/` | The demo, the screenshot tools, a fake `smartctl` for testing, and build helpers. |
| `tests/` | Server tests and real `smartctl` samples (ATA, SATA SSD, NVMe, SAS and failing drives). |
| `docs/` | The logo, the screenshots and the wording guide. |

## Build and test

```sh
cd bmhdrives/server && npm ci && npm test     # grading engine and end-to-end server tests
cd bmhdrives/web && npm ci && npx vite build  # the web app (the server serves web/dist)
node tools/sync-collector.mjs                 # after changing server/src/collector.js
```

`tools/fake-smartctl.mjs` stands in for smartctl with real drive data (`SMARTCTL=tools/fake-smartctl.mjs`). Its self-tests can pass or fail, so you can try everything without real drives.

## Backblaze failure rates

The failure rates by model (`bmhdrives/server/src/data/backblaze.json`) are Backblaze's lifetime table from their quarterly Drive Stats post. To bring in a newer one, copy its rows into a text file and run `node tools/backblaze-rates.mjs table.tsv --period-end YYYY-MM-DD --url POST_URL`: it checks that each row's rate matches its failures and drive-days, then writes the file. Update the period and the post in the README's Credits and in NOTICE, since Backblaze asks to be cited.

## Try the demo

```sh
node tools/demo.mjs
```

The demo starts a throwaway BmhDrives on `http://localhost:8197`, with HTTPS on 8543. It uses a temporary data folder and reads none of your drives. It sets up five made-up hosts:

| Host | System | Drives |
|---|---|---|
| garage-nas | TrueNAS | Six drives in drawn bays: one failing, one wearing out |
| pve-01 | Proxmox | An NVMe drive, a SATA SSD and a SAS drive |
| media-server | Ubuntu | Two drives, on an agent that needs an update |
| studio-mac | macOS | Its internal Apple SSD |
| office-pc | Windows | An NVMe drive and a hard drive |

It also adds:

- a month of temperature and wear history
- self-test results
- schedules
- users
- notification channels
- a backup

Sign in as `admin` with the password `demo-password-1`. Press Ctrl-C to stop the demo and delete its data. With `--seed-only`, it prints a session token and exits.

## Retake the screenshots

Every screenshot in the README comes from the demo. To take them all again after a change to the web app, build the web app, then run:

```sh
node tools/readme-screenshots.mjs
```

It starts the demo, takes each picture into `docs/` at the size the README uses, and stops the demo. It needs Google Chrome in its usual place on macOS, or `CHROME` set to the browser's path. To take single pictures of a running demo, use `tools/screenshots.mjs` with the session token the demo prints.

## Release a version

Home Assistant offers an update only when the version in `config.yaml` changes, and the Docker images are published only from a version tag.

1. Set the new version in `bmhdrives/server/package.json`, `bmhdrives/web/package.json` (and the top of both `package-lock.json` files), `bmhdrives/config.yaml`, `bmhdrives-agent/config.yaml` and `custom_components/bmhdrives/manifest.json`. When the agent's code changed, also raise `VERSION` in `bmhdrives/agent/agent.js` and its `package.json`, then run `node tools/sync-collector.mjs`.
2. Move the **Unreleased** notes in `bmhdrives/CHANGELOG.md` under the new version, and add the agent's changes to `bmhdrives-agent/CHANGELOG.md`. The tests check that the versions agree and that both changelogs have an entry.
3. Merge to main, then tag it: `git tag v1.0.0 && git push origin v1.0.0` (with the `v`: the **Images** workflow runs only for tags that start with it). It publishes `ghcr.io/richardbmh/bmhdrives` and `ghcr.io/richardbmh/bmhdrives-agent` as `1.0.0` and `latest`.

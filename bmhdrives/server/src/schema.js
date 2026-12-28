// Tables. Times are milliseconds since 1970; dates the owner types are 'YYYY-MM-DD' text.
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT)`,
  `CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT, email TEXT, role TEXT NOT NULL,
    pw_salt TEXT, pw_hash TEXT, ha_user_id TEXT UNIQUE, must_change INTEGER DEFAULT 0, disabled INTEGER DEFAULT 0,
    theme TEXT, photo TEXT, created_at INTEGER, last_login_at INTEGER)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at INTEGER, expires_at INTEGER, ip TEXT, user_agent TEXT, via TEXT)`,
  `CREATE TABLE IF NOT EXISTS api_keys (
    id TEXT PRIMARY KEY, name TEXT, prefix TEXT, key_hash TEXT UNIQUE, scope TEXT, created_by TEXT,
    created_at INTEGER, last_used_at INTEGER, revoked INTEGER DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS audit (
    id TEXT PRIMARY KEY, ts INTEGER, user_id TEXT, username TEXT, ip TEXT, action TEXT,
    entity_type TEXT, entity_id TEXT, summary TEXT, changes TEXT)`,
  `CREATE INDEX IF NOT EXISTS audit_ts ON audit(ts)`,

  // A machine that reports drives: this server itself (local = 1) or one running the agent.
  `CREATE TABLE IF NOT EXISTS hosts (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, local INTEGER DEFAULT 0, key_hash TEXT UNIQUE, key_prefix TEXT,
    hostname TEXT, platform TEXT, os TEXT, arch TEXT, agent_version TEXT, smartctl TEXT, ip TEXT,
    system TEXT, storage TEXT, options TEXT, error TEXT,
    last_seen INTEGER, last_report INTEGER, offline INTEGER DEFAULT 0, disabled INTEGER DEFAULT 0, created_at INTEGER)`,

  `CREATE TABLE IF NOT EXISTS drives (
    id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE, dkey TEXT NOT NULL,
    device TEXT, dev_type TEXT, protocol TEXT, type TEXT, model TEXT, family TEXT, vendor TEXT, serial TEXT, wwn TEXT,
    firmware TEXT, capacity INTEGER, rpm INTEGER, form_factor TEXT, interface TEXT,
    grade TEXT, grade_since INTEGER, reasons TEXT, smart_passed INTEGER,
    temp REAL, temp_max REAL, power_on_hours INTEGER, power_cycles INTEGER, bytes_read INTEGER, bytes_written INTEGER,
    wear_pct REAL, spare_pct REAL,
    test_running INTEGER DEFAULT 0, test_remaining INTEGER, test_kind TEXT, last_test TEXT,
    first_seen INTEGER, last_seen INTEGER, missing INTEGER DEFAULT 0, asleep INTEGER DEFAULT 0, error TEXT,
    label TEXT, location TEXT, notes TEXT, purchased_on TEXT, purchase_price REAL, seller TEXT,
    warranty_months INTEGER, warranty_until TEXT, ignored TEXT, archived INTEGER DEFAULT 0,
    UNIQUE(host_id, dkey))`,
  // Latest full smartctl output per drive (the Raw Output view).
  `CREATE TABLE IF NOT EXISTS drive_raw (drive_id TEXT PRIMARY KEY REFERENCES drives(id) ON DELETE CASCADE, ts INTEGER, json TEXT)`,
  // Attribute history: kept when something changed, and once a day otherwise.
  `CREATE TABLE IF NOT EXISTS readings (
    drive_id TEXT NOT NULL REFERENCES drives(id) ON DELETE CASCADE, ts INTEGER NOT NULL, grade TEXT,
    power_on_hours INTEGER, attrs TEXT, PRIMARY KEY(drive_id, ts))`,
  `CREATE TABLE IF NOT EXISTS temps (drive_id TEXT NOT NULL REFERENCES drives(id) ON DELETE CASCADE, ts INTEGER NOT NULL, temp REAL, PRIMARY KEY(drive_id, ts))`,

  `CREATE TABLE IF NOT EXISTS tests (
    id TEXT PRIMARY KEY, drive_id TEXT NOT NULL REFERENCES drives(id) ON DELETE CASCADE, kind TEXT, source TEXT,
    schedule_id TEXT, requested_by TEXT, requested_at INTEGER, started_at INTEGER, finished_at INTEGER,
    status TEXT, message TEXT, hours INTEGER, lba INTEGER)`,
  `CREATE INDEX IF NOT EXISTS tests_drive ON tests(drive_id, requested_at)`,
  // Work waiting for a host: start or stop a self-test, report now.
  `CREATE TABLE IF NOT EXISTS commands (
    id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE, drive_id TEXT, test_id TEXT,
    action TEXT, args TEXT, status TEXT, created_at INTEGER, sent_at INTEGER, done_at INTEGER, result TEXT)`,
  `CREATE INDEX IF NOT EXISTS commands_host ON commands(host_id, status)`,

  `CREATE TABLE IF NOT EXISTS schedules (
    id TEXT PRIMARY KEY, name TEXT, enabled INTEGER DEFAULT 1, kind TEXT, frequency TEXT, weekday INTEGER, monthday INTEGER,
    time TEXT, targets TEXT, last_run INTEGER, next_run INTEGER, created_at INTEGER)`,

  `CREATE TABLE IF NOT EXISTS channels (
    id TEXT PRIMARY KEY, name TEXT, kind TEXT, enabled INTEGER DEFAULT 1, config TEXT, events TEXT,
    last_sent INTEGER, last_error TEXT, created_at INTEGER)`,
  // What happened (shown under Alerts, sent to channels, read by Home Assistant).
  `CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY, ts INTEGER, kind TEXT, level TEXT, drive_id TEXT, host_id TEXT, title TEXT, message TEXT, sent TEXT)`,
  `CREATE INDEX IF NOT EXISTS events_ts ON events(ts)`,
];

export const MIGRATIONS = [
  // Agents that set themselves up with the setup token are matched by their machine's id, so
  // running the command again (or restarting a container) keeps the same host. layout: the bays.
  ['0001-enroll-and-bays', [
    'ALTER TABLE hosts ADD COLUMN machine_id TEXT',
    'ALTER TABLE hosts ADD COLUMN layout TEXT',
    'CREATE UNIQUE INDEX IF NOT EXISTS hosts_machine ON hosts(machine_id) WHERE machine_id IS NOT NULL',
  ]],
  // What the drive's self-test log looked like when a test was asked for: any change is its result.
  ['0002-test-baseline', ['ALTER TABLE tests ADD COLUMN baseline TEXT']],
  // Whether the drive can run self-tests (null: it doesn't say). Apple's SSDs, for one, can't.
  ['0003-test-support', ['ALTER TABLE drives ADD COLUMN tests_supported INTEGER']],
  // How each agent connects (secure: over HTTPS) and how it's doing (version, abilities, address).
  ['0004-agent-health', ['ALTER TABLE hosts ADD COLUMN secure INTEGER', 'ALTER TABLE hosts ADD COLUMN agent_info TEXT']],
  // Monthly schedules can skip months: a long self-test every 3 or 4 months.
  ['0005-every-months', ['ALTER TABLE schedules ADD COLUMN every_months INTEGER DEFAULT 1']],
  // Trends: SSD wear in the history, each drive's projections, and when it was last really read.
  ['0006-trends', ['ALTER TABLE readings ADD COLUMN wear_pct REAL', 'ALTER TABLE drives ADD COLUMN trends TEXT', 'ALTER TABLE drives ADD COLUMN last_read INTEGER',
    'UPDATE drives SET last_read = (SELECT ts FROM drive_raw WHERE drive_raw.drive_id = drives.id)']],
  // New machines ask to join and wait until an admin approves or declines them.
  ['0007-joins', [`CREATE TABLE join_requests (id TEXT PRIMARY KEY, machine_id TEXT NOT NULL UNIQUE, secret_hash TEXT NOT NULL, name TEXT, platform TEXT,
    os TEXT, ip TEXT, drives INTEGER, agent_version TEXT, status TEXT NOT NULL DEFAULT 'pending', created_at INTEGER NOT NULL, last_seen INTEGER NOT NULL,
    decided_at INTEGER, decided_by TEXT)`]],
  // Each schedule says whether it may wake spun-down drives (off: its self-tests wait for them to spin up).
  // This replaces the global "Run Self-Tests Only While Spinning": schedules made while it was off keep waking drives.
  ['0008-schedule-wake', ['ALTER TABLE schedules ADD COLUMN wake_drives INTEGER DEFAULT 0',
    "UPDATE schedules SET wake_drives = 1 WHERE (SELECT json_extract(value, '$.testsWhenSpinning') FROM settings WHERE key = 'prefs') = 0"]],
  // "Wait, then wake": a schedule's self-test on a sleeping drive waits this many days, then wakes the
  // drive (null: wait only). Each waiting test keeps the time it wakes its drive (wake_at).
  ['0009-wake-after', ['ALTER TABLE schedules ADD COLUMN wake_after_days INTEGER', 'ALTER TABLE tests ADD COLUMN wake_at INTEGER']],
  // Self-test results read from the drives' own logs counted aborted tests as passed. Drop them: the next
  // report imports each drive's log again, read correctly.
  ['0010-reread-test-logs', ["DELETE FROM tests WHERE source = 'drive'"]],
  // An admin replaced this host's key: it may only reconnect with that key, or with an admin's approval.
  ['0011-key-replaced', ['ALTER TABLE hosts ADD COLUMN key_replaced INTEGER DEFAULT 0']],
  // Host updates: each host's last update check, its update settings (allowed here, scheduled updates),
  // when it is expected away (restarting after updates), what is installed, which vulnerabilities affect
  // it, OSV's answers (cached), and every update run with its output.
  ['0012-updates', [
    'ALTER TABLE hosts ADD COLUMN updates TEXT', 'ALTER TABLE hosts ADD COLUMN updates_at INTEGER', 'ALTER TABLE hosts ADD COLUMN update_policy TEXT',
    'ALTER TABLE hosts ADD COLUMN away_until INTEGER', 'ALTER TABLE hosts ADD COLUMN vulns_at INTEGER', 'ALTER TABLE hosts ADD COLUMN vulns_error TEXT',
    `CREATE TABLE host_packages (host_id TEXT PRIMARY KEY REFERENCES hosts(id) ON DELETE CASCADE, hash TEXT, ecosystem TEXT, list TEXT, ts INTEGER)`,
    `CREATE TABLE host_vulns (host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE, vuln_id TEXT NOT NULL, package TEXT NOT NULL, version TEXT, fixed TEXT,
      severity TEXT, score REAL, summary TEXT, aliases TEXT, kev INTEGER DEFAULT 0, source TEXT, fix_pending INTEGER DEFAULT 0, first_seen INTEGER, PRIMARY KEY(host_id, vuln_id, package))`,
    'CREATE TABLE vuln_cache (key TEXT PRIMARY KEY, ids TEXT, ts INTEGER)',
    'CREATE TABLE vulns (id TEXT PRIMARY KEY, modified TEXT, data TEXT, ts INTEGER)',
    `CREATE TABLE update_runs (id TEXT PRIMARY KEY, host_id TEXT NOT NULL REFERENCES hosts(id) ON DELETE CASCADE, batch_id TEXT, command_id TEXT, source TEXT, requested_by TEXT,
      mode TEXT, reboot TEXT, status TEXT, parallel INTEGER, stop_on_failure INTEGER, created_at INTEGER, started_at INTEGER, finished_at INTEGER, last_activity INTEGER, message TEXT,
      exit_code INTEGER, before_pending INTEGER, before_security INTEGER, after_pending INTEGER, after_security INTEGER, reboot_required INTEGER, log TEXT, log_offset INTEGER DEFAULT 0)`,
    'CREATE INDEX update_runs_host ON update_runs(host_id, created_at)',
    'CREATE INDEX update_runs_batch ON update_runs(batch_id)',
  ]],
  // The security posture score once a day, and what a run's vulnerability check of the new versions found.
  ['0013-posture', [
    'CREATE TABLE posture_history (day TEXT PRIMARY KEY, score REAL, hosts INTEGER, fully_patched INTEGER, ts INTEGER)',
    'ALTER TABLE update_runs ADD COLUMN precheck TEXT',
  ]],
  // Two-factor sign-in: the authenticator app's secret (pending until the first code is typed), when it was
  // turned on, the last time step used (so a code works once), and the hashes of the unused recovery codes.
  ['0014-two-factor', [
    'ALTER TABLE users ADD COLUMN totp_secret TEXT', 'ALTER TABLE users ADD COLUMN totp_pending TEXT',
    'ALTER TABLE users ADD COLUMN totp_on_at INTEGER', 'ALTER TABLE users ADD COLUMN totp_last_step INTEGER',
    'ALTER TABLE users ADD COLUMN totp_recovery TEXT',
  ]],
  // A tidier history: notifications about deleted hosts and drives go, join requests point to the Hosts
  // page, and a container's made-up name (abc123-bmhdrives-agent) gives way to the name the host has now.
  ['0015-tidy-history', [
    'DELETE FROM events WHERE host_id IS NOT NULL AND host_id NOT IN (SELECT id FROM hosts)',
    'DELETE FROM events WHERE drive_id IS NOT NULL AND drive_id NOT IN (SELECT id FROM drives)',
    "UPDATE events SET message = REPLACE(message, 'on the Drives page in BmhDrives', 'on the Hosts page in BmhDrives') WHERE kind = 'host_join'",
    `UPDATE events SET title = REPLACE(title, (SELECT hostname FROM hosts WHERE id = events.host_id), (SELECT name FROM hosts WHERE id = events.host_id))
      WHERE host_id IN (SELECT id FROM hosts WHERE hostname LIKE '%-bmhdrives-agent' AND name <> hostname)`,
  ]],
  // Finished updates no longer end with "0 updates still waiting.", and "New drive on X:" names the host
  // the drive is on now (a host renamed before 1.0.5, like truenas to truenas II, kept its old name).
  ['0016-tidy-history-2', [
    "UPDATE events SET message = REPLACE(REPLACE(message, char(10) || '0 updates still waiting.', ''), '0 updates still waiting.', '') WHERE kind = 'update_run'",
    `UPDATE events SET title = 'New drive on ' || (SELECT name FROM hosts WHERE id = events.host_id) || substr(title, instr(title, ':'))
      WHERE kind = 'drive_new' AND host_id IN (SELECT id FROM hosts) AND title LIKE 'New drive on %:%'
      AND substr(title, 14, instr(title, ':') - 14) <> (SELECT name FROM hosts WHERE id = events.host_id)`,
  ]],
  // When a running self-test last moved, so one stuck at the same percent can be told apart.
  ['0017-test-progress', [
    'ALTER TABLE drives ADD COLUMN test_moved_at INTEGER',
  ]],
  // Scheduled runs keep what they left out, and why.
  ['0018-schedule-skipped', [
    'ALTER TABLE schedules ADD COLUMN last_skipped TEXT',
  ]],
  // The version whose What's New each person has seen.
  ['0019-whats-new', [
    'ALTER TABLE users ADD COLUMN seen_version TEXT',
  ]],
  // How long the drive says its running self-test takes, so a stuck one is told apart sooner.
  ['0020-test-minutes', [
    'ALTER TABLE drives ADD COLUMN test_minutes INTEGER',
  ]],
  // Virtual disks that went missing are put away (archived), as new ones now are: they were removed from their VM.
  ['0021-archive-missing-virtual', [
    "UPDATE drives SET archived = 1 WHERE missing = 1 AND archived = 0 AND (model LIKE 'QEMU%' OR model LIKE 'VBOX%' OR model LIKE 'VMware%' OR model LIKE 'Virtual%' OR model LIKE 'Msft Virtual%' OR model LIKE 'Red Hat VirtIO%')",
  ]],
  // How many vulnerabilities the last scan left out because Debian rates them unimportant.
  ['0022-vulns-hidden', ['ALTER TABLE hosts ADD COLUMN vulns_hidden INTEGER']],
  // Update All can update one host first and wait; runs keep the ZFS snapshot made before them.
  ['0023-test-first-snapshots', [
    'ALTER TABLE update_runs ADD COLUMN canary INTEGER', 'ALTER TABLE update_runs ADD COLUMN wait_minutes INTEGER',
    'ALTER TABLE update_runs ADD COLUMN resumed_at INTEGER', 'ALTER TABLE update_runs ADD COLUMN snapshot TEXT',
    // Channels that send the defaults get the weekly summary too (it's sent only once turned on in Settings).
    "UPDATE channels SET events = json_insert(events, '$[#]', 'weekly_summary') WHERE json_valid(events) AND events NOT LIKE '%weekly_summary%'",
  ]],
  // Finished updates in History read as the new ones do: "Installed. Restart it to finish."
  ['0024-tidy-history-3', [
    "UPDATE events SET message = REPLACE(message, 'Finished. A restart is needed to finish.', 'Installed. Restart it to finish.') WHERE kind = 'update_run'",
    "UPDATE events SET message = REPLACE(message, 'Finished. Restarting to finish.', 'Installed. Restarting to finish.') WHERE kind = 'update_run'",
    "UPDATE events SET message = 'Installed.' || substr(message, 10) WHERE kind = 'update_run' AND message LIKE 'Finished.%'",
    "UPDATE update_runs SET message = REPLACE(REPLACE(message, 'Finished. A restart is needed to finish.', 'Installed. Restart it to finish.'), 'Finished. Restarting to finish.', 'Installed. Restarting to finish.') WHERE message LIKE 'Finished.%'",
    "UPDATE update_runs SET message = 'Installed.' || substr(message, 10) WHERE message LIKE 'Finished.%'",
  ]],
  // Whether to snapshot first, as chosen in the install dialog (null: Snapshot Before Updating decides).
  ['0025-run-snapshot-choice', ['ALTER TABLE update_runs ADD COLUMN take_snapshot INTEGER']],
  // Burn-ins: a new drive's short self-test, surface scan and long self-test in turn, with what changed and the verdict.
  ['0026-burn-in', [
    `CREATE TABLE burnins (id TEXT PRIMARY KEY, drive_id TEXT NOT NULL REFERENCES drives(id) ON DELETE CASCADE, host_id TEXT, status TEXT NOT NULL,
      scan TEXT, passes INTEGER, step INTEGER DEFAULT 0, steps TEXT, before TEXT, report TEXT, requested_by TEXT, created_at INTEGER, started_at INTEGER,
      finished_at INTEGER, message TEXT)`,
    'CREATE INDEX burnins_drive ON burnins(drive_id, created_at)',
    // Every channel there already is says when a burn-in ends: you start one, and want to hear how it went.
    "UPDATE channels SET events = json_insert(events, '$[#]', 'burnin_done') WHERE json_valid(events) AND events NOT LIKE '%burnin_done%'",
  ]],
  // Spares on the shelf and warranty returns (RMAs); each drive's sleep time a day, and when it was last counted.
  ['0027-spares-power', [
    `CREATE TABLE spares (id TEXT PRIMARY KEY, model TEXT, serial TEXT, type TEXT, capacity INTEGER, location TEXT, purchased_on TEXT, purchase_price REAL, seller TEXT,
      warranty_months INTEGER, warranty_until TEXT, notes TEXT, status TEXT NOT NULL DEFAULT 'shelf', drive_id TEXT REFERENCES drives(id) ON DELETE SET NULL, used_at INTEGER,
      rma_id TEXT, created_at INTEGER, updated_at INTEGER)`,
    'CREATE INDEX spares_serial ON spares(serial)',
    `CREATE TABLE rmas (id TEXT PRIMARY KEY, drive_id TEXT REFERENCES drives(id) ON DELETE SET NULL, model TEXT, serial TEXT, type TEXT, capacity INTEGER, maker TEXT, rma_number TEXT,
      reason TEXT, status TEXT NOT NULL DEFAULT 'preparing', sent_on TEXT, received_on TEXT, shipped_on TEXT, replaced_on TEXT, tracking_out TEXT, tracking_back TEXT,
      replacement_serial TEXT, notes TEXT, created_at INTEGER, updated_at INTEGER)`,
    `CREATE TABLE power_days (drive_id TEXT NOT NULL REFERENCES drives(id) ON DELETE CASCADE, day TEXT NOT NULL, awake_s INTEGER DEFAULT 0, asleep_s INTEGER DEFAULT 0, PRIMARY KEY(drive_id, day))`,
    'ALTER TABLE drives ADD COLUMN power_at INTEGER',
    // Every channel there already is says when a rebuild ends, and when a hard drive never spins down (sent only once that's turned on in Settings).
    "UPDATE channels SET events = json_insert(events, '$[#]', 'rebuild_done') WHERE json_valid(events) AND events NOT LIKE '%rebuild_done%'",
    "UPDATE channels SET events = json_insert(events, '$[#]', 'drive_no_sleep') WHERE json_valid(events) AND events NOT LIKE '%drive_no_sleep%'",
  ]],
];

#!/bin/sh
# Installs or updates the BmhDrives agent on Linux (Debian, Ubuntu, Proxmox VE, Fedora, RHEL,
# Alpine, Arch, openSUSE, TrueNAS SCALE). Run as root:
#   curl -fsSLk --pinnedpubkey sha256//… https://SERVER:8443/agent/install.sh | BMHDRIVES_URL=https://SERVER:8443 BMHDRIVES_PIN=sha256//… BMHDRIVES_ENROLL=bde_… sh
# (the exact line is on Add Host in BmhDrives). With BMHDRIVES_PIN every download and all of the agent's
# traffic is encrypted and accepted only from the server holding that key. BMHDRIVES_KEY=bda_… works instead of the setup token.
# It installs smartmontools if missing, uses Node.js 22+ if present or puts a private copy in
# /opt/bmhdrives-agent/node, and runs the agent as the bmhdrives-agent service.
# BMHDRIVES_UPDATES=allow lets BmhDrives install this machine's OS updates (off: it only reports them).
# BMHDRIVES_DRIVES=off: a VM, container or VPS with no drives to read (no smartmontools, updates only).
# Both are kept on a later run of this command unless set again (BMHDRIVES_UPDATES=off turns updates off).
# Without BMHDRIVES_UPDATES (and none kept), it asks in the terminal; yes is the default.
set -eu

DIR=/opt/bmhdrives-agent
ENV_FILE=/etc/bmhdrives-agent.env
URL="${BMHDRIVES_URL:-}"
KEY="${BMHDRIVES_KEY:-}"
ENROLL="${BMHDRIVES_ENROLL:-}"
NAME="${BMHDRIVES_NAME:-}"
PIN="${BMHDRIVES_PIN:-}"
UPDATES="${BMHDRIVES_UPDATES:-}"
DRIVES="${BMHDRIVES_DRIVES:-}"
STATE=/var/lib/bmhdrives-agent

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "Run this as root: put sudo right after the | in the command (curl … | sudo BMHDRIVES_URL=… sh), or run it as root on Proxmox and TrueNAS."
# Keep the existing settings on an update.
if [ -f "$ENV_FILE" ]; then
  [ -n "$URL" ] || URL=$(sed -n 's/^BMHDRIVES_URL=//p' "$ENV_FILE")
  if [ -z "$KEY" ] && [ -z "$ENROLL" ]; then
    KEY=$(sed -n 's/^BMHDRIVES_KEY=//p' "$ENV_FILE")
    ENROLL=$(sed -n 's/^BMHDRIVES_ENROLL=//p' "$ENV_FILE")
  fi
  [ -n "$NAME" ] || NAME=$(sed -n "s/^BMHDRIVES_NAME=//p" "$ENV_FILE" | sed "s/^'\(.*\)'\$/\1/")
  [ -n "$PIN" ] || [ -n "${BMHDRIVES_URL:-}" ] || PIN=$(sed -n 's/^BMHDRIVES_PIN=//p' "$ENV_FILE")
  [ -n "$UPDATES" ] || UPDATES=$(sed -n 's/^BMHDRIVES_UPDATES=//p' "$ENV_FILE")
  [ -n "$DRIVES" ] || DRIVES=$(sed -n 's/^BMHDRIVES_DRIVES=//p' "$ENV_FILE")
fi
case "$UPDATES" in ''|allow|security|off) ;; *) die "BMHDRIVES_UPDATES is allow, security or off." ;; esac
case "$DRIVES" in ''|on|off) ;; *) die "BMHDRIVES_DRIVES is on or off." ;; esac
URL=${URL%/}
case "$URL" in http://*|https://*) ;; *) die "Set BMHDRIVES_URL to the BmhDrives address, such as http://192.168.1.10:8097" ;; esac
case "$KEY$ENROLL" in bda_*|bde_*) ;; *) die "Set BMHDRIVES_ENROLL to the setup token (copy the whole line from Add Host in BmhDrives)." ;; esac
case "$KEY$ENROLL$NAME" in *[!A-Za-z0-9_.\ -]*) die "The key, token or name has characters that aren't allowed." ;; esac
case "$URL" in *[!A-Za-z0-9_.:/\[\]-]*) die "The address has characters that aren't allowed." ;; esac
command -v curl >/dev/null 2>&1 || die "curl is needed."
# With a pin, curl accepts only the server holding that key (BmhDrives' own certificate isn't signed
# by a public authority, so the pin is what makes it trusted).
CURL="curl -fsSL"
if [ -n "$PIN" ]; then
  printf '%s' "$PIN" | grep -Eq '^sha256//[A-Za-z0-9+/]{43}=$' || die "BMHDRIVES_PIN isn't a valid pin. Copy the whole line again from Add Host in BmhDrives."
  case "$URL" in https://*) ;; *) die "A pin needs an https:// address." ;; esac
  CURL="curl -fsSL -k --pinnedpubkey $PIN"
fi
# Reach BmhDrives before installing anything, and explain the usual mistake: "localhost" is this machine.
if ! $CURL -m 10 -o /dev/null "$URL/agent/package.json" 2>/dev/null; then
  case "$URL" in
    *://localhost*|*://127.*|*://\[::1\]*) die "Can't reach BmhDrives at $URL. localhost means this machine; use the address of the computer running BmhDrives instead (the address you open BmhDrives at from another device)." ;;
  esac
  [ -n "$PIN" ] && curl -fsS -k -m 10 -o /dev/null "$URL/agent/package.json" 2>/dev/null && die "The server at $URL doesn't hold the expected key, so nothing was installed. If BmhDrives was reinstalled, copy the line again from Add Host."
  die "Can't reach BmhDrives at $URL. Check the address, that BmhDrives is running, and that its port isn't blocked."
fi

# Remote updates: when the command doesn't say and nothing is kept, ask whoever runs this, on the machine
# itself (yes is the default, and no terminal means yes). TrueNAS has its own updater, so it isn't asked.
if [ -z "$UPDATES" ] && ! command -v midclt >/dev/null 2>&1 && ( : </dev/tty ) 2>/dev/null; then
  printf 'Let BmhDrives install this machine'"'"'s OS updates when an administrator asks? [Y/n] ' >/dev/tty
  answer=$(head -n 1 </dev/tty 2>/dev/null || true)
  case "$answer" in [nN]*) UPDATES=off ;; *) UPDATES=allow ;; esac
fi
[ -n "$UPDATES" ] || UPDATES=allow

# ---- smartmontools (not on a machine without drives to read) ----
if [ "$DRIVES" != off ] && ! command -v smartctl >/dev/null 2>&1; then
  say "Installing smartmontools"
  if command -v apt-get >/dev/null 2>&1; then apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq smartmontools
  elif command -v dnf >/dev/null 2>&1; then dnf install -y -q smartmontools
  elif command -v yum >/dev/null 2>&1; then yum install -y -q smartmontools
  elif command -v apk >/dev/null 2>&1; then apk add --no-cache smartmontools
  elif command -v pacman >/dev/null 2>&1; then pacman -S --noconfirm smartmontools
  elif command -v zypper >/dev/null 2>&1; then zypper -n install smartmontools
  else die "Install smartmontools 7 or newer, then run this again."; fi
fi

# ---- Node.js 22 or newer ----
mkdir -p "$DIR"
NODE=""
if command -v node >/dev/null 2>&1; then
  major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)
  [ "$major" -ge 22 ] && NODE=$(command -v node)
fi
if [ -z "$NODE" ]; then
  case "$(uname -m)" in
    x86_64|amd64) arch=x64 ;; aarch64|arm64) arch=arm64 ;; armv7l) arch=armv7l ;;
    *) die "No Node.js build for $(uname -m). Install Node.js 22 or newer, or use the Docker agent." ;;
  esac
  [ -f /etc/alpine-release ] && die "On Alpine, run: apk add nodejs (22 or newer), then this again."
  say "Downloading Node.js 22 for the agent (kept in $DIR/node)"
  base=https://nodejs.org/dist/latest-v22.x
  sums=$(curl -fsSL "$base/SHASUMS256.txt")
  file=$(printf '%s\n' "$sums" | awk '{print $2}' | grep "^node-v.*-linux-$arch.tar.xz$" | head -n1)
  [ -n "$file" ] || die "Couldn’t find Node.js for linux-$arch."
  tmp=$(mktemp -d)
  curl -fsSL "$base/$file" -o "$tmp/$file"
  want=$(printf '%s\n' "$sums" | awk -v f="$file" '$2 == f {print $1}')
  got=$(sha256sum "$tmp/$file" | awk '{print $1}')
  [ "$want" = "$got" ] || { rm -rf "$tmp"; die "The Node.js download didn’t match its checksum."; }
  rm -rf "$DIR/node" && mkdir -p "$DIR/node"
  tar -xJf "$tmp/$file" -C "$DIR/node" --strip-components=1
  rm -rf "$tmp"
  NODE="$DIR/node/bin/node"
fi

# ---- the agent ----
say "Downloading the agent from $URL"
for f in agent.js collector.js package.json; do
  $CURL "$URL/agent/$f" -o "$DIR/$f.new" || die "Couldn’t download $f from $URL. Check the address and that BmhDrives is running."
done
for f in agent.js collector.js package.json; do mv "$DIR/$f.new" "$DIR/$f"; done

umask 077
mkdir -p "$STATE" && chmod 700 "$STATE"
{
  printf 'BMHDRIVES_URL=%s\nBMHDRIVES_STATE=%s\n' "$URL" "$STATE"
  [ -n "$KEY" ] && printf 'BMHDRIVES_KEY=%s\n' "$KEY"
  [ -n "$ENROLL" ] && printf 'BMHDRIVES_ENROLL=%s\n' "$ENROLL"
  # Quoted: a name may hold spaces, and OpenRC reads this file as shell (systemd removes the quotes).
  [ -n "$NAME" ] && printf "BMHDRIVES_NAME='%s'\n" "$NAME"
  [ -n "$PIN" ] && printf 'BMHDRIVES_PIN=%s\n' "$PIN"
  [ -n "$UPDATES" ] && printf 'BMHDRIVES_UPDATES=%s\n' "$UPDATES"
  [ -n "$DRIVES" ] && printf 'BMHDRIVES_DRIVES=%s\n' "$DRIVES"
  true
} > "$ENV_FILE"
chmod 600 "$ENV_FILE"

if command -v systemctl >/dev/null 2>&1 && [ -d /run/systemd/system ]; then
  cat > /etc/systemd/system/bmhdrives-agent.service <<EOF
[Unit]
Description=BmhDrives agent (drive health reporting)
After=network-online.target
Wants=network-online.target

[Service]
EnvironmentFile=$ENV_FILE
ExecStart=$NODE $DIR/agent.js
Restart=always
RestartSec=15
# Reads drives and runs self-tests, so it needs root. With BMHDRIVES_UPDATES=allow, OS updates that
# BmhDrives asks for run in a unit of their own (systemd-run), outside this sandbox.
ProtectHome=true
PrivateTmp=true
StateDirectory=bmhdrives-agent
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
EOF
  systemctl daemon-reload
  systemctl enable bmhdrives-agent >/dev/null 2>&1
  systemctl restart bmhdrives-agent
  sleep 3
  if systemctl is-active --quiet bmhdrives-agent; then
    say "Done. The BmhDrives agent is running$([ -n "$PIN" ] && echo ', encrypted with the pinned key'); this host shows in BmhDrives within a minute."
    if [ -n "$ENROLL" ]; then echo "    A new host asks to join first: approve it on the Drives page in BmhDrives."; fi
    echo "    Status: systemctl status bmhdrives-agent    Log: journalctl -u bmhdrives-agent -f"
    echo "    Remove: systemctl disable --now bmhdrives-agent; rm -rf /etc/systemd/system/bmhdrives-agent.service $DIR $STATE $ENV_FILE; systemctl daemon-reload"
  else
    journalctl -u bmhdrives-agent -n 20 --no-pager || true
    die "The agent didn’t start. The log is above."
  fi
elif command -v rc-service >/dev/null 2>&1; then
  cat > /etc/init.d/bmhdrives-agent <<EOF
#!/sbin/openrc-run
description="BmhDrives agent"
command="$NODE"
command_args="$DIR/agent.js"
command_background=true
pidfile=/run/bmhdrives-agent.pid
output_log=/var/log/bmhdrives-agent.log
error_log=/var/log/bmhdrives-agent.log
start_pre() { set -a; . $ENV_FILE; set +a; }
depend() { need net; }
EOF
  chmod 755 /etc/init.d/bmhdrives-agent
  rc-update add bmhdrives-agent default >/dev/null
  rc-service bmhdrives-agent restart
  say "Done. The BmhDrives agent is running. Log: /var/log/bmhdrives-agent.log"
  if [ -n "$ENROLL" ]; then echo "    A new host asks to join first: approve it on the Drives page in BmhDrives."; fi
  echo "    Remove: rc-service bmhdrives-agent stop; rc-update del bmhdrives-agent; rm -rf /etc/init.d/bmhdrives-agent $DIR $STATE $ENV_FILE /var/log/bmhdrives-agent.log"
else
  say "Installed in $DIR. This system has no systemd or OpenRC: start it at boot with"
  echo "    set -a; . $ENV_FILE; set +a; $NODE $DIR/agent.js"
fi

#!/bin/sh
# Installs or updates the BmhDrives agent on macOS 12 or newer (Apple silicon and Intel).
# In Terminal, as your normal user (it asks for your password once, for sudo):
#   curl -fsSLk --pinnedpubkey sha256//… https://SERVER:8443/agent/install-macos.sh | BMHDRIVES_URL=https://SERVER:8443 BMHDRIVES_PIN=sha256//… BMHDRIVES_ENROLL=bde_… sh
# With BMHDRIVES_PIN every download and all of the agent's traffic is encrypted and accepted only
# from the server holding that key.
# It installs smartmontools with Homebrew if missing, keeps a private copy of Node.js in
# /usr/local/bmhdrives-agent/node (checked against its published checksum) and of smartctl in
# /usr/local/bmhdrives-agent/bin, and runs the agent at startup as the launchd service
# com.bmhsmart.bmhdrives-agent. The service runs as root, so it never runs a program from Homebrew's
# folders, which your user account can change: run this again to pick up a newer smartmontools.
#
# Note: macOS reads SMART data from internal drives. USB drives need a SAT-capable enclosure
# and, on most Macs, a third-party driver; Apple's own NVMe SSDs report health but can't
# run self-tests.
set -eu

DIR=/usr/local/bmhdrives-agent
ENV_FILE=$DIR/agent.env
LABEL=com.bmhsmart.bmhdrives-agent
PLIST=/Library/LaunchDaemons/$LABEL.plist
URL="${BMHDRIVES_URL:-}"
KEY="${BMHDRIVES_KEY:-}"
ENROLL="${BMHDRIVES_ENROLL:-}"
NAME="${BMHDRIVES_NAME:-}"
PIN="${BMHDRIVES_PIN:-}"
UPDATES="${BMHDRIVES_UPDATES:-}" # allow: BmhDrives may install the updates that don't need a restart

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
die() { printf '\033[31mError:\033[0m %s\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = Darwin ] || die "This installer is for macOS. On Linux, use install.sh."
[ "$(id -u)" != 0 ] || die "Run this as your normal user, not with sudo: it asks for your password when needed (Homebrew doesn't run as root)."

# Whether $DIR is root's alone (made by this installer): a folder another account made, or a link to
# elsewhere, is removed further down, and its settings are never used.
root_owned() { sudo test -e "$1" && ! sudo test -L "$1" && [ "$(sudo stat -f %u "$1")" = 0 ]; }
if [ -z "$KEY" ] && [ -z "$ENROLL" ] && root_owned "$DIR" && root_owned "$ENV_FILE"; then
  # Keep the existing settings on an update.
  old=$(sudo cat "$ENV_FILE")
  [ -n "$URL" ] || URL=$(printf '%s\n' "$old" | sed -n 's/^export BMHDRIVES_URL=//p')
  KEY=$(printf '%s\n' "$old" | sed -n 's/^export BMHDRIVES_KEY=//p')
  ENROLL=$(printf '%s\n' "$old" | sed -n 's/^export BMHDRIVES_ENROLL=//p')
  [ -n "$NAME" ] || NAME=$(printf '%s\n' "$old" | sed -n "s/^export BMHDRIVES_NAME=//p" | sed "s/^'\(.*\)'\$/\1/")
  [ -n "$PIN" ] || PIN=$(printf '%s\n' "$old" | sed -n 's/^export BMHDRIVES_PIN=//p')
  [ -n "$UPDATES" ] || UPDATES=$(printf '%s\n' "$old" | sed -n 's/^export BMHDRIVES_UPDATES=//p')
fi
# Remote updates: when the command doesn't say and nothing is kept, ask (yes is the default, and no terminal means yes).
if [ -z "$UPDATES" ] && ( : </dev/tty ) 2>/dev/null; then
  printf 'Let BmhDrives install this Mac'"'"'s updates that need no restart, when an administrator asks? [Y/n] ' >/dev/tty
  answer=$(head -n 1 </dev/tty 2>/dev/null || true)
  case "$answer" in [nN]*) UPDATES=off ;; *) UPDATES=allow ;; esac
fi
[ -n "$UPDATES" ] || UPDATES=allow
URL=${URL%/}
case "$URL" in http://*|https://*) ;; *) die "Set BMHDRIVES_URL to the BmhDrives address, such as http://192.168.1.10:8097" ;; esac
case "$URL" in *[!A-Za-z0-9_.:/\[\]-]*) die "The address has characters that aren't allowed." ;; esac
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
case "$KEY$ENROLL" in bda_*|bde_*) ;; *) die "Set BMHDRIVES_ENROLL to the setup token (copy the whole line from Add Host in BmhDrives)." ;; esac
case "$KEY$ENROLL$NAME" in *[!A-Za-z0-9_.\ -]*) die "The key, token or name has characters that aren't allowed." ;; esac

# ---- smartmontools ----
SMARTCTL=""
for p in /opt/homebrew/sbin/smartctl /opt/homebrew/bin/smartctl /usr/local/sbin/smartctl /usr/local/bin/smartctl; do [ -x "$p" ] && SMARTCTL=$p && break; done
if [ -z "$SMARTCTL" ]; then
  BREW=""
  for p in /opt/homebrew/bin/brew /usr/local/bin/brew; do [ -x "$p" ] && BREW=$p && break; done
  [ -n "$BREW" ] || die "Install Homebrew (https://brew.sh) or smartmontools (https://www.smartmontools.org), then run this again."
  say "Installing smartmontools with Homebrew"
  "$BREW" install smartmontools
  for p in /opt/homebrew/sbin/smartctl /opt/homebrew/bin/smartctl /usr/local/sbin/smartctl /usr/local/bin/smartctl; do [ -x "$p" ] && SMARTCTL=$p && break; done
  [ -n "$SMARTCTL" ] || die "smartmontools didn't install."
fi

say "Your password is needed to install the agent as a system service"
sudo -v
# The folder must be root's alone: one that another account made (or a link to elsewhere) is removed first.
if [ -L "$DIR" ] || { [ -e "$DIR" ] && [ "$(stat -f %u "$DIR")" != 0 ]; }; then
  say "$DIR wasn't made by this installer, so it is removed and made again"
  sudo rm -rf "$DIR"
fi
sudo mkdir -p "$DIR"
sudo chown -R root:wheel "$DIR"
sudo chmod 755 "$DIR"
sudo chmod -R go-w "$DIR"
sudo mkdir -p "$DIR/state" "$DIR/bin"
sudo chmod 700 "$DIR/state"

# A root-owned copy of smartctl (Homebrew's builds need nothing but macOS itself).
sudo rm -f "$DIR/bin/smartctl"
sudo cp "$SMARTCTL" "$DIR/bin/smartctl"
sudo chown root:wheel "$DIR/bin/smartctl"
sudo chmod 755 "$DIR/bin/smartctl"
sudo "$DIR/bin/smartctl" --version >/dev/null 2>&1 || die "The copy of smartctl at $DIR/bin/smartctl doesn't run."
SMARTCTL="$DIR/bin/smartctl"

# ---- Node.js 22 or newer: always the private copy, never one from Homebrew ----
NODE=""
p="$DIR/node/bin/node"
if [ -x "$p" ] && [ "$(stat -f %u "$p")" = 0 ] && [ "$("$p" -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)" -ge 22 ]; then NODE=$p; fi
if [ -z "$NODE" ]; then
  case "$(uname -m)" in arm64) arch=arm64 ;; x86_64) arch=x64 ;; *) die "Unknown Mac type $(uname -m)." ;; esac
  say "Downloading Node.js 22 for the agent (kept in $DIR/node)"
  base=https://nodejs.org/dist/latest-v22.x
  sums=$(curl -fsSL "$base/SHASUMS256.txt")
  file=$(printf '%s\n' "$sums" | awk '{print $2}' | grep "^node-v.*-darwin-$arch.tar.gz$" | head -n1)
  [ -n "$file" ] || die "Couldn't find Node.js for darwin-$arch."
  tmp=$(mktemp -d)
  curl -fsSL "$base/$file" -o "$tmp/$file"
  want=$(printf '%s\n' "$sums" | awk -v f="$file" '$2 == f {print $1}')
  got=$(shasum -a 256 "$tmp/$file" | awk '{print $1}')
  [ "$want" = "$got" ] || { rm -rf "$tmp"; die "The Node.js download didn't match its checksum."; }
  sudo rm -rf "$DIR/node"
  sudo mkdir -p "$DIR/node"
  sudo tar -xzf "$tmp/$file" -C "$DIR/node" --strip-components=1
  rm -rf "$tmp"
  NODE="$DIR/node/bin/node"
fi

# ---- the agent ----
say "Downloading the agent from $URL"
tmp=$(mktemp -d)
for f in agent.js collector.js package.json; do
  $CURL "$URL/agent/$f" -o "$tmp/$f" || { rm -rf "$tmp"; die "Couldn't download $f from $URL. Check the address and that BmhDrives is running."; }
done
sudo cp "$tmp/agent.js" "$tmp/collector.js" "$tmp/package.json" "$DIR/"
rm -rf "$tmp"

# Settings, readable by root only. run.sh loads them, so the key isn't in the world-readable plist.
{
  printf 'export BMHDRIVES_URL=%s\nexport BMHDRIVES_STATE=%s\nexport SMARTCTL=%s\n' "$URL" "$DIR/state" "$SMARTCTL"
  [ -n "$KEY" ] && printf 'export BMHDRIVES_KEY=%s\n' "$KEY"
  [ -n "$ENROLL" ] && printf 'export BMHDRIVES_ENROLL=%s\n' "$ENROLL"
  [ -n "$NAME" ] && printf "export BMHDRIVES_NAME='%s'\n" "$NAME" # quoted: a name may hold spaces
  [ -n "$PIN" ] && printf 'export BMHDRIVES_PIN=%s\n' "$PIN"
  case "$UPDATES" in allow|security|off) printf 'export BMHDRIVES_UPDATES=%s\n' "$UPDATES" ;; esac
  true
} | sudo tee "$ENV_FILE" >/dev/null
sudo chmod 600 "$ENV_FILE"
printf '#!/bin/sh\n. %s/agent.env\nexec %s %s/agent.js\n' "$DIR" "$NODE" "$DIR" | sudo tee "$DIR/run.sh" >/dev/null
sudo chmod 700 "$DIR/run.sh"
sudo chown -R root:wheel "$DIR"

sudo tee "$PLIST" >/dev/null <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key><array><string>/bin/sh</string><string>$DIR/run.sh</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>15</integer>
  <key>StandardOutPath</key><string>/var/log/bmhdrives-agent.log</string>
  <key>StandardErrorPath</key><string>/var/log/bmhdrives-agent.log</string>
</dict>
</plist>
EOF
sudo chown root:wheel "$PLIST"
sudo chmod 644 "$PLIST"
# Keep the log small: macOS rotates it at 5 MB and keeps 3 old copies.
printf '%s\n' '/var/log/bmhdrives-agent.log  644  3  5120  *  J' | sudo tee /etc/newsyslog.d/bmhdrives-agent.conf >/dev/null
sudo launchctl bootout system "$PLIST" 2>/dev/null || true
sudo launchctl bootstrap system "$PLIST"
sleep 3
if sudo launchctl print "system/$LABEL" >/dev/null 2>&1; then
  say "Done. The BmhDrives agent is running$([ -n "$PIN" ] && echo ', encrypted with the pinned key'); this Mac shows up in BmhDrives within a minute."
  if [ -n "$ENROLL" ]; then echo "    A new host asks to join first: approve it on the Drives page in BmhDrives."; fi
  echo "    Log: sudo tail -f /var/log/bmhdrives-agent.log"
  echo "    Remove: sudo launchctl bootout system/$LABEL; sudo rm -rf $PLIST $DIR /var/log/bmhdrives-agent.log"
else
  sudo tail -n 20 /var/log/bmhdrives-agent.log 2>/dev/null || true
  die "The agent didn't start. The log is above."
fi

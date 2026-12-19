#!/usr/bin/env bash
# One-shot setup for a fresh Ubuntu 22.04/24.04 or Debian 12 server.
# Run as root (see docs/DEPLOY.md):
#   curl -fsSL https://raw.githubusercontent.com/AbdullahiMo938/whatsappbot/main/deploy/setup-vps.sh | bash
# Safe to run again: it updates the code and rebuilds, keeping the login and database.
set -euo pipefail

REPO="${REPO:-https://github.com/AbdullahiMo938/whatsappbot.git}"
BRANCH="${BRANCH:-claude/focused-knuth-rb4a6u}"
DIR="${DIR:-/opt/whatsapp-bot}"

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }

[ "$(id -u)" = 0 ] || { echo "Please run as root (e.g. 'sudo -i' first)."; exit 1; }

# Chromium + the build need ~2 GB of memory. Add swap on small servers.
mem_mb=$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)
if [ "$mem_mb" -lt 3000 ] && [ -z "$(swapon --show --noheadings)" ]; then
  say "Adding 2 GB swap (server has ${mem_mb} MB RAM)"
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

if ! command -v git >/dev/null; then
  say "Installing git"
  apt-get update -y && apt-get install -y git
fi

if ! command -v docker >/dev/null; then
  say "Installing Docker"
  curl -fsSL https://get.docker.com | sh
fi
systemctl enable --now docker >/dev/null 2>&1 || true

if [ -d "$DIR/.git" ]; then
  say "Updating code in $DIR (branch $BRANCH)"
  git -C "$DIR" fetch origin "$BRANCH"
  git -C "$DIR" checkout -B "$BRANCH" "origin/$BRANCH"
else
  say "Downloading code to $DIR (branch $BRANCH)"
  git clone --branch "$BRANCH" "$REPO" "$DIR"
fi
cd "$DIR"

if [ ! -f .env ]; then
  say "Creating .env with a random API token"
  umask 077
  {
    echo "API_TOKEN=$(openssl rand -hex 24)"
    echo "TIMEZONE=Europe/London"
  } > .env
fi

say "Building and starting the bot (first build takes a few minutes)"
docker compose up -d --build

cat <<EOF

$(printf '\033[1;32m')Done.$(printf '\033[0m') The bot is running and will restart by itself after crashes and reboots.

Next: link WhatsApp. Run

    cd $DIR && docker compose logs -f

and scan the QR code with WhatsApp -> Settings -> Linked Devices -> Link a device.
When you see "WhatsApp ready", press Ctrl+C (the bot keeps running).
EOF

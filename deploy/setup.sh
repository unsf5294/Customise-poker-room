#!/usr/bin/env bash
# One-time server setup for a fresh Ubuntu 22.04 / 24.04 VPS. Run as root:
#   bash /opt/poker-room/deploy/setup.sh poker.example.com
# Safe to run again: it skips what is already done and never replaces your host password.
set -euo pipefail

DOMAIN="${1:-}"
if [[ -z "$DOMAIN" ]]; then
  echo "Usage: bash deploy/setup.sh your-domain.com" >&2
  exit 1
fi
APP_DIR=/opt/poker-room
DATA_HOME=/var/lib/poker-room
ENV_FILE=/etc/poker-room.env
cd "$APP_DIR"

echo "==> System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg ufw debian-keyring debian-archive-keyring apt-transport-https

echo "==> Node.js 24"
if ! command -v node >/dev/null || [[ "$(node -p 'process.versions.node.split(".")[0]')" -lt 24 ]]; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash -
  apt-get install -y nodejs
fi
node --version

echo "==> Caddy (HTTPS)"
if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' -o /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

echo "==> App user and folders"
id poker >/dev/null 2>&1 || useradd --system --home-dir "$DATA_HOME" --shell /usr/sbin/nologin poker
mkdir -p "$DATA_HOME/data" "$DATA_HOME/backups"
chown -R poker:poker "$DATA_HOME"
chmod 750 "$DATA_HOME"

echo "==> Settings"
if [[ ! -f "$ENV_FILE" ]]; then
  PASSWORD="$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)"
  cat > "$ENV_FILE" <<EOF
HOST_PASSWORD=$PASSWORD
DATA_DIR=$DATA_HOME/data
PORT=3000
HOST=127.0.0.1
EOF
  chmod 600 "$ENV_FILE"
  echo "Created $ENV_FILE"
fi

echo "==> Install and build"
npm ci --no-audit --no-fund
npm run build

echo "==> Services"
install -m 644 deploy/poker-room.service /etc/systemd/system/poker-room.service
install -m 644 deploy/poker-backup.service /etc/systemd/system/poker-backup.service
install -m 644 deploy/poker-backup.timer /etc/systemd/system/poker-backup.timer
systemctl daemon-reload
systemctl enable --now poker-room.service
systemctl restart poker-room.service
systemctl enable --now poker-backup.timer

echo "==> Caddy for $DOMAIN"
sed "s/YOUR_DOMAIN/$DOMAIN/" deploy/Caddyfile > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
systemctl reload caddy || systemctl restart caddy

echo "==> Firewall (SSH, HTTP, HTTPS only)"
ufw allow OpenSSH
ufw allow 80/tcp
ufw allow 443/tcp
ufw allow 443/udp
ufw --force enable

echo "==> Checking the app answers"
for i in $(seq 1 20); do
  if curl -fsS http://127.0.0.1:3000/healthz >/dev/null; then break; fi
  sleep 1
done
curl -fsS http://127.0.0.1:3000/healthz && echo

echo
echo "Done. Open https://$DOMAIN"
echo "Host password: $(grep '^HOST_PASSWORD=' "$ENV_FILE" | cut -d= -f2-)"
echo "(It is stored in $ENV_FILE. Change it there, then: systemctl restart poker-room)"

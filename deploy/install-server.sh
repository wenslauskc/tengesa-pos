#!/usr/bin/env bash
# One-time setup of Tengesa POS on Ubuntu 22.04/24.04. After this, every update you push to GitHub
# arrives by itself (checked every 5 minutes) and the tills update themselves. No "git pull" by hand.
#
#   On an internet server, with HTTPS:   sudo bash install-server.sh pos.yourdomain.co.zw
#   On this computer only (localhost):   sudo bash install-server.sh local
#   On a SHOP's computer (localhost), with licences, payments and the kill switch on YOUR server:
#                                        sudo bash install-server.sh shop https://pos.yourdomain.co.zw
#
set -euo pipefail
DOMAIN="${1:-}"
REPO="${REPO:-https://github.com/wenslauskc/tengesa-pos.git}"
APP=/opt/tengesa-pos
DATA=/var/lib/tengesa
[ "$(id -u)" = 0 ] || { echo "Run with sudo."; exit 1; }
[ -n "$DOMAIN" ] || { echo "Usage: sudo bash install-server.sh pos.yourdomain.co.zw   (or: local)"; exit 1; }
LOCAL=0; SHOP=0; CENTRAL=""
[ "$DOMAIN" = local ] || [ "$DOMAIN" = localhost ] && LOCAL=1
if [ "$DOMAIN" = shop ]; then
  SHOP=1; LOCAL=1; CENTRAL="${2:-}"; CENTRAL="${CENTRAL%/}"
  [[ "$CENTRAL" =~ ^https?:// ]] || { echo "Usage: sudo bash install-server.sh shop https://your-central-server"; exit 1; }
  curl -fsS -m 15 "$CENTRAL/api/info" >/dev/null || echo "WARNING: can't reach $CENTRAL right now. The till needs it once to start its trial."
fi
if [ "$LOCAL" = 1 ]; then URL=http://localhost:8080; HOSTLINE=HOST=127.0.0.1; else URL=https://$DOMAIN; HOSTLINE=; fi
if [ "$LOCAL" = 1 ] && grep -q ':8080 ' <<<"$(ss -ltn 2>/dev/null)"; then
  echo "Something is already using port 8080 (probably Tengesa started by hand). Stop it with Ctrl+C in its window, then run this again."; exit 1
fi

echo "==> Installing Node.js 22 and git"
apt-get update -y
apt-get install -y ca-certificates curl git
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
if [ "$LOCAL" = 0 ]; then
# Caddy is in Ubuntu 24.04; older releases get it from Caddy's own package repository.
if ! apt-get install -y caddy; then
  apt-get install -y debian-keyring debian-archive-keyring apt-transport-https gnupg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi
fi

echo "==> Getting the code"
id tengesa >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin tengesa
mkdir -p "$DATA"; chown tengesa:tengesa "$DATA"; chmod 700 "$DATA"
if [ -d "$APP/.git" ]; then git -C "$APP" pull --ff-only; else git clone "$REPO" "$APP"; fi
git config --global --add safe.directory "$APP"

if [ "$SHOP" = 1 ]; then
  cat > "$APP/server/.env" <<ENV
# Shop computer: the till runs here; licences, payments and sync go to the central server.
CENTRAL_SERVER=$CENTRAL
PORT=8080
HOST=127.0.0.1
DATA_DIR=$DATA
ENV
  chmod 640 "$APP/server/.env"; chown root:tengesa "$APP/server/.env"
elif [ ! -f "$APP/server/.env" ]; then
  cat > "$APP/server/.env" <<ENV
PORT=8080
DATA_DIR=$DATA
PUBLIC_URL=$URL
$HOSTLINE
# Paynow (leave empty for demo payments):
PAYNOW_INTEGRATION_ID=
PAYNOW_INTEGRATION_KEY=
PAYNOW_AUTH_EMAIL=
ENV
  chmod 640 "$APP/server/.env"; chown root:tengesa "$APP/server/.env"
fi

echo "==> Server service"
ENTRY=server.js; [ "$SHOP" = 1 ] && ENTRY=shop.js
cat > /etc/systemd/system/tengesa.service <<UNIT
[Unit]
Description=Tengesa POS server
After=network.target

[Service]
WorkingDirectory=$APP/server
ExecStart=/usr/bin/node $ENTRY
Restart=always
User=tengesa
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
UNIT

echo "==> Automatic updates from GitHub (checks every 5 minutes)"
install -m 755 "$APP/deploy/auto-update.sh" /usr/local/bin/tengesa-update
cat > /etc/systemd/system/tengesa-update.service <<UNIT
[Unit]
Description=Update Tengesa POS from GitHub

[Service]
Type=oneshot
ExecStart=/usr/local/bin/tengesa-update
UNIT
cat > /etc/systemd/system/tengesa-update.timer <<UNIT
[Unit]
Description=Check GitHub for Tengesa POS updates

[Timer]
OnBootSec=2min
OnUnitActiveSec=5min

[Install]
WantedBy=timers.target
UNIT

if [ "$LOCAL" = 0 ]; then
echo "==> HTTPS for $DOMAIN"
cat > /etc/caddy/Caddyfile <<CADDY
$DOMAIN {
    encode gzip
    reverse_proxy localhost:8080
}
CADDY

# If the firewall is on, let web traffic and SSH in.
if command -v ufw >/dev/null && grep -q "Status: active" <<<"$(ufw status)"; then ufw allow OpenSSH; ufw allow 80/tcp; ufw allow 443/tcp; fi

fi

systemctl daemon-reload
systemctl enable --now tengesa tengesa-update.timer
[ "$LOCAL" = 0 ] && systemctl restart caddy
for _ in $(seq 1 20); do { [ "$SHOP" = 1 ] || [ -f "$DATA/admin-password.txt" ]; } && break; sleep 1; done
sleep 1
if ! systemctl is-active --quiet tengesa; then echo "The server did not start. See: journalctl -u tengesa -n 50"; exit 1; fi
if [ "$LOCAL" = 0 ]; then
IP=$(curl -fsS -4 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
DNS=$(getent ahostsv4 "$DOMAIN" | awk 'NR==1{print $1}')
echo
if [ "$DNS" != "$IP" ]; then
  echo "NOTE: $DOMAIN points to '${DNS:-nothing}', but this server is $IP."
  echo "      Fix the domain's A record. HTTPS switches on by itself once it points here (can take up to an hour)."
fi
fi
if [ "$SHOP" = 1 ]; then
  echo "Done. The shop opens $URL in Chrome (then menu > Install)."
  echo "Licences, payments and the kill switch are on $CENTRAL/admin (your admin page)."
else
  echo "Done. Open $URL (the till) and $URL/admin (you)."
fi
if [ "$SHOP" = 0 ] && [ -f "$DATA/admin-password.txt" ]; then echo "Admin password: $(cat "$DATA/admin-password.txt")"; fi
echo "Updates: push to GitHub main. The server picks it up within 5 minutes; tills update themselves."
echo "See update history:  journalctl -u tengesa-update -n 50"

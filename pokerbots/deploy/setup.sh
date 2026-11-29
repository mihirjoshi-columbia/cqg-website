#!/usr/bin/env bash
# One-time server setup for a fresh Ubuntu 24.04 droplet. Run as root:
#   bash /opt/pokerbots/deploy/setup.sh
# Safe to re-run (e.g. after copying up new code).
set -euo pipefail

APP=/opt/pokerbots
DATA=/var/lib/pokerbots
ENV_FILE=/etc/pokerbots.env

if [[ $EUID -ne 0 ]]; then echo "run as root"; exit 1; fi
if [[ ! -f $APP/server/app.py ]]; then echo "copy the pokerbots folder to $APP first"; exit 1; fi

echo "==> packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -y -q python3-venv python3-pip docker.io caddy ufw curl gnupg ca-certificates

echo "==> gVisor (extra isolation layer for bot containers)"
if ! command -v runsc >/dev/null; then
  curl -fsSL https://gvisor.dev/archive.key | gpg --dearmor -o /usr/share/keyrings/gvisor-archive-keyring.gpg
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/gvisor-archive-keyring.gpg] https://storage.googleapis.com/gvisor/releases release main" \
    > /etc/apt/sources.list.d/gvisor.list
  apt-get update -q
  apt-get install -y -q runsc
fi
runsc install
systemctl restart docker

echo "==> service user and folders"
id pokerbots >/dev/null 2>&1 || useradd --system --home $DATA --shell /usr/sbin/nologin pokerbots
usermod -aG docker pokerbots
mkdir -p $DATA/bots
chown -R pokerbots:pokerbots $DATA
chmod 755 $DATA $DATA/bots
chown -R root:root $APP
chmod -R a+rX $APP

echo "==> python environment"
python3 -m venv $APP/.venv
$APP/.venv/bin/pip install -q --upgrade pip
$APP/.venv/bin/pip install -q -r $APP/requirements.txt

echo "==> bot image"
docker build -q -t pokerbots-bot:latest -f $APP/deploy/Dockerfile.bot $APP

echo "==> sandbox self-check"
docker run --rm --runtime=runsc --network none --read-only --user 65534:65534 pokerbots-bot:latest \
  python -c "import socket,numpy,sys; sys.path.insert(0,'/opt/pb'); import pokerbots
try:
    socket.create_connection(('1.1.1.1',80),timeout=1); print('NETWORK OPEN: STOP'); sys.exit(1)
except OSError: print('sandbox ok: no network, numpy', numpy.__version__)"

echo "==> config"
if [[ ! -f $ENV_FILE ]]; then
  PW=$(head -c 18 /dev/urandom | base64 | tr -d '/+=' )
  sed "s/^PB_ADMIN_PASSWORD=.*/PB_ADMIN_PASSWORD=$PW/" $APP/deploy/env.example > $ENV_FILE
  chmod 600 $ENV_FILE
  echo
  echo "    ADMIN PASSWORD: $PW"
  echo "    (saved in $ENV_FILE; change it there and run: systemctl restart pokerbots)"
  echo
fi

echo "==> services"
cp $APP/deploy/pokerbots.service /etc/systemd/system/pokerbots.service
cp $APP/deploy/Caddyfile /etc/caddy/Caddyfile
systemctl daemon-reload
systemctl enable --now pokerbots
systemctl restart pokerbots
systemctl reload caddy || systemctl restart caddy

echo "==> firewall and ssh"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
sed -i 's/^#\?PasswordAuthentication .*/PasswordAuthentication no/' /etc/ssh/sshd_config
systemctl reload ssh || true

sleep 2
curl -fsS http://127.0.0.1:8000/healthz && echo && echo "==> done. Logs: journalctl -u pokerbots -f"

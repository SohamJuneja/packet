# Deploying Packet (Ubuntu 24.04, first time)

Assumes the three fnn nodes already run on this VM as `packet-hub`, `packet-sender` and `packet-receiver`
(systemd), with RPC on 127.0.0.1 ports 8227, 8237 and 8247. Replace `packet-demo.eastus.cloudapp.azure.com`
with your own name everywhere below.

## 1. Azure: name and ports
1. Portal → the VM's **Public IP address** → **Configuration** → **DNS name label**, e.g. `packet-demo`.
   That gives `packet-demo.<region>.cloudapp.azure.com`. Save.
2. VM → **Networking** → add inbound rules for TCP **80** and **443** (any source). Keep 3000 and the fnn RPC
   ports closed to the internet.

## 2. Packages: Node 24, pnpm (corepack), Caddy, sqlite3
```bash
sudo apt-get update
sudo apt-get install -y git curl ca-certificates gnupg sqlite3 debian-keyring debian-archive-keyring apt-transport-https
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt-get install -y nodejs
sudo corepack enable                       # pnpm version is pinned by "packageManager" in package.json
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
node --version                             # v24.x
```

## 3. User and folders
```bash
sudo useradd --system --create-home --home-dir /opt/packet --shell /bin/bash packet
sudo install -d -o packet -g packet -m 750 /var/lib/packet /var/lib/packet/backups
sudo install -d -o root -g packet -m 750 /etc/packet
```

## 4. Code and first build
```bash
sudo -u packet git clone <repo-url> /opt/packet/app
sudo install -o root -g packet -m 640 /opt/packet/app/deploy/app.env.example /etc/packet/app.env
sudo nano /etc/packet/app.env              # set PUBLIC_BASE_URL=https://packet-demo.eastus.cloudapp.azure.com
sudo -u packet bash -c 'cd /opt/packet/app && export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 \
  && pnpm install --frozen-lockfile && set -a && . /etc/packet/app.env && set +a && pnpm build'
```

## 5. Service
```bash
sudo cp /opt/packet/app/deploy/packet-app.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now packet-app
echo 'packet ALL=(root) NOPASSWD: /usr/bin/systemctl restart packet-app' | sudo tee /etc/sudoers.d/packet-app
sudo chmod 440 /etc/sudoers.d/packet-app
curl -s http://127.0.0.1:3000/api/status | head -c 400; echo    # "mode":"live", three nodes ok
```

## 6. HTTPS with Caddy
```bash
sudo cp /opt/packet/app/deploy/Caddyfile /etc/caddy/Caddyfile
sudo mkdir -p /etc/systemd/system/caddy.service.d
printf '[Service]\nEnvironment=PACKET_DOMAIN=%s\n' packet-demo.eastus.cloudapp.azure.com \
  | sudo tee /etc/systemd/system/caddy.service.d/packet.conf
sudo systemctl daemon-reload && sudo systemctl restart caddy
curl -sI https://packet-demo.eastus.cloudapp.azure.com | head -1         # HTTP/2 200 (certificate is automatic)
curl -s -o /dev/null -w '%{http_code}\n' https://packet-demo.eastus.cloudapp.azure.com/api/status   # 404 by design
```

## 7. Backups
```bash
sudo install -o root -g root -m 644 /opt/packet/app/deploy/packet-backup.cron /etc/cron.d/packet-backup
sudo -u packet /opt/packet/app/deploy/backup.sh && ls /var/lib/packet/backups
```
Restore: stop `packet-app`, copy a backup over `/var/lib/packet/packet.db` (as `packet`), delete
`packet.db-wal` and `packet.db-shm`, then start `packet-app` again.

## 8. Live probe (spends at most 0.51 CKB, sender to our own hub)
```bash
sudo -u packet bash -c 'cd /opt/packet/app && set -a && . /etc/packet/app.env && set +a && pnpm probe:live'
```
Every line must say PASS. If one says FAIL, keep the raw JSON it prints, and do not take money through
the app until that is resolved.

## 9. End-to-end in live mode (spends 8.8 CKB sender to hub, plus 1 CKB hub to receiver)
```bash
sudo -u packet bash -c 'cd /opt/packet/app && BASE_URL=https://packet-demo.eastus.cloudapp.azure.com pnpm e2e:live'
```
It ends with `PASS (n/n checks)`.

## Later updates
```bash
sudo -u packet /opt/packet/app/deploy/deploy.sh     # pull, install, build, restart, print the mode
```
Logs: `journalctl -u packet-app -f`. Caddy: `journalctl -u caddy -f`.

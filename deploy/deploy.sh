#!/usr/bin/env bash
# Pull, build and restart Packet. Run as the packetapp user on the server:
#   sudo -u packetapp /opt/packetapp/deploy/deploy.sh
# Needs the sudoers rule from DEPLOY.md (packetapp may run only: systemctl restart packet-web).
# Touches only /opt/packetapp; /opt/packet belongs to the Fiber nodes.
set -euo pipefail

APP_DIR=/opt/packetapp
ENV_FILE=/etc/packetapp/app.env

# Everything is inside main, which bash parses in full before running: `git pull` may rewrite this file.
main() {
  cd "$APP_DIR"
  export COREPACK_ENABLE_DOWNLOAD_PROMPT=0

  echo "==> git pull"
  git pull --ff-only

  echo "==> pnpm install"
  pnpm install --frozen-lockfile

  echo "==> pnpm build"
  # The build sees the same environment as the service (PUBLIC_BASE_URL is baked into page metadata).
  set -a
  # shellcheck disable=SC1090
  . "$ENV_FILE"
  set +a
  pnpm build

  echo "==> restart packet-web"
  sudo systemctl restart packet-web

  echo "==> waiting for http://127.0.0.1:3000/api/status"
  local status=""
  for _ in $(seq 1 30); do
    if status=$(curl -fsS --max-time 15 http://127.0.0.1:3000/api/status); then break; fi
    status=""
    sleep 1
  done
  if [ -z "$status" ]; then
    echo "packet-web did not answer within 30 s; see: journalctl -u packet-web -n 50" >&2
    exit 1
  fi
  printf '%s' "$status" | node -e '
    let s = ""; process.stdin.on("data", (c) => (s += c)).on("end", () => {
      const j = JSON.parse(s);
      const nodes = j.nodes.map((n) => `${n.name} ${n.ok ? "ok" : "DOWN"}`).join(", ");
      console.log(`mode: ${j.mode} (${nodes}; schema v${j.storage && j.storage.ok ? j.storage.schemaVersion : "?"})`);
    });'
}

main "$@"
exit

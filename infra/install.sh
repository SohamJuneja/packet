#!/usr/bin/env bash
# Installs the pinned fnn release and the systemd units. Safe to re-run.
set -euo pipefail
. "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

[[ $EUID -eq 0 ]] || die "run with sudo"
[[ "$(uname -m)" == x86_64 ]] || die "this kit pins the x86_64 build; $(uname -m) needs another asset"

missing=()
for c in curl jq openssl python3 tar; do command -v "$c" >/dev/null || missing+=("$c"); done
if ((${#missing[@]})); then
  log "installing: ${missing[*]}"
  apt-get update -qq
  DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "${missing[@]}"
fi

id -u "$PACKET_USER" >/dev/null 2>&1 \
  || useradd --system --home-dir "$PACKET_HOME" --shell /usr/sbin/nologin "$PACKET_USER"
install -d -m 755 "$PACKET_HOME" "$PACKET_HOME/bin" "$PACKET_HOME/nodes"

have="$("$PACKET_HOME/bin/fnn" --version 2>/dev/null || true)"
if [[ "$have" == *"${FNN_VERSION} "* ]]; then
  log "already installed: $have"
else
  tmp="$(mktemp -d)"
  trap 'rm -rf "$tmp"' EXIT
  asset="fnn_${FNN_VERSION}-x86_64-linux-portable.tar.gz"
  log "downloading $asset"
  curl -fSL --retry 3 -o "$tmp/$asset" \
    "https://github.com/nervosnetwork/fiber/releases/download/${FNN_VERSION}/${asset}"
  echo "${FNN_SHA256}  $tmp/$asset" | sha256sum -c - >&2 || die "checksum mismatch, not installing"
  tar xzf "$tmp/$asset" -C "$tmp"
  install -m 755 "$tmp/fnn" "$tmp/fnn-cli" "$PACKET_HOME/bin/"
  install -m 644 "$tmp/config/testnet/config.yml" "$PACKET_HOME/testnet-config.yml"
fi
"$PACKET_HOME/bin/fnn" --version || die "fnn does not run on this machine"

if [[ -d /run/systemd/system ]]; then
  install -m 644 "$INFRA_DIR"/systemd/packet-*.service /etc/systemd/system/
  systemctl daemon-reload
  log "systemd units installed"
else
  log "systemd is not running here, units skipped"
fi

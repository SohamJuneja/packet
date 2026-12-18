#!/usr/bin/env bash
# usage: sudo infra/init-node.sh hub|sender|receiver [--rewrite-config]
# Creates the data dir, key, password and config, then prints the address to fund.
# Re-running never touches an existing key or password.
set -euo pipefail
. "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"

name="${1:-}"
check_name "$name"
[[ $EUID -eq 0 ]] || die "run with sudo"
need openssl python3
template="$PACKET_HOME/testnet-config.yml"
[[ -f "$template" ]] || die "run infra/install.sh first"

dir="$(node_dir "$name")"
umask 077
mkdir -p "$dir/ckb"

# address.txt is written before the key is moved into place, so a key never
# exists without its address. fnn encrypts ckb/key on first start, after which
# the address can no longer be derived from the file.
if [[ ! -f "$dir/ckb/key" ]]; then
  [[ ! -e "$dir/address.txt" ]] || die "$dir/address.txt exists but the key is gone. Restore the key, or move $dir away."
  openssl rand -hex 32 > "$dir/ckb/key.new"
  python3 "$INFRA_DIR/ckb_address.py" "$dir/ckb/key.new" testnet > "$dir/address.txt.new"
  mv "$dir/address.txt.new" "$dir/address.txt"
  mv "$dir/ckb/key.new" "$dir/ckb/key"
  log "$name: new key created"
else
  log "$name: key exists, keeping it"
fi
if [[ ! -s "$dir/secrets.env" ]]; then
  echo "FIBER_SECRET_KEY_PASSWORD=$(openssl rand -hex 24)" > "$dir/secrets.env"
fi

if [[ ! -f "$dir/config.yml" || "${2:-}" == --rewrite-config ]]; then
  bind=127.0.0.1
  # An opening abandoned half-way reserves coins until this timeout (default 1 day,
  # fiber issue #1878). It never cancels a funding we have already signed.
  extra="  funding_timeout_seconds: 600\\n"
  announced=""
  if [[ "$name" == hub ]]; then
    bind=0.0.0.0
    # The hub holds other people's balances: flush every write to disk.
    extra+="  store_sync_writes: true\\n  auto_accept_channel_ckb_funding_amount: $((HUB_ACCEPT_CKB * 100000000))\\n"
    if [[ -n "$HUB_PUBLIC_IP" ]]; then
      announced="    - \"/ip4/${HUB_PUBLIC_IP}/tcp/$(p2p_port hub)\""
    fi
  fi
  sed -E \
    -e "s|^  listening_addr: \"/ip4/.*|  listening_addr: \"/ip4/${bind}/tcp/$(p2p_port "$name")\"\\n  announced_node_name: \"packet-${name}\"\\n${extra%\\n}|" \
    -e "s|^  listening_addr: \"127.0.0.1:8227\"|  listening_addr: \"127.0.0.1:$(rpc_port "$name")\"|" \
    -e "s|^  announce_listening_addr: true|  announce_listening_addr: false|" \
    -e "s|^  announced_addrs:.*|  announced_addrs:${announced:+\\n$announced}|" \
    -e "s|^  rpc_url: .*|  rpc_url: \"${CKB_RPC_URL}\"|" \
    "$template" | sed '/^$/d' > "$dir/config.yml.new"
  # Fail loudly if a future release changes the template under us.
  for want in "/ip4/${bind}/tcp/$(p2p_port "$name")" "127.0.0.1:$(rpc_port "$name")" \
              "packet-${name}" "$CKB_RPC_URL" "announce_listening_addr: false"; do
    grep -qF -- "$want" "$dir/config.yml.new" || die "config template changed: '$want' was not written"
  done
  mv "$dir/config.yml.new" "$dir/config.yml"
  log "$name: config written"
else
  log "$name: config exists, keeping it (use --rewrite-config to regenerate)"
fi

if id -u "$PACKET_USER" >/dev/null 2>&1; then chown -R "$PACKET_USER:" "$dir"; fi

echo
echo "node:     $name"
echo "address:  $(cut -d' ' -f1 "$dir/address.txt")"
echo "rpc:      127.0.0.1:$(rpc_port "$name")"
echo "fund it:  https://faucet.nervos.org"

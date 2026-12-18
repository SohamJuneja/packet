# Shared settings and helpers. Sourced by the other scripts, not run directly.
# shellcheck shell=bash

INFRA_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=/dev/null
if [[ -f "$INFRA_DIR/settings.env" ]]; then . "$INFRA_DIR/settings.env"; fi

FNN_VERSION="${FNN_VERSION:-v0.10.1}"
FNN_SHA256="${FNN_SHA256:-a60206ba5f7056ba939cb889c9468f9892f9279c4e735ff3cdd555a692586bd7}"

PACKET_HOME="${PACKET_HOME:-/opt/packet}"   # the systemd units assume /opt/packet
PACKET_USER="${PACKET_USER:-packet}"
CKB_RPC_URL="${CKB_RPC_URL:-https://testnet.ckbapp.dev/}"
CURRENCY="${CURRENCY:-Fibt}"                # Fibt = testnet invoices

HUB_PUBLIC_IP="${HUB_PUBLIC_IP:-}"
HUB_ACCEPT_CKB="${HUB_ACCEPT_CKB:-600}"
SENDER_HUB_CKB="${SENDER_HUB_CKB:-5000}"
HUB_RECEIVER_CKB="${HUB_RECEIVER_CKB:-5000}"
READY_TIMEOUT="${READY_TIMEOUT:-900}"       # seconds to wait for each channel

NODES=(hub sender receiver)

die() { echo "ERROR: $*" >&2; exit 1; }
log() { echo "==> $*" >&2; }

check_name() {
  case "${1:-}" in
    hub|sender|receiver) ;;
    *) die "node name must be one of: ${NODES[*]}" ;;
  esac
}
rpc_port() { case "$1" in hub) echo 8227;; sender) echo 8237;; receiver) echo 8247;; esac; }
p2p_port() { case "$1" in hub) echo 8228;; sender) echo 8238;; receiver) echo 8248;; esac; }
node_dir() { echo "$PACKET_HOME/nodes/$1"; }

need() { local c; for c in "$@"; do command -v "$c" >/dev/null || die "$c is not installed"; done; }

# json_rpc URL METHOD PARAMS_ARRAY: prints .result, or fails with the node's error
json_rpc() {
  local body resp
  body="$(jq -nc --arg m "$2" --argjson p "$3" '{id:1,jsonrpc:"2.0",method:$m,params:$p}')"
  resp="$(curl -sS --max-time 30 -H 'content-type: application/json' -d "$body" "$1")" \
    || { echo "RPC $2: no answer from $1" >&2; return 1; }
  if jq -e 'has("error")' <<<"$resp" >/dev/null 2>&1; then
    echo "RPC $2 failed: $(jq -c '.error' <<<"$resp")" >&2
    return 1
  fi
  jq -ce '.result' <<<"$resp" 2>/dev/null || {
    # .result may legitimately be null (connect_peer, settle_invoice)
    jq -e 'has("result")' <<<"$resp" >/dev/null 2>&1 \
      || { echo "RPC $2: bad response: ${resp:0:200}" >&2; return 1; }
  }
}

# rpc NODE METHOD [PARAMS_OBJECT]
rpc() {
  local params='[]'
  if [[ -n "${3:-}" ]]; then params="[$3]"; fi
  curl_noproxy json_rpc "http://127.0.0.1:$(rpc_port "$1")" "$2" "$params"
}
curl_noproxy() { NO_PROXY=127.0.0.1 no_proxy=127.0.0.1 "$@"; }

# Amounts: the RPC wants shannons as 0x-hex. 1 CKB = 100,000,000 shannons.
ckb_to_hex() {
  python3 -c '
import sys
from decimal import Decimal
s = Decimal(sys.argv[1]) * 10**8
if s <= 0 or s != s.to_integral_value():
    sys.exit("invalid CKB amount: " + sys.argv[1])
print(hex(int(s)))' "$1"
}
hex_to_ckb() { python3 -c 'import sys; print(f"{int(sys.argv[1],16)/1e8:.4f}")' "$1"; }

now_ms() { date +%s%3N; }

pubkey_of() { rpc "$1" node_info | jq -r '.pubkey'; }

# Peer id for a multiaddr, derived from a node's pubkey.
peer_id_of() {
  pubkey_of "$1" | python3 -c '
import hashlib, sys
n = int.from_bytes(b"\x12\x20" + hashlib.sha256(bytes.fromhex(sys.stdin.read().strip())).digest(), "big")
s = ""
while n:
    n, r = divmod(n, 58)
    s = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[r] + s
print(s)'
}

wait_rpc() {
  local i
  for ((i = 0; i < 60; i++)); do
    if rpc "$1" node_info >/dev/null 2>&1; then return 0; fi
    sleep 1
  done
  die "$1 does not answer on RPC port $(rpc_port "$1"). See: journalctl -u packet-$1 -n 50"
}

# On-chain CKB held by a node's funding address (as shannons, decimal)
onchain_shannons() {
  local script
  script="$(rpc "$1" node_info | jq -c '.default_funding_lock_script')"
  json_rpc "$CKB_RPC_URL" get_cells_capacity \
    "$(jq -nc --argjson s "$script" '[{script:$s,script_type:"lock"}]')" \
    | jq -r '.capacity // "0x0"' | python3 -c 'import sys; print(int(sys.stdin.read(),16))'
}

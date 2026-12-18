#!/usr/bin/env bash
# Opens sender -> hub and hub -> receiver, one after the other, and waits for both.
# Safe to re-run: an existing channel is reused, a pending one is waited for.
set -euo pipefail
. "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
need curl jq python3

# state of the live channel between two nodes, seen from the opener ("" if none)
channel_state() {
  rpc "$1" list_channels "{\"pubkey\":\"$2\"}" \
    | jq -r '[.channels[] | select(.failure_detail == null) | .state.state_name
              | select(. != "Closed" and . != "ShuttingDown")]
             | if index("ChannelReady") then "ChannelReady" else (.[0] // "") end'
}

require_funds() {
  local have want=$(($2 * 100000000))
  have="$(onchain_shannons "$1")"
  if ((have < want)); then
    die "$1 holds $((have / 100000000)) CKB on chain but needs at least $2. Fund $(cut -d' ' -f1 "$(node_dir "$1")/address.txt" 2>/dev/null || echo its address) at https://faucet.nervos.org and re-run."
  fi
}

is_peer() { rpc "$1" list_peers | jq -e --arg k "$2" '.peers | any(.pubkey == $k)' >/dev/null; }

# The /p2p/<peer id> suffix matters: without it fnn ignores "save" and the nodes
# never reconnect after a restart. Sent even when connected, so it is always saved.
connect() {
  local from="$1" to="$2" key="$3" addr i
  addr="/ip4/127.0.0.1/tcp/$(p2p_port "$to")/p2p/$(peer_id_of "$to")"
  for ((i = 0; i < 30; i++)); do
    if ((i % 10 == 0)); then
      rpc "$from" connect_peer "{\"address\":\"$addr\",\"save\":true}" >/dev/null || true
    fi
    # the peer list fills a moment after connect_peer returns
    sleep 1
    if is_peer "$from" "$key"; then return 0; fi
  done
  die "$from cannot connect to $to"
}

open_and_wait() {
  local from="$1" to="$2" ckb="$3" accept="$4" key state last="" start detail
  key="$(pubkey_of "$to")"
  # Both directions, so whichever node restarts can dial the other at once.
  connect "$from" "$to" "$key"
  connect "$to" "$from" "$(pubkey_of "$from")"
  state="$(channel_state "$from" "$key")"
  if [[ -z "$state" ]]; then
    # 61 CKB for the change cell plus 1 for fees
    require_funds "$from" $((ckb + 62))
    require_funds "$to" $((accept + 62))
    log "$from -> $to: opening with $ckb CKB"
    rpc "$from" open_channel \
      "{\"pubkey\":\"$key\",\"funding_amount\":\"$(ckb_to_hex "$ckb")\",\"public\":true}" >/dev/null
    sleep 2
  fi
  start=$SECONDS
  while :; do
    state="$(channel_state "$from" "$key")"
    if [[ "$state" != "$last" ]]; then log "$from -> $to: ${state:-no live channel} ($((SECONDS - start))s)"; last="$state"; fi
    if [[ "$state" == ChannelReady ]]; then return 0; fi
    if [[ -z "$state" ]]; then
      detail="$(rpc "$from" list_channels "{\"pubkey\":\"$key\",\"only_pending\":true}" \
        | jq -r '[.channels[].failure_detail // empty] | last // "no reason given"')"
      die "$from -> $to failed to open: $detail"
    fi
    ((SECONDS - start < READY_TIMEOUT)) || die "$from -> $to still $state after ${READY_TIMEOUT}s. Re-running this script keeps waiting."
    sleep 3
  done
}

for n in "${NODES[@]}"; do wait_rpc "$n"; done
# Strictly in sequence: the hub pays into both channels, and its change from the
# first must confirm before it can fund the second.
open_and_wait sender hub "$SENDER_HUB_CKB" "$HUB_ACCEPT_CKB"
open_and_wait hub receiver "$HUB_RECEIVER_CKB" 100
log "both channels are ready"
bash "$INFRA_DIR/status.sh"

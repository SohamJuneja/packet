#!/usr/bin/env bash
# Prints each node's on-chain balance and channel balances.
set -euo pipefail
. "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
need curl jq python3

for n in "${NODES[@]}"; do
  if ! info="$(rpc "$n" node_info 2>/dev/null)"; then echo "$n: DOWN"; continue; fi
  if chain="$(onchain_shannons "$n" 2>/dev/null)"; then chain="$((chain / 100000000)) CKB"; else chain="unknown (CKB RPC unreachable)"; fi
  echo "$n: up, fnn $(jq -r .version <<<"$info"), $((16#$(jq -r '.peers_count[2:]' <<<"$info"))) peers, on-chain $chain"
  echo "  pubkey $(jq -r .pubkey <<<"$info")"
  online="$(rpc "$n" list_peers | jq -c '[.peers[].pubkey]')"
  rpc "$n" list_channels '{}' \
    | jq -r --argjson on "$online" '.channels[]
        | [.state.state_name, .pubkey[0:12], .local_balance, .remote_balance,
           (if .pubkey as $k | $on | index($k) then "online" else "PEER OFFLINE" end)] | @tsv' \
    | while IFS=$'\t' read -r state peer loc rem link; do
        echo "  channel with $peer…  $state, $link  can send $(hex_to_ckb "$loc")  can receive $(hex_to_ckb "$rem")"
      done
done

#!/usr/bin/env bash
# usage: infra/smoke.sh [FROM] [TO] [CKB]     default: sender receiver 10
# TO creates an invoice, FROM pays it, and the settle time is printed.
set -euo pipefail
. "$(dirname -- "${BASH_SOURCE[0]}")/lib.sh"
need curl jq python3

from="${1:-sender}"; to="${2:-receiver}"; ckb="${3:-10}"
check_name "$from"; check_name "$to"
[[ "$from" != "$to" ]] || die "FROM and TO must differ"
amount="$(ckb_to_hex "$ckb")" || exit 1
wait_rpc "$from"; wait_rpc "$to"

inv="$(rpc "$to" new_invoice "{\"amount\":\"$amount\",\"currency\":\"$CURRENCY\",\"description\":\"packet smoke test\",\"expiry\":\"0xe10\",\"hash_algorithm\":\"sha256\"}")"
address="$(jq -r '.invoice_address' <<<"$inv")"
hash="$(jq -r '.invoice.data.payment_hash' <<<"$inv")"
log "$to invoice for $ckb CKB: $hash"

# A fresh channel takes a little while to reach the payer's routing graph, so
# find a route with dry_run first. The clock starts only at the real payment.
for ((i = 0; ; i++)); do
  if err="$(rpc "$from" send_payment "{\"invoice\":\"$address\",\"dry_run\":true}" 2>&1 >/dev/null)"; then break; fi
  if [[ "$err" == *"Insufficient balance"* ]] && ((i >= 5)); then
    die "$from cannot send $ckb CKB. Check infra/status.sh: either the channel is drained or the peer is offline. Last error: $err"
  fi
  ((i < 60)) || die "no route from $from to $to after 3 minutes. Last error: $err"
  if ((i % 5 == 0)); then log "waiting for a route: $err"; fi
  sleep 3
done

start="$(now_ms)"
rpc "$from" send_payment "{\"invoice\":\"$address\"}" >/dev/null
paid_ms=""
while :; do
  if [[ -z "$paid_ms" && "$(rpc "$to" get_invoice "{\"payment_hash\":\"$hash\"}" | jq -r .status)" == Paid ]]; then
    paid_ms=$(($(now_ms) - start))
  fi
  pay="$(rpc "$from" get_payment "{\"payment_hash\":\"$hash\"}")"
  case "$(jq -r .status <<<"$pay")" in
    Success) if [[ -n "$paid_ms" ]]; then break; fi ;;
    Failed) die "payment failed: $(jq -r .failed_error <<<"$pay")" ;;
  esac
  (($(now_ms) - start < 60000)) || die "not settled after 60s: $(jq -c '{status,failed_error}' <<<"$pay")"
  sleep 0.02
done
done_ms=$(($(now_ms) - start))

echo "PASS  $from -> $to  $ckb CKB"
echo "  payment_hash   $hash"
echo "  invoice paid   ${paid_ms} ms   (receiver shows Paid)"
echo "  fully settled  ${done_ms} ms   (payer shows Success too)"
echo "  node's timing  $(python3 -c 'import sys; print(int(sys.argv[2],16)-int(sys.argv[1],16))' "$(jq -r .created_at <<<"$pay")" "$(jq -r .last_updated_at <<<"$pay")") ms"
echo "  routing fee    $(hex_to_ckb "$(jq -r .fee <<<"$pay")") CKB"

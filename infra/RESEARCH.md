# Step 1 findings, and the RPC sheet for the app

Source: `nervosnetwork/fiber` at tag `v0.10.1`. Response shapes marked ✔ were captured from the real v0.10.1
binary on a local CKB dev chain. Testnet is identical apart from `Fibt` invoices.

## Version: v0.10.1

- Latest stable release, dated 14 Nov 2026. v0.11.0-rc1 and rc2 are pre-releases.
- v0.11 removes the old V1 channel protocol and is labelled for devnet and testnet evaluation.
- It already supports the V2 channels that v0.11 requires (`CHANNEL_V2_OPTIONAL` in `node_info`).
- We run all three nodes ourselves, so the main flow does not depend on what the public nodes run.

## Basics

- JSON-RPC 2.0 over HTTP POST. `params` is an array holding one object: `"params":[{...}]`. Use `[]` for `node_info`.
- **Every number is a 0x-hex string**, amounts and timestamps included. A plain number is rejected.
- Amounts are shannons. 1 CKB = 100,000,000. Use `BigInt`, never floats.
- Pubkeys have no `0x`. Payment hashes do.
- Invoice currency: `Fibt` testnet, `Fibb` mainnet, `Fibd` devnet.

## Methods

| Method | Params | Returns |
|---|---|---|
| `node_info` ✔ | none | `version, pubkey, node_name, addresses, channel_count, peers_count, default_funding_lock_script, ...` |
| `connect_peer` ✔ | `address?` or `pubkey?`, `save?`, `addr_type?` | `null` |
| `open_channel` ✔ | `pubkey`, `funding_amount`, `public?` (default true), `one_way?`, `funding_udt_type_script?`, `shutdown_script?`, `commitment_delay_epoch?`, `commitment_fee_rate?`, `funding_fee_rate?`, `tlc_expiry_delta?`, `tlc_min_value?`, `tlc_fee_proportional_millionths?`, `max_tlc_value_in_flight?`, `max_tlc_number_in_flight?` | `temporary_channel_id` |
| `list_channels` ✔ | `pubkey?`, `include_closed?`, `only_pending?` | `channels[]`: `channel_id, pubkey, state.state_name, local_balance, remote_balance, enabled, failure_detail, ...` |
| `new_invoice` ✔ | `amount`, `currency`, `description?`, `expiry?` (seconds), `payment_preimage?` or `payment_hash?`, `hash_algorithm?` (`ckb_hash` default, or `sha256`), `final_expiry_delta?` (ms, 16 hours to 14 days), `fallback_address?`, `udt_type_script?`, `allow_mpp?`, `allow_trampoline_routing?` | `invoice_address`, `invoice` |
| `get_invoice` ✔ | `payment_hash` | `invoice_address, invoice, status` |
| `parse_invoice` ✔ | `invoice` | `invoice`: `currency, amount, data.payment_hash, data.attrs` |
| `send_payment` ✔ | `invoice?`, `amount?`, `target_pubkey?`, `keysend?`, `payment_hash?`, `max_fee_amount?`, `max_fee_rate?`, `timeout?` (seconds), `max_parts?`, `dry_run?`, `final_tlc_expiry_delta?`, `tlc_expiry_limit?`, `trampoline_hops?`, `hop_hints?`, `udt_type_script?`, `allow_self_payment?`, `custom_records?` | `payment_hash, status, fee, failed_error, created_at, last_updated_at` |
| `get_payment` ✔ | `payment_hash` | same as `send_payment`, plus `payment_preimage` |
| `settle_invoice` ✔ | `payment_hash`, `payment_preimage` (hold invoices only) | `{}` |
| `cancel_invoice` ✔ | `payment_hash` (only while `Open`) | `invoice_address, invoice, status` |

- Invoice status: `Open`, `Received`, `Paid`, `Cancelled`, `Expired`. Only `Paid` counts as funded.
- Payment status: `Created`, `Inflight`, `Success`, `Failed`.

## Behaviour the app must handle (all seen on the real binary)

1. `send_payment` returns `Created` at once. Poll `get_payment` until `Success` or `Failed`.
2. **Paying the same invoice twice is refused** with `Payment session already exists ... Success`. Good protection
   against a double cash-out, but still debit the pocket in the database *before* calling `send_payment`.
3. A `Failed` payment can be retried with the same invoice. Re-credit the pocket only after `get_payment` says
   `Failed`, never on an HTTP timeout, because the payment may still succeed.
4. `ChannelReady` does **not** mean payable. It still shows when the other node is down. For /status, also check that the
   peer is in `list_peers`.
5. Before a cash-out, call `parse_invoice` and reject the wrong currency, a missing amount, or an amount above the pocket.
   Then call `send_payment` with `dry_run: true` to find "no route" without spending anything.
6. Paying an expired invoice is refused at once and creates no payment, so `get_payment` then says `Payment session not found`.
   Paying a cancelled one becomes `Failed` with `InvoiceCancelled`. Neither harms later payments.
7. Do not send `amount` together with an invoice. Any mismatch is refused.
8. Routed payments cost 0.1% (`tlc_fee_proportional_millionths` = 1000). Direct payments to or from the hub cost 0.

## Example ✔

```json
{"id":1,"jsonrpc":"2.0","method":"new_invoice","params":[{"amount":"0x20c855800","currency":"Fibt","description":"Packet","expiry":"0xe10","hash_algorithm":"sha256"}]}
```
`0x20c855800` = 88 CKB. The hash to poll is at `result.invoice.data.payment_hash`, the QR text is `result.invoice_address`.

## Keys and funding

- fnn reads `<data dir>/ckb/key`: 64 hex characters, no `0x`. On first start it encrypts the file in place using
  `FIBER_SECRET_KEY_PASSWORD`, so the address cannot be worked out from the file afterwards. `init-node.sh` saves it first.
- The address is the standard CKB lock: blake160 of the compressed pubkey, encoded as `ckt1...`.
- `<data dir>/fiber/sk` is a separate key: the node's network identity. Back up both.
- Faucet: 10,000 or 100,000 CKB per claim, 300,000 per address per month.
- Opening a channel costs *both* sides: the accepting node adds at least 100 CKB of its own.

## Open issues in v0.10.1 that matter here

| Issue | Risk to us | What we do |
|---|---|---|
| [#1878](https://github.com/nervosnetwork/fiber/issues/1878) | Someone starts a channel to the hub and gives up. The hub's coins stay reserved for a day | `init-node.sh` sets `funding_timeout_seconds` to 600 on every node |
| [#1791](https://github.com/nervosnetwork/fiber/issues/1791) | A 14 to 30 second disconnect while a payment is in progress can force-close the channel | Never restart a node during a payment |
| [#1883](https://github.com/nervosnetwork/fiber/issues/1883) | Some refusals by the payee make the payer avoid it for hours | Not triggered by cancelled or expired invoices, or an unknown payment hash, in our tests. Pay by invoice only |
| [#1796](https://github.com/nervosnetwork/fiber/issues/1796) | Upgrading one side to v0.11 force-closes the channel | Stay on v0.10.1 |

## A bug this kit works around

fnn only remembers a peer if the address ends in `/p2p/<peer id>`. Without it, `"save": true` is ignored and the
nodes never reconnect after a restart, while `list_channels` still says `ChannelReady`. `channels.sh` derives the peer id
and saves it on both sides.

## Tested, and not tested

Tested with the real v0.10.1 binary and real Fiber contracts on a local CKB dev chain: install, key and address (matched
against `ckb-cli`), channel opening, payments in every direction, 8 payments at once, restarts, a hard kill of the hub,
underfunded nodes, an interrupted `channels.sh`, hold invoices, and amounts too big for the channel. The systemd units ran
under a real systemd: start, restart after a crash, and a clean restart.

Since then, run on the live testnet (18 Dec 2026, Azure Standard_B2s, India South Central): the channels opened in 87 s
and 89 s, payments settled in 255 to 282 ms, and everything recovered after a full VPS reboot (next payment 318 ms).
Not tested: the public relay nodes. Timings from the dev chain were about 170 to 330 ms per payment.

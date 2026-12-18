# Runbook: three Fiber testnet nodes on one VPS

```
sender (demo payer)  ──5000 CKB──▶  hub (the app's node)  ──5000 CKB──▶  receiver (demo payee)
RPC 8237 / P2P 8238                 RPC 8227 / P2P 8228                   RPC 8247 / P2P 8248
```

All RPC ports listen on 127.0.0.1 only. The app runs on the same VPS and talks to the hub at
`http://127.0.0.1:8227`. Never open an RPC port in the firewall: there is no password on it.

## 1. VPS

- Ubuntu 24.04, **x86_64** (2 CPU / 4 GB is enough: Azure Standard_B2s or GCP e2-medium), with a static IP.
- Firewall: allow TCP 22, 80, 443 and 8228. Nothing else.

## 2. Install

```bash
git clone <your repo> && cd packet
cp infra/settings.env.example infra/settings.env
nano infra/settings.env        # uncomment HUB_PUBLIC_IP and set the static IP
sudo infra/install.sh
```

Expected last lines: `fnn Fiber v0.10.1 (d9b6bbd 2026-11-14)` and `systemd units installed`.

## 3. Create the nodes

```bash
for n in hub sender receiver; do sudo infra/init-node.sh $n; done
```

Each prints an `address: ckt1...`. Copy all three.

**Back up now**, before any CKB arrives (keys, passwords and addresses):

```bash
sudo tar czf ~/packet-keys.tar.gz -C /opt/packet nodes && sudo chown $USER ~/packet-keys.tar.gz
```

Download that file, then delete it from the VPS. Do not commit it.

## 4. Fund them (manual)

Open https://faucet.nervos.org, paste each address and claim:

| Node | Claim | Needs at least |
|---|---|---|
| hub | 100,000 | 5,724 |
| sender | 10,000 | 5,062 |
| receiver | 10,000 | 162 |

Limit: 300,000 CKB per address per calendar month.

## 5. Start the nodes

```bash
sudo systemctl enable --now packet-hub packet-sender packet-receiver
infra/status.sh
```

Expected: three nodes `up`, each showing its on-chain balance. If a balance is 0, the claim has not
confirmed yet. Wait a minute and run it again.

The first start also creates each node's network identity (`fiber/sk`). Repeat the step 3 backup command now to include it.
Use that backup only for keys. Never restore its `fiber/store` folder.

## 6. Open the channels

```bash
infra/channels.sh
```

Expected, a few minutes in total because each channel needs on-chain confirmations:

```
==> sender -> hub: opening with 5000 CKB
==> sender -> hub: AwaitingTxSignatures (0s)
==> sender -> hub: ChannelReady
==> hub -> receiver: opening with 5000 CKB
==> hub -> receiver: ChannelReady
==> both channels are ready
```

"Can send" reads 4900, not 5000: each side locks 100 CKB (99 for the on-chain cell, 1 for the closing fee).
If the script stops for any reason, just run it again. It reuses what exists.

## 7. Smoke test

```bash
infra/smoke.sh                      # receiver invoices 10 CKB, sender pays through the hub
infra/smoke.sh sender hub 88        # the app's "fund a packet" leg
infra/smoke.sh hub receiver 3.41    # the app's "cash out" leg
```

Expected: `PASS`, a payment hash and the settle time in ms. Screenshot this one for the README.

## 8. Prove it survives a reboot

```bash
sudo reboot
# log back in, wait 30 seconds
infra/status.sh && infra/smoke.sh
```

Every channel should say `ChannelReady, online`.

## During judging

- **Before the demo:** run `infra/status.sh`. All channels must say `online`.
- **Refill the demo wallet:** sender can fund about 55 packets of 88 CKB, then it runs dry.
  Send some back with `infra/smoke.sh hub sender 1000`.
- **Refill the cash-out side:** `infra/smoke.sh receiver hub 1000`.

## Other people's nodes

"Paste any Fiber invoice" only works if the hub has a route to that node with money on the hub's side.
The dependable way: the person opens a channel **to the hub**. The hub then adds 600 CKB of its own
(`HUB_ACCEPT_CKB`), so it can pay them up to about 500 CKB straight away. They need:

- address `/ip4/<HUB_PUBLIC_IP>/tcp/8228/p2p/<hub peer id>` (get the id with
  `bash -c '. infra/lib.sh; peer_id_of hub'`)
- the hub's pubkey, from `infra/status.sh`
- a funding amount of at least 100 CKB, and fnn v0.10.x or newer

Each such channel costs the hub about 600 CKB on chain, which is why it gets the 100,000 claim.

Optional, **not tested**: link the hub to the public testnet relay so nodes elsewhere can reach it.
Do this only after step 7 passes.

```bash
R=02b6d4e3ab86a2ca2fad6fae0ecb2e1e559e0b911939872a90abdda6d20302be71
bash -c ". infra/lib.sh
rpc hub connect_peer '{\"pubkey\":\"$R\",\"save\":true}'; sleep 5
rpc hub open_channel '{\"pubkey\":\"$R\",\"funding_amount\":\"'\$(ckb_to_hex 999)'\",\"public\":true}'"
infra/status.sh
```

## When something fails

| You see | Cause | Fix |
|---|---|---|
| `holds N CKB on chain but needs at least M` | Faucet claim missing or not confirmed | Fund the printed address, re-run |
| Node restarts in a loop, log says `failed to init contracts context` | It cannot reach the CKB RPC. fnn needs it at startup | Check `curl https://testnet.ckbapp.dev/`, or set another `CKB_RPC_URL` and run `sudo infra/init-node.sh <name> --rewrite-config`, then restart the node |
| `PEER OFFLINE`, or payments fail with `max outbound liquidity 0` | The other node is down | `sudo systemctl restart packet-<name>`, then `infra/channels.sh` |
| `max outbound liquidity N is insufficient` | That side of the channel is drained | Refill, see above |
| `no path found` | The payer has not learned the route yet, or the payee is offline | Wait a minute, check `infra/status.sh` |
| `unsupported 0x prefix` | Someone pasted a key with `0x` | Use 64 hex characters, no prefix |
| `invalid secret key` or decrypt error | `secrets.env` was lost or replaced | Restore it from the step 3 backup |
| Channel stuck in `NegotiatingFunding` or `SigningCommitment` | The opening was abandoned half-way | The nodes drop it after 10 minutes. Then re-run `infra/channels.sh` |
| `checksum mismatch` | Bad download, or the release file changed | Do not bypass it. Compare with the release page |

Logs: `journalctl -u packet-hub -n 100 --no-pager`

## Rules

- Do not restart a node while a payment is in progress. A 14 to 30 second gap can force-close the channel:
  https://github.com/nervosnetwork/fiber/issues/1791
- Never run two copies of a node from the same data folder, and never restore an old copy of
  `fiber/store` over a live node. Either can lose the channel.
- Do not upgrade to v0.11 with these channels open. A known issue force-closes the channel when only one
  side upgrades: https://github.com/nervosnetwork/fiber/issues/1796

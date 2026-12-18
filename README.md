# Packet

Packet lets you drop lucky money (hongbao, shagun, duit raya, lì xì) into any group chat: you pay one Fiber invoice, share a link, and each person who taps it gets a share they can cash out over Fiber, with no wallet needed to open it.

- Live on CKB testnet: https://packetfi.indiasouthcentral.cloudapp.azure.com
- Demo video: https://youtu.be/NTWKsi-8YNI

## Try it in 60 seconds

1. Open the live link and tap **Make a Packet**. Pick an envelope, a total (for example 8.8 CKB) and how many people (for example 4).
2. On the next page, tap **Pay with demo wallet**. Our sender node pays the Fiber invoice and the packet goes live in about a second. Tap **Show on a big screen** and keep that tab in view.
3. Copy the share link and open it in a second browser or a private window. Tap the envelope to open it. Your name and amount appear on the big screen within a second. Do it again in another private window to see a second share.
4. Under the opened envelope, type a short note in **Say thanks** and send it. It appears under your name in the opened list, on the big screen and on the sender's page.
5. Tap **Pass it on: send a Packet from your pocket**. Pick **Fund from my pocket** and fill a smaller packet. It goes live at once, funded from your pocket with no new Fiber payment.
6. Under the opened envelope, tap **Copy your private pocket link** and open the link in a different browser. That browser now has the same pocket.
7. In either window, go to **My pocket** and cash out to the demo Fiber wallet. The cash-out is a real Fiber payment from our hub node, and it shows as settled within a second.
8. Visit `/how` for the live numbers, and once every envelope is opened, visit `/p/<id>/verify` and press **Verify** to recompute the split in your own browser.

## Features

- **One invoice in, a share for everyone.** The sender pays one Fiber invoice. The packet is split into lucky or equal shares.
- **Any occasion.** Besides the four festival envelopes there is an Any occasion envelope, and every packet can carry an optional label of up to 24 characters (Birthday, Trip money back, Stream drop, Thank you). It shows on a ribbon on the envelope, on the fund page and big screen, and in the link preview.
- **Open with no wallet.** Tap the envelope and type a first name. The share lands in a pocket tied to that browser.
- **Cash out over Fiber** to our demo Fiber wallet, or to your own node once it has a funded route to our hub (see "What is real and what is not").
- **Pass it on.** Someone who opened a share can send a Packet of their own straight from their pocket, on `/pocket` or right under the opened envelope. "Pass it on" closes the loop from opener to sender. Funding from a pocket is a ledger move, not a Fiber payment: in one transaction the pocket is debited and the packet goes live. It is refused if the balance is too low or a cash-out is pending, and its unopened shares come back on expiry like any packet. Everywhere it shows, it is labelled "Funded from a Packet pocket (no new Fiber payment needed)". `/how` does not count these as Fiber payments; it shows "packets passed on" and "openers who later sent a packet" as their own numbers.
- **Thank-you notes.** After opening, an opener can leave one note of up to 60 characters for the sender, editable for 10 minutes. It shows under their row in the opened list, next to their name on the big screen, and on the sender's page.
- **My packets.** `/pocket` lists the packets this pocket created, with status, how many were opened, and any refund. The header links to it.
- **Pocket link.** People often open a packet inside the Telegram or WhatsApp browser, then come back later in their usual browser, which has no pocket. Right after opening an envelope, and on **My pocket**, you can copy a private link, `/pocket/restore#<secret>`, that opens the same pocket in any browser. The secret sits after the `#`, which browsers never send to a server, so it is not in our logs or in any query string. Anyone with the link can spend the pocket, and the page says so. If the other browser already has a different pocket, it asks which one to keep. Pockets are never merged.
- **Telegram Mini App** (optional, on only when `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` and `TELEGRAM_APP_SHORT_NAME` are set). The fund page adds **Share as Telegram Mini App**, a link of the form `https://t.me/<bot>/<app>?startapp=<packetId>`. It opens `/tg` inside Telegram, which checks Telegram's signed `initData` on the server (HMAC with the bot token, constant-time compare, at most 24 hours old) and goes to the packet. There is no name prompt: the Telegram first name is used. Inside Telegram, each Telegram account can open a packet once, and the pocket follows the account. Outside Telegram nothing changes.
- **Big screen mode.** `/p/<id>/screen` is a full-screen page for a stream, a meetup or an event. It shows the envelope, the sender's message, a large QR code of the share link, "X of N opened" updated every second, and each opener's first name and amount as they open. When the last envelope is opened, the luckiest is crowned. It is read-only, it turns animation off for people who ask for reduced motion, and the fund page links to it as **Show on a big screen**.
- **Refunds.** Unopened shares go back to the creator's pocket when the packet expires.
- **A split you can check**, at `/p/<id>/verify` (see Fairness).
- **Link previews** with the sender's name and the total, and **live Fiber numbers** at `/how`.

## Screenshots

<table>
  <tr>
    <td><img src="docs/screenshots/01-landing.png" width="200" alt="Landing page"></td>
    <td><img src="docs/screenshots/04-fund-live.png" width="200" alt="Packet funded and live, ready to share"></td>
    <td><img src="docs/screenshots/06-packet-opened.png" width="200" alt="An envelope just opened"></td>
  </tr>
  <tr>
    <td><img src="docs/screenshots/07-pocket-cashed-out.png" width="200" alt="Pocket after a cash-out"></td>
    <td><img src="docs/screenshots/12-verify-revealed.png" width="200" alt="In-browser fairness check"></td>
    <td><img src="docs/screenshots/11-how.png" width="200" alt="How Packet uses Fiber, with live numbers"></td>
  </tr>
  <tr>
    <td colspan="2"><img src="docs/screenshots/15-big-screen.png" width="420" alt="Big screen mode while openers come in"></td>
    <td><img src="docs/screenshots/16-pocket-link.png" width="200" alt="The private pocket link prompt after opening an envelope"></td>
  </tr>
</table>

## How it uses Fiber

```mermaid
flowchart LR
  S["Sender wallet<br/>(a node with a route to our hub)"] -- "pays one Fiber invoice" --> H["Packet hub node"]
  H -- "split into shares" --> P[("Pockets<br/>custodial ledger")]
  P -- "cash out: Fiber payment from the hub" --> I["A Fiber invoice<br/>(on a node with a route to our hub)"]
```

We run three fnn nodes: a **hub** that receives funding and pays cash-outs, a **sender** that acts as the demo wallet, and a **receiver** that acts as the demo cash-out wallet. These are the fnn RPCs the app calls, and why:

| RPC | Node | Why |
| --- | --- | --- |
| `new_invoice` | hub, receiver | The hub makes one invoice per packet for its exact total. The receiver makes the invoice for the demo cash-out. |
| `get_invoice` | hub | Polled every second until the funding invoice is `Paid`. Only `Paid` makes a packet live. |
| `send_payment` | sender, hub | The sender pays the funding invoice (demo wallet). The hub pays cash-outs. Before every cash-out we call it with `dry_run: true` to check a route exists without creating a payment. Every call sets `max_fee_amount` to 1% of the amount, at least 0.01 and at most 1 CKB. |
| `get_payment` | sender, hub | Polled until `Success` or `Failed`. A payment the hub has never heard of returns an RPC error, which the lost-payment rule relies on. The node's own `created_at` and `last_updated_at` give the settle times we show. |
| `parse_invoice` | hub | Reads a cash-out invoice before anything else happens: it must be `Fibt` (testnet), have an amount, and not have been used before. |
| `cancel_invoice` | hub | Cancels a funding invoice that is two minutes past its expiry, so a stale packet stops being polled. |
| `list_channels` | all | Channel state and balances for the `/status` page. |
| `list_peers` | all | A `ChannelReady` channel counts as payable only if its peer is also connected. |
| `node_info` | all | Version and pubkey for `/status`. In the lost-payment rule it also proves the hub is up when `get_payment` says "not found". |

## Measured on testnet

fnn v0.10.1, our three nodes on one VM:

| Path | Time |
| --- | --- |
| Sender to hub (first smoke test, 17 Dec) | 255 ms |
| Hub to receiver (first smoke test, 17 Dec) | 282 ms |
| Sender to receiver via hub (first smoke test, 17 Dec) | 261 ms (318 ms after a reboot) |
| Opening a channel (first smoke test, 17 Dec) | 87 s and 89 s |
| Live median from `/how` at submission | 88 ms (54 ms funding and 88 ms cash-out seen in the demo video) |

Live numbers from `/how` at submission: 12 packets funded, 42 shares opened, 22 Fiber payments, 460.61 CKB moved, median 88 ms (includes our own test runs).

## Why Fiber and not L1

Red packets already exist on CKB L1 (pckt, JoyGift, Felix), but each L1 claim needs a 61 CKB cell and usually a wallet. Packet moves them to Fiber.

On L1, every person who receives needs a wallet first. In a real group chat most people have none, so most of the group cannot open the packet at all. Then every claim is its own on-chain transaction: a stream with 500 viewers would mean 500 transactions. Each of those claims also needs its own cell for the receiver, and a cell must hold at least 61 CKB, which makes small gifts to new people impractical on L1.

With Fiber the sender pays one invoice, inside an open channel. In our first smoke test on 17 Dec it settled in 255 to 318 ms; the live median from `/how` at submission is 88 ms (54 ms funding and 88 ms cash-out seen in the demo video). The fee is close to zero. Nobody needs a wallet until they choose to cash out.

## What is real and what is not

The first real users asked whether the money was real, so we added testnet labels: the landing page, the fund page, the opened envelope and link previews now say it is testnet CKB with no cash value.

Another early user wanted to send money for any reason, not just festivals, so we added an Any occasion envelope with a custom label.

- **Real:** funding a packet and cashing out are Fiber payments on CKB testnet, between real fnn nodes.
- **Custodial:** opening a packet credits a pocket in our own ledger. It is not a Fiber payment per share. This is the same pattern as a Cashu mint, and as Fiber Link. It is what lets someone with no wallet open a share in one tap.
- **The demo wallets** are our own sender and receiver nodes.
- **Who else can pay and be paid:** funding and cash-outs work with any Fiber node that has a funded route to our hub. Today that means our demo wallets, or a node that opens a channel to our hub. The hub's pubkey and its address, `/ip4/172.128.35.24/tcp/8228/p2p/QmWB9cxPw4mkoHNC4Bu2xP9x5nRJhGdpY1KswFP22xZAV4`, are on `/status`. The hub is not yet connected to the public testnet graph.
- **Mock mode** (`FIBER_MODE=mock`) exists only for local development. It is three in-memory nodes, with no network. The live site runs `FIBER_MODE=live`.

## Fairness

- **Commit.** When a packet is made, the server picks a random secret and publishes its sha256 (the seed commit).
- **Anchor.** When the funding invoice is paid, the server reads the current CKB testnet tip block. The split seed is sha256(secret, block hash). The block number and hash are stored and shown with a link to the explorer.
- **Reveal.** Once every envelope is opened or the packet expires, the secret becomes public.
- **Verify.** `/p/<id>/verify` runs the same split code in your browser. It checks that sha256(secret) matches the commit, and that the split gives exactly the shares that were handed out, in order.
- **Current limit:** the server itself reads the tip, so a dishonest operator could retry funding until a block favours someone. The planned fix is to commit to a future block height when the packet is made, and use that block's hash, so the server has no choice.

## Money safety

- **Debit before send:** a cash-out debits the pocket and records the payment in one database transaction, before `send_payment` is called.
- **Re-credit exactly once:** a failed cash-out is reversed by a conditional update, backed by a unique index on the reversal row.
- **Timeouts never re-credit:** a timeout or network error leaves the cash-out pending. Only `Failed` from the node, or the rule below, gives money back.
- **Lost-payment rule:** the hub may answer "not found" for 3 minutes in a row, with `node_info` succeeding each time. The cash-out is then failed and re-credited once. Any outage restarts the 3 minutes.
- **Refunds:** when a packet expires, its unopened shares go back to the creator's pocket in one transaction, exactly once.
- **Fee cap:** `max_fee_amount` is 1% of the amount, at least 0.01 CKB and at most 1 CKB.
- **Rate limits per IP:**
  - creating a packet: 10 per 10 minutes;
  - demo funding: 5 per 10 minutes;
  - opening: 30 per minute;
  - cash-out: 10 per 10 minutes;
  - restoring a pocket from its link: 10 per 10 minutes;
  - thank-you notes: 20 per 10 minutes.
- **No floats:** amounts are BigInt shannons, stored as text in SQLite.
- **One pending cash-out per pocket**, and **one cash-out per invoice**.

## Architecture

One Next.js app talks JSON-RPC to the three fnn nodes on the same VM. It keeps its state in SQLite (`node:sqlite`, WAL). A worker inside the app runs every second: it follows funding invoices and payments, expires packets and pays refunds. Caddy terminates HTTPS in front.

**Stack:**

- Next.js 16 (App Router) and React 19
- TypeScript
- Tailwind CSS 4
- SQLite via `node:sqlite`
- Vitest
- pnpm
- Node 24 on the server; 22.13 or newer works locally
- `@noble/hashes` for the browser-side fairness check

**Repo layout:**

| Path | What |
| --- | --- |
| `app/` | Pages, plus API routes under `app/api`. Pages: `/`, `/new`, `/p/[id]`, `/p/[id]/fund`, `/p/[id]/screen`, `/p/[id]/verify`, `/pocket`, `/pocket/restore`, `/how`, `/status`. Also link-preview images. |
| `lib/fiber/` | `FiberClient` interface, live JSON-RPC client, mock nodes, wire decoders. |
| `lib/packets.ts`, `lib/pocket.ts`, `lib/payments.ts` | Create, fund, open, refund; pockets and cash-outs. |
| `lib/pocket-link.ts` | The private pocket link and restoring it in another browser. |
| `lib/split.ts`, `lib/fair.ts` | The split and the fairness check. They are browser-safe, so the verify page uses the same code. |
| `lib/worker.ts` | The one-second loop. |
| `migrations/` | Numbered SQL migrations. |
| `scripts/` | `e2e.ts` (mock or live), `live-probe.ts` (checks the real nodes), `screenshots.ts`, `screenshots-t9.ts` and `screenshots-t93.ts`. |
| `deploy/` | Caddyfile, systemd unit, env template, deploy and backup scripts. |
| `docs/screenshots/` | Screenshots. |

### Run locally (mock mode)

Requires Node 22.13 or newer, and pnpm (`corepack enable`).

```bash
pnpm install
pnpm dev                     # http://localhost:3000, FIBER_MODE=mock by default
```

To check the whole flow against a production build:

```bash
pnpm build && pnpm start     # terminal 1
pnpm e2e:mock                # terminal 2: 26 checks, prints PASS or FAIL
```

Settings are in `.env.example`:

- `FIBER_MODE`
- the three `FNN_*_RPC` URLs
- `DATA_DIR`
- `PUBLIC_BASE_URL`
- `DEMO_MAX_CKB`
- `PACKET_TTL_MINUTES`
- `TRUST_PROXY`
- `CKB_RPC_URL`
- `HUB_P2P_ADDRESS` (optional)
- `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_APP_SHORT_NAME` (optional, all three turn on the Mini App)

### Deploy

[deploy/DEPLOY.md](deploy/DEPLOY.md) has the exact first-time steps on Ubuntu 24.04:

1. Node 24 and Caddy.
2. The `packetapp` user and `/opt/packetapp`.
3. The `packet-web` service.
4. HTTPS.
5. Backups.
6. The live probe and the live end-to-end run.

The Fiber node setup is in [infra/](infra/).

### Tests

```bash
pnpm test                    # 277 tests in 26 files
pnpm typecheck
```

What the tests cover:

- the split, including its properties;
- 100 concurrent opens;
- cash-outs, including timeouts, refusals and replays;
- refunds and the lost-payment rule;
- stale funding;
- fee caps and rate limits;
- migrations;
- the fairness check, including tampering;
- the pocket link: restoring, bad tokens, never merging, and the token staying out of logs and query strings;
- the big screen page: read-only, linked from the fund page, reduced motion;
- the settle time sentence on `/how`;
- the Telegram Mini App: valid initData accepted, tampered or stale initData refused, one claim per Telegram account, the pocket reused across sessions, and nothing changed with the env unset;
- the live probe, against a fake fnn.

## Known limits

- **Today:** the hub is not yet linked to the public testnet graph, so only our demo wallets and nodes with a funded channel to our hub can pay in or be paid. Pockets are custodial. Rate limits are kept in memory for one process. The app runs as a single instance.

## What's next

- **Non-custodial claims** through the Fiber hosted LSP (v0.11), so each share can be a real Fiber payment to the opener.
- **Joining the public graph**, so Fiber nodes anywhere on testnet can fund a packet or be paid, not only nodes with a channel to our hub.
- **Making packets inside Telegram**, not only opening them (opening already works as a Mini App).
- **RUSD packets**, so a gift keeps its value.
- **Block-height commitment** for the fairness anchor (see Fairness).
- **Mainnet.**

## Team

- Soham Juneja: product, app.
- Tejasv Singh: Fiber nodes, infrastructure, video.

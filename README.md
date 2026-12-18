# Packet

Red envelopes paid over [Nervos Fiber](https://github.com/nervosnetwork/fiber) on CKB testnet.

A sender funds a packet with one Fiber payment and shares a link; each person who opens it gets a share in about a second, no wallet needed, and later cashes out to any Fiber invoice. See [PROGRESS.md](PROGRESS.md) for what is built and the decisions behind it.

Screens: `/` landing, `/new` make a packet, `/p/:id/fund` (sender: invoice QR, demo pay, share link), `/p/:id` (tear the envelope open), `/pocket` (balance, history, cash-out), `/status` (nodes).

Stack: Next.js (App Router, TypeScript strict), Tailwind, Node's built-in `node:sqlite`, Vitest, pnpm. Requires Node 22.13 or newer.

## Running locally

```bash
pnpm install
cp .env.example .env.local   # optional: the defaults below apply without it
pnpm dev                     # http://localhost:3000
pnpm test                    # unit tests
```

### End-to-end check

```bash
pnpm build && pnpm start     # terminal 1, FIBER_MODE=mock (the default)
pnpm e2e:mock                # terminal 2: prints a table and PASS/FAIL; BASE_URL overrides the target
node scripts/screenshots.ts  # optional: 390 px screenshots into docs/screenshots (uses your installed Chrome)
```

Against a live server, `pnpm e2e:live` runs the same steps with small real amounts (8.8 CKB, 4 shares, 6 openers,
a 1 CKB cash-out). `pnpm probe:live` checks the real nodes against every assumption the code makes about them
(spends at most 0.51 CKB). Both are meant to run on the server; see [deploy/DEPLOY.md](deploy/DEPLOY.md).

### Mock mode (default)

`FIBER_MODE=mock` (or unset) runs three in-memory Fiber nodes, `hub`, `sender` and `receiver`, with no network. They behave like fnn v0.10.1: invoices start `Open`, payments go `Created` → `Inflight` → `Success` in 200 to 400 ms, and paying the same invoice twice is refused. The status page shows a yellow **MOCK** badge.

### Live mode (real fnn nodes on the VPS)

The three nodes listen for RPC on `127.0.0.1` on the VPS only. Forward their ports over SSH, then switch modes:

```bash
ssh -N -L 8227:127.0.0.1:8227 -L 8237:127.0.0.1:8237 -L 8247:127.0.0.1:8247 user@HOST
```

In another terminal:

```bash
FIBER_MODE=live pnpm dev
```

(On Windows PowerShell: `$env:FIBER_MODE="live"; pnpm dev`, or put `FIBER_MODE=live` in `.env.local`.)

The status page then shows a green **LIVE** badge. A node whose tunnel is down shows as *Unreachable* with the error.

### Environment

| Variable           | Default                 | Meaning                              |
| ------------------ | ----------------------- | ------------------------------------ |
| `FIBER_MODE`       | `mock`                  | `mock` or `live`                     |
| `FNN_HUB_RPC`      | `http://127.0.0.1:8227` | hub node RPC (live mode)             |
| `FNN_SENDER_RPC`   | `http://127.0.0.1:8237` | sender node RPC (live mode)          |
| `FNN_RECEIVER_RPC` | `http://127.0.0.1:8247` | receiver node RPC (live mode)        |
| `DATA_DIR`         | `./data`                | folder for `packet.db` (SQLite, WAL) |
| `DEMO_MAX_CKB`     | `200`                   | largest packet the demo wallet funds |
| `PUBLIC_BASE_URL`  | (unset)                 | public origin for share links; dev falls back to the browser origin |
| `PACKET_TTL_MINUTES` | `1440`                | how long a funded packet stays open; unopened shares then return to the creator's pocket |
| `TRUST_PROXY`      | (unset)                 | `1` behind Caddy: rate limits use the last `X-Forwarded-For` entry |
| `CKB_RPC_URL`      | `https://testnet.ckbapp.dev` | CKB node whose tip block anchors each split when a packet is funded; `off` disables it |

Only `.env.example` is committed; `.env.local` and `data/` are git-ignored.

## Layout

- `lib/fiber/client.ts`: the `FiberClient` interface, parsed types (bigint amounts) and `FiberRpcError`.
- `lib/fiber/live.ts`, `lib/fiber/wire.ts`: JSON-RPC client for real nodes and the decoders for their replies.
- `lib/fiber/mock*.ts`: in-memory nodes sharing one registry, and the seeded mock network.
- `lib/fiber/nodes.ts`: picks mock or live clients for `hub`, `sender`, `receiver`.
- `lib/fiber/hex.ts`: CKB ⇄ shannons and hex conversions, BigInt only.
- `lib/db.ts`, `migrations/`: SQLite with numbered SQL migrations tracked in `PRAGMA user_version`.
- `app/status`, `app/api/status`: node status page and its JSON.
- `lib/split.ts`: the pure share-splitting function (lucky "double mean" or equal, seeded PRNG).
- `lib/packets.ts`, `lib/pocket.ts`, `lib/payments.ts`: create/fund/claim, pockets and cash-outs, payment rows.
- `lib/worker.ts` (started from `instrumentation.ts`): every second, follows invoices and payments on the nodes.
- `app/api/*`: packets, claim, pay-demo, pocket, cash-out, activity. Errors are stable codes: `{ "error": "<code>" }`.
- `app/_ui`, `app/p`, `app/new`, `app/pocket`: the screens; envelopes are hand-drawn SVG in `app/_ui/Envelope.tsx`.
- `lib/split.ts`, `lib/fair.ts`: isomorphic (no Node APIs), so `/p/:id/verify` recomputes the split in the browser with the same code. `lib/ckb-chain.ts` reads the CKB tip header.
- `app/how`: "How Packet uses Fiber" with live numbers (`lib/stats.ts`). `app/opengraph-image.tsx` and `app/p/[id]/opengraph-image.tsx`: link previews.
- `lib/rate-limit.ts`: in-memory per-IP limits (create, pay-demo, claim, cash-out), 429 `{"error":"rate_limited"}`.
- `scripts/e2e.ts` (mock or live), `scripts/live-probe.ts`, `scripts/screenshots.ts`: checks run against a started server or the real nodes.
- `deploy/`: Caddyfile, systemd unit, env template, deploy and backup scripts, and `DEPLOY.md` for a first install.

Everything under `lib/fiber` and `lib/db.ts` imports `server-only`, so the build fails if a client component ever imports it: RPC URLs and client code cannot reach the browser.

## Fiber RPC notes (fnn v0.10.1)

- JSON-RPC 2.0 over HTTP POST; `params` is `[{ ... }]`, or `[]` for `node_info` and `list_peers`.
- Every number is a `0x` hex string. Amounts are shannons (1 CKB = 100,000,000).
- Pubkeys have no `0x`; payment hashes do. Testnet invoice currency is `Fibt`.
- Only invoice status `Paid` means funded. `send_payment` returns `Created`; poll `get_payment` until `Success` or `Failed`.
- A `ChannelReady` channel is payable only if its peer also appears in `list_peers`.

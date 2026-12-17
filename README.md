# Packet

Red envelopes paid over [Nervos Fiber](https://github.com/nervosnetwork/fiber) on CKB testnet.

This is the app scaffold: a typed Fiber RPC client (live and mock), SQLite storage, and a `/status` page. Packet features are not built yet.

Stack: Next.js (App Router, TypeScript strict), Tailwind, Node's built-in `node:sqlite`, Vitest, pnpm. Requires Node 22.13 or newer.

## Running locally

```bash
pnpm install
cp .env.example .env.local   # optional: the defaults below apply without it
pnpm dev                     # http://localhost:3000 → /status
pnpm test                    # unit tests
```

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

Only `.env.example` is committed; `.env.local` and `data/` are git-ignored.

## Layout

- `lib/fiber/client.ts`: the `FiberClient` interface, parsed types (bigint amounts) and `FiberRpcError`.
- `lib/fiber/live.ts`, `lib/fiber/wire.ts`: JSON-RPC client for real nodes and the decoders for their replies.
- `lib/fiber/mock*.ts`: in-memory nodes sharing one registry, and the seeded mock network.
- `lib/fiber/nodes.ts`: picks mock or live clients for `hub`, `sender`, `receiver`.
- `lib/fiber/hex.ts`: CKB ⇄ shannons and hex conversions, BigInt only.
- `lib/db.ts`, `migrations/`: SQLite with numbered SQL migrations tracked in `PRAGMA user_version`.
- `app/status`, `app/api/status`: node status page and its JSON.

Everything under `lib/fiber` and `lib/db.ts` imports `server-only`, so the build fails if a client component ever imports it: RPC URLs and client code cannot reach the browser.

## Fiber RPC notes (fnn v0.10.1)

- JSON-RPC 2.0 over HTTP POST; `params` is `[{ ... }]`, or `[]` for `node_info` and `list_peers`.
- Every number is a `0x` hex string. Amounts are shannons (1 CKB = 100,000,000).
- Pubkeys have no `0x`; payment hashes do. Testnet invoice currency is `Fibt`.
- Only invoice status `Paid` means funded. `send_payment` returns `Created`; poll `get_payment` until `Success` or `Failed`.
- A `ChannelReady` channel is payable only if its peer also appears in `list_peers`.

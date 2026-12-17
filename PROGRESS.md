# Packet: overnight progress (T3 to T5)

All three phases are done and pass their checks in `FIBER_MODE=mock`. Live mode has not been run; the code paths are the same, but see "Assumptions about the real node" below.

| Check | Result |
| --- | --- |
| Unit tests (`pnpm test`) | **149 passed** in 11 files (75 from the scaffold, 74 new) |
| Typecheck (`pnpm typecheck`) | clean |
| Build (`pnpm build`) | clean |
| End-to-end (`pnpm e2e:mock` against `pnpm start`) | **PASS, 21/21 checks** |
| Screenshots (390 px) | 8 images in `docs/screenshots/` |

Commits: `T2 scaffold`, `Phase A: …`, `Phase B: …`, `Phase C: …`, `T3-T5 overnight`. Nothing was pushed.

## Phase A: create and fund a packet

- **Migration 002** (`migrations/002_packets.sql`): `packets`, `packet_shares`, `pockets`, `claims`, `ledger`, `payments`. Money is shannons as TEXT. Timestamps are INTEGER ms. Database constraints back up the code: one demo payment per packet, one cash-out per invoice hash, one pending cash-out per pocket, at most one reversal per cash-out, `UNIQUE(packet_id, pocket_id)`, `UNIQUE(packet_id, share_idx)`.
- **`lib/split.ts`**: the pure `split(total, count, mode, seed)`. It works in 0.01 CKB units. `equal` gives everyone the same and puts the remainder on the last share. `lucky` uses double mean and then a Fisher-Yates shuffle with the same PRNG. The PRNG is `sha256(seed || u64be(counter))`, with rejection sampling so there is no modulo bias. The seed is a parameter, ready for the block-hash mix-in later.
- **Validation** (`lib/validate.ts`): count 1 to 100, total 1 to 10,000 CKB in whole 0.01 units, total ≥ count × 0.01, name 1 to 40 characters, message up to 120, four themes. Lengths are counted in code points.
- **`POST /api/packets`**: validates, creates the hub invoice (total, `Packet <id>`, 900 s), stores the packet and sets the httpOnly owner cookie.
- **Worker** (`lib/worker.ts`, started from `instrumentation.ts` in the Node runtime only, guarded on `globalThis`, skipped at build time). Every second it:
  - takes awaiting packets to `live` when their invoice is `Paid`, or to `expired` when it is `Expired`/`Cancelled`;
  - expires live packets after 24 h;
  - follows pending payments.
  `reconcilePacket(id)` is also called from `GET /api/packets/:id` and from claim. The funded transition happens in ONE transaction: status, times, shares and the payment row to `Success`. It is conditional, so it is idempotent.
- **`POST /api/packets/:id/pay-demo`**: owner only, only while awaiting, only if the total is ≤ `DEMO_MAX_CKB` (default 888), once per packet. The sender node pays with `sendPayment({ invoice })`.
- **`GET /api/packets/:id`**: the public view, plus the invoice and demo-payment state for the owner and the viewer's own claim. It never includes `seed_secret` (a test checks this).

## Phase B: open a packet

- **`POST /api/packets/:id/claim {name}`** creates the `packet_pocket` cookie if it is missing. Then ONE `BEGIN IMMEDIATE` transaction:
  - already claimed? Return `already_claimed` with the earlier amount;
  - the packet must be live and not past `expires_at`;
  - take the lowest unclaimed share, insert the claim, credit the pocket and write the ledger row;
  - if that was the last share, set the packet to `exhausted`.
  Codes: `not_found`, `not_live`, `expired`, `already_claimed` (with the amount), `all_opened`, `invalid_name`.
- **Test**: 100 concurrent claims from 100 pockets on a 10-share packet. Result: exactly 10 successes and 90 `all_opened`, the shares sum to the total, one ledger row per winning pocket, and the packet is exhausted. A second test has 20 parallel claims from one pocket: it is credited once.

## Phase C: pocket and cash-out

- **`GET /api/pocket`**: name, balance, ledger history (newest first, labelled), cash-outs and the pending one. It also reconciles that pocket's pending cash-out, so the page shows Success as soon as the node reports it.
- **`POST /api/pocket/cashout`** accepts `{invoice}` or `{toDemoReceiver: true, amountCkb}`. The demo receiver makes the invoice first. Checks, with nothing spent if any of them fails:
  - parse on the hub;
  - currency must be `Fibt`;
  - the amount must be present and non-zero;
  - the invoice must not have been cashed out before;
  - the amount must be ≤ the balance;
  - there must be no other pending cash-out;
  - a hub `sendPayment` dry run must find a route.
  Then ONE transaction debits the pocket, writes the ledger row and inserts the payment as `Created`. Only after that is `sendPayment` called.
- **Outcomes**:
  - `Success` records `settled_at` and `settle_ms`.
  - `Failed` sets the status and re-credits with a `cashout_reversal` in one transaction. The status move is conditional and a unique index allows one reversal per cash-out, so it happens exactly once.
  - A timeout, HTTP or network error from `sendPayment` is **not** a failure: the payment stays pending and the worker keeps polling `getPayment`.
- **`GET /api/activity`**: the last 20 payments (purpose, amount, short hash, status, settle ms, time) and the mode. No pocket ids, names or invoices.
- **Tests** (17 in `lib/cashout.test.ts`): double cash-out of one invoice (pending, settled, and two at once), one pending per pocket, wrong currency, missing or zero amount, too much, no route, hub unreachable, Failed re-credited once although the worker sees it 4+ times, timeout not re-credited (both when the node never got it and when it did and then succeeded), and RPC refusal. Every test checks that the ledger sum equals the balance.

## UI

All screens are mobile first. The envelopes are drawn from scratch as SVG (`app/_ui/Envelope.tsx`): a wobbly outline through an SVG turbulence filter, stitched trim, a flap and seal, and one motif per theme (Hongbao coin, Shagun marigold with a diya, Duit Raya ketupat with a crescent, Lì xì apricot blossoms). The pages use warm paper, "sticker" buttons, and theme colors as CSS variables.

- `/`: the one-liner, "Make a Packet", how it works. The old redirect is gone; `/status` is unchanged.
- `/new`: theme picker, total with per-theme presets (Shagun 11/51/101/501), count stepper, lucky or equal, name, message, and "About X CKB each" in BigInt.
- `/p/:id/fund`: invoice QR (`qrcode`), copy, "Pay with demo wallet", live status and countdown. When live: the big share link, Telegram (`t.me/share/url`), WhatsApp (`wa.me/?text=`), and "X of N opened".
- `/p/:id`: the closed envelope with sender and message. It asks for a first name once (kept in localStorage), and a tap tears the top strip off while the card rises with the amount. The animation is CSS and is turned off under `prefers-reduced-motion`. Below: the opened list, with a crown on the luckiest once all are opened. A returning visitor sees their earlier amount, and late visitors get a kind "all opened" note. The page polls every 1 s while visible.
- `/pocket`: balance, cash-out (demo wallet or pasted invoice), live cash-out status with settle time, and history.
- The "Live on Fiber testnet" activity strip is on the fund and pocket pages. The MOCK/LIVE badge sits in the bottom-left corner of every page, links to `/status`, and is read at request time.

Screenshots: `docs/screenshots/01-landing.png` … `08-packet-all-opened.png` (landing, new, fund awaiting, fund live, packet closed, packet opened, pocket after cash-out, all opened with crown).

## End-to-end output

`pnpm build && FIBER_MODE=mock DATA_DIR=./data-e2e pnpm start`, then `node scripts/e2e-mock.ts`:

```
Packet e2e (mock) against http://localhost:3000

| step                             | expected                                    | actual                                   | ok   |
|----------------------------------|---------------------------------------------|------------------------------------------|------|
| server in mock mode              | mock                                        | mock                                     | PASS |
| create 88 CKB x 8 lucky          | 201 + id                                    | 201 codaCiQekBAe                         | PASS |
| owner cookie set                 | packet_owner_<id>                           | packet_owner_codaCiQekBAe                | PASS |
| pay-demo by non-owner            | 403 not_owner                               | 403 not_owner                            | PASS |
| pay-demo by owner                | 200                                         | 200 Created                              | PASS |
| packet goes live                 | status live                                 | live after 469 ms                        | PASS |
| funding payment recorded         | Success + settle ms                         | Success 370 ms                           | PASS |
| public view hides invoice & seed | owner null, no seed_secret                  | owner=null                               | PASS |
| 12 concurrent opens              | 8 x 200                                     | 8 x 200                                  | PASS |
| the other 4                      | 4 x all_opened                              | 4 x all_opened                           | PASS |
| amounts sum to total             | 88 CKB                                      | 88 CKB                                   | PASS |
| every share >= 0.01 CKB          | min >= 0.01                                 | min 3.77                                 | PASS |
| pocket cookies                   | 12 jars got packet_pocket                   | 12                                       | PASS |
| packet exhausted                 | exhausted, 8 opened, 1 luckiest             | exhausted, 8 opened, 1 luckiest          | PASS |
| re-open by same pocket           | 409 already_claimed 19.57                   | 409 already_claimed 19.57                | PASS |
| pocket balance                   | 19.57 CKB                                   | 19.57 CKB                                | PASS |
| cash-out to demo receiver        | 200                                         | 200 Created                              | PASS |
| cash-out settles                 | Success                                     | Success (node 413 ms, seen after 477 ms) | PASS |
| pocket emptied                   | 0 CKB                                       | 0 CKB                                    | PASS |
| same invoice again               | 409 invoice_already_used                    | 409 invoice_already_used                 | PASS |
| activity feed                    | cashout + fund_packet Success, no names/ids | 2 settled of 2                           | PASS |

PASS (21/21 checks)
```

## Test counts

| File | Tests |
| --- | --- |
| lib/fiber/hex.test.ts (scaffold) | 47 |
| lib/fiber/mock.test.ts (scaffold) | 12 |
| lib/fiber/live.test.ts (scaffold) | 9 |
| lib/db.test.ts (scaffold, see decision 1) | 4 |
| lib/fiber/status.test.ts (scaffold) | 3 |
| lib/validate.test.ts | 21 |
| lib/packets.test.ts | 17 |
| lib/cashout.test.ts | 17 |
| lib/split.test.ts (includes the 1,000-seed property test) | 10 |
| lib/claims.test.ts | 7 |
| lib/worker.test.ts | 2 |
| **Total** | **149** |

## Decisions

These are the calls I made alone, with the simplest choice that keeps the money logic correct.

1. **`lib/db.test.ts` changed in two assertions.** It hard-coded `schemaVersion === 1`, which cannot stay true once migration 002 exists. Both assertions now compare against the highest bundled migration number (computed from `migrations/`), and the test also asserts that number is ≥ 2. No test was deleted or loosened; it still checks that every migration ran and none re-ran.
2. **Schema changes from the suggested shape:**
   - `claims` has an autoincrement `id`.
   - `payments.node` also allows `external`, for a funding invoice paid by a wallet outside Packet (recorded so activity shows it, with `settle_ms` NULL).
   - `ledger.ref` is the packet id for `claim` rows and the payment id for `cashout` and `cashout_reversal` rows.
   - Several partial unique indexes enforce the "once" rules in the database too.
3. **Seed:** `seed_secret` is 32 random bytes stored as hex. The split seed is those raw bytes, and `seed_commit = sha256(raw bytes)` in hex.
4. **Double-mean range:** each draw is uniform in [1, min(⌊2R/k⌋, R−(k−1))] units, inclusive. Equal mode is not shuffled, so the remainder stays on the last share, as specified; the last opener gets it.
5. **Ids and cookies:**
   - Packet ids are 12 base62 characters (about 71 bits).
   - The owner cookie is `packet_owner_<id>` (32 random bytes, base64url, 30 days); the database stores only its sha256.
   - The pocket cookie is `packet_pocket`, kept 1 year.
   - Cookies are httpOnly, SameSite=Lax, and `Secure` when the request came over https.
6. **CSRF:** every POST requires `content-type: application/json`. A cross-site form cannot send that without a CORS preflight.
7. **Funding expiry:** `funding_expires_at` = created_at + 15 min on our clock. It is only used for the countdown; the status always comes from the hub.
8. **Demo payment:** strictly one per packet, enforced by a database index. If it fails (for example no route; the mock sender has only 500 CKB of liquidity), the owner pays the invoice from another wallet. The row is inserted as `Created` before `sendPayment` is called. An RPC error marks it `Failed`; a timeout leaves it pending and the worker follows it.
9. **settle_ms** is the node's own `last_updated_at − created_at` for the payment when available, so it measures Fiber rather than our 1 s poll. Otherwise it is our clock since the row was created.
10. **Claim order of checks:** `already_claimed` is checked before the packet status, so someone who opened it still sees their amount after it is exhausted or expired. A claim also reconciles the packet first, so a just-paid packet can be opened before the worker's next tick. The pocket row is created on the first successful claim, and its name is updated to the latest name given.
11. **Claim names** follow the same rule as sender names (1 to 40 characters, required). A bad name returns `invalid_name`.
12. **Cash-out check order:** parse → currency → amount → already used → balance → pending → dry run. `invoice_already_used` covers any earlier cash-out row with the same payment hash, **including a Failed one**, so a person whose cash-out failed must make a fresh invoice.
13. **RPC refusal from `send_payment`** (the node answered with an error): the pocket is re-credited only if `get_payment` also says the node has no such payment. If `get_payment` cannot be reached, the cash-out stays pending.
14. **No automatic refund for a cash-out the node never heard of.** If `send_payment` timed out and `get_payment` keeps answering "not found", the cash-out stays pending forever. Of the safe choices this is the simplest; it is an open problem below.
15. **Demo receiver invoices** expire in 10 minutes, with the description "Packet cash-out".
16. **HTTP statuses:**
    - 400: validation errors;
    - 403: `not_owner`;
    - 404: `not_found`, `no_pocket`;
    - 409: `already_claimed`, `all_opened`, `not_live`, `already_paid`, `not_awaiting_funding`, `invoice_already_used`, `cashout_pending`;
    - 410: `expired`;
    - 422: `no_route`;
    - 503: `node_unavailable`.

    Bodies are always `{ "error": "<code>", … }`, and the UI branches on the code only.
17. **Worker:** ticks never overlap (a running tick makes the next one skip). Reconciles within a tick run in parallel with `allSettled`.
18. **The MOCK/LIVE badge** is a server component that calls `connection()`, so it reads `FIBER_MODE` at request time and a mock build run live says LIVE. This makes every page dynamic, which is fine here.
19. **Festive styles** are scoped under `.festive`, so `/status` keeps its scaffold look. It only gains the corner badge.
20. **System font stacks** only (no Google Fonts download), so the build works offline.
21. **Screenshots** use `playwright-core` with the installed Chrome (`channel: "chrome"`; set `PW_CHANNEL=msedge` for Edge), so no browser download was needed. `playwright-core` is a devDependency.
22. **Total input:** a decimal string, or a whole-number JSON number. Fractional JS numbers are rejected, so floats never become money.
23. **Unclaimed shares** after 24 h stay with the hub; no refund was built (see open problems).
24. **Theme presets:** Hongbao 8.88/88/168/888, Shagun 11/51/101/501, Duit Raya 10/50/100/200, Lì xì 20/50/100/200.
25. **`.gitignore`** also ignores `data-*/` (smoke and e2e databases) and `.claude/settings.local.json`.

## What is mocked, and what I assumed about the real node

- **Mock mode** is the scaffold's in-memory network:
  - Channel balances never move and fees are 0.
  - Payments settle in 200 to 400 ms.
  - State is lost when the server restarts.
- **Assumptions about the real node** (live mode was not exercised):
  - `get_invoice` reports `Paid` once funded, and `Expired` or `Cancelled` as terminal states.
  - `parse_invoice` on the hub works for invoices made by any node and reports `currency: "Fibt"` on testnet.
  - `send_payment` with `dry_run: true` creates no payment session, and fails with a JSON-RPC error when there is no route.
  - `get_payment` for a hash the node never saw returns a JSON-RPC error (kind `rpc`). This is used only to confirm a refusal (decision 13).
  - Payment `created_at` and `last_updated_at` are milliseconds since epoch. If the difference is negative or over a day, the code falls back to its own clock.
  - `send_payment` gets only `invoice`, never `amount`. `max_fee_amount` is not set, so the node default applies and **routing fees come out of the hub's liquidity, not the pocket**.
- **Liquidity in live mode:**
  - the hub needs outbound capacity to pay cash-outs;
  - the sender needs outbound capacity to the hub for the demo payment;
  - the receiver needs inbound capacity.

## Open problems

1. **Refunds of unclaimed money.** When a packet expires after 24 h, the unopened shares stay with the hub and there is no flow to return them to the sender.
2. **Stuck pending cash-out.** If `send_payment` times out and the node never got the request, `get_payment` keeps saying "not found". The pocket keeps one pending cash-out and cannot cash out again. Fixing this needs a rule ("not found for N minutes from a reachable node = failed, re-credit") or a manual tool.
3. **Mock restarts.** Restarting the server in mock mode wipes the mock nodes. Awaiting packets then stay `awaiting_funding` (the worker polls them every second forever), and pending payments stay pending. Live nodes persist, so this is mock-only, but the worker should stop polling packets long past `funding_expires_at`.
4. **Fees.** Cash-out routing fees are absorbed by Packet, with no `max_fee_amount` cap. Decide who pays and cap it.
5. **Abuse.** There is no rate limiting. Anyone with the link can open it from many cookie jars, which is inherent to a no-wallet link. Packet creation is unthrottled, and each packet creates a hub invoice.
6. **Concurrency coverage.** Claims were tested as 100 concurrent async calls in one process, and as 12 concurrent HTTP requests in the e2e. Across processes the same `BEGIN IMMEDIATE`, busy_timeout and UNIQUE constraints apply, but that is not tested.
7. **Verifiable fairness.** Only `seed_commit` is public and the secret is never revealed, so people cannot verify the split yet. The block-hash mix-in task should also decide when to reveal it.
8. **Owner on another device.** The sender's rights live in a cookie, so a sender who loses the cookie (or switches device) cannot see the fund page or pay with the demo wallet.
9. **Share links behind a proxy.** The share link uses `window.location.origin`, so behind a proxy or a custom domain it should come from configuration.
10. **Script warning.** Running `scripts/*.ts` with plain `node` prints a harmless `MODULE_TYPELESS_PACKAGE_JSON` warning. I did not add `"type": "module"` to package.json, to avoid changing how Next loads its config.

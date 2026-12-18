# Packet: progress (T3 to T11)

All three phases are done and pass their checks in `FIBER_MODE=mock`. Live mode has not been run; the code paths are the same, but see "Assumptions about the real node" below.

| Check | Result |
| --- | --- |
| Unit tests (`pnpm test`) | **149 passed** in 11 files (75 from the scaffold, 74 new) |
| Typecheck (`pnpm typecheck`) | clean |
| Build (`pnpm build`) | clean |
| End-to-end (`pnpm e2e:mock` against `pnpm start`) | **PASS, 21/21 checks** |
| Screenshots (390 px) | 8 images in `docs/screenshots/` |

Commits: `T2 scaffold`, `Phase A: …`, `Phase B: …`, `Phase C: …`, `T3-T5 overnight`. Nothing was pushed.

## T11: Telegram Mini App

| Check | Result |
| --- | --- |
| Unit tests | **277 passed** in 26 files (253 before, 24 new in `lib/t11-telegram.test.ts`) |
| Typecheck, build | clean |
| End-to-end (mock, Telegram env unset) | **PASS, 26/26** |
| Feature off (env unset, `next start`) | `/tg` 404, `POST /api/tg/session` 404, no "Share as Telegram Mini App", no `telegramAppUrl` in the packet JSON, no Telegram line on `/how`, a claim carrying `initData` but no name is refused with `invalid_name` exactly as before |
| Browser run (Chrome, mock, env set, `telegram-web-app.js` replaced by a stub holding server-signed initData) | 19/19: fund page button links `https://t.me/packet_test_bot/open?startapp=<id>`; `/tg` routes to `/p/<id>`; no name prompt, "Opening as Mei (your Telegram name)"; 3 CKB opened; `ready`, `expand`, header and background colour, `haptic:success` called; a second device for the same Telegram account gets the same pocket and sees "You already opened this: 3 CKB" and the balance; the same account claiming from a clean cookie jar gets 409 `already_claimed`; tampered initData 401 `invalid_telegram`; 25 h old initData 401 `stale_telegram`; another Telegram user can open; the web page still asks for a name |

The feature is on only when `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME` and `TELEGRAM_APP_SHORT_NAME` are all set. `telegramConfig()` returns null otherwise, and every new code path checks it first.

What was built:

1. **`/tg`.** A server page that is a 404 when the env is unset. The client part loads `https://telegram.org/js/telegram-web-app.js` (only on this page), calls `ready()` and `expand()`, sets Telegram's header and background colour to the page's paper colour, POSTs `initData` as JSON to `/api/tg/session`, keeps `initData` and the first name in `sessionStorage` for that Mini App tab, then `router.replace("/p/<start_param>")`. A `start_param` that is not a packet id goes to `/pocket`.
2. **`POST /api/tg/session`** (`lib/telegram.ts`):
   - `validateInitData` follows Telegram's spec for bot-token validation: data-check-string of every field except `hash`, sorted by key, `key=value` joined by `\n`; `secret_key = HMAC_SHA256("WebAppData", bot_token)`; the hex hash is compared with `timingSafeEqual`; `auth_date` older than 24 h is refused (and more than 5 minutes in the future).
   - On success it finds or creates the pocket for that Telegram user id (`pockets.telegram_user_id`, partial UNIQUE), sets the `packet_pocket` cookie and returns `{ firstName, packetId }`.
   - 404 when the env is unset. Rate limited (`TG_SESSION_LIMIT`, 30 per 10 minutes).
   - Nothing logs initData or the token. A test spies on `console` during valid, tampered and junk sessions and checks the four Telegram files contain no `console.` call.
3. **Opening inside Telegram.** The open page sees `initData` (from `Telegram.WebApp` or the tab's `sessionStorage`), shows "Opening as <first name> (your Telegram name)" with no prompt, and sends `{ initData }` to the claim route instead of `{ name }`. The claim route validates it, uses the signed Telegram first name (cleaned, cut to 40 code points) and the Telegram pocket, and passes `telegramUserId` to `claimPacket`. `claimPacket` refuses a second claim by the same Telegram user on that packet (`already_claimed` with the first amount), on top of the per-pocket rule; the partial unique index `claims_one_per_telegram_user` backs it in the database. `HapticFeedback.notificationOccurred` fires on the result. Outside Telegram the request and the flow are as before.
4. **Fund page.** "Share as Telegram Mini App" under the Telegram and WhatsApp buttons, sharing `https://t.me/<bot>/<app>?startapp=<packetId>`. The link comes from the packet JSON field `telegramAppUrl`, present only when the env is set.
5. **`/how` and README.** "Inside Telegram, each Telegram account can open a packet once, and the pocket follows the account." README also lists the three optional env vars, the Telegram tests, and the test count; `.env.example` and `deploy/app.env.example` have the three vars commented out.

Migration `007_telegram.sql`: `pockets.telegram_user_id INTEGER` with `UNIQUE ... WHERE telegram_user_id IS NOT NULL`, and `claims.telegram_user_id INTEGER` with `UNIQUE (packet_id, telegram_user_id) WHERE telegram_user_id IS NOT NULL`. Both are plain `ALTER TABLE ADD COLUMN`, no table rebuild.

### Decisions (T11)

1. **Two existing test lines changed only because a migration was added**: `lib/migrations.test.ts` expects `[3, 4, 5, 6, 7]` (was `[3, 4, 5, 6]`), and `lib/t93-occasion.test.ts` expects `[5, 6, 7]` and version 7 (was `[5, 6]` and 6). No assertion was weakened.
2. **The Telegram pocket token is derived, not stored.** It is `base64url(HMAC_SHA256(HMAC_SHA256("PacketTelegramPocket", bot_token), "tg-pocket:" + user_id))`: 43 characters like any pocket token, so the database still keeps only its sha256 and every pocket feature (cash-out, pocket link, pass it on) works unchanged. The same account gets the same pocket on any device. Changing the bot token changes the derived token: the old pocket keeps its money but is no longer reachable from Telegram (its pocket link still works), and the Telegram id link moves to the new pocket. Anyone with the bot token can compute these tokens; the bot token already lets its holder forge initData, so it is treated as the server secret it is.
3. **The claim route accepts `initData` itself**, not only `/api/tg/session`. Telegram Web runs Mini Apps in an iframe where a SameSite=Lax cookie may not be stored; validating initData on the claim keeps opening working there. The cookie is still set whenever the browser allows it.
4. **The per-Telegram-user rule applies to claims made inside Telegram.** A person who opened a packet on the web with a cookie pocket and then opens it in Telegram is a different pocket and has no Telegram id on the first claim, so they can open a second share. The task asked for the Telegram rule on top of the per-pocket rule, and web claims carry no identity to link.
5. **The `/how` Telegram line shows only when the env is set**, so that with the env unset nothing changes, as asked. The README states it always, under the optional Telegram feature.
6. **The Telegram script loads only on `/tg`.** Regular pages never fetch it; the open page reads `window.Telegram` after a client-side route from `/tg`, or the `sessionStorage` copy after a reload in the Mini App.
7. **Theme colours**: Telegram's header and background are set to the Packet paper colour (`#fbf3e4`) rather than following Telegram's theme, because the envelope art and text colours are designed for that background.
8. **auth_date in the future** by more than 5 minutes is refused as `invalid_telegram`, to allow clock skew but not a far-future date that would outlive the 24 h window.
9. **No new screenshots** in `docs/screenshots/`: the Mini App screens were checked in a browser run with a stubbed Telegram script; the images stayed in the scratchpad.

## T10: pass it on and thanks

| Check | Result |
| --- | --- |
| Unit tests | **253 passed** in 25 files (240 before, 13 new in `lib/t10-pass-it-on.test.ts`) |
| Typecheck, build | clean |
| End-to-end (mock) | **PASS, 26/26** |
| Browser run (Chrome, mock) | open, then thanks, then Pass it on from `/new?from=pocket`. The new packet is live at once with the pocket label; the pocket goes 10 to 4 CKB; My packets lists it; the sender sees the thanks as text; `/how` shows both new numbers |

What was built:

1. **Pass it on.**
   - "Pass it on: send a Packet from your pocket" appears on `/pocket` (when there is money and no pending cash-out) and under an opened envelope. It opens `/new?from=pocket`.
   - `/new` shows "Fund from my pocket (X CKB available)" as a funding choice whenever this browser's pocket has money; the link preselects it.
   - `POST /api/packets` with `fundFrom: "pocket"`:
     - runs `pocketFundPrecheck` first, so nothing is created on a refusal;
     - then creates the packet;
     - then calls `fundFromPocket`.
   - In ONE transaction, `fundFromPocket`:
     - debits the creator's pocket with ledger kind `pocket_fund` (unique per packet through a partial unique index);
     - moves the packet `awaiting_funding` to `live` with `funding_source = 'pocket'`;
     - fixes the shares exactly as Fiber funding does, including the CKB block anchor.
   - It is refused for:
     - a low balance (`insufficient_balance`);
     - a pending cash-out (`cashout_pending`);
     - a pocket that is not the creator's (`not_owner_pocket`);
     - a packet already funded (`not_awaiting_funding`).
   - Unopened shares refund to the creator's pocket on expiry, through the unchanged path.
   - The label "Funded from a Packet pocket (no new Fiber payment needed)" shows on:
     - the fund page;
     - the open page;
     - the big screen;
     - My packets;
     - the `/new` choice.
   - The pocket history calls the debit "Passed on as a new Packet (no Fiber payment)".
2. **`/how` stats.**
   - "packets funded" became "packets funded over Fiber" and counts only `funding_source = 'fiber'`.
   - Pocket funding writes no payment row, so it never counts as a Fiber payment or as CKB moved.
   - New: "packets passed on", and "openers who later sent a packet". The second counts distinct pockets that claimed a share and later created a funded packet.
3. **Thank-you notes.**
   - Under the opened envelope, "Say thanks to <sender>".
   - At most 60 code points, cleaned by `cleanText`.
   - One per claim: it lives on the claim row.
   - Editable for 10 minutes after it is first sent, then fixed (`thanks_locked`).
   - It shows under that opener's row in the opened list, which is also the sender's fund page, and next to their name on the big screen.
   - It is rendered as React text. A note like `<b>not bold</b>` showed literally in the browser run.
   - Rate limit: `THANKS_LIMIT`, 20 per 10 minutes per IP.
4. **My packets** on `/pocket`:
   - the packets this pocket created, with status, opened count, refund, and the pocket label when it applies;
   - each links to its fund page;
   - the header has a "My packets" link to `/pocket#my-packets`.
5. **README.**
   - Steps 4 and 5 of "Try it in 60 seconds" are new.
   - Features gains Pass it on (with the line that it closes the loop from opener to sender), Thank-you notes and My packets.
   - The rate limit list and the test count are updated.

Migration 006:
- `packets.funding_source`, default `'fiber'`;
- `claims.thanks` and `claims.thanks_at`;
- the ledger rebuilt, as in 003, to allow `pocket_fund`, with `ledger_one_pocket_fund`.

Decisions:

1. **Two existing test lines changed because a migration was added.**
   - `lib/migrations.test.ts` now expects `[3, 4, 5, 6]`.
   - `lib/t93-occasion.test.ts`:
     - expects `[5, 6]` and schema version 6;
     - sets the new `funding_source` column aside when comparing rows (asserting it is `'fiber'`), like it already did for `occasion`.

   These assertions list migrations and columns, so any new migration has to change them. No text-pinning test was edited.
2. **The invoice behind a pocket-funded packet.** A pocket-funded packet is still created with a hub invoice, because `createPacket` and the schema always have one. Right after pocket funding, that invoice is cancelled on the hub, best effort. The worker never polls a live packet's invoice. This keeps `createPacket` unchanged.
3. **New fields only when present.** A claim's `thanks`, and `you.thanks` / `you.thanksEditableUntil`, appear only once a note exists. Existing tests that compare whole views keep passing.
4. **The thanks edit window.** The 10 minutes start when the note is first sent, not when the envelope was opened. Someone who reads the packet later can still write one.
5. **One allowed use of raw HTML.** The big screen's only raw HTML is the QR code SVG, which the qrcode library builds from the share link. The test allows exactly that one `dangerouslySetInnerHTML` and nothing else.
6. **No new screenshots for T10** (not asked).

## T9.3: any occasion

User feedback: "the categories are too limited, I want to send for any purpose".

| Check | Result |
| --- | --- |
| Unit tests | **240 passed** in 24 files (229 before, 11 new in `lib/t93-occasion.test.ts`) |
| Typecheck, build | clean |
| End-to-end (mock) | **PASS, 26/26** |
| Served HTML and image | a packet with occasion "Trip money back" has `og:title` "Mei sent you a Packet for Trip money back" and a PNG preview showing the label under the name; a 25-character occasion gets `400 invalid_input`, field `occasion` |

What changed:

1. **Theme `any` ("Any occasion").**
   - Palette: teal paper, deep teal flap, warm gold trim.
   - A new drawn motif: a gift ribbon tied round the envelope, with a bow and two tails.
   - Presets 10, 25, 50, 100.
   - It is first in `THEMES`, so it comes first in the picker, where it spans the full width above the four festival envelopes. It is also in the landing hero and the line under the landing button.
   - The default theme on `/new` is still Hongbao.
2. **Occasion field.**
   - Optional, for every theme, on `/new`. The placeholder is "Birthday, Trip money back, Stream drop, Thank you", with a counter showing x/24.
   - `validateOccasion`:
     - runs `cleanText`, which strips control characters and collapses whitespace;
     - counts length in code points, at most 24;
     - treats blank as none;
     - rejects anything that is not text.
   - It is stored in `packets.occasion` (migration 005) and returned in the packet view.
   - It is always rendered as React text, SVG `<text>` or Satori text, never as HTML.
3. **Where it shows.**
   - A ribbon is drawn on the envelope SVG (`OccasionRibbon`) on:
     - the open page (the torn envelope body);
     - the fund page;
     - the big screen.
   - The fund page and the big screen also show it as a readable tag next to the sender.
   - Link preview title: "<sender> sent you a Packet for <occasion>".
   - The OG image shows it as a label under the sender name.
4. **Migration 005.**
   - SQLite cannot change the theme CHECK in place, and three tables reference `packets`, so the table is rebuilt under `PRAGMA defer_foreign_keys = ON`:
     - copy the rows to a temp table;
     - drop `packets`;
     - create the new table, with `any` allowed and the `occasion` column;
     - copy the rows back, which clears the deferred FK violations before COMMIT;
     - drop the temp table and recreate `packets_by_status`.
   - A test builds a populated v4 database and migrates it. The test checks that:
     - every packet row is identical and gains `occasion` NULL;
     - shares, claims and payments are intact;
     - `PRAGMA foreign_key_check` is empty;
     - foreign keys are still enforced;
     - `any` is accepted and other themes are still rejected.
5. **README.**
   - The requested line, after the testnet line.
   - An "Any occasion" bullet in Features.
   - The test count is now 240 in 24 files. It had been stale since T9.1.
6. **Screenshots.** `01-landing`, `02-new` (Any occasion with "Birthday") and `06-packet-opened` (the ribbon on the envelope) were retaken with `scripts/screenshots-t93.ts`. During the capture only, the MOCK badge is pinned to the page bottom.

Decisions:

1. **One existing assertion changed.** In `lib/migrations.test.ts`, the list of migrations applied to a v2 database is now `[3, 4, 5]`, not `[3, 4]`. It lists every migration after 002, so any new migration must change it. T7 made the same change for 004. Nothing else in the test changed.
2. **Preview title, without editing tests.** A T7 test pins `packetShareText`, and a T9.2 test checks that the page calls `packetPreviewText(row)`. So the occasion title comes from a new `withOccasionTitle(packetPreviewText(row), row)`, plus a `packetPreviewTextWithOccasion` helper for tests. Neither old function changed.
3. **The occasion key is left out when empty.** `validateNewPacket` only adds `occasion` when one was given. Existing tests that compare the whole value keep passing, and a missing occasion is stored as NULL.
4. **Long labels on the ribbon.** Labels over 15 code points are squeezed to fit (`textLength` with `spacingAndGlyphs`), not cut off.
5. **Default theme.** Hongbao stays the default on `/new`. Any occasion is first in the list but not preselected, so existing flows and scripts behave as before.

## T9.2: testnet clarity

Our first real users (family members) asked "did you send real money?". Every page a non-crypto person lands on now says it is test money.

| Check | Result |
| --- | --- |
| Unit tests | **229 passed** in 23 files (224 before, 5 new in `lib/t92-testnet-labels.test.ts`) |
| Typecheck, build | clean |
| End-to-end (mock) | **PASS, 26/26** |
| Served HTML | `og:description` and `twitter:description` for a real `/p/:id` end in " (testnet)" |

What changed:

1. **Opened envelope.** Right under "N CKB is yours!": "This is testnet CKB for our hackathon demo. It has no cash value yet."
2. **Landing and fund page.** A small line, "Runs on CKB testnet. Test money, no cash value.", sits:
   - under the landing hero;
   - on the fund page, under the packet total, in every state.
3. **Link preview for `/p/:id`.** The description ends with " (testnet)".
4. **README.** "What is real and what is not" now opens with one line on why the labels exist.

Decisions:

1. **Where " (testnet)" is added.** A T7 test pins `packetShareText` exactly, and existing tests are not rewritten. So the suffix is added by a new `packetPreviewText`, which only the `/p/:id` metadata uses. The test checks that the page uses it.
2. **One source for the wording.** The three strings live in `lib/testnet-copy.ts`, so the pages and the tests share them.
3. **Where the fund line sits.** It goes under the packet header, not inside the funding card, so it shows while waiting, once live, and after expiry.
4. **No new screenshots.** Screenshots were not retaken for T9.2, so the images in `docs/screenshots` do not show the new labels yet. The labels were checked in a local Chrome capture instead.

## T9.1: accurate claims

Who can pay and be paid is now described as it really is. Funding and cash-outs work with any Fiber node that has a funded route to our hub. Today that means our demo wallets, or a node that opens a channel to our hub. The hub is not yet connected to the public testnet graph.

| Check | Result |
| --- | --- |
| Unit tests | **224 passed** in 22 files (220 before, 4 new in `lib/t91-accurate-claims.test.ts`) |
| Typecheck, build | clean |
| End-to-end (mock) | **PASS, 26/26** |

What changed:

1. **Wording.**
   - "Any Fiber invoice", "any Fiber node", "any testnet Fiber wallet" and "paying from any other Fiber node works the same way" are gone from:
     - `/how`: the text, the diagram and its description;
     - the landing page;
     - the fund page;
     - the opened envelope;
     - the README: the intro, features, the mermaid diagram, and "What is real and what is not".
   - `/how` and the README now carry the accurate sentence, and point to `/status` for connection details.
   - The test scans `app/`, `lib/`, the README and `DEPLOY.md` so the old claims cannot come back.
2. **`/status`.** A "Connect to our hub" box at the top shows:
   - the hub pubkey, from its live `node_info`, with a copy button;
   - the address `/ip4/172.128.35.24/tcp/8228/p2p/QmWB9cxPw4mkoHNC4Bu2xP9x5nRJhGdpY1KswFP22xZAV4`, with a copy button;
   - the line "Open a channel to our hub to pay or cash out from your own node.";
   - a note that the hub is not yet in the public testnet graph.
   The fund page, the pocket's "Paste an invoice" tab and `/how` link to it as `/status#connect`.
3. **README Known limits:** "the hub is not yet linked to the public testnet graph".
4. **README "Why Fiber and not L1"** opens with: "Red packets already exist on CKB L1 (pckt, JoyGift, Felix), but each L1 claim needs a 61 CKB cell and usually a wallet. Packet moves them to Fiber."

Decisions:

1. **Where the address lives.** The hub address is a constant in `lib/hub-contact.ts`, overridable with `HUB_P2P_ADDRESS` in case the VM's IP changes. It was added, commented out, to both env templates. The pubkey is read live from the hub's `node_info`, so it can never be stale. If the hub does not answer, the page says so instead of showing a key.
2. **Short sentences in tight spots.** Where a full sentence does not fit, the text says "cash out over Fiber" instead of naming a destination:
   - the landing steps;
   - the line under the opened envelope.
   The diagram boxes say "a node linked to our hub".
3. **The `no_route` message** now adds "Your node needs a channel to our hub." It is the error someone with an unconnected node would actually see.
4. **README settle time.** The README's "Why Fiber" said "about 300 ms". It now gives the measured 255 to 318 ms, to match `/how` since T9.
5. **Screenshots retaken.** 01 to 08 (`scripts/screenshots.ts`) and 15 to 17 (`scripts/screenshots-t9.ts`) were retaken, plus `11-how.png`, because several showed the old wording. 09 and 10 come from the T6 expiry run and show none of it, so they were kept.
6. **`PROGRESS.md` history** is left as written: it records what earlier tasks did, and the scan skips it.

## T9: closing gaps before judging

| Check | Result |
| --- | --- |
| Unit tests (`pnpm test`) | **220 passed** in 21 files (204 before, 16 new in 3 new files; no existing test changed) |
| Typecheck | clean |
| Build | clean (only the usual `metadataBase` warning, as the local build has no `PUBLIC_BASE_URL`) |
| End-to-end (`pnpm e2e:mock` against `pnpm start`) | **PASS, 26/26** (the 21 earlier checks plus 5 new ones) |
| Browser check of `/pocket/restore` in Chrome | restore, conflict (keep and switch) and a bad link all behave; the token was in no request URL |
| Server log | the tokens used were grepped for in the server log: not there |

What was built:

1. **Pocket link.**
   - The "Keep your pocket" card offers **Copy your private pocket link**. It shows on `/pocket`, and under the envelope right after it is opened.
   - The link is `/pocket/restore#<token>`. The browser gets the path from `GET /api/pocket/link`, a no-store response, read only by our own pages.
   - `/pocket/restore` reads the fragment, removes it from the address bar with `history.replaceState`, and POSTs `{"token"}` as JSON to `/api/pocket/restore`. That route sets `packet_pocket` (httpOnly, SameSite=Lax, one year) and the page goes to `/pocket`.
   - Rate limit: 10 per 10 minutes per IP.
   - The warning line: "Anyone with this link can spend your pocket, so keep it to yourself."
   - If the browser already holds a different pocket, the route answers 409 `pocket_conflict` with both balances and names. The page asks which to keep:
     - **Keep this browser's pocket** changes nothing.
     - **Use the pocket from the link** re-sends with `keep: "link"`.
     - Before switching, the page offers to copy this browser's own pocket link.
   - Nothing is ever merged. No money moves in any of these paths.
   - A malformed token and an unknown token both get exactly `404 {"error":"invalid_link"}`.
   - The restore page has `noindex` and `referrer: no-referrer`.
2. **Big screen mode.**
   - `/p/:id/screen` is landscape first: a two-column grid on wide screens, one column on tall ones. It has:
     - the theme envelope, the sender and the message;
     - a large QR code of the share link;
     - "X of N opened" with the envelope dots, polled every second;
     - openers newest first (up to 12, then "and N more"). A new opener pops in with a gold glow that fades.
   - When every envelope is open, a banner crowns the luckiest, and their row gets the crown.
   - It is read-only and uses the same public `GET /api/packets/:id` as the open page. It has no owner controls, only a **Full screen** button.
   - The animations sit under `prefers-reduced-motion`, which turns them off (the global rule plus a specific one).
   - The fund page links to it as **Show on a big screen**, in a new tab.
3. **`/how`.**
   - "About 300 ms" is gone.
   - With at least 3 timed payments, the sentence quotes our live median: "On Fiber it settles in N ms (the median of our M timed payments) for a fee near zero."
   - Otherwise it keeps the measured numbers: "On Fiber it settled in 255 to 318 ms in our testnet measurements, for a fee near zero."
4. **Screenshots and README.**
   - New screenshots:
     - `15-big-screen.png`: 1920x1080, live, one opener just arrived;
     - `16-pocket-link.png`: phone, the prompt under an opened envelope;
     - `17-big-screen-all-opened.png`: the luckiest crowned.
   - The README gains both features in "Try it in 60 seconds" and in a new "Features" section, plus a third screenshot row. The test and e2e counts, the page list, the repo layout and the rate limits were updated.

Decisions:

1. **Restore limit kept out of `LIMITS`.** The restore rate limit is a separate `RESTORE_LIMIT` constant. An existing T6 test pins the `LIMITS` object exactly, and existing tests are not rewritten. The sweep still accounts for its window.
2. **How the page gets the token.** The pocket cookie stays httpOnly. The page asks `GET /api/pocket/link` for the path, instead of making the cookie readable by scripts. The response is no-store, and a cross-site page cannot read it.
3. **Clipboard fallback.** Some in-app browsers block the clipboard. Copying then falls back to a read-only text field with the link selected.
4. **When a browser counts as having a pocket.** Only when its cookie points at a pocket row. A malformed cookie, or one with no pocket, is replaced without asking, because there is nothing to lose. Every case with a real pocket asks.
5. **The conflict answer.** `pocket_conflict` shows both pockets' balances and names. Only a person holding a valid link can get it, and the pocket in the link is theirs to see. The current browser's pocket is the one asking.
6. **No live median in mock mode.** `/how` never quotes the median in mock mode, because those times are simulated. There it shows the measured range.
7. **"First names".** Opener names on the big screen are exactly the names in the opened list (what each opener typed as their first name). No extra trimming, so the two pages always agree.
8. **Footer on the big screen.** The big screen keeps the site footer, so the "real Fiber payments" line is visible on a stream.
9. **Separate screenshot script.** The new screenshots come from `scripts/screenshots-t9.ts`, so the existing ones were not retaken with new random data. `06-packet-opened.png` predates the pocket card, so it does not show it; `16-pocket-link.png` does.
10. **Features section.** The README had no feature list, so T9 adds a short "Features" section after "Try it in 60 seconds".
11. **Logging checks.** "Never in server logs" is checked three ways:
    - a unit test captures console and stdout/stderr during every restore path;
    - a source test makes sure the link code has no `console.` call and never reads `searchParams`;
    - a manual grep of the production server log for the tokens a real Chrome run used.
    `next start` logs no request lines. Caddy's access log would hold only the path, since browsers never send the fragment.

## T8: README for judges

`README.md` was rewritten for judges in the 12 requested sections. It contains no emojis and no em or en dashes; that was checked with a script.

Decisions:

1. **What replaced the old README.** The new README replaces the old developer README. Its useful parts moved in:
   - how to run locally in mock mode;
   - the env variable list;
   - the repo layout;
   - test commands.
   The detailed Fiber RPC notes now live in the "How it uses Fiber" table.
2. **Screenshots.** The six chosen are:
   - landing;
   - fund page (live);
   - an opened envelope;
   - pocket after a cash-out;
   - the verify page;
   - `/how`.
   The last two are tall full-page captures, so they make the second row taller.
3. **Placeholders.** `VIDEO_LINK_TODO` and `LIVE_STATS_TODO` are left in place, as asked.
4. **`infra/`.** The README links to `infra/` for the Fiber node setup. It was not in the repository when this was written (Tejasv's part).
5. **Wording.** "Try it in 60 seconds" uses the UI's own labels: "Make a Packet", "Pay with demo wallet", "My pocket", "Send to demo Fiber wallet".

## T7.1: VM paths

The deploy kit now matches the VM.

| What | Before | Now |
| --- | --- | --- |
| user | `packet` | `packetapp` |
| code | `/opt/packet/app` | `/opt/packetapp` |
| service | `packet-app` | `packet-web` |
| service file | `deploy/packet-app.service` | `deploy/packet-web.service` |
| backup cron | `deploy/packet-backup.cron` | `deploy/packetapp-backup.cron` |
| sudo rule | `systemctl restart packet-app` | `systemctl restart packet-web` only |
| domain in docs | `packet-demo.eastus.…` | `packetfi.indiasouthcentral.cloudapp.azure.com` |

The database stays in `/var/lib/packet`, now owned by `packetapp`. `Wants=` and `After=` still list `packet-hub`, `packet-sender` and `packet-receiver`. `/opt/packet` belongs to the Fiber nodes, and nothing in the kit touches it.

Decisions:

1. The env file moved from `/etc/packet/app.env` to `/etc/packetapp/app.env`, so that nothing of the app's sits in a `packet` path that may belong to the node setup.
2. `packetapp`'s home is `/home/packetapp`, not `/opt/packetapp`. That keeps corepack and pnpm caches out of the git working tree. The service still has `ProtectHome=true`, because it needs nothing from the home directory.
3. The npm package name in `package.json` (`packet-app`) is not a deploy name and was left as it is.


T7 adds a provably fair split anchored to CKB, link previews, a `/how` page for judges, and a footer on every
page. Everything was verified in mock mode on this machine. Funding fetched the tip header from the **real** CKB
testnet RPC (`https://testnet.ckbapp.dev`).

| Check | Result |
| --- | --- |
| Unit tests (`pnpm test`) | **204 passed** in 18 files: the 183 from before plus 21 new. One existing assertion was updated (decision 11) |
| Typecheck, build | clean. The build warns that `metadataBase` falls back to localhost because the build had no `PUBLIC_BASE_URL`; on the server, `deploy.sh` sources it |
| `pnpm e2e:mock` against `next start` | **PASS 21/21**. "Live after" went from about 360 ms to 765 ms, because funding now includes the CKB tip-header call |
| Anchoring | a 21.4 CKB / 5 lucky packet was anchored to real testnet block **#23,427,164** (`0xdf5bcb76…87e3eb`), `fair_version` 1 |
| Reveal | while live: `seedSecret: null`, `shares: null`. After 5 opens (exhausted): secret and shares in order (2.29, 5.08, 0.36, 5.44, 8.23) |
| `/p/:id/verify` in Chrome | Verify gives 4 green checks: commit, anchor, split in order, sum. See `docs/screenshots/12-verify-revealed.png` |
| Link preview HTML for `/p/:id` | `og:title` "Mei sent you a Packet"; `og:description` "21.4 CKB for 5 people. Tap to open, no wallet needed."; `og:image` (absolute, 1200x630, image/png); `twitter:card` `summary_large_image`; `<title>` the same |
| OG images | per packet: `docs/screenshots/13-og-packet.png`; landing (static, built at build time): `14-og-landing.png` |
| `/how` | diagram and live stats, `docs/screenshots/11-how.png` |
| Footer and links | the footer is on `/`, `/new`, `/p/:id`, the fund page, `/pocket`, `/how` and verify. `/how` is linked from the landing page, every footer and `/status`. "Check the split was fair" appears under the opened list |

### What was built

- **Fair split.**
  - [migrations/004_fair.sql](migrations/004_fair.sql) adds `fair_block_number`, `fair_block_hash` and `fair_version` (0 or 1, default 0).
  - [lib/ckb-chain.ts](lib/ckb-chain.ts) calls `get_tip_header` with a 3 s timeout. `fetchAnchor` never throws.
  - [lib/fair.ts](lib/fair.ts) (isomorphic) holds `fairSeed`, `commitOf` and `verifySplit`.
  - `fundWithAnchor` in [lib/packets.ts](lib/packets.ts) fetches the tip, then calls `markFunded(…, anchor)`.
  - `PacketView.fair` carries the version, block, explorer link, and, once revealed, the secret and the shares in order.
- **Isomorphic split.** [lib/split.ts](lib/split.ts) now uses `sha256` from `@noble/hashes` with `DataView`, no `node:crypto` and no `Buffer`.
- **Verify page.** [app/p/[id]/verify/](app/p/[id]/verify/) is a client page that runs `verifySplit` in the browser. It shows a check or a cross per line, plus a table comparing what your browser computes with what was handed out.
- **Previews.**
  - [app/p/[id]/page.tsx](app/p/[id]/page.tsx) is now a server wrapper with `generateMetadata`. The old client page moved to `_OpenPacket.tsx`, unchanged.
  - [app/p/[id]/opengraph-image.tsx](app/p/[id]/opengraph-image.tsx) and [app/opengraph-image.tsx](app/opengraph-image.tsx) draw the images, using [app/_ui/og.tsx](app/_ui/og.tsx).
  - The text comes from [lib/share-meta.ts](lib/share-meta.ts).
- **`/how`.** [app/how/page.tsx](app/how/page.tsx) with an inline SVG diagram, live stats from [lib/stats.ts](lib/stats.ts) (10 s cache), "What is real and what is not", and "Why Fiber".
- **Footer.** [app/_ui/Footer.tsx](app/_ui/Footer.tsx).

### New tests (21)

- [lib/fair.test.ts](lib/fair.test.ts) (16):
  - The noble-based `SeededRng` gives exactly the old `node:crypto` stream: 3 seeds × 200 blocks.
  - `split.ts`, `fair.ts`, `money.ts` and `fiber/hex.ts` import nothing from Node.
  - Anchored funding stores the block, and the shares equal `split(sha256(secret‖hash))` but not the secret-only split.
  - A failing RPC falls back to version 0.
  - With no chain, packets are version 0.
  - A hung RPC releases funding at exactly 3 s.
  - `fetchAnchor` never throws.
  - Reveal timing:
    - hidden while live and after the first open;
    - revealed when exhausted, with names;
    - revealed on expiry, with returned shares;
    - an unfunded packet that expired is revealed with no shares.
  - Verify math:
    - from the public JSON, anchored and not, all lines pass and the expected shares equal the stored ones;
    - a wrong secret, a wrong block, a malformed hash, the wrong version, a swapped order, a changed amount, or a missing share each fail the right lines.
  - `commitOf` and `fairSeed` match `node:crypto`.
  - The CKB RPC client:
    - parses a reply;
    - rejects RPC errors, HTTP errors and short hashes;
    - gives up on a hung server.
  - Migration 004 defaults and CHECK.
- [lib/t7-share-stats.test.ts](lib/t7-share-stats.test.ts) (5): preview text (including singular "person"), the sender name on the image, nearest-rank percentile, the stats numbers, and the 10 s cache.

### Decisions (T7)

1. **Seed bytes.**
   - `seed = sha256(secret_bytes ‖ block_hash_bytes)`, where the block hash is the 32 raw bytes, without `0x`.
   - Version 0 keeps `seed = secret`, exactly as before T7, so old packets still verify.
2. **When the block is read.**
   - The tip header is fetched when the hub reports the invoice as `Paid`, just before the funding transaction. It runs alongside the demo-payment settle time lookup.
   - Whichever caller wins the conditional `awaiting_funding → live` UPDATE stores its own anchor.
   - The fetch is capped at 3 s, both by `AbortSignal.timeout` and by a race in `fetchAnchor`. On any failure the packet goes live with version 0.
3. **Mock mode anchors too.** The anchor is the real testnet tip, which is public, read-only data, so the mock demo is verifiable. `CKB_RPC_URL=off` turns anchoring off. The test harness passes no chain, so all earlier tests behave exactly as before (version 0).
4. **What is revealed.**
   - The secret is revealed when the packet is `exhausted` or `expired`, in both the public and the owner view.
   - The share list (`packet_shares` in `idx` order) is shown only then.
   - Opener names in that list were already public in the opened list.
   - The existing test "never exposes the seed secret" covers an awaiting packet and still passes.
5. **"In order"** means `packet_shares.idx` order. That is the order `split()` returns, and claims take the lowest unclaimed `idx`, so it is also the order people opened them.
6. **The explorer link** is `https://pudge.explorer.nervos.org/block/<hash>`. The page does not fetch the block itself: CORS on public CKB RPCs is not guaranteed, and the explorer link lets anyone check the number and hash.
7. **Previews.**
   - The title uses `absolute`, so there is no "· Packet" suffix.
   - One share says "1 person"; anything else says "people".
   - An unknown id gets the generic text.
   - The packet image shows only the theme, an envelope, the sender name (at most 28 characters) and "Tap to open". It shows no total, no amounts and no openers.
   - `opengraph-image` in `/p/[id]` also covers `/fund` and `/verify` (inherited). That is fine.
8. **Fonts in the images.**
   - The images use next/og's bundled default font (Latin), so they render offline and on the server with no font files.
   - A sender name in CJK or other scripts may show missing glyphs in the image only; the page title and description are unaffected.
   - System fonts were not bundled because of licensing.
9. **Absolute URLs** come from `metadataBase = publicBaseUrl()`, set in the root layout. That covers `og:image`, `og:url` and `twitter:image`.
10. **`/how` stats.**
    - "Fiber payments settled" counts `payments` with status `Success`: demo funding, outside-wallet funding and cash-outs.
    - Settle times use only rows with the node's own `settle_ms` (outside-wallet funding has none). Median and p95 use nearest rank.
    - "CKB moved" is the sum of settled amounts.
    - The cache is per process for 10 s. In mock mode the page says the payments are simulated.
11. **Edited one existing test.** In `lib/migrations.test.ts` (written in T6), `expect(migrate(db)).toEqual([3])` became `[3, 4]`. Migration 004 legitimately runs after 003 on a v2 database. This is the same kind of hard-coded schema expectation as T3 decision 1, and every other check in that test is unchanged.
12. **The open-packet page became a server wrapper plus a client component.** `generateMetadata` needs a server component. The client code moved with `git mv` to `_OpenPacket.tsx`; its only change is the footer.
13. **Footer placement.**
    - The footer goes inside each festive page's `main` (`SiteFooter`), not in the root layout, so `/status` keeps its scaffold look.
    - `/status` got a plain "How Packet uses Fiber" link instead.
14. **Screenshots** were taken with the fixed MOCK badge moved to the bottom of the page, for the capture only. In full-page captures it otherwise floats mid-page over content. The app itself is unchanged.
15. **Dependency.** Added `@noble/hashes` 2.5.0, which is audited and has no dependencies. It is used only by `split.ts` and `fair.ts`.

### Still open after T7

- **Trust in the anchor.**
  - The server picks which tip to read. A dishonest operator could retry funding until it got a block that favours someone.
  - The block number is shown so anyone can compare its time with when the packet went live, but nothing enforces that.
  - A stricter version would use the first block after a height committed at creation.
- **Live check.** Verify the anchor on the server with `pnpm e2e:live`, then open `/p/<id>/verify` once the packet is finished.

## T6: live readiness

T6 fixes the open money problems, makes live mode safe, and adds a deploy kit. Everything below was verified in
mock mode on this machine. `probe:live` and `e2e:live` have **not** been run against the real nodes, because this
machine cannot reach them. Run them on the server (steps 8 and 9 of [deploy/DEPLOY.md](deploy/DEPLOY.md)).

| Check | Result |
| --- | --- |
| Unit tests (`pnpm test`) | **183 passed** in 16 files: the 149 from before, unchanged, plus 34 new |
| Typecheck, build | clean |
| `pnpm e2e:mock` against `next start` (mock, `TRUST_PROXY=1`) | **PASS 21/21**, run twice back to back (same steps and labels as before) |
| Rate limit against the running server | creates 1 to 10 from one IP returned 201; the 11th returned `429 {"error":"rate_limited"}` with `Retry-After: 600` |
| Refund against the running server (`PACKET_TTL_MINUTES=1`) | 3 CKB in 3 equal shares, 1 opened. After 62 s: `expired`, `owner.refund = {shares: 2, amountCkb: "2.00"}`, owner pocket 2 CKB with one `refund` row. Reading again does not add a second |
| Refund in Chrome | fund page shows "Its time ran out. 3 unopened shares, 18.67 CKB, returned to your pocket." (21.4 CKB, 1 of 4 opened for 2.73). See `docs/screenshots/09-fund-expired-refund.png` and `10-pocket-refund.png` |
| `PUBLIC_BASE_URL` | `shareUrl` is `https://packet.example.test/p/<id>` |
| `pnpm probe:live` with no nodes | `FAIL hub node_info (network error)`, exit 1. Against a fake fnn (test) all 13 lines pass |
| `deploy/backup.sh` (with a stub `sqlite3`) | 51 files became 48; the 3 oldest were removed |

### What was built

- **A1 Refunds.**
  - [migrations/003_refunds.sql](migrations/003_refunds.sql) adds:
    - `packets.owner_pocket_id`;
    - `packet_shares.refunded`;
    - `payments.missing_since`;
    - ledger kind `refund`, with the unique index `ledger_one_refund` (one refund per packet).
  - `POST /api/packets` reuses the `packet_pocket` cookie, or creates a pocket, and stores it as the owner.
  - `expireAndRefundInTx` (in [lib/packets.ts](lib/packets.ts)) moves the packet `live → expired` with a conditional UPDATE. In the same transaction it credits the unclaimed, unrefunded shares to the owner pocket and marks them refunded.
  - `/pocket` history shows "Unopened shares returned from your packet", and the fund page shows the refund.
- **A2 Lost cash-outs.**
  - [lib/pocket.ts](lib/pocket.ts) `reconcileCashout` with `hubAlive`, plus `noteMissing` / `clearMissing`.
  - The worker passes a memoized hub `node_info` check, run at most once per tick.
- **A3 Fee cap.**
  - `maxFeeFor` in [lib/payments.ts](lib/payments.ts).
  - It is sent as `max_fee_amount` on the cash-out dry run, the cash-out, and demo funding.
- **A4 Stale funding.** `expireStaleFunding` in [lib/packets.ts](lib/packets.ts).
- **A5 Rate limits.** [lib/rate-limit.ts](lib/rate-limit.ts), applied at the start of the create, pay-demo, claim and cash-out routes.
- **A6 Demo cap and share links.**
  - `DEMO_MAX_CKB` now defaults to 200.
  - [lib/urls.ts](lib/urls.ts) `publicBaseUrl()` feeds `PacketView.shareUrl` and the Next `metadataBase`.
  - The fund page falls back to `window.location.origin` only when it is unset.
- **B7 Live probe.** [scripts/live-probe.ts](scripts/live-probe.ts) (`pnpm probe:live`) and its test against a fake fnn, [scripts/live-probe.test.ts](scripts/live-probe.test.ts).
- **B8 e2e.** [scripts/e2e.ts](scripts/e2e.ts) replaces `e2e-mock.ts`.
  - `pnpm e2e:mock` runs the same steps as before.
  - `pnpm e2e:live` uses 8.8 CKB, 4 shares, 6 openers, waits up to 30 s for funding, and cashes out 1 CKB.
- **C9–C14 Deploy kit** in [deploy/](deploy/):
  - `Caddyfile`
  - `packet-web.service` (named `packet-app.service` until T7.1)
  - `app.env.example`
  - `deploy.sh`
  - `backup.sh` and `packetapp-backup.cron`
  - `DEPLOY.md`

### New tests (34)

- [lib/refund.test.ts](lib/refund.test.ts) (9):
  - an owner pocket is created, or reused untouched;
  - the refund happens exactly once under 5 racing paths (2 worker ticks, reconcile, a late claim, a direct expire), then again later;
  - the claim path refunds;
  - an exhausted packet refunds nothing;
  - a packet from before migration 003 gets no refund;
  - `PACKET_TTL_MINUTES` works, including the view and the history label;
  - a bad TTL is ignored;
  - `formatCkb2`.
- [lib/lost-cashout.test.ts](lib/lost-cashout.test.ts) (5):
  - the 3-minute rule: still pending at 2:59, failed and re-credited once at 3:00, nothing more later;
  - a hub outage inside the window resets the clock;
  - `network` errors never count;
  - a payment that appears late settles as Success with no reversal;
  - API reads never advance the clock.
- [lib/t6-safety.test.ts](lib/t6-safety.test.ts) (14):
  - the fee clamp, and the exact params sent on all three payments;
  - stale funding:
    - cancel and expire 2 minutes past expiry, then no more polling;
    - a cancel refused with an rpc error;
    - a cancel that hits a network error retries;
    - a payment that lands at the last moment goes live;
    - an rpc-kind `get_invoice` error past expiry;
    - `get_invoice` network errors never expire;
  - the default demo cap of 200;
  - `PUBLIC_BASE_URL`;
  - rate-limit numbers, the sliding window, `TRUST_PROXY`, and the 429 body.
- [lib/migrations.test.ts](lib/migrations.test.ts) (1): migration 003 on a populated v2 database keeps every ledger row and id, and enforces one refund per packet.
- [scripts/live-probe.test.ts](scripts/live-probe.test.ts) (5):
  - all lines PASS against a well-behaved fake;
  - `expiry_time` as `{secs}` is accepted;
  - a dry run that leaves a session FAILs and prints raw JSON;
  - seconds-based timestamps FAIL;
  - an unreachable node stops the probe early.

### Decisions (T6)

1. **Owner pocket.**
   - The creator's `packet_pocket` cookie is the owner pocket.
   - If the cookie is new, the pocket is created with the sender's name. An existing pocket keeps its name and balance.
   - Packets created before migration 003 have no owner. They expire without a refund, and the money stays with the hub as before.
2. **Refund exactly once.**
   - The refund runs inside the transaction that wins the conditional `UPDATE … SET status='expired' WHERE status='live' AND expires_at <= now`. Every path uses the same function: worker, reconcile, and a claim that finds the packet past its deadline.
   - The amount is the sum of shares with `claimed = 0 AND refunded = 0`. Those shares are then marked `refunded = 1`.
   - `ledger_one_refund` (unique on `ref` for kind `refund`) is the database backstop.
3. **A refund is a pocket credit, not a Fiber payment.** The creator cashes out like anyone else. The same applies to packets funded from an outside wallet.
4. **`PACKET_TTL_MINUTES`.**
   - It must be a positive integer. Anything else falls back to 1440.
   - It is applied when the packet is funded (stored as `expires_at`), so changing it later does not move live packets.
5. **Lost cash-out rule.**
   - `payments.missing_since` is set on the first worker tick where `get_payment` fails with kind `rpc` **and** hub `node_info` succeeds.
   - Anything else clears it: a `network`/`timeout`/`http`/`protocol` error, `node_info` failing, or the payment being found. So the 3 minutes must be unbroken.
   - Only the worker advances it. `GET /api/pocket` also reconciles but never counts.
   - At 3 minutes, the existing `failAndReverse` path re-credits. It is a conditional `pending → Failed` plus `ledger_one_reversal`, so the credit happens once.
6. **Error kind only.** Every rule above branches on `FiberRpcError.kind` and the invoice or payment `status`, never on message text.
7. **Fee cap.**
   - `max_fee_amount = clamp(amount / 100, 0.01 CKB, 1 CKB)`, using integer division on shannons.
   - The pocket is still debited exactly the invoice amount. Fees stay the hub's cost, now capped at 1%.
8. **Stale funding.**
   - It applies to an `Open`/`Received` invoice 2 minutes past `funding_expires_at`, or one where `get_invoice` returns an rpc-kind error once it is past `funding_expires_at`.
   - We call `cancel_invoice`. An rpc-kind refusal is ignored (already expired or paid). `network`, `timeout` and `http` errors leave the packet for the next tick.
   - Then we call `get_invoice` once more. If it is `Paid`, the packet goes live, so a payment that lands at the last moment is never lost. Otherwise the packet is marked `expired`, and the worker stops selecting it.
9. **Rate limits.**
   - A sliding window per (route, IP), held in process memory on `globalThis` so dev hot reload keeps it.
   - It resets on restart and covers one process only.
   - It runs before body parsing or any database work. The answer includes `Retry-After` in seconds.
10. **Client IP.**
    - With `TRUST_PROXY=1` it is the **last** `X-Forwarded-For` entry. That is the one our own proxy wrote; earlier entries are whatever the client sent.
    - Without `TRUST_PROXY`, all requests share one `direct` bucket. So against a local server, start it with `TRUST_PROXY=1`. The e2e script sends a random per-run `X-Forwarded-For`.
    - Without `TRUST_PROXY`, pay-demo's 5 per 10 minutes allows about two e2e runs per 10 minutes.
11. **`DEMO_MAX_CKB`** defaults to 200, and the environment still overrides it. The existing test that sets 888 explicitly still passes.
12. **`PUBLIC_BASE_URL`**
    - It must be `http(s)`. A trailing slash is dropped. An invalid value counts as unset, which means the dev fallback to the browser origin.
    - It is used for `shareUrl` and for Next's `metadataBase`.
13. **Migration 003 rebuilds `ledger`.** SQLite cannot alter a CHECK constraint, so the table is rebuilt to allow `refund`. Rows and ids are copied and the indexes recreated. This is tested on a populated v2 database.
14. **Test harness.**
    - `test/harness.newPacket` is unchanged (no owner pocket), so the existing tests keep their exact pocket counts.
    - New tests use `newOwnedPacket`.
    - No existing test was edited.
15. **The live probe is self-contained.**
    - `lib/fiber` imports `server-only`, so the probe has its own raw JSON-RPC client. That also lets it print exactly what the node returned.
    - It pays 0.5 CKB from the sender to the hub. Both are our nodes, so only the fee is really spent. With `max_fee_amount` set to 0.01 CKB, the total is at most 0.51 CKB.
    - The dry-run check uses a fresh receiver invoice, which is cancelled afterwards.
16. **e2e live parameters.**
    - The winner that cashes out 1 CKB is the luckiest share. A lucky 8.8 CKB / 4 split always has one share of at least 2.2 CKB.
    - The check is that the balance drops by exactly 1 CKB.
    - Mock mode keeps the first winner and a full cash-out, as before.
17. **`/api/status` is not public.**
    - Caddy returns 404 for it.
    - The `/status` page is rendered on the server from the same snapshot and stays public.
    - `deploy.sh` reads `/api/status` on 127.0.0.1:3000.
18. **systemd unit.**
    - It uses `Wants=` and `After=` on the three node units, not `Requires=`. If a node is down, the app still starts and shows that node as unreachable.
    - It is hardened: `ProtectSystem=strict`, and it can write only `/var/lib/packet` and `.next`.
19. **`deploy.sh`.**
    - It sources `/etc/packetapp/app.env` before `pnpm build`, so `metadataBase` gets `PUBLIC_BASE_URL`.
    - Its body is inside `main()`, because `git pull` may rewrite the script while it runs.
    - Its sudo rule allows only `systemctl restart packet-web`.
20. **pnpm version pinned.**
    - Added `"packageManager": "pnpm@12.14.0"` so corepack on the server uses the same pnpm.
    - pnpm 12 records this in `pnpm-lock.yaml`. `pnpm install --frozen-lockfile` was verified.
21. **`.gitattributes`** keeps `*.sh` and `deploy/**` at LF line endings even when checked out on Windows.
22. **Backups.**
    - `sqlite3 .backup` gives a consistent copy while the app writes in WAL mode.
    - File names use UTC timestamps. The newest 48 are kept, by modification time.
    - The cron job runs as `packetapp`.
23. **Mock restarts heal themselves now.**
    - Awaiting packets stop being polled 2 minutes after their funding expiry.
    - Pending cash-outs that the fresh mock hub never saw are failed and re-credited after 3 minutes, by the lost cash-out rule.

### Still open after T6

- **Live runs.** `pnpm probe:live` and `pnpm e2e:live` still need to run on the server. Until every probe line says PASS, treat the assumptions below as unverified.
- **Lost cash-out trade-off.**
  - The scenario: the hub really accepted a payment, answers "not found" for 3 unbroken minutes, then completes it anyway.
  - In that case the pocket has been re-credited and the hub has paid too, so it loses that amount.
  - This is the rule as specified. The probe confirms that unknown hashes are rpc errors, but cannot test this race.
- **Rate limits** are per process and in memory. That is enough for one `next start` behind Caddy, but not for several instances.
- **Liquidity.** Sender (about 4,800 CKB) and hub (about 4,886 CKB) cover roughly 24 demo packets at the 200 CKB cap before the channels need rebalancing. Nothing in the app watches this yet; `/status` shows the balances.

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
23. **Unclaimed shares** after 24 h stay with the hub; no refund was built (see open problems). *Superseded in T6: they return to the creator's pocket (T6 decisions 1–4).*
24. **Theme presets:** Hongbao 8.88/88/168/888, Shagun 11/51/101/501, Duit Raya 10/50/100/200, Lì xì 20/50/100/200.
25. **`.gitignore`** also ignores `data-*/` (smoke and e2e databases) and `.claude/settings.local.json`.

## What is mocked, and what I assumed about the real node

- **Mock mode** is the scaffold's in-memory network:
  - Channel balances never move and fees are 0.
  - Payments settle in 200 to 400 ms.
  - State is lost when the server restarts.
- **Assumptions about the real node** (live mode was not exercised; `pnpm probe:live` checks each one on the server):
  - `get_invoice` reports `Paid` once funded, and `Expired` or `Cancelled` as terminal states.
  - `parse_invoice` on the hub works for invoices made by any node and reports `currency: "Fibt"` on testnet.
  - `send_payment` with `dry_run: true` creates no payment session, and fails with a JSON-RPC error when there is no route.
  - `get_payment` for a hash the node never saw returns a JSON-RPC error (kind `rpc`). This is used only to confirm a refusal (decision 13).
  - Payment `created_at` and `last_updated_at` are milliseconds since epoch. If the difference is negative or over a day, the code falls back to its own clock.
  - `send_payment` gets only `invoice`, never `amount`. **Routing fees come out of the hub's liquidity, not the pocket.** *Since T6, `max_fee_amount` caps them at 1% of the amount (0.01 to 1 CKB).*
- **Liquidity in live mode:**
  - the hub needs outbound capacity to pay cash-outs;
  - the sender needs outbound capacity to the hub for the demo payment;
  - the receiver needs inbound capacity.

## Open problems

1. *Resolved in T6 (refunds to the owner pocket).* **Refunds of unclaimed money.** When a packet expires after 24 h, the unopened shares stay with the hub and there is no flow to return them to the sender.
2. *Resolved in T6 (3-minute lost cash-out rule).* **Stuck pending cash-out.** If `send_payment` times out and the node never got the request, `get_payment` keeps saying "not found". The pocket keeps one pending cash-out and cannot cash out again. Fixing this needs a rule ("not found for N minutes from a reachable node = failed, re-credit") or a manual tool.
3. *Resolved in T6 (stale funding and lost cash-out rules).* **Mock restarts.** Restarting the server in mock mode wipes the mock nodes. Awaiting packets then stay `awaiting_funding` (the worker polls them every second forever), and pending payments stay pending. Live nodes persist, so this is mock-only, but the worker should stop polling packets long past `funding_expires_at`.
4. *Resolved in T6 (`max_fee_amount` cap).* **Fees.** Cash-out routing fees are absorbed by Packet, with no `max_fee_amount` cap. Decide who pays and cap it.
5. *Partly resolved in T6 (per-IP rate limits on create, pay-demo, claim and cash-out).* **Abuse.** There is no rate limiting. Anyone with the link can open it from many cookie jars, which is inherent to a no-wallet link. Packet creation is unthrottled, and each packet creates a hub invoice.
6. **Concurrency coverage.** Claims were tested as 100 concurrent async calls in one process, and as 12 concurrent HTTP requests in the e2e. Across processes the same `BEGIN IMMEDIATE`, busy_timeout and UNIQUE constraints apply, but that is not tested.
7. *Resolved in T7 (anchored seed, reveal, /p/:id/verify).* **Verifiable fairness.** Only `seed_commit` is public and the secret is never revealed, so people cannot verify the split yet. The block-hash mix-in task should also decide when to reveal it.
8. **Owner on another device.** The sender's rights live in a cookie, so a sender who loses the cookie (or switches device) cannot see the fund page or pay with the demo wallet.
9. *Resolved in T6 (`PUBLIC_BASE_URL`).* **Share links behind a proxy.** The share link uses `window.location.origin`, so behind a proxy or a custom domain it should come from configuration.
10. **Script warning.** Running `scripts/*.ts` with plain `node` prints a harmless `MODULE_TYPELESS_PACKAGE_JSON` warning. I did not add `"type": "module"` to package.json, to avoid changing how Next loads its config.

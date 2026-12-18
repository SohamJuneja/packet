/**
 * End-to-end check against a running server. Starts nothing itself.
 *
 *   pnpm e2e:mock      # MODE=mock (default), BASE_URL defaults to http://localhost:3000
 *   pnpm e2e:live      # MODE=live, e.g. BASE_URL=https://packet.example.com on the server
 *
 * MODE comes from env MODE or --mode=live|mock, and must match the server's FIBER_MODE.
 *
 * mock: create an 88 CKB, 8-share lucky packet; pay it with the demo wallet; wait for live; open it from 12
 *       separate cookie jars (expect 8 amounts summing to 88 CKB and 4 all_opened); cash one pocket fully out to
 *       the demo receiver and wait for Success; try the same invoice again and expect a refusal.
 * live: the same steps with real money kept small: 8.8 CKB, 4 shares, 6 openers, up to 30 s for funding, and the
 *       luckiest pocket cashes out exactly 1 CKB. Spends 8.8 CKB from the sender node (to our own hub) and 1 CKB
 *       from the hub to the demo receiver, plus routing fees capped by the app.
 * Both modes then check the private pocket link (a fresh cookie jar restores the cashed-out pocket, a bad token
 *       gets only invalid_link, another pocket gets pocket_conflict) and that the big screen page renders.
 * Prints a table and PASS/FAIL.
 *
 * Each run sends a random X-Forwarded-For so that, when the server has TRUST_PROXY=1 and is reached directly,
 * repeated runs do not share rate-limit buckets. Behind Caddy the proxy overwrites it with the real client IP.
 */
import { randomInt } from "node:crypto";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const CKB = 100_000_000n;
const argMode = process.argv.find((a) => a.startsWith("--mode="))?.slice("--mode=".length);
const MODE = (argMode ?? process.env.MODE ?? "mock").toLowerCase();
if (MODE !== "mock" && MODE !== "live") {
  console.error(`MODE must be mock or live, got "${MODE}"`);
  process.exit(2);
}

interface Plan {
  totalCkb: string;
  totalShannons: bigint;
  count: number;
  openers: number;
  fundWaitMs: number;
  settleWaitMs: number;
  /** "all" cashes out the whole pocket; otherwise this many CKB. */
  cashoutCkb: "all" | string;
}
const PLAN: Plan =
  MODE === "live"
    ? { totalCkb: "8.8", totalShannons: 880_000_000n, count: 4, openers: 6, fundWaitMs: 30_000, settleWaitMs: 30_000, cashoutCkb: "1" }
    : { totalCkb: "88", totalShannons: 88n * CKB, count: 8, openers: 12, fundWaitMs: 15_000, settleWaitMs: 15_000, cashoutCkb: "all" };
const RUN_IP = `198.18.${randomInt(0, 256)}.${randomInt(1, 255)}`;

type Json = Record<string, any>;
interface Row {
  step: string;
  expected: string;
  actual: string;
  ok: boolean;
}

const rows: Row[] = [];
function check(step: string, expected: string, actual: string, ok: boolean): boolean {
  rows.push({ step, expected, actual, ok });
  return ok;
}

/** One browser: keeps the cookies the server sets. */
class Jar {
  readonly cookies = new Map<string, string>();
  readonly label: string;
  constructor(label: string) {
    this.label = label;
  }
  header(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
  }
  absorb(res: Response): void {
    for (const c of res.headers.getSetCookie()) {
      const pair = c.split(";")[0] ?? "";
      const i = pair.indexOf("=");
      if (i > 0) this.cookies.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
  }
}

async function call(jar: Jar | null, method: "GET" | "POST", path: string, body?: unknown): Promise<{ status: number; json: Json }> {
  const headers: Record<string, string> = {};
  if (jar && jar.cookies.size) headers.cookie = jar.header();
  if (method === "POST") headers["content-type"] = "application/json";
  headers["x-forwarded-for"] = RUN_IP;
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  jar?.absorb(res);
  let json: Json = {};
  try {
    json = (await res.json()) as Json;
  } catch {
    // no body
  }
  return { status: res.status, json };
}

async function waitFor<T>(what: string, fn: () => Promise<T | null>, timeoutMs = 15_000): Promise<{ value: T | null; ms: number }> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await fn();
    if (value !== null) return { value, ms: Date.now() - start };
    await new Promise((r) => setTimeout(r, 100));
  }
  console.error(`timed out waiting for ${what}`);
  return { value: null, ms: Date.now() - start };
}

function ckb(shannons: bigint): string {
  const whole = shannons / CKB;
  const frac = (shannons % CKB).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

async function main(): Promise<boolean> {
  console.log(`Packet e2e (${MODE}) against ${BASE}\n`);

  // 0. Server up and in mock mode.
  let mode = "";
  try {
    mode = (await call(null, "GET", "/api/activity")).json.mode;
  } catch (err) {
    check("server reachable", BASE, `unreachable: ${(err as Error).message}`, false);
    return false;
  }
  if (!check(`server in ${MODE} mode`, MODE, String(mode), mode === MODE)) return false;

  // 1. Create.
  const sender = new Jar("sender");
  const created = await call(sender, "POST", "/api/packets", {
    theme: "hongbao",
    totalCkb: PLAN.totalCkb,
    count: PLAN.count,
    splitMode: "lucky",
    senderName: "E2E Sender",
    message: "Gong xi fa cai",
  });
  const id = created.json.id as string | undefined;
  if (!check(`create ${PLAN.totalCkb} CKB x ${PLAN.count} lucky`, "201 + id", `${created.status} ${id ?? created.json.error}`, created.status === 201 && !!id))
    return false;
  check("owner cookie set", "packet_owner_<id>", [...sender.cookies.keys()].join(","), sender.cookies.has(`packet_owner_${id}`));

  // 2. A stranger cannot use the demo wallet on it; the owner can, once.
  const stranger = await call(new Jar("stranger"), "POST", `/api/packets/${id}/pay-demo`);
  check("pay-demo by non-owner", "403 not_owner", `${stranger.status} ${stranger.json.error}`, stranger.status === 403);
  const paid = await call(sender, "POST", `/api/packets/${id}/pay-demo`);
  check("pay-demo by owner", "200", `${paid.status} ${paid.json.status ?? paid.json.error}`, paid.status === 200);

  // 3. Live.
  const live = await waitFor("live", async () => {
    const r = await call(sender, "GET", `/api/packets/${id}`);
    return r.json.status === "live" ? r.json : null;
  }, PLAN.fundWaitMs);
  if (!check("packet goes live", "status live", live.value ? `live after ${live.ms} ms` : "timeout", !!live.value)) return false;
  check(
    "funding payment recorded",
    "Success + settle ms",
    `${live.value!.owner?.demo?.payment?.status} ${live.value!.owner?.demo?.payment?.settleMs} ms`,
    live.value!.owner?.demo?.payment?.status === "Success",
  );
  const publicView = await call(null, "GET", `/api/packets/${id}`);
  check(
    "public view hides invoice & seed",
    "owner null, no seed_secret",
    `owner=${JSON.stringify(publicView.json.owner)}`,
    publicView.json.owner === null && !JSON.stringify(publicView.json).includes("seed_secret"),
  );

  // 4. More people than shares open it at once.
  const jars = Array.from({ length: PLAN.openers }, (_, i) => new Jar(`guest${i + 1}`));
  const claims = await Promise.all(jars.map((jar, i) => call(jar, "POST", `/api/packets/${id}/claim`, { name: `Guest${i + 1}` })));
  const wins = claims.map((c, i) => ({ ...c, jar: jars[i]! })).filter((c) => c.status === 200);
  const allOpened = claims.filter((c) => c.status === 409 && c.json.error === "all_opened");
  const sum = wins.reduce((s, c) => s + BigInt(c.json.amountShannons as string), 0n);
  const extra = PLAN.openers - PLAN.count;
  check(`${PLAN.openers} concurrent opens`, `${PLAN.count} x 200`, `${wins.length} x 200`, wins.length === PLAN.count);
  check(`the other ${extra}`, `${extra} x all_opened`, `${allOpened.length} x all_opened`, allOpened.length === extra);
  check("amounts sum to total", `${PLAN.totalCkb} CKB`, `${ckb(sum)} CKB`, sum === PLAN.totalShannons);
  check(
    "every share >= 0.01 CKB",
    "min >= 0.01",
    `min ${wins.length ? ckb(wins.map((w) => BigInt(w.json.amountShannons)).reduce((a, b) => (a < b ? a : b))) : "-"}`,
    wins.every((w) => BigInt(w.json.amountShannons) >= 1_000_000n),
  );
  check("pocket cookies", `${PLAN.openers} jars got packet_pocket`, `${jars.filter((j) => j.cookies.has("packet_pocket")).length}`, jars.every((j) => j.cookies.has("packet_pocket")));

  const after = await call(null, "GET", `/api/packets/${id}`);
  check(
    "packet exhausted",
    `exhausted, ${PLAN.count} opened, 1 luckiest`,
    `${after.json.status}, ${after.json.openedCount} opened, ${after.json.claims?.filter((c: Json) => c.luckiest).length} luckiest`,
    after.json.status === "exhausted" && after.json.openedCount === PLAN.count && after.json.claims?.filter((c: Json) => c.luckiest).length === 1,
  );

  // mock: the first winner; live: the luckiest, so the 1 CKB cash-out fits.
  const winner =
    MODE === "live"
      ? wins.reduce<(typeof wins)[number] | undefined>(
          (best, w) => (!best || BigInt(w.json.amountShannons) > BigInt(best.json.amountShannons) ? w : best),
          undefined,
        )
      : wins[0];
  if (!winner) return false;
  const again = await call(winner.jar, "POST", `/api/packets/${id}/claim`, { name: "Again" });
  check(
    "re-open by same pocket",
    `409 already_claimed ${winner.json.amountCkb}`,
    `${again.status} ${again.json.error} ${again.json.amountCkb}`,
    again.status === 409 && again.json.error === "already_claimed" && again.json.amountShannons === winner.json.amountShannons,
  );

  // 5. Cash out one pocket to the demo receiver.
  const pocket = await call(winner.jar, "GET", "/api/pocket");
  check("pocket balance", `${winner.json.amountCkb} CKB`, `${pocket.json.balanceCkb} CKB`, pocket.json.balanceShannons === winner.json.amountShannons);
  const cashoutCkb = PLAN.cashoutCkb === "all" ? (pocket.json.balanceCkb as string) : PLAN.cashoutCkb;
  const cashoutShannons = PLAN.cashoutCkb === "all" ? BigInt(pocket.json.balanceShannons) : BigInt(PLAN.cashoutCkb) * CKB;
  const expectedLeft = BigInt(pocket.json.balanceShannons) - cashoutShannons;
  const cashout = await call(winner.jar, "POST", "/api/pocket/cashout", { toDemoReceiver: true, amountCkb: cashoutCkb });
  if (!check("cash-out to demo receiver", "200", `${cashout.status} ${cashout.json.status ?? cashout.json.error}`, cashout.status === 200))
    return false;
  const settled = await waitFor("cash-out success", async () => {
    const r = await call(winner.jar, "GET", "/api/pocket");
    const c = (r.json.cashouts as Json[] | undefined)?.find((x) => x.id === cashout.json.paymentId);
    return c && (c.status === "Success" || c.status === "Failed") ? { c, balance: r.json.balanceShannons as string } : null;
  }, PLAN.settleWaitMs);
  check(
    "cash-out settles",
    "Success",
    settled.value ? `${settled.value.c.status} (node ${settled.value.c.settleMs} ms, seen after ${settled.ms} ms)` : "timeout",
    settled.value?.c.status === "Success",
  );
  check(
    PLAN.cashoutCkb === "all" ? "pocket emptied" : `pocket down by ${PLAN.cashoutCkb} CKB`,
    `${ckb(expectedLeft)} CKB`,
    `${settled.value ? ckb(BigInt(settled.value.balance)) : "?"} CKB`,
    settled.value?.balance === expectedLeft.toString(),
  );

  // 6. The same invoice again must be refused.
  const replay = await call(winner.jar, "POST", "/api/pocket/cashout", { invoice: cashout.json.invoice });
  check(
    "same invoice again",
    "409 invoice_already_used",
    `${replay.status} ${replay.json.error ?? replay.json.status}`,
    replay.status === 409 && replay.json.error === "invoice_already_used",
  );

  // 7. Activity strip shows it, with no pocket ids or names.
  const activity = await call(null, "GET", "/api/activity");
  const items = (activity.json.items as Json[]) ?? [];
  const text = JSON.stringify(activity.json);
  check(
    "activity feed",
    "cashout + fund_packet Success, no names/ids",
    `${items.filter((i) => i.status === "Success").length} settled of ${items.length}`,
    items.some((i) => i.purpose === "cashout" && i.status === "Success") &&
      items.some((i) => i.purpose === "fund_packet" && i.status === "Success") &&
      !text.includes("Guest") &&
      !text.includes(winner.jar.cookies.get("packet_pocket")!),
  );

  // 8. T9: the private pocket link moves a pocket to another browser; a bad link learns nothing.
  const token = winner.jar.cookies.get("packet_pocket")!;
  const link = await call(winner.jar, "GET", "/api/pocket/link");
  const linkPath = String(link.json.path ?? "");
  check(
    "pocket link",
    "/pocket/restore#<token>, no query",
    `${link.status} ${linkPath.replace(token, "<token>")}`,
    link.status === 200 && linkPath === `/pocket/restore#${token}` && !linkPath.includes("?"),
  );
  const phone = new Jar("Phone browser");
  const bad = await call(phone, "POST", "/api/pocket/restore", { token: "x".repeat(43) });
  check("restore with a bad token", "404 invalid_link only", `${bad.status} ${JSON.stringify(bad.json)}`, bad.status === 404 && JSON.stringify(bad.json) === '{"error":"invalid_link"}');
  const restored = await call(phone, "POST", "/api/pocket/restore", { token });
  const phonePocket = await call(phone, "GET", "/api/pocket");
  check(
    "restore in a fresh browser",
    `200, same pocket (${ckb(expectedLeft)} CKB)`,
    `${restored.status} ${restored.json.outcome ?? restored.json.error}, ${phonePocket.json.balanceCkb} CKB`,
    restored.status === 200 && phone.cookies.get("packet_pocket") === token && phonePocket.json.balanceShannons === expectedLeft.toString(),
  );
  const other = wins.find((w) => w !== winner);
  if (other) {
    const conflict = await call(other.jar, "POST", "/api/pocket/restore", { token });
    check(
      "restore over a different pocket",
      "409 pocket_conflict, cookie kept",
      `${conflict.status} ${conflict.json.error}`,
      conflict.status === 409 && conflict.json.error === "pocket_conflict" && other.jar.cookies.get("packet_pocket") !== token,
    );
  }

  // 9. T9: big screen page renders.
  const screenRes = await fetch(`${BASE}/p/${id}/screen`, { headers: { "x-forwarded-for": RUN_IP } });
  check("big screen page", "200 html", `${screenRes.status} ${screenRes.headers.get("content-type")}`, screenRes.status === 200 && (screenRes.headers.get("content-type") ?? "").includes("text/html"));

  return rows.every((r) => r.ok);
}

function printTable(): void {
  const head = { step: "step", expected: "expected", actual: "actual", ok: "" };
  const w = {
    step: Math.max(head.step.length, ...rows.map((r) => r.step.length)),
    expected: Math.max(head.expected.length, ...rows.map((r) => r.expected.length)),
    actual: Math.max(head.actual.length, ...rows.map((r) => r.actual.length)),
  };
  const line = (s: string, e: string, a: string, ok: string) =>
    `| ${s.padEnd(w.step)} | ${e.padEnd(w.expected)} | ${a.padEnd(w.actual)} | ${ok.padEnd(4)} |`;
  const sep = `|${"-".repeat(w.step + 2)}|${"-".repeat(w.expected + 2)}|${"-".repeat(w.actual + 2)}|------|`;
  console.log(line(head.step, head.expected, head.actual, "ok"));
  console.log(sep);
  for (const r of rows) console.log(line(r.step, r.expected, r.actual, r.ok ? "PASS" : "FAIL"));
}

main()
  .catch((err: unknown) => {
    check("unexpected error", "none", String(err instanceof Error ? err.stack : err), false);
    return false;
  })
  .then((ok) => {
    printTable();
    const passed = rows.filter((r) => r.ok).length;
    console.log(`\n${ok ? "PASS" : "FAIL"} (${passed}/${rows.length} checks)`);
    process.exit(ok ? 0 : 1);
  });

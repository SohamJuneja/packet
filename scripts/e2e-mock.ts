/**
 * End-to-end check against a running server in mock mode. Starts nothing itself.
 *
 *   FIBER_MODE=mock pnpm build && pnpm start        # in one terminal
 *   node scripts/e2e-mock.ts                        # in another (BASE_URL defaults to http://localhost:3000)
 *
 * Steps: create an 88 CKB, 8-share lucky packet; pay it with the demo wallet; wait for live; open it from 12
 * separate cookie jars (expect 8 amounts summing to 88 CKB and 4 all_opened); cash one pocket out to the demo
 * receiver and wait for Success; try the same invoice again and expect a refusal. Prints a table and PASS/FAIL.
 */

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const CKB = 100_000_000n;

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
  console.log(`Packet e2e (mock) against ${BASE}\n`);

  // 0. Server up and in mock mode.
  let mode = "";
  try {
    mode = (await call(null, "GET", "/api/activity")).json.mode;
  } catch (err) {
    check("server reachable", BASE, `unreachable: ${(err as Error).message}`, false);
    return false;
  }
  if (!check("server in mock mode", "mock", String(mode), mode === "mock")) return false;

  // 1. Create.
  const sender = new Jar("sender");
  const created = await call(sender, "POST", "/api/packets", {
    theme: "hongbao",
    totalCkb: "88",
    count: 8,
    splitMode: "lucky",
    senderName: "E2E Sender",
    message: "Gong xi fa cai",
  });
  const id = created.json.id as string | undefined;
  if (!check("create 88 CKB x 8 lucky", "201 + id", `${created.status} ${id ?? created.json.error}`, created.status === 201 && !!id))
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
  });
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

  // 4. Twelve people open it at once.
  const jars = Array.from({ length: 12 }, (_, i) => new Jar(`guest${i + 1}`));
  const claims = await Promise.all(jars.map((jar, i) => call(jar, "POST", `/api/packets/${id}/claim`, { name: `Guest${i + 1}` })));
  const wins = claims.map((c, i) => ({ ...c, jar: jars[i]! })).filter((c) => c.status === 200);
  const allOpened = claims.filter((c) => c.status === 409 && c.json.error === "all_opened");
  const sum = wins.reduce((s, c) => s + BigInt(c.json.amountShannons as string), 0n);
  check("12 concurrent opens", "8 x 200", `${wins.length} x 200`, wins.length === 8);
  check("the other 4", "4 x all_opened", `${allOpened.length} x all_opened`, allOpened.length === 4);
  check("amounts sum to total", "88 CKB", `${ckb(sum)} CKB`, sum === 88n * CKB);
  check(
    "every share >= 0.01 CKB",
    "min >= 0.01",
    `min ${wins.length ? ckb(wins.map((w) => BigInt(w.json.amountShannons)).reduce((a, b) => (a < b ? a : b))) : "-"}`,
    wins.every((w) => BigInt(w.json.amountShannons) >= 1_000_000n),
  );
  check("pocket cookies", "12 jars got packet_pocket", `${jars.filter((j) => j.cookies.has("packet_pocket")).length}`, jars.every((j) => j.cookies.has("packet_pocket")));

  const after = await call(null, "GET", `/api/packets/${id}`);
  check(
    "packet exhausted",
    "exhausted, 8 opened, 1 luckiest",
    `${after.json.status}, ${after.json.openedCount} opened, ${after.json.claims?.filter((c: Json) => c.luckiest).length} luckiest`,
    after.json.status === "exhausted" && after.json.openedCount === 8 && after.json.claims?.filter((c: Json) => c.luckiest).length === 1,
  );

  const winner = wins[0];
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
  const cashout = await call(winner.jar, "POST", "/api/pocket/cashout", { toDemoReceiver: true, amountCkb: pocket.json.balanceCkb });
  if (!check("cash-out to demo receiver", "200", `${cashout.status} ${cashout.json.status ?? cashout.json.error}`, cashout.status === 200))
    return false;
  const settled = await waitFor("cash-out success", async () => {
    const r = await call(winner.jar, "GET", "/api/pocket");
    const c = (r.json.cashouts as Json[] | undefined)?.find((x) => x.id === cashout.json.paymentId);
    return c && (c.status === "Success" || c.status === "Failed") ? { c, balance: r.json.balanceShannons as string } : null;
  });
  check(
    "cash-out settles",
    "Success",
    settled.value ? `${settled.value.c.status} (node ${settled.value.c.settleMs} ms, seen after ${settled.ms} ms)` : "timeout",
    settled.value?.c.status === "Success",
  );
  check("pocket emptied", "0 CKB", `${settled.value ? ckb(BigInt(settled.value.balance)) : "?"} CKB`, settled.value?.balance === "0");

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

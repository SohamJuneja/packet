import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, newPacket, override, randomToken, type Harness } from "@/test/harness";
import { FiberRpcError, type Payment } from "./fiber/client";
import { MockFiberClient } from "./fiber/mock";
import { sha256Hex } from "./ids";
import { claimPacket, payDemo } from "./packets";
import { recentActivity, type PaymentRow } from "./payments";
import { failAndReverse, pocketView, reconcileCashout, requestCashout } from "./pocket";
import { tick } from "./worker";

let h: Harness;
let token: string;

/** A pocket holding exactly 10 CKB (equal split of a 20 CKB, 2-share packet). */
beforeEach(async () => {
  vi.useFakeTimers();
  h = makeHarness();
  const { id, ownerToken } = await newPacket(h, { totalShannons: 20n * CKB, count: 2, splitMode: "equal" });
  await payDemo(h, id, ownerToken);
  await vi.advanceTimersByTimeAsync(450);
  await tick(h);
  token = randomToken();
  const claim = await claimPacket(h, id, token, "Ana");
  expect(claim).toMatchObject({ ok: true, amountShannons: 10n * CKB });
});

afterEach(() => {
  // The ledger always explains the balance exactly.
  for (const p of h.db.prepare("SELECT id, balance_shannons FROM pockets").all() as { id: string; balance_shannons: string }[]) {
    const rows = h.db.prepare("SELECT amount_shannons FROM ledger WHERE pocket_id = ?").all(p.id) as { amount_shannons: string }[];
    expect(rows.reduce((s, r) => s + BigInt(r.amount_shannons), 0n)).toBe(BigInt(p.balance_shannons));
    expect(BigInt(p.balance_shannons) >= 0n).toBe(true);
  }
  h.close();
  vi.useRealTimers();
});

const balance = () =>
  BigInt((h.db.prepare("SELECT balance_shannons FROM pockets WHERE id = ?").get(sha256Hex(token)) as { balance_shannons: string }).balance_shannons);
const cashouts = () =>
  h.db.prepare("SELECT * FROM payments WHERE purpose = 'cashout' ORDER BY created_at").all() as unknown as PaymentRow[];
const reversals = () =>
  (h.db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'cashout_reversal'").get() as { n: number }).n;
const receiverInvoice = (ckb: bigint) =>
  h.receiver.newInvoice({ amount: ckb * CKB, description: "test", expirySeconds: 600n });

const rpc = (method: string) => new FiberRpcError("refused", { kind: "rpc", method, code: -32000 });
const timeout = (method: string) => new FiberRpcError("timed out", { kind: "timeout", method });

describe("cash-out to the demo receiver", () => {
  it("debits first, pays from the hub, and records Success with the node's settle time", async () => {
    const res = await requestCashout(h, token, { toDemoReceiver: true, amountCkb: "4" });
    expect(res).toMatchObject({ ok: true, amountShannons: 4n * CKB });
    expect(balance()).toBe(6n * CKB);
    expect(cashouts()).toMatchObject([{ node: "hub", status: "Created", amount_shannons: (4n * CKB).toString() }]);

    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    const [row] = cashouts();
    expect(row!.status).toBe("Success");
    expect(row!.settle_ms).toBeGreaterThanOrEqual(200);
    expect(row!.settle_ms).toBeLessThanOrEqual(400);
    expect(balance()).toBe(6n * CKB);
    expect((await h.receiver.getInvoice(row!.payment_hash)).status).toBe("Paid");

    const view = pocketView(h, token);
    expect(view.balanceCkb).toBe("6");
    expect(view.pending).toBeNull();
    expect(view.history.map((x) => x.signed)).toEqual(["-4", "+10"]);
  });

  it("rejects bad amounts without making an invoice", async () => {
    for (const amountCkb of ["0", "-1", "abc", "", "10.000000001"]) {
      expect(await requestCashout(h, token, { toDemoReceiver: true, amountCkb })).toEqual({ ok: false, code: "invalid_amount" });
    }
    expect(await requestCashout(h, token, { toDemoReceiver: true, amountCkb: "10.01" })).toEqual({
      ok: false,
      code: "insufficient_balance",
    });
    expect(balance()).toBe(10n * CKB);
  });
});

describe("cash-out to a pasted invoice", () => {
  it("pays it", async () => {
    const inv = await receiverInvoice(3n);
    const res = await requestCashout(h, token, { invoice: inv.address });
    expect(res).toMatchObject({ ok: true, paymentHash: inv.paymentHash, amountShannons: 3n * CKB });
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    expect(cashouts()[0]!.status).toBe("Success");
    expect(balance()).toBe(7n * CKB);
  });

  it("refuses a double cash-out of the same invoice, pending or settled", async () => {
    const inv = await receiverInvoice(2n);
    expect((await requestCashout(h, token, { invoice: inv.address })).ok).toBe(true);
    expect(await requestCashout(h, token, { invoice: inv.address })).toEqual({ ok: false, code: "invoice_already_used" });
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    expect(await requestCashout(h, token, { invoice: inv.address })).toEqual({ ok: false, code: "invoice_already_used" });
    expect(cashouts()).toHaveLength(1);
    expect(balance()).toBe(8n * CKB);
  });

  it("two simultaneous requests for one invoice spend once", async () => {
    const inv = await receiverInvoice(2n);
    const results = await Promise.all([
      requestCashout(h, token, { invoice: inv.address }),
      requestCashout(h, token, { invoice: inv.address }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(cashouts()).toHaveLength(1);
    expect(balance()).toBe(8n * CKB);
  });

  it("allows only one pending cash-out per pocket", async () => {
    const a = await receiverInvoice(1n);
    const b = await receiverInvoice(1n);
    expect((await requestCashout(h, token, { invoice: a.address })).ok).toBe(true);
    expect(await requestCashout(h, token, { invoice: b.address })).toEqual({ ok: false, code: "cashout_pending" });
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    expect((await requestCashout(h, token, { invoice: b.address })).ok).toBe(true);
    expect(balance()).toBe(8n * CKB);
  });

  it("rejects the wrong currency, unparseable invoices, no pocket, and too much", async () => {
    const mainnet = await h.receiver.newInvoice({ amount: CKB, description: "x", expirySeconds: 600n, currency: "Fibb" });
    expect(await requestCashout(h, token, { invoice: mainnet.address })).toEqual({ ok: false, code: "wrong_currency" });
    expect(await requestCashout(h, token, { invoice: "fibt1garbage" })).toEqual({ ok: false, code: "invalid_invoice" });
    expect(await requestCashout(h, token, {})).toEqual({ ok: false, code: "invalid_request" });
    expect(await requestCashout(h, randomToken(), { invoice: (await receiverInvoice(1n)).address })).toEqual({
      ok: false,
      code: "no_pocket",
    });
    expect(await requestCashout(h, undefined, { invoice: (await receiverInvoice(1n)).address })).toEqual({
      ok: false,
      code: "no_pocket",
    });
    expect(await requestCashout(h, token, { invoice: (await receiverInvoice(11n)).address })).toEqual({
      ok: false,
      code: "insufficient_balance",
    });
    expect(cashouts()).toEqual([]);
    expect(balance()).toBe(10n * CKB);
  });

  it("rejects invoices with no amount or a zero amount", async () => {
    const inv = await receiverInvoice(1n);
    const noAmount = override(h.hub, { parseInvoice: async () => ({ ...inv, amount: null }) });
    const zero = override(h.hub, { parseInvoice: async () => ({ ...inv, amount: 0n }) });
    expect(await requestCashout({ ...h, hub: noAmount }, token, { invoice: inv.address })).toEqual({
      ok: false,
      code: "missing_amount",
    });
    expect(await requestCashout({ ...h, hub: zero }, token, { invoice: inv.address })).toEqual({ ok: false, code: "zero_amount" });
    expect(cashouts()).toEqual([]);
  });

  it("refuses with no_route when the dry run finds no path, and spends nothing", async () => {
    const carol = new MockFiberClient("carol", h.registry); // carol is offline in the mock network
    const inv = await carol.newInvoice({ amount: CKB, description: "x", expirySeconds: 600n });
    expect(await requestCashout(h, token, { invoice: inv.address })).toEqual({ ok: false, code: "no_route" });
    expect(cashouts()).toEqual([]);
    expect(balance()).toBe(10n * CKB);
  });

  it("refuses with node_unavailable when the hub cannot be reached for the dry run", async () => {
    const down = override(h.hub, {
      sendPayment: async () => {
        throw timeout("send_payment");
      },
    });
    expect(await requestCashout({ ...h, hub: down }, token, { invoice: (await receiverInvoice(1n)).address })).toEqual({
      ok: false,
      code: "node_unavailable",
    });
    expect(balance()).toBe(10n * CKB);
  });
});

describe("failures and timeouts", () => {
  it("a Failed payment re-credits exactly once, even if the worker sees it twice", async () => {
    const inv = await receiverInvoice(3n);
    const res = await requestCashout(h, token, { invoice: inv.address });
    expect(res.ok).toBe(true);
    await h.receiver.cancelInvoice(inv.paymentHash); // the mock fails in-flight payments to cancelled invoices
    await vi.advanceTimersByTimeAsync(450);

    const row = cashouts()[0]!;
    await Promise.all([tick(h), tick(h), reconcileCashout(h, row), reconcileCashout(h, row)]);
    await tick(h);
    expect(failAndReverse(h, row.id, "again")).toBe(false);

    expect(cashouts()[0]!.status).toBe("Failed");
    expect(reversals()).toBe(1);
    expect(balance()).toBe(10n * CKB);
  });

  it("a node that keeps reporting Failed is reversed once", async () => {
    const failed = (hash: string): Payment => ({
      paymentHash: hash,
      preimage: null,
      status: "Failed",
      createdAt: 0n,
      lastUpdatedAt: 0n,
      failedError: "no luck",
      fee: 0n,
    });
    let sent = "";
    const flaky = override(h.hub, {
      sendPayment: async (p) => {
        if (p.dryRun) return h.hub.sendPayment(p);
        sent = (await h.hub.parseInvoice(p.invoice)).paymentHash;
        return { ...failed(sent), status: "Created" };
      },
      getPayment: async (hash) => failed(hash),
    });
    const deps = { ...h, hub: flaky };
    expect((await requestCashout(deps, token, { invoice: (await receiverInvoice(5n)).address })).ok).toBe(true);
    expect(balance()).toBe(5n * CKB);
    for (let i = 0; i < 3; i++) await tick(deps);
    expect(sent).not.toBe("");
    expect(reversals()).toBe(1);
    expect(balance()).toBe(10n * CKB);
    expect(cashouts()[0]).toMatchObject({ status: "Failed", error: "no luck" });
  });

  it("a send_payment timeout does not re-credit; the payment stays pending while the node does not know it", async () => {
    const slow = override(h.hub, {
      sendPayment: async (p) => {
        if (p.dryRun) return h.hub.sendPayment(p);
        throw timeout("send_payment");
      },
    });
    const deps = { ...h, hub: slow };
    const res = await requestCashout(deps, token, { invoice: (await receiverInvoice(4n)).address });
    expect(res).toMatchObject({ ok: true, status: "Created" });
    for (let i = 0; i < 5; i++) {
      await vi.advanceTimersByTimeAsync(1000);
      await tick(deps);
    }
    expect(cashouts()[0]!.status).toBe("Created");
    expect(reversals()).toBe(0);
    expect(balance()).toBe(6n * CKB);
    expect(pocketView(h, token).pending).not.toBeNull();
  });

  it("a send_payment timeout after the node accepted it ends in Success, not a refund", async () => {
    const slow = override(h.hub, {
      sendPayment: async (p) => {
        await h.hub.sendPayment(p);
        if (!p.dryRun) throw timeout("send_payment");
        return h.hub.sendPayment(p);
      },
    });
    const deps = { ...h, hub: slow };
    expect((await requestCashout(deps, token, { invoice: (await receiverInvoice(4n)).address })).ok).toBe(true);
    await vi.advanceTimersByTimeAsync(450);
    await tick(deps);
    expect(cashouts()[0]!.status).toBe("Success");
    expect(reversals()).toBe(0);
    expect(balance()).toBe(6n * CKB);
  });

  it("an RPC refusal from send_payment re-credits only after the node confirms it has no such payment", async () => {
    const refusing = override(h.hub, {
      sendPayment: async (p) => {
        if (p.dryRun) return h.hub.sendPayment(p);
        throw rpc("send_payment");
      },
    });
    const res = await requestCashout({ ...h, hub: refusing }, token, { invoice: (await receiverInvoice(4n)).address });
    expect(res).toMatchObject({ ok: true, status: "Failed" });
    expect(reversals()).toBe(1);
    expect(balance()).toBe(10n * CKB);
  });

  it("an RPC refusal while get_payment is unreachable leaves it pending (no refund yet)", async () => {
    const refusing = override(h.hub, {
      sendPayment: async (p) => {
        if (p.dryRun) return h.hub.sendPayment(p);
        throw rpc("send_payment");
      },
      getPayment: async () => {
        throw timeout("get_payment");
      },
    });
    const res = await requestCashout({ ...h, hub: refusing }, token, { invoice: (await receiverInvoice(4n)).address });
    expect(res).toMatchObject({ ok: true, status: "Created" });
    expect(reversals()).toBe(0);
    expect(balance()).toBe(6n * CKB);
  });
});

describe("activity", () => {
  it("lists recent payments without pocket ids, names or invoices", async () => {
    const inv = await receiverInvoice(1n);
    await requestCashout(h, token, { invoice: inv.address });
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    const items = recentActivity(h.db);
    expect(items.map((i) => i.purpose)).toEqual(["cashout", "fund_packet"]);
    expect(items[0]).toMatchObject({ status: "Success", amountShannons: CKB.toString() });
    const text = JSON.stringify(items);
    expect(text).not.toContain(sha256Hex(token));
    expect(text).not.toContain("Ana");
    expect(text).not.toContain(inv.address);
  });
});

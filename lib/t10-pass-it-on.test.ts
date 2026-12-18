import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, packetInput, randomToken, type Harness } from "@/test/harness";
import { sha256Hex } from "./ids";
import {
  PACKET_LIFETIME_MS,
  claimPacket,
  createPacket,
  expirePacket,
  fundFromPocket,
  getPacketRow,
  markFunded,
  myPackets,
  packetView,
  pocketFundPrecheck,
} from "./packets";
import { pocketView } from "./pocket";
import { THANKS_LIMIT } from "./rate-limit";
import { computeFiberStats } from "./stats";
import { sayThanks, validateThanks } from "./thanks";
import { THANKS_EDIT_MS, THANKS_MAX } from "./thanks-rules";

let h: Harness;
beforeEach(() => {
  vi.useFakeTimers();
  h = makeHarness();
});
afterEach(() => {
  h.close();
  vi.useRealTimers();
});

const balance = (token: string) => BigInt(pocketView(h, token).balanceShannons);
const ledgerOf = (token: string, kind: string) =>
  h.db.prepare("SELECT amount_shannons, ref FROM ledger WHERE pocket_id = ? AND kind = ?").all(sha256Hex(token), kind);

/** A pocket that opened a share worth exactly `ckb` CKB (a one-share Fiber-funded packet). */
async function openerWith(ckb: bigint): Promise<string> {
  const { id } = await createPacket(h, packetInput({ totalShannons: ckb * CKB, count: 1 }));
  expect(markFunded(h, id)).toBe(true);
  const token = randomToken();
  const res = await claimPacket(h, id, token, "Ana");
  expect(res.ok).toBe(true);
  return token;
}

describe("Pass it on: funding a packet from a pocket", () => {
  it("debits the pocket and makes the packet live in one move, with shares as usual", async () => {
    const ana = await openerWith(20n);
    const { id } = await createPacket(h, packetInput({ totalShannons: 12n * CKB, count: 4, splitMode: "lucky" }), ana);
    expect(await fundFromPocket(h, id, ana)).toEqual({ ok: true });

    const row = getPacketRow(h.db, id)!;
    expect(row.status).toBe("live");
    expect(row.funding_source).toBe("pocket");
    expect(row.funded_at).not.toBeNull();
    expect(balance(ana)).toBe(8n * CKB);
    expect(ledgerOf(ana, "pocket_fund")).toEqual([{ amount_shannons: (-12n * CKB).toString(), ref: id }]);
    const shares = h.db.prepare("SELECT amount_shannons FROM packet_shares WHERE packet_id = ?").all(id) as { amount_shannons: string }[];
    expect(shares).toHaveLength(4);
    expect(shares.reduce((s, r) => s + BigInt(r.amount_shannons), 0n)).toBe(12n * CKB);
    // no Fiber payment row of any kind was written for it
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM payments WHERE packet_id = ?").get(id)).toEqual({ n: 0 });
    expect(packetView(h, row, {}).fundingSource).toBe("pocket");
    // the pocket history names the debit for what it is
    expect(pocketView(h, ana).history[0]).toMatchObject({ kind: "pocket_fund", signed: "-12", label: "Passed on as a new Packet (no Fiber payment)" });
    // someone can open it like any packet
    expect((await claimPacket(h, id, randomToken(), "Bo")).ok).toBe(true);
  });

  it("happens exactly once, however many times it is asked", async () => {
    const ana = await openerWith(30n);
    const { id } = await createPacket(h, packetInput({ totalShannons: 10n * CKB, count: 2 }), ana);
    const results = await Promise.all([fundFromPocket(h, id, ana), fundFromPocket(h, id, ana), fundFromPocket(h, id, ana)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([
      { ok: false, code: "not_awaiting_funding" },
      { ok: false, code: "not_awaiting_funding" },
    ]);
    expect(await fundFromPocket(h, id, ana)).toEqual({ ok: false, code: "not_awaiting_funding" });
    expect(balance(ana)).toBe(20n * CKB);
    expect(ledgerOf(ana, "pocket_fund")).toHaveLength(1);
    // the database itself refuses a second pocket_fund row for the same packet
    expect(() =>
      h.db
        .prepare("INSERT INTO ledger (pocket_id, kind, amount_shannons, ref, created_at) VALUES (?, 'pocket_fund', '-1', ?, 1)")
        .run(sha256Hex(ana), id),
    ).toThrow(/UNIQUE/);
  });

  it("refuses when the balance is too low, and changes nothing", async () => {
    const ana = await openerWith(5n);
    expect(pocketFundPrecheck(h, ana, 6n * CKB)).toBe("insufficient_balance");
    expect(pocketFundPrecheck(h, ana, 5n * CKB)).toBeNull();
    const { id } = await createPacket(h, packetInput({ totalShannons: 6n * CKB, count: 2 }), ana);
    expect(await fundFromPocket(h, id, ana)).toEqual({ ok: false, code: "insufficient_balance" });
    expect(getPacketRow(h.db, id)!.status).toBe("awaiting_funding");
    expect(balance(ana)).toBe(5n * CKB);
    expect(ledgerOf(ana, "pocket_fund")).toEqual([]);
  });

  it("is blocked while a cash-out is pending", async () => {
    const ana = await openerWith(20n);
    h.db
      .prepare(
        `INSERT INTO payments (id, purpose, node, payment_hash, amount_shannons, status, pocket_id, created_at)
         VALUES ('c1', 'cashout', 'hub', '0xabc', '100000000', 'Inflight', ?, 1)`,
      )
      .run(sha256Hex(ana));
    expect(pocketFundPrecheck(h, ana, 1n * CKB)).toBe("cashout_pending");
    const { id } = await createPacket(h, packetInput({ totalShannons: 1n * CKB, count: 1 }), ana);
    expect(await fundFromPocket(h, id, ana)).toEqual({ ok: false, code: "cashout_pending" });
    expect(getPacketRow(h.db, id)!.status).toBe("awaiting_funding");
    expect(balance(ana)).toBe(20n * CKB);
  });

  it("only the creator's own pocket can fund it", async () => {
    const ana = await openerWith(20n);
    const bo = await openerWith(20n);
    const { id } = await createPacket(h, packetInput({ totalShannons: 2n * CKB, count: 1 }), ana);
    expect(await fundFromPocket(h, id, bo)).toEqual({ ok: false, code: "not_owner_pocket" });
    expect(await fundFromPocket(h, id, undefined)).toEqual({ ok: false, code: "no_pocket" });
    expect(balance(bo)).toBe(20n * CKB);
  });

  it("refunds unopened shares to the creator's pocket on expiry, as today", async () => {
    const ana = await openerWith(30n);
    const { id } = await createPacket(h, packetInput({ totalShannons: 30n * CKB, count: 3, splitMode: "equal" }), ana);
    await fundFromPocket(h, id, ana);
    expect(balance(ana)).toBe(0n);
    await claimPacket(h, id, randomToken(), "Bo");
    vi.setSystemTime(Date.now() + PACKET_LIFETIME_MS);
    expect(expirePacket(h, id)).toBe(20n * CKB);
    expect(expirePacket(h, id)).toBe(0n);
    expect(balance(ana)).toBe(20n * CKB);
    expect(myPackets(h, ana)).toEqual([
      expect.objectContaining({ id, status: "expired", openedCount: 1, fundingSource: "pocket", refund: { shares: 2, amountCkb: "20.00" } }),
    ]);
  });
});

describe("Pass it on in the /how stats", () => {
  it("is not counted as a Fiber payment, and is counted on its own", async () => {
    const ana = await openerWith(20n); // one Fiber-funded packet (the one Ana opened), no payment rows in tests
    const before = computeFiberStats(h.db, Date.now());
    vi.setSystemTime(Date.now() + 1000);
    const { id } = await createPacket(h, packetInput({ totalShannons: 10n * CKB, count: 2 }), ana);
    await fundFromPocket(h, id, ana);
    const after = computeFiberStats(h.db, Date.now());
    expect(after.packetsFunded).toBe(before.packetsFunded);
    expect(after.paymentsSettled).toBe(before.paymentsSettled);
    expect(after.ckbMoved).toBe(before.ckbMoved);
    expect(after.packetsPassedOn).toBe(before.packetsPassedOn + 1);
    expect(after.openersPassedOn).toBe(1);
  });

  it("counts openers who later sent a funded packet, once each", async () => {
    const ana = await openerWith(40n);
    const bo = await openerWith(5n); // opens but never sends
    vi.setSystemTime(Date.now() + 1000);
    for (let i = 0; i < 2; i++) {
      const { id } = await createPacket(h, packetInput({ totalShannons: 5n * CKB, count: 1 }), ana);
      await fundFromPocket(h, id, ana);
    }
    // a packet Ana made but never funded does not count on its own
    await createPacket(h, packetInput({ totalShannons: 5n * CKB, count: 1 }), bo);
    expect(computeFiberStats(h.db, Date.now()).openersPassedOn).toBe(1);
  });
});

describe("thank-you notes", () => {
  async function opened(): Promise<{ id: string; token: string }> {
    const { id } = await createPacket(h, packetInput({ totalShannons: 10n * CKB, count: 2 }));
    markFunded(h, id);
    const token = randomToken();
    await claimPacket(h, id, token, "Ana");
    return { id, token };
  }

  it("are 1 to 60 characters of plain text with control characters stripped", () => {
    expect(THANKS_MAX).toBe(60);
    expect(validateThanks("  Thank you!\n")).toEqual({ ok: true, value: "Thank you!" });
    expect(validateThanks("Thanks\u0000\u0007 Mei")).toEqual({ ok: true, value: "Thanks Mei" });
    expect(validateThanks("x".repeat(60))).toMatchObject({ ok: true });
    expect(validateThanks("🙏".repeat(60))).toMatchObject({ ok: true });
    expect(validateThanks("x".repeat(61))).toMatchObject({ ok: false, field: "thanks" });
    expect(validateThanks("")).toMatchObject({ ok: false });
    expect(validateThanks(7)).toMatchObject({ ok: false });
    expect(validateThanks("<img src=x onerror=alert(1)>")).toEqual({ ok: true, value: "<img src=x onerror=alert(1)>" });
  });

  it("one per claim, editable for 10 minutes, then fixed", async () => {
    const { id, token } = await opened();
    const first = sayThanks(h, id, token, "Thank you!");
    expect(first).toEqual({ ok: true, thanks: "Thank you!", editableUntil: Date.now() + THANKS_EDIT_MS });
    vi.setSystemTime(Date.now() + THANKS_EDIT_MS - 1000);
    expect(sayThanks(h, id, token, "Thank you, Mei!")).toMatchObject({ ok: true, thanks: "Thank you, Mei!" });
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM claims WHERE packet_id = ? AND thanks IS NOT NULL").get(id)).toEqual({ n: 1 });
    vi.setSystemTime(Date.now() + 1000);
    expect(sayThanks(h, id, token, "changed again")).toEqual({ ok: false, code: "thanks_locked" });

    const view = packetView(h, getPacketRow(h.db, id)!, { pocketToken: token });
    expect(view.claims[0]!.thanks).toBe("Thank you, Mei!");
    expect(view.you).toMatchObject({ claimed: true, thanks: "Thank you, Mei!" });
  });

  it("need a claim on that packet, and invalid text changes nothing", async () => {
    const { id, token } = await opened();
    expect(sayThanks(h, id, randomToken(), "hi")).toEqual({ ok: false, code: "not_claimed" });
    expect(sayThanks(h, id, undefined, "hi")).toEqual({ ok: false, code: "not_claimed" });
    expect(sayThanks(h, "nope", token, "hi")).toEqual({ ok: false, code: "not_claimed" });
    expect(sayThanks(h, id, token, "x".repeat(61))).toEqual({ ok: false, code: "invalid_thanks" });
    expect(packetView(h, getPacketRow(h.db, id)!, {}).claims[0]).not.toHaveProperty("thanks");
  });

  it("are rate limited and always rendered as text", () => {
    expect(THANKS_LIMIT).toEqual({ name: "thanks", max: 20, windowMs: 600_000 });
    for (const f of ["app/p/_Openers.tsx", "app/p/[id]/screen/_Screen.tsx", "app/p/_Thanks.tsx"]) {
      const src = readFileSync(f, "utf8");
      // the only raw HTML allowed is the QR code SVG that the qrcode library builds from the share link
      const raw = src.match(/dangerouslySetInnerHTML=\{\{[^}]*\}\}/g) ?? [];
      expect(raw, f).toEqual(raw.length ? ["dangerouslySetInnerHTML={{ __html: svg }}"] : []);
    }
    expect(readFileSync("app/p/_Openers.tsx", "utf8")).toContain("{c.thanks}");
    expect(readFileSync("app/p/[id]/screen/_Screen.tsx", "utf8")).toContain("{c.thanks}");
    expect(readFileSync("app/api/packets/[id]/thanks/route.ts", "utf8")).toContain("rateLimited(req, THANKS_LIMIT)");
  });
});

describe("honest labels", () => {
  it("say a pocket-funded packet needed no new Fiber payment wherever it shows", () => {
    const label = "Funded from a Packet pocket (no new Fiber payment needed)";
    expect(readFileSync("app/_ui/PassItOn.tsx", "utf8")).toContain(label);
    for (const f of ["app/p/[id]/fund/page.tsx", "app/p/[id]/_OpenPacket.tsx", "app/p/[id]/screen/_Screen.tsx", "app/pocket/_MyPackets.tsx"]) {
      expect(readFileSync(f, "utf8"), f).toContain("POCKET_FUNDED_LABEL");
    }
  });
});

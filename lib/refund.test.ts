import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, newOwnedPacket, newPacket, randomToken, type Harness } from "@/test/harness";
import { sha256Hex } from "./ids";
import { formatCkb2 } from "./money";
import {
  PACKET_LIFETIME_MS,
  claimPacket,
  expirePacket,
  getPacketRow,
  packetView,
  payDemo,
  reconcilePacket,
} from "./packets";
import { pocketView } from "./pocket";
import { tick } from "./worker";

let h: Harness;

beforeEach(() => {
  vi.useFakeTimers();
  h = makeHarness();
});

afterEach(() => {
  for (const p of h.db.prepare("SELECT id, balance_shannons FROM pockets").all() as { id: string; balance_shannons: string }[]) {
    const rows = h.db.prepare("SELECT amount_shannons FROM ledger WHERE pocket_id = ?").all(p.id) as { amount_shannons: string }[];
    expect(rows.reduce((s, r) => s + BigInt(r.amount_shannons), 0n)).toBe(BigInt(p.balance_shannons));
  }
  h.close();
  vi.useRealTimers();
  delete process.env.PACKET_TTL_MINUTES;
});

async function fund(id: string, ownerToken: string) {
  await payDemo(h, id, ownerToken);
  await vi.advanceTimersByTimeAsync(450);
  await tick(h);
  expect(getPacketRow(h.db, id)!.status).toBe("live");
}

const balanceOf = (token: string) =>
  BigInt(
    (h.db.prepare("SELECT balance_shannons FROM pockets WHERE id = ?").get(sha256Hex(token)) as { balance_shannons: string })
      .balance_shannons,
  );
const refundRows = (packetId: string) =>
  h.db.prepare("SELECT * FROM ledger WHERE kind = 'refund' AND ref = ?").all(packetId) as { amount_shannons: string }[];

describe("owner pocket", () => {
  it("creating a packet gives the creator a pocket and records it", async () => {
    const { id, ownerPocketToken } = await newOwnedPacket(h);
    const row = getPacketRow(h.db, id)!;
    expect(row.owner_pocket_id).toBe(sha256Hex(ownerPocketToken));
    expect(h.db.prepare("SELECT name, balance_shannons FROM pockets WHERE id = ?").get(row.owner_pocket_id)).toEqual({
      name: "Mei",
      balance_shannons: "0",
    });
  });

  it("reuses an existing pocket without touching its balance or name", async () => {
    const a = await newOwnedPacket(h, { totalShannons: 2n * CKB, count: 1 });
    await fund(a.id, a.ownerToken);
    await claimPacket(h, a.id, a.ownerPocketToken, "Mei-the-opener");
    const before = balanceOf(a.ownerPocketToken);

    const { createPacket } = await import("./packets");
    const { packetInput } = await import("@/test/harness");
    const b = await createPacket(h, packetInput({ senderName: "Someone else" }), a.ownerPocketToken);
    expect(getPacketRow(h.db, b.id)!.owner_pocket_id).toBe(sha256Hex(a.ownerPocketToken));
    expect(balanceOf(a.ownerPocketToken)).toBe(before);
    expect((h.db.prepare("SELECT name FROM pockets WHERE id = ?").get(sha256Hex(a.ownerPocketToken)) as { name: string }).name).toBe(
      "Mei-the-opener",
    );
  });
});

describe("refund of unopened shares", () => {
  it("credits the sum of unclaimed shares to the owner exactly once, however many paths see the expiry", async () => {
    const { id, ownerToken, ownerPocketToken } = await newOwnedPacket(h, { totalShannons: 30n * CKB, count: 3, splitMode: "equal" });
    await fund(id, ownerToken);
    await claimPacket(h, id, randomToken(), "Ana");

    vi.setSystemTime(Date.now() + PACKET_LIFETIME_MS);
    await Promise.all([
      tick(h),
      tick(h),
      reconcilePacket(h, id),
      claimPacket(h, id, randomToken(), "Late"),
      Promise.resolve().then(() => expirePacket(h, id)),
    ]);
    expirePacket(h, id);
    await tick(h);

    expect(getPacketRow(h.db, id)!.status).toBe("expired");
    expect(refundRows(id)).toEqual([expect.objectContaining({ amount_shannons: (20n * CKB).toString(), kind: "refund" })]);
    expect(balanceOf(ownerPocketToken)).toBe(20n * CKB);
    expect(h.db.prepare("SELECT idx, claimed, refunded FROM packet_shares WHERE packet_id = ? ORDER BY idx").all(id)).toEqual([
      { idx: 0, claimed: 1, refunded: 0 },
      { idx: 1, claimed: 0, refunded: 1 },
      { idx: 2, claimed: 0, refunded: 1 },
    ]);
  });

  it("a claim arriving after the deadline triggers the refund in its own transaction", async () => {
    const { id, ownerToken, ownerPocketToken } = await newOwnedPacket(h, { totalShannons: 10n * CKB, count: 2, splitMode: "equal" });
    await fund(id, ownerToken);
    vi.setSystemTime(Date.now() + PACKET_LIFETIME_MS);
    expect(await claimPacket(h, id, randomToken(), "Late")).toEqual({ ok: false, code: "expired" });
    expect(balanceOf(ownerPocketToken)).toBe(10n * CKB);
    expect(refundRows(id)).toHaveLength(1);
  });

  it("an exhausted packet refunds nothing", async () => {
    const { id, ownerToken, ownerPocketToken } = await newOwnedPacket(h, { totalShannons: 2n * CKB, count: 1 });
    await fund(id, ownerToken);
    await claimPacket(h, id, randomToken(), "Ana");
    vi.setSystemTime(Date.now() + PACKET_LIFETIME_MS);
    await tick(h);
    expect(getPacketRow(h.db, id)!.status).toBe("exhausted");
    expect(refundRows(id)).toEqual([]);
    expect(balanceOf(ownerPocketToken)).toBe(0n);
  });

  it("a packet made before owner pockets existed expires without a refund and keeps its shares unmarked", async () => {
    const { id, ownerToken } = await newPacket(h, { totalShannons: 10n * CKB, count: 2 });
    await fund(id, ownerToken);
    vi.setSystemTime(Date.now() + PACKET_LIFETIME_MS);
    await tick(h);
    expect(getPacketRow(h.db, id)!.status).toBe("expired");
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'refund'").get()).toEqual({ n: 0 });
    expect(h.db.prepare("SELECT SUM(refunded) AS n FROM packet_shares WHERE packet_id = ?").get(id)).toEqual({ n: 0 });
  });

  it("PACKET_TTL_MINUTES shortens the lifetime so a refund can be demoed", async () => {
    process.env.PACKET_TTL_MINUTES = "2";
    const { id, ownerToken, ownerPocketToken } = await newOwnedPacket(h, { totalShannons: 8n * CKB, count: 4, splitMode: "equal" });
    await fund(id, ownerToken);
    const row = getPacketRow(h.db, id)!;
    expect(row.expires_at! - row.funded_at!).toBe(2 * 60_000);
    await claimPacket(h, id, randomToken(), "Ana");

    await vi.advanceTimersByTimeAsync(2 * 60_000);
    await tick(h);
    expect(balanceOf(ownerPocketToken)).toBe(6n * CKB);

    const view = packetView(h, getPacketRow(h.db, id)!, { ownerToken });
    expect(view.owner!.refund).toEqual({ shares: 3, amountCkb: "6.00" });
    expect(packetView(h, getPacketRow(h.db, id)!, {}).owner).toBeNull();

    const pocket = pocketView(h, ownerPocketToken);
    expect(pocket.history[0]).toMatchObject({ kind: "refund", signed: "+6", label: "Unopened shares returned from your packet" });
  });

  it("ignores a bad PACKET_TTL_MINUTES", async () => {
    process.env.PACKET_TTL_MINUTES = "soon";
    const { id, ownerToken } = await newOwnedPacket(h);
    await fund(id, ownerToken);
    const row = getPacketRow(h.db, id)!;
    expect(row.expires_at! - row.funded_at!).toBe(PACKET_LIFETIME_MS);
  });
});

describe("formatCkb2", () => {
  it("always shows two decimals", () => {
    expect(formatCkb2(2_140_000_000n)).toBe("21.40");
    expect(formatCkb2(600_000_000n)).toBe("6.00");
    expect(formatCkb2(1_000_000n)).toBe("0.01");
    expect(formatCkb2(123_456_789n)).toBe("1.23456789");
  });
});

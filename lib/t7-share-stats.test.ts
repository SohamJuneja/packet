import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, newOwnedPacket, randomToken, type Harness } from "@/test/harness";
import { claimPacket, getPacketRow, markFunded, payDemo } from "./packets";
import { requestCashout } from "./pocket";
import { GENERIC_SHARE_TEXT, ogSenderName, packetShareText } from "./share-meta";
import { STATS_TTL_MS, clearStatsCache, computeFiberStats, fiberStats, percentile } from "./stats";
import { tick } from "./worker";

describe("link preview text", () => {
  it("names the sender, the total and how many people, and nothing about who opened it", () => {
    expect(packetShareText({ sender_name: "Mei", total_shannons: (88n * CKB).toString(), count: 8 })).toEqual({
      title: "Mei sent you a Packet",
      description: "88 CKB for 8 people. Tap to open, no wallet needed.",
    });
    expect(packetShareText({ sender_name: "Arjun", total_shannons: "880000000", count: 1 }).description).toBe(
      "8.8 CKB for 1 person. Tap to open, no wallet needed.",
    );
    expect(GENERIC_SHARE_TEXT.title).toMatch(/Packet/);
  });

  it("keeps the sender name on the image short and never empty", () => {
    expect(ogSenderName("  Mei ")).toBe("Mei");
    expect(ogSenderName("")).toBe("Someone");
    expect(ogSenderName(undefined)).toBe("Someone");
    const long = ogSenderName("A".repeat(40));
    expect([...long]).toHaveLength(28);
    expect(long.endsWith("…")).toBe(true);
    expect(ogSenderName("红包".repeat(20))).toBe(`${"红包".repeat(13)}红…`);
  });
});

describe("percentile (nearest rank)", () => {
  it("handles empty, single and longer lists", () => {
    expect(percentile([], 0.5)).toBeNull();
    expect(percentile([7], 0.5)).toBe(7);
    expect(percentile([7], 0.95)).toBe(7);
    const xs = Array.from({ length: 20 }, (_, i) => i + 1);
    expect(percentile(xs, 0.5)).toBe(10);
    expect(percentile(xs, 0.95)).toBe(19);
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2);
  });
});

describe("/how stats", () => {
  let h: Harness;
  beforeEach(() => {
    vi.useFakeTimers();
    h = makeHarness();
    clearStatsCache();
  });
  afterEach(() => {
    h.close();
    vi.useRealTimers();
    clearStatsCache();
  });

  it("counts funded packets, opened shares, settled payments, settle times and CKB moved", async () => {
    expect(computeFiberStats(h.db, Date.now())).toMatchObject({
      packetsFunded: 0,
      sharesOpened: 0,
      paymentsSettled: 0,
      medianSettleMs: null,
      p95SettleMs: null,
      ckbMoved: "0",
    });

    // Two packets paid by the demo wallet, one paid from "outside" (no settle time), one never paid.
    const a = await newOwnedPacket(h, { totalShannons: 10n * CKB, count: 2, splitMode: "equal" });
    const b = await newOwnedPacket(h, { totalShannons: 3n * CKB, count: 3, splitMode: "equal" });
    const c = await newOwnedPacket(h, { totalShannons: 2n * CKB, count: 1 });
    await newOwnedPacket(h);
    await payDemo(h, a.id, a.ownerToken);
    await payDemo(h, b.id, b.ownerToken);
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    expect(markFunded(h, c.id)).toBe(true);

    const ana = randomToken();
    await claimPacket(h, a.id, ana, "Ana");
    await claimPacket(h, b.id, randomToken(), "Bo");
    await claimPacket(h, b.id, randomToken(), "Cy");
    await requestCashout(h, ana, { toDemoReceiver: true, amountCkb: "5" });
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);

    const times = (
      h.db.prepare("SELECT settle_ms FROM payments WHERE status = 'Success' AND settle_ms IS NOT NULL ORDER BY settle_ms").all() as {
        settle_ms: number;
      }[]
    ).map((r) => r.settle_ms);
    expect(times).toHaveLength(3); // 2 demo fundings + 1 cash-out; the outside payment has no node timing

    const s = computeFiberStats(h.db, Date.now());
    expect(s).toMatchObject({
      packetsFunded: 3,
      sharesOpened: 3,
      paymentsSettled: 4,
      settleSamples: 3,
      medianSettleMs: times[1],
      p95SettleMs: times[2],
      ckbMoved: "20", // 10 + 3 + 2 funded, 5 cashed out
    });
    expect(getPacketRow(h.db, c.id)!.status).toBe("live");
  });

  it("is cached for 10 s", async () => {
    const t0 = Date.now();
    expect(fiberStats(h.db, t0).packetsFunded).toBe(0);
    const p = await newOwnedPacket(h);
    markFunded(h, p.id);
    expect(fiberStats(h.db, t0 + STATS_TTL_MS - 1).packetsFunded).toBe(0);
    expect(fiberStats(h.db, t0 + STATS_TTL_MS).packetsFunded).toBe(1);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, newPacket, randomToken, type Harness } from "@/test/harness";
import { sha256Hex } from "./ids";
import { PACKET_LIFETIME_MS, claimPacket, getPacketRow, packetView, payDemo } from "./packets";
import { tick } from "./worker";

let h: Harness;

beforeEach(() => {
  vi.useFakeTimers();
  h = makeHarness();
});

afterEach(() => {
  h.close();
  vi.useRealTimers();
});

async function livePacket(over: Parameters<typeof newPacket>[1] = {}) {
  const { id, ownerToken } = await newPacket(h, over);
  await payDemo(h, id, ownerToken);
  await vi.advanceTimersByTimeAsync(450);
  await tick(h);
  expect(getPacketRow(h.db, id)!.status).toBe("live");
  return id;
}

const balanceOf = (token: string) =>
  BigInt(
    (h.db.prepare("SELECT balance_shannons FROM pockets WHERE id = ?").get(sha256Hex(token)) as { balance_shannons: string })
      .balance_shannons,
  );

describe("claimPacket", () => {
  it("100 concurrent claims on a 10-share packet: 10 win, 90 all_opened, nobody paid twice", async () => {
    const id = await livePacket({ totalShannons: 100n * CKB, count: 10 });
    const tokens = Array.from({ length: 100 }, () => randomToken());

    const results = await Promise.all(tokens.map((t, i) => claimPacket(h, id, t, `Guest ${i}`)));

    const wins = results.filter((r) => r.ok);
    const opened = results.filter((r) => !r.ok && r.code === "all_opened");
    expect(wins).toHaveLength(10);
    expect(opened).toHaveLength(90);
    expect(wins.reduce((s, r) => s + (r.ok ? r.amountShannons : 0n), 0n)).toBe(100n * CKB);
    expect(new Set(wins.map((r) => (r.ok ? r.shareIdx : -1))).size).toBe(10);

    const ledger = h.db.prepare("SELECT pocket_id, COUNT(*) AS n FROM ledger GROUP BY pocket_id").all() as { n: number }[];
    expect(ledger).toHaveLength(10);
    expect(ledger.every((r) => r.n === 1)).toBe(true);

    const pockets = h.db.prepare("SELECT balance_shannons FROM pockets").all() as { balance_shannons: string }[];
    expect(pockets).toHaveLength(10);
    expect(pockets.reduce((s, p) => s + BigInt(p.balance_shannons), 0n)).toBe(100n * CKB);

    const row = getPacketRow(h.db, id)!;
    expect(row.status).toBe("exhausted");
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM claims WHERE packet_id = ?").get(id)).toEqual({ n: 10 });
  });

  it("the same pocket claiming many times at once is credited once", async () => {
    const id = await livePacket();
    const token = randomToken();
    const results = await Promise.all(Array.from({ length: 20 }, () => claimPacket(h, id, token, "Lin")));
    const win = results.filter((r) => r.ok);
    expect(win).toHaveLength(1);
    const amount = win[0]!.ok ? win[0]!.amountShannons : 0n;
    expect(results.filter((r) => !r.ok && r.code === "already_claimed" && r.amountShannons === amount)).toHaveLength(19);
    expect(balanceOf(token)).toBe(amount);
  });

  it("already_claimed returns the earlier amount, even after the packet is exhausted", async () => {
    const id = await livePacket({ totalShannons: 2n * CKB, count: 1 });
    const token = randomToken();
    const first = await claimPacket(h, id, token, "Ana");
    expect(first).toMatchObject({ ok: true, amountShannons: 2n * CKB, last: true });
    expect(getPacketRow(h.db, id)!.status).toBe("exhausted");
    expect(await claimPacket(h, id, token, "Ana")).toEqual({ ok: false, code: "already_claimed", amountShannons: 2n * CKB });
    expect(await claimPacket(h, id, randomToken(), "Bo")).toEqual({ ok: false, code: "all_opened" });
  });

  it("not_live before funding, not_found for unknown ids", async () => {
    const { id } = await newPacket(h);
    expect(await claimPacket(h, id, randomToken(), "Ana")).toEqual({ ok: false, code: "not_live" });
    expect(await claimPacket(h, "nope000000000", randomToken(), "Ana")).toEqual({ ok: false, code: "not_found" });
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM pockets").get()).toEqual({ n: 0 });
  });

  it("expired after 24 hours, even if the worker has not run", async () => {
    const id = await livePacket();
    await claimPacket(h, id, randomToken(), "Early");
    vi.setSystemTime(Date.now() + PACKET_LIFETIME_MS);
    expect(await claimPacket(h, id, randomToken(), "Late")).toEqual({ ok: false, code: "expired" });
    expect(getPacketRow(h.db, id)!.status).toBe("expired");
  });

  it("a pocket keeps one balance across packets and the ledger matches it", async () => {
    const a = await livePacket({ totalShannons: 10n * CKB, count: 2, splitMode: "equal" });
    const b = await livePacket({ totalShannons: 6n * CKB, count: 3, splitMode: "equal" });
    const token = randomToken();
    await claimPacket(h, a, token, "Kai");
    await claimPacket(h, b, token, "Kai");
    expect(balanceOf(token)).toBe(7n * CKB);
    const sum = h.db
      .prepare("SELECT amount_shannons FROM ledger WHERE pocket_id = ?")
      .all(sha256Hex(token)) as { amount_shannons: string }[];
    expect(sum.reduce((s, r) => s + BigInt(r.amount_shannons), 0n)).toBe(7n * CKB);
  });

  it("the view shows names and amounts, the viewer's own claim, and crowns the luckiest when exhausted", async () => {
    const id = await livePacket({ totalShannons: 30n * CKB, count: 3 });
    const tokens = [randomToken(), randomToken(), randomToken()];
    for (const [i, t] of tokens.entries()) await claimPacket(h, id, t, ["Ana", "Bo", "Cy"][i]!);

    const view = packetView(h, getPacketRow(h.db, id)!, { pocketToken: tokens[1] });
    expect(view.status).toBe("exhausted");
    expect(view.openedCount).toBe(3);
    expect(view.claims.map((c) => c.name)).toEqual(["Ana", "Bo", "Cy"]);
    expect(view.claims.filter((c) => c.luckiest)).toHaveLength(1);
    const max = Math.max(...view.claims.map((c) => Number(c.amountCkb)));
    expect(Number(view.claims.find((c) => c.luckiest)!.amountCkb)).toBe(max);
    expect(view.you).toEqual({ claimed: true, amountCkb: view.claims[1]!.amountCkb, name: "Bo" });
    for (const t of tokens) {
      expect(JSON.stringify(view)).not.toContain(sha256Hex(t));
      expect(JSON.stringify(view)).not.toContain(t);
    }
  });
});

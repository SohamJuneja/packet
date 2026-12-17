import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, newPacket, override, type Harness } from "@/test/harness";
import { FiberRpcError } from "./fiber/client";
import { sha256Hex } from "./ids";
import {
  FUNDING_EXPIRY_SECONDS,
  PACKET_LIFETIME_MS,
  getPacketRow,
  markFunded,
  packetView,
  payDemo,
  reconcilePacket,
} from "./packets";
import type { PaymentRow } from "./payments";
import { tick } from "./worker";

let h: Harness;

beforeEach(() => {
  vi.useFakeTimers();
  h = makeHarness();
});

afterEach(() => {
  h.close();
  vi.useRealTimers();
  delete process.env.DEMO_MAX_CKB;
});

const payments = (packetId: string) =>
  h.db.prepare("SELECT * FROM payments WHERE packet_id = ? ORDER BY created_at").all(packetId) as unknown as PaymentRow[];
const shares = (packetId: string) =>
  h.db.prepare("SELECT idx, amount_shannons FROM packet_shares WHERE packet_id = ? ORDER BY idx").all(packetId) as {
    idx: number;
    amount_shannons: string;
  }[];

describe("createPacket", () => {
  it("stores an awaiting_funding packet with an Open hub invoice for the total", async () => {
    const { id, ownerToken } = await newPacket(h);
    expect(id).toMatch(/^[0-9A-Za-z]{12}$/);
    const row = getPacketRow(h.db, id)!;
    expect(row.status).toBe("awaiting_funding");
    expect(row.total_shannons).toBe((88n * CKB).toString());
    expect(row.owner_token_hash).toBe(sha256Hex(ownerToken));
    expect(row.seed_commit).toBe(sha256Hex(Buffer.from(row.seed_secret, "hex")));
    expect(row.funding_expires_at - row.created_at).toBe(FUNDING_EXPIRY_SECONDS * 1000);

    const invoice = await h.hub.getInvoice(row.funding_payment_hash);
    expect(invoice.status).toBe("Open");
    expect(invoice.invoice.amount).toBe(88n * CKB);
    expect(invoice.invoice.description).toBe(`Packet ${id}`);
    expect(invoice.invoice.expirySeconds).toBe(900n);
    expect(invoice.invoice.address).toBe(row.funding_invoice);
    expect(shares(id)).toEqual([]);
  });

  it("gives every packet a different id and seed", async () => {
    const a = getPacketRow(h.db, (await newPacket(h)).id)!;
    const b = getPacketRow(h.db, (await newPacket(h)).id)!;
    expect(a.id).not.toBe(b.id);
    expect(a.seed_secret).not.toBe(b.seed_secret);
  });
});

describe("funding", () => {
  it("demo payment -> invoice Paid -> live with shares and a Success payment", async () => {
    const { id, ownerToken } = await newPacket(h);
    const paid = await payDemo(h, id, ownerToken);
    expect(paid.ok).toBe(true);

    expect((await reconcilePacket(h, id))!.status).toBe("awaiting_funding");
    await vi.advanceTimersByTimeAsync(450);
    const row = (await reconcilePacket(h, id))!;
    expect(row.status).toBe("live");
    expect(row.expires_at! - row.funded_at!).toBe(PACKET_LIFETIME_MS);

    const s = shares(id);
    expect(s).toHaveLength(8);
    expect(s.reduce((sum, x) => sum + BigInt(x.amount_shannons), 0n)).toBe(88n * CKB);

    const [payment, ...rest] = payments(id);
    expect(rest).toEqual([]);
    expect(payment).toMatchObject({ purpose: "fund_packet", node: "sender", status: "Success" });
    // The node's own measure (mock settles in 200-400 ms), not our polling lag.
    expect(payment!.settle_ms).toBeGreaterThanOrEqual(200);
    expect(payment!.settle_ms).toBeLessThanOrEqual(400);
    expect(payment!.settled_at).toBe(row.funded_at);
  });

  it("is idempotent: funding twice does not add shares or payments", async () => {
    const { id, ownerToken } = await newPacket(h);
    await payDemo(h, id, ownerToken);
    await vi.advanceTimersByTimeAsync(450);
    await Promise.all([reconcilePacket(h, id), reconcilePacket(h, id), tick(h), tick(h)]);
    expect(markFunded(h, id)).toBe(false);
    expect(shares(id)).toHaveLength(8);
    expect(payments(id)).toHaveLength(1);
  });

  it("the worker tick takes a paid packet live without any API call", async () => {
    const { id, ownerToken } = await newPacket(h);
    await payDemo(h, id, ownerToken);
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    expect(getPacketRow(h.db, id)!.status).toBe("live");
  });

  it("records an outside wallet's payment as external", async () => {
    const { id } = await newPacket(h, { totalShannons: 10n * CKB, count: 2 });
    const row = getPacketRow(h.db, id)!;
    await h.receiver.sendPayment({ invoice: row.funding_invoice });
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    expect(getPacketRow(h.db, id)!.status).toBe("live");
    expect(payments(id)).toMatchObject([{ node: "external", status: "Success", purpose: "fund_packet" }]);
  });

  it("an Expired funding invoice expires the packet", async () => {
    const { id } = await newPacket(h);
    await vi.advanceTimersByTimeAsync(FUNDING_EXPIRY_SECONDS * 1000 + 1000);
    expect((await reconcilePacket(h, id))!.status).toBe("expired");
  });

  it("a Cancelled funding invoice expires the packet", async () => {
    const { id } = await newPacket(h);
    await h.hub.cancelInvoice(getPacketRow(h.db, id)!.funding_payment_hash);
    await tick(h);
    expect(getPacketRow(h.db, id)!.status).toBe("expired");
  });

  it("leaves the packet alone when the hub is unreachable", async () => {
    const { id } = await newPacket(h);
    const down = override(h.hub, {
      getInvoice: async () => {
        throw new FiberRpcError("down", { kind: "network", method: "get_invoice" });
      },
    });
    expect((await reconcilePacket({ ...h, hub: down }, id))!.status).toBe("awaiting_funding");
  });

  it("a live packet expires 24 hours after funding", async () => {
    const { id, ownerToken } = await newPacket(h);
    await payDemo(h, id, ownerToken);
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    await vi.advanceTimersByTimeAsync(PACKET_LIFETIME_MS);
    await tick(h);
    expect(getPacketRow(h.db, id)!.status).toBe("expired");
  });
});

describe("payDemo", () => {
  it("is owner only", async () => {
    const { id } = await newPacket(h);
    expect(await payDemo(h, id, undefined)).toEqual({ ok: false, code: "not_owner" });
    expect(await payDemo(h, id, "x".repeat(43))).toEqual({ ok: false, code: "not_owner" });
    expect(payments(id)).toEqual([]);
  });

  it("pays once per packet", async () => {
    const { id, ownerToken } = await newPacket(h);
    const [a, b] = await Promise.all([payDemo(h, id, ownerToken), payDemo(h, id, ownerToken)]);
    expect([a.ok, b.ok].sort()).toEqual([false, true]);
    expect(payments(id)).toHaveLength(1);
    expect(await payDemo(h, id, ownerToken)).toEqual({ ok: false, code: "already_paid" });
  });

  it("refuses above DEMO_MAX_CKB", async () => {
    process.env.DEMO_MAX_CKB = "50";
    const { id, ownerToken } = await newPacket(h);
    expect(await payDemo(h, id, ownerToken)).toEqual({ ok: false, code: "over_demo_limit" });
  });

  it("refuses once the packet is no longer awaiting funding", async () => {
    const { id, ownerToken } = await newPacket(h);
    await vi.advanceTimersByTimeAsync(FUNDING_EXPIRY_SECONDS * 1000 + 1000);
    expect(await payDemo(h, id, ownerToken)).toEqual({ ok: false, code: "not_awaiting_funding" });
  });

  it("records a node refusal as Failed", async () => {
    process.env.DEMO_MAX_CKB = "888";
    // The mock sender has 500 CKB of outbound liquidity: 600 CKB has no route.
    const { id, ownerToken } = await newPacket(h, { totalShannons: 600n * CKB });
    const res = await payDemo(h, id, ownerToken);
    expect(res).toMatchObject({ ok: true, status: "Failed" });
    expect(payments(id)[0]!.error).toBeTruthy();
  });

  it("a timeout leaves the payment pending; the worker then sees it settle", async () => {
    const { id, ownerToken } = await newPacket(h);
    const slow = override(h.sender, {
      sendPayment: async (p) => {
        await h.sender.sendPayment(p);
        throw new FiberRpcError("timed out", { kind: "timeout", method: "send_payment" });
      },
    });
    const res = await payDemo({ ...h, sender: slow }, id, ownerToken);
    expect(res).toMatchObject({ ok: true, status: "Created" });
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    expect(getPacketRow(h.db, id)!.status).toBe("live");
    expect(payments(id)).toMatchObject([{ node: "sender", status: "Success" }]);
  });
});

describe("packetView", () => {
  it("never exposes the seed secret; only the owner sees the invoice", async () => {
    const { id, ownerToken } = await newPacket(h);
    const row = getPacketRow(h.db, id)!;
    const publicView = packetView(h, row, {});
    const ownerView = packetView(h, row, { ownerToken });

    expect(JSON.stringify(publicView)).not.toContain(row.seed_secret);
    expect(JSON.stringify(ownerView)).not.toContain(row.seed_secret);
    expect(JSON.stringify(publicView)).not.toContain(row.funding_invoice);
    expect(publicView.owner).toBeNull();
    expect(publicView.isOwner).toBe(false);
    expect(ownerView.owner!.invoice).toBe(row.funding_invoice);
    expect(publicView.seedCommit).toBe(row.seed_commit);
    expect(publicView).toMatchObject({ senderName: "Mei", count: 8, openedCount: 0, status: "awaiting_funding", totalCkb: "88" });
  });
});

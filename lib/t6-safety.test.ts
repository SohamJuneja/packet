import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, newOwnedPacket, newPacket, override, randomToken, type Harness } from "@/test/harness";
import { FiberRpcError, type SendPaymentParams } from "./fiber/client";
import { FUNDING_EXPIRY_SECONDS, FUNDING_STALE_GRACE_MS, claimPacket, demoMaxShannons, getPacketRow, packetView, payDemo } from "./packets";
import { maxFeeFor } from "./payments";
import { requestCashout } from "./pocket";
import { LIMITS, clientIp, hit, rateLimited } from "./rate-limit";
import { publicBaseUrl } from "./urls";
import { tick } from "./worker";

let h: Harness;

beforeEach(() => {
  vi.useFakeTimers();
  h = makeHarness();
});

afterEach(() => {
  h.close();
  vi.useRealTimers();
  for (const k of ["DEMO_MAX_CKB", "PUBLIC_BASE_URL", "TRUST_PROXY"]) delete process.env[k];
});

const rpc = (method: string) => new FiberRpcError("refused", { kind: "rpc", method, code: -32000 });
const net = (method: string) => new FiberRpcError("unreachable", { kind: "network", method });

describe("fee cap", () => {
  it("is 1% clamped to [0.01, 1] CKB", () => {
    expect(maxFeeFor(50_000_000n)).toBe(1_000_000n); // 0.5 CKB -> 0.01
    expect(maxFeeFor(1n * CKB)).toBe(1_000_000n);
    expect(maxFeeFor(10n * CKB)).toBe(10_000_000n); // 0.1
    expect(maxFeeFor(88n * CKB)).toBe(88_000_000n); // 0.88
    expect(maxFeeFor(100n * CKB)).toBe(1n * CKB);
    expect(maxFeeFor(5000n * CKB)).toBe(1n * CKB);
  });

  it("is sent with the demo funding payment and with both cash-out calls", async () => {
    const seen: { node: string; params: SendPaymentParams }[] = [];
    const spy = (node: string, client: typeof h.hub) =>
      override(client, {
        sendPayment: async (params) => {
          seen.push({ node, params });
          return client.sendPayment(params);
        },
      });
    const deps = { ...h, hub: spy("hub", h.hub), sender: spy("sender", h.sender) };

    const { id, ownerToken } = await newPacket(h, { totalShannons: 20n * CKB, count: 2, splitMode: "equal" });
    await payDemo(deps, id, ownerToken);
    await vi.advanceTimersByTimeAsync(450);
    await tick(h);
    const token = randomToken();
    await claimPacket(h, id, token, "Ana");
    await requestCashout(deps, token, { toDemoReceiver: true, amountCkb: "5" });

    expect(seen).toEqual([
      { node: "sender", params: { invoice: expect.any(String), maxFeeAmount: 20_000_000n } },
      { node: "hub", params: { invoice: expect.any(String), dryRun: true, maxFeeAmount: 5_000_000n } },
      { node: "hub", params: { invoice: expect.any(String), maxFeeAmount: 5_000_000n } },
    ]);
  });
});

describe("stale funding", () => {
  /** A hub whose invoice never flips to Expired by itself (so the 2-minute rule is what expires it). */
  function stuckOpenHub(calls: { get: number; cancel: number }, cancel: () => Promise<never> | null = () => null) {
    return override(h.hub, {
      getInvoice: async (hash) => {
        calls.get++;
        const real = await h.hub.getInvoice(hash);
        return real.status === "Expired" ? { ...real, status: "Open" } : real;
      },
      cancelInvoice: async (hash) => {
        calls.cancel++;
        const custom = cancel();
        if (custom) return custom;
        return h.hub.cancelInvoice(hash);
      },
    });
  }

  it("cancels and expires an awaiting packet 2 minutes past its invoice expiry, then stops polling it", async () => {
    const calls = { get: 0, cancel: 0 };
    const deps = { ...h, hub: stuckOpenHub(calls) };
    const { id } = await newPacket(h);

    vi.setSystemTime(Date.now() + FUNDING_EXPIRY_SECONDS * 1000 + FUNDING_STALE_GRACE_MS - 5000);
    await tick(deps);
    expect(getPacketRow(h.db, id)!.status).toBe("awaiting_funding");
    expect(calls.cancel).toBe(0);

    vi.setSystemTime(Date.now() + 5000);
    await tick(deps);
    expect(calls.cancel).toBe(1);
    expect(getPacketRow(h.db, id)!.status).toBe("expired");

    const before = calls.get;
    await tick(deps);
    await tick(deps);
    expect(calls.get).toBe(before);
  });

  it("an rpc-kind cancel refusal (already expired) still expires it", async () => {
    const calls = { get: 0, cancel: 0 };
    const deps = { ...h, hub: stuckOpenHub(calls, () => Promise.reject(rpc("cancel_invoice"))) };
    const { id } = await newPacket(h);
    vi.setSystemTime(Date.now() + FUNDING_EXPIRY_SECONDS * 1000 + FUNDING_STALE_GRACE_MS);
    await tick(deps);
    expect(getPacketRow(h.db, id)!.status).toBe("expired");
  });

  it("a network error on cancel leaves it for the next tick", async () => {
    let down = true;
    const calls = { get: 0, cancel: 0 };
    const deps = { ...h, hub: stuckOpenHub(calls, () => (down ? Promise.reject(net("cancel_invoice")) : null)) };
    const { id } = await newPacket(h);
    vi.setSystemTime(Date.now() + FUNDING_EXPIRY_SECONDS * 1000 + FUNDING_STALE_GRACE_MS);
    await tick(deps);
    expect(getPacketRow(h.db, id)!.status).toBe("awaiting_funding");
    down = false;
    await tick(deps);
    expect(getPacketRow(h.db, id)!.status).toBe("expired");
  });

  it("a payment that lands just before the cancel still takes the packet live", async () => {
    const { id } = await newPacket(h, { totalShannons: 10n * CKB, count: 2 });
    const row = getPacketRow(h.db, id)!;
    await h.sender.sendPayment({ invoice: row.funding_invoice });
    await vi.advanceTimersByTimeAsync(450); // really Paid now
    let first = true;
    const deps = {
      ...h,
      hub: override(h.hub, {
        getInvoice: async (hash) => {
          const real = await h.hub.getInvoice(hash);
          if (first) {
            first = false;
            return { ...real, status: "Open" }; // the tick's first look still saw Open
          }
          return real;
        },
      }),
    };
    vi.setSystemTime(Date.now() + FUNDING_EXPIRY_SECONDS * 1000 + FUNDING_STALE_GRACE_MS);
    await tick(deps);
    expect(getPacketRow(h.db, id)!.status).toBe("live");
  });

  it("an rpc-kind get_invoice error expires a packet only once it is past funding_expires_at", async () => {
    let calls = 0;
    const deps = {
      ...h,
      hub: override(h.hub, {
        getInvoice: async () => {
          calls++;
          throw rpc("get_invoice");
        },
        cancelInvoice: async () => {
          throw rpc("cancel_invoice");
        },
      }),
    };
    const { id } = await newPacket(h);
    await tick(deps);
    expect(getPacketRow(h.db, id)!.status).toBe("awaiting_funding");

    vi.setSystemTime(Date.now() + FUNDING_EXPIRY_SECONDS * 1000);
    await tick(deps);
    expect(getPacketRow(h.db, id)!.status).toBe("expired");
    const before = calls;
    await tick(deps);
    expect(calls).toBe(before);
  });

  it("network errors from get_invoice never expire it", async () => {
    const deps = {
      ...h,
      hub: override(h.hub, {
        getInvoice: async () => {
          throw net("get_invoice");
        },
      }),
    };
    const { id } = await newPacket(h);
    vi.setSystemTime(Date.now() + FUNDING_EXPIRY_SECONDS * 1000 + 10 * FUNDING_STALE_GRACE_MS);
    await tick(deps);
    expect(getPacketRow(h.db, id)!.status).toBe("awaiting_funding");
  });
});

describe("demo limit and public URL", () => {
  it("DEMO_MAX_CKB defaults to 200", async () => {
    expect(demoMaxShannons()).toBe(200n * CKB);
    const big = await newPacket(h, { totalShannons: 201n * CKB });
    expect(await payDemo(h, big.id, big.ownerToken)).toEqual({ ok: false, code: "over_demo_limit" });
    const ok = await newPacket(h, { totalShannons: 200n * CKB });
    expect((await payDemo(h, ok.id, ok.ownerToken)).ok).toBe(true);
  });

  it("share links come from PUBLIC_BASE_URL", async () => {
    const { id } = await newOwnedPacket(h);
    expect(packetView(h, getPacketRow(h.db, id)!, {}).shareUrl).toBeNull();
    process.env.PUBLIC_BASE_URL = "https://packet.example.test/";
    expect(publicBaseUrl()).toBe("https://packet.example.test");
    expect(packetView(h, getPacketRow(h.db, id)!, {}).shareUrl).toBe(`https://packet.example.test/p/${id}`);
    process.env.PUBLIC_BASE_URL = "not a url";
    expect(publicBaseUrl()).toBeNull();
    process.env.PUBLIC_BASE_URL = "javascript:alert(1)";
    expect(publicBaseUrl()).toBeNull();
  });
});

describe("rate limits", () => {
  it("match the agreed numbers", () => {
    expect(LIMITS).toEqual({
      create: { name: "create", max: 10, windowMs: 600_000 },
      payDemo: { name: "pay-demo", max: 5, windowMs: 600_000 },
      claim: { name: "claim", max: 30, windowMs: 60_000 },
      cashout: { name: "cashout", max: 10, windowMs: 600_000 },
    });
  });

  it("allow max hits per window per key, then wait for the oldest to slide out", () => {
    const store = new Map<string, number[]>();
    const t0 = 1_000_000;
    for (let i = 0; i < 30; i++) expect(hit(LIMITS.claim, "1.2.3.4", t0 + i, store)).toBe(0);
    expect(hit(LIMITS.claim, "1.2.3.4", t0 + 100, store)).toBeGreaterThan(0);
    expect(hit(LIMITS.claim, "5.6.7.8", t0 + 100, store)).toBe(0); // another IP is unaffected
    expect(hit(LIMITS.claim, "1.2.3.4", t0 + 60_000, store)).toBe(0); // the first hit slid out
  });

  it("use X-Forwarded-For (last hop) only when TRUST_PROXY=1", () => {
    const req = new Request("http://x/api", { headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.9" } });
    expect(clientIp(req)).toBe("direct");
    process.env.TRUST_PROXY = "1";
    expect(clientIp(req)).toBe("203.0.113.9");
    expect(clientIp(new Request("http://x/api"))).toBe("direct");
  });

  it("answer 429 {error: rate_limited} with Retry-After", async () => {
    process.env.TRUST_PROXY = "1";
    const req = () => new Request("http://x/api", { headers: { "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 250)}x` } });
    const r = req();
    let res: Response | null = null;
    for (let i = 0; i < 6; i++) res = rateLimited(r, LIMITS.payDemo);
    expect(res!.status).toBe(429);
    expect(await res!.json()).toEqual({ error: "rate_limited" });
    expect(Number(res!.headers.get("retry-after"))).toBeGreaterThan(0);
  });
});

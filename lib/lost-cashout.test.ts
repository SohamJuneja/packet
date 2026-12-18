import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, newPacket, override, randomToken, type Harness } from "@/test/harness";
import type { Deps } from "./deps";
import { FiberRpcError } from "./fiber/client";
import { sha256Hex } from "./ids";
import { claimPacket, payDemo } from "./packets";
import type { PaymentRow } from "./payments";
import { CASHOUT_LOST_AFTER_MS, reconcilePocket, requestCashout } from "./pocket";
import { tick } from "./worker";

/**
 * Lost cash-outs: send_payment timed out and the hub never got it, so get_payment answers "not found"
 * (an rpc-kind error) forever. After 3 minutes of that, confirmed by node_info each tick, it is failed and
 * re-credited once. Outages never count and restart the clock; a payment that shows up late is never refunded.
 */

let h: Harness;
let token: string;
let deps: Deps;
/** Toggles for the hub wrapper. */
let hubDown: boolean;
let getPaymentNetworkError: boolean;

beforeEach(async () => {
  vi.useFakeTimers();
  h = makeHarness();
  const { id, ownerToken } = await newPacket(h, { totalShannons: 20n * CKB, count: 2, splitMode: "equal" });
  await payDemo(h, id, ownerToken);
  await vi.advanceTimersByTimeAsync(450);
  await tick(h);
  token = randomToken();
  expect((await claimPacket(h, id, token, "Ana")).ok).toBe(true);

  hubDown = false;
  getPaymentNetworkError = false;
  const net = (method: string) => new FiberRpcError("unreachable", { kind: "network", method });
  deps = {
    ...h,
    hub: override(h.hub, {
      // The real send never reaches the node: it "times out".
      sendPayment: async (p) => {
        if (p.dryRun) return h.hub.sendPayment(p);
        throw new FiberRpcError("timed out", { kind: "timeout", method: "send_payment" });
      },
      getPayment: async (hash) => {
        if (hubDown || getPaymentNetworkError) throw net("get_payment");
        return h.hub.getPayment(hash);
      },
      nodeInfo: async () => {
        if (hubDown) throw net("node_info");
        return h.hub.nodeInfo();
      },
    }),
  };
});

afterEach(() => {
  h.close();
  vi.useRealTimers();
});

const cashout = () => h.db.prepare("SELECT * FROM payments WHERE purpose = 'cashout'").get() as unknown as PaymentRow;
const balance = () =>
  BigInt((h.db.prepare("SELECT balance_shannons FROM pockets WHERE id = ?").get(sha256Hex(token)) as { balance_shannons: string }).balance_shannons);
const reversals = () => (h.db.prepare("SELECT COUNT(*) AS n FROM ledger WHERE kind = 'cashout_reversal'").get() as { n: number }).n;

async function startLostCashout() {
  const inv = await h.receiver.newInvoice({ amount: 4n * CKB, description: "x", expirySeconds: 3600n });
  const res = await requestCashout(deps, token, { invoice: inv.address });
  expect(res).toMatchObject({ ok: true, status: "Created" });
  expect(balance()).toBe(6n * CKB);
  return inv;
}

/** One worker tick per simulated second. */
async function runSeconds(n: number) {
  for (let i = 0; i < n; i++) {
    await vi.advanceTimersByTimeAsync(1000);
    await tick(deps);
  }
}

describe("lost cash-outs", () => {
  it("are failed and re-credited once after 3 minutes of confirmed 'not found'", async () => {
    await startLostCashout();
    await runSeconds(1);
    const since = cashout().missing_since;
    expect(since).not.toBeNull();

    await runSeconds(CASHOUT_LOST_AFTER_MS / 1000 - 2); // just under 3 minutes since the first confirmation
    expect(cashout().status).toBe("Created");
    expect(cashout().missing_since).toBe(since);
    expect(balance()).toBe(6n * CKB);

    await runSeconds(2);
    expect(cashout().status).toBe("Failed");
    expect(reversals()).toBe(1);
    expect(balance()).toBe(10n * CKB);

    await runSeconds(10);
    expect(reversals()).toBe(1);
    expect(balance()).toBe(10n * CKB);
  });

  it("a hub outage inside the window does not count and restarts the 3 minutes", async () => {
    await startLostCashout();
    await runSeconds(100);
    expect(cashout().missing_since).not.toBeNull();

    hubDown = true; // node_info and get_payment both unreachable
    await runSeconds(30);
    expect(cashout().missing_since).toBeNull();
    hubDown = false;

    await runSeconds(CASHOUT_LOST_AFTER_MS / 1000 - 5); // < 3 min since it came back, > 3 min since the first error
    expect(cashout().status).toBe("Created");
    expect(balance()).toBe(6n * CKB);

    await runSeconds(10);
    expect(cashout().status).toBe("Failed");
    expect(reversals()).toBe(1);
  });

  it("network errors from get_payment never count, even with node_info answering", async () => {
    await startLostCashout();
    getPaymentNetworkError = true;
    await runSeconds(CASHOUT_LOST_AFTER_MS / 1000 + 60);
    expect(cashout().status).toBe("Created");
    expect(cashout().missing_since).toBeNull();
    expect(reversals()).toBe(0);
  });

  it("a payment that appears late settles normally and is never refunded", async () => {
    const inv = await startLostCashout();
    await runSeconds(120);
    expect(cashout().missing_since).not.toBeNull();

    // The node finally has it (e.g. the request was queued): the hub pays the same invoice.
    await h.hub.sendPayment({ invoice: inv.address });
    await runSeconds(1);
    expect(cashout().missing_since).toBeNull();
    await runSeconds(CASHOUT_LOST_AFTER_MS / 1000 + 10);

    expect(cashout().status).toBe("Success");
    expect(reversals()).toBe(0);
    expect(balance()).toBe(6n * CKB);
  });

  it("API reads never advance the clock: only the worker can declare a cash-out lost", async () => {
    await startLostCashout();
    for (let i = 0; i < CASHOUT_LOST_AFTER_MS / 1000 + 30; i++) {
      await vi.advanceTimersByTimeAsync(1000);
      await reconcilePocket(deps, token);
    }
    expect(cashout().status).toBe("Created");
    expect(cashout().missing_since).toBeNull();
    expect(reversals()).toBe(0);
  });
});

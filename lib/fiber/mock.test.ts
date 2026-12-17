import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FiberRpcError } from "./client";
import { ckbToShannons } from "./hex";
import { MockFiberClient } from "./mock";
import { seedPacketNetwork } from "./mock-network";
import { MockRegistry } from "./mock-registry";

let hub: MockFiberClient;
let sender: MockFiberClient;
let receiver: MockFiberClient;

beforeEach(() => {
  vi.useFakeTimers();
  const registry = seedPacketNetwork(new MockRegistry());
  hub = new MockFiberClient("hub", registry);
  sender = new MockFiberClient("sender", registry);
  receiver = new MockFiberClient("receiver", registry);
});

afterEach(() => {
  vi.useRealTimers();
});

const invoiceFor = (node: MockFiberClient, ckb = "3.41", expirySeconds = 3600n) =>
  node.newInvoice({ amount: ckbToShannons(ckb), description: "red envelope", expirySeconds });

describe("MockFiberClient", () => {
  it("creates Open testnet invoices that any node can parse", async () => {
    const invoice = await invoiceFor(hub);
    expect(invoice.currency).toBe("Fibt");
    expect(invoice.address.startsWith("fibt1")).toBe(true);
    expect(invoice.paymentHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(invoice.amount).toBe(341_000_000n);
    expect((await hub.getInvoice(invoice.paymentHash)).status).toBe("Open");
    expect(await sender.parseInvoice(invoice.address)).toEqual(invoice);
  });

  it("pays a hub invoice from sender: Created -> Inflight -> Success, invoice -> Paid", async () => {
    const invoice = await invoiceFor(hub);
    const created = await sender.sendPayment({ invoice: invoice.address });
    expect(created.status).toBe("Created");

    await vi.advanceTimersByTimeAsync(60);
    expect((await sender.getPayment(invoice.paymentHash)).status).toBe("Inflight");
    expect((await hub.getInvoice(invoice.paymentHash)).status).toBe("Received");

    await vi.advanceTimersByTimeAsync(400);
    const done = await sender.getPayment(invoice.paymentHash);
    expect(done.status).toBe("Success");
    expect((await hub.getInvoice(invoice.paymentHash)).status).toBe("Paid");

    const preimage = Buffer.from(done.preimage!.slice(2), "hex");
    expect(`0x${createHash("sha256").update(preimage).digest("hex")}`).toBe(invoice.paymentHash);
  });

  it("settles between 200 and 400 ms", async () => {
    const invoice = await invoiceFor(receiver);
    await sender.sendPayment({ invoice: invoice.address });
    await vi.advanceTimersByTimeAsync(199);
    expect((await sender.getPayment(invoice.paymentHash)).status).not.toBe("Success");
    await vi.advanceTimersByTimeAsync(201);
    expect((await sender.getPayment(invoice.paymentHash)).status).toBe("Success");
  });

  it("refuses to pay the same invoice twice", async () => {
    const invoice = await invoiceFor(hub);
    await sender.sendPayment({ invoice: invoice.address });
    await expect(sender.sendPayment({ invoice: invoice.address })).rejects.toThrow("Payment session already exists");
    await vi.advanceTimersByTimeAsync(500);
    await expect(sender.sendPayment({ invoice: invoice.address })).rejects.toThrow("Payment session already exists");
  });

  it("fails a second payer once the invoice is already paid", async () => {
    const invoice = await invoiceFor(receiver);
    await sender.sendPayment({ invoice: invoice.address });
    await vi.advanceTimersByTimeAsync(500);
    await hub.sendPayment({ invoice: invoice.address });
    await vi.advanceTimersByTimeAsync(500);
    const second = await hub.getPayment(invoice.paymentHash);
    expect(second.status).toBe("Failed");
    expect(second.failedError).toBeTruthy();
  });

  it("refuses an expired invoice up front, and reports it Expired", async () => {
    const invoice = await invoiceFor(hub, "1", 60n);
    await vi.advanceTimersByTimeAsync(61_000);
    expect((await hub.getInvoice(invoice.paymentHash)).status).toBe("Expired");
    const err = await sender.sendPayment({ invoice: invoice.address }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FiberRpcError);
    expect((err as FiberRpcError).message).toMatch(/expired/);
  });

  it("fails a payment to a cancelled invoice", async () => {
    const invoice = await invoiceFor(hub);
    expect((await hub.cancelInvoice(invoice.paymentHash)).status).toBe("Cancelled");
    expect((await sender.sendPayment({ invoice: invoice.address })).status).toBe("Created");
    await vi.advanceTimersByTimeAsync(500);
    const payment = await sender.getPayment(invoice.paymentHash);
    expect(payment.status).toBe("Failed");
    expect((await hub.getInvoice(invoice.paymentHash)).status).toBe("Cancelled");
  });

  it("only cancels Open invoices", async () => {
    const invoice = await invoiceFor(hub);
    await sender.sendPayment({ invoice: invoice.address });
    await vi.advanceTimersByTimeAsync(500);
    await expect(hub.cancelInvoice(invoice.paymentHash)).rejects.toThrow(/can not be canceled/);
  });

  it("dry_run checks the route without spending", async () => {
    const invoice = await invoiceFor(hub);
    expect((await sender.sendPayment({ invoice: invoice.address, dryRun: true })).status).toBe("Created");
    await vi.advanceTimersByTimeAsync(500);
    expect((await hub.getInvoice(invoice.paymentHash)).status).toBe("Open");
    await expect(sender.getPayment(invoice.paymentHash)).rejects.toThrow(/not found/);
  });

  it("has no route beyond the sender's liquidity, or from an offline node", async () => {
    const big = await invoiceFor(hub, "501");
    await expect(sender.sendPayment({ invoice: big.address, dryRun: true })).rejects.toThrow(/no path found/);

    const carol = new MockFiberClient("carol", (sender as unknown as { registry: MockRegistry }).registry);
    const small = await invoiceFor(receiver, "1");
    await expect(carol.sendPayment({ invoice: small.address })).rejects.toThrow(/no path found/);
  });

  it("rejects self-payment and unknown invoices", async () => {
    const invoice = await invoiceFor(hub);
    await expect(hub.sendPayment({ invoice: invoice.address })).rejects.toThrow(/self/);
    await expect(sender.sendPayment({ invoice: "fibt1garbage" })).rejects.toThrow(/parse invoice/);
    await expect(hub.getInvoice(`0x${"00".repeat(32)}`)).rejects.toThrow(/not found/);
  });

  it("only lists a node's own invoices via get_invoice", async () => {
    const invoice = await invoiceFor(hub);
    await expect(receiver.getInvoice(invoice.paymentHash)).rejects.toThrow(/not found/);
  });
});

import "server-only";
import { createHash, randomBytes } from "node:crypto";
import {
  FiberRpcError,
  TESTNET_CURRENCY,
  type Channel,
  type FiberClient,
  type Hash256,
  type Invoice,
  type InvoiceStatus,
  type InvoiceWithStatus,
  type ListChannelsParams,
  type NewInvoiceParams,
  type NodeInfo,
  type Payment,
  type Peer,
  type SendPaymentParams,
} from "./client";
import { sharedMockRegistry } from "./mock-network";
import { sha256Hex, type MockNode, type MockRegistry, type StoredInvoice } from "./mock-registry";

/**
 * In-memory Fiber nodes that follow the real node's rules closely enough to build against:
 * invoices start Open; send_payment returns Created, then Inflight, then Success after 200-400 ms
 * (the payee's invoice moves Open -> Received -> Paid); a second payment for the same hash from the
 * same node throws "Payment session already exists"; expired invoices are refused up front and
 * cancelled ones fail in flight. All mock nodes share one registry, so any node can pay any other.
 */

export const MOCK_VERSION = "0.10.1-mock";
const RPC_ERROR_CODE = -32000;

export class MockFiberClient implements FiberClient {
  constructor(
    readonly name: string,
    private readonly registry: MockRegistry = sharedMockRegistry(),
  ) {
    registry.node(name);
  }

  private get self(): MockNode {
    return this.registry.node(this.name);
  }

  async nodeInfo(): Promise<NodeInfo> {
    const n = this.self;
    return {
      version: MOCK_VERSION,
      commitHash: "mock",
      pubkey: n.pubkey,
      nodeName: n.name,
      addresses: [...n.addresses],
      chainHash: `0x${sha256Hex("packet-mock-chain")}`,
      channelCount: BigInt(n.channels.filter((c) => c.stateName === "ChannelReady").length),
      pendingChannelCount: BigInt(n.channels.filter((c) => c.stateName !== "ChannelReady").length),
      peersCount: BigInt(n.peers.length),
    };
  }

  async listPeers(): Promise<Peer[]> {
    return structuredClone(this.self.peers);
  }

  async listChannels(params: ListChannelsParams = {}): Promise<Channel[]> {
    return structuredClone(
      this.self.channels.filter(
        (c) =>
          (params.pubkey === undefined || c.pubkey === params.pubkey) &&
          (params.includeClosed || c.stateName !== "Closed"),
      ),
    );
  }

  async newInvoice(params: NewInvoiceParams): Promise<Invoice> {
    if (params.amount <= 0n) throw rpcError("new_invoice", "amount must be greater than 0");
    const preimage: Hash256 = `0x${randomBytes(32).toString("hex")}`;
    const paymentHash: Hash256 = `0x${createHash("sha256").update(Buffer.from(preimage.slice(2), "hex")).digest("hex")}`;
    const currency = params.currency ?? TESTNET_CURRENCY;
    const invoice: Invoice = {
      address: `${currency.toLowerCase()}1mock${paymentHash.slice(2)}`,
      currency,
      amount: params.amount,
      paymentHash,
      timestamp: now(),
      description: params.description,
      expirySeconds: params.expirySeconds,
      payeePubkey: this.self.pubkey,
    };
    const stored: StoredInvoice = { owner: this.name, invoice, status: "Open", preimage };
    this.self.invoices.set(paymentHash, stored);
    this.registry.invoicesByAddress.set(invoice.address, stored);
    return structuredClone(invoice);
  }

  async getInvoice(paymentHash: Hash256): Promise<InvoiceWithStatus> {
    const stored = this.ownInvoice("get_invoice", paymentHash);
    return withStatus(stored);
  }

  async parseInvoice(invoice: string): Promise<Invoice> {
    const stored = this.registry.invoicesByAddress.get(invoice);
    if (!stored) throw rpcError("parse_invoice", `Failed to parse invoice: ${invoice}`);
    return structuredClone(stored.invoice);
  }

  async sendPayment(params: SendPaymentParams): Promise<Payment> {
    const method = "send_payment";
    const target = this.registry.invoicesByAddress.get(params.invoice);
    if (!target) throw rpcError(method, `Failed to parse invoice: ${params.invoice}`);
    if (target.owner === this.name) throw rpcError(method, "allow_self_payment is not enable, can not pay to self");
    if (refreshStatus(target) === "Expired") throw rpcError(method, "invoice is expired");

    const { paymentHash, amount } = target.invoice;
    const previous = this.self.payments.get(paymentHash);
    if (previous && previous.status !== "Failed") {
      throw rpcError(method, `Payment session already exists: ${paymentHash}`);
    }
    const required = amount ?? 0n;
    if (!this.hasRoute(target.owner, required)) {
      throw rpcError(method, "Failed to build route, PathFind error: no path found");
    }

    const created = now();
    const payment: Payment = {
      paymentHash,
      preimage: null,
      status: "Created",
      createdAt: created,
      lastUpdatedAt: created,
      failedError: null,
      fee: 0n,
    };
    if (params.dryRun) return payment;

    this.self.payments.set(paymentHash, payment);
    this.settleLater(payment, target);
    return structuredClone(payment);
  }

  async getPayment(paymentHash: Hash256): Promise<Payment> {
    const payment = this.self.payments.get(paymentHash);
    if (!payment) throw rpcError("get_payment", `Payment session not found: ${paymentHash}`);
    return structuredClone(payment);
  }

  async cancelInvoice(paymentHash: Hash256): Promise<InvoiceWithStatus> {
    const stored = this.ownInvoice("cancel_invoice", paymentHash);
    const status = refreshStatus(stored);
    if (status !== "Open") {
      throw rpcError("cancel_invoice", `invoice can not be canceled, current status: ${status}`);
    }
    stored.status = "Cancelled";
    return withStatus(stored);
  }

  private ownInvoice(method: string, paymentHash: Hash256): StoredInvoice {
    const stored = this.self.invoices.get(paymentHash);
    if (!stored) throw rpcError(method, "invoice not found");
    return stored;
  }

  /** Enough outbound liquidity on our side and inbound liquidity on the payee's side, over channels that are payable. */
  private hasRoute(payee: string, amount: bigint): boolean {
    const out = payableChannels(this.self).some((c) => c.localBalance >= amount);
    const into = payableChannels(this.registry.node(payee)).some((c) => c.remoteBalance >= amount);
    return out && into;
  }

  /** Created -> Inflight (payee invoice Received) -> Success (payee invoice Paid), or Failed if the payee rejects. */
  private settleLater(payment: Payment, target: StoredInvoice): void {
    const total = 200 + Math.floor(Math.random() * 201);
    later(Math.min(50, total / 4), () => {
      const status = refreshStatus(target);
      payment.status = "Inflight";
      payment.lastUpdatedAt = now();
      if (status !== "Open") {
        fail(payment, "IncorrectOrUnknownPaymentDetails");
        return;
      }
      target.status = "Received";
      later(total - Math.min(50, total / 4), () => {
        target.status = "Paid";
        payment.status = "Success";
        payment.preimage = target.preimage;
        payment.lastUpdatedAt = now();
      });
    });
  }
}

function payableChannels(node: MockNode): Channel[] {
  const online = new Set(node.peers.map((p) => p.pubkey));
  return node.channels.filter((c) => c.stateName === "ChannelReady" && c.enabled && online.has(c.pubkey));
}

/** Open invoices past their expiry become Expired, as the real node reports them. */
function refreshStatus(stored: StoredInvoice): InvoiceStatus {
  const { timestamp, expirySeconds } = stored.invoice;
  if (stored.status === "Open" && expirySeconds !== null && now() > timestamp + expirySeconds * 1000n) {
    stored.status = "Expired";
  }
  return stored.status;
}

function withStatus(stored: StoredInvoice): InvoiceWithStatus {
  const status = refreshStatus(stored);
  return { invoice: structuredClone(stored.invoice), status };
}

function fail(payment: Payment, reason: string): void {
  payment.status = "Failed";
  payment.failedError = reason;
  payment.lastUpdatedAt = now();
}

function rpcError(method: string, message: string): FiberRpcError {
  return new FiberRpcError(message, { kind: "rpc", method, code: RPC_ERROR_CODE });
}

function later(ms: number, fn: () => void): void {
  setTimeout(fn, ms).unref?.();
}

function now(): bigint {
  return BigInt(Date.now());
}

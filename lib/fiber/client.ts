import "server-only";

/**
 * Typed view of the Fiber node (fnn v0.10.1) JSON-RPC methods Packet uses.
 * All amounts are shannons as bigint; all timestamps are milliseconds since epoch as bigint.
 * Implementations: LiveFiberClient (./live) talks to a real node, MockFiberClient (./mock) is in-memory.
 */

/** 0x-prefixed 32-byte hex, e.g. a payment hash or channel id. */
export type Hash256 = string;
/** 33-byte compressed secp256k1 key, hex WITHOUT 0x. */
export type Pubkey = string;

export type Currency = "Fibb" | "Fibt" | "Fibd";
export const TESTNET_CURRENCY: Currency = "Fibt";

export type InvoiceStatus = "Open" | "Received" | "Paid" | "Cancelled" | "Expired";
export type PaymentStatus = "Created" | "Inflight" | "Success" | "Failed";

export interface NodeInfo {
  version: string;
  commitHash: string;
  pubkey: Pubkey;
  nodeName: string | null;
  addresses: string[];
  chainHash: Hash256;
  channelCount: bigint;
  pendingChannelCount: bigint;
  peersCount: bigint;
}

export interface Peer {
  pubkey: Pubkey;
  address: string;
}

export interface Channel {
  channelId: Hash256;
  /** Counterparty. */
  pubkey: Pubkey;
  /** state.state_name, e.g. "ChannelReady". Ready does not mean payable: the peer must also be online. */
  stateName: string;
  isPublic: boolean;
  enabled: boolean;
  localBalance: bigint;
  remoteBalance: bigint;
  offeredTlcBalance: bigint;
  receivedTlcBalance: bigint;
  createdAt: bigint;
}

export interface Invoice {
  /** The encoded invoice string (show this as the QR code). */
  address: string;
  currency: Currency;
  amount: bigint | null;
  paymentHash: Hash256;
  timestamp: bigint;
  description: string | null;
  expirySeconds: bigint | null;
  payeePubkey: Pubkey | null;
}

export interface InvoiceWithStatus {
  invoice: Invoice;
  /** Only "Paid" means funded. */
  status: InvoiceStatus;
}

export interface Payment {
  paymentHash: Hash256;
  preimage: Hash256 | null;
  status: PaymentStatus;
  createdAt: bigint;
  lastUpdatedAt: bigint;
  failedError: string | null;
  fee: bigint;
}

export interface ListChannelsParams {
  pubkey?: Pubkey;
  includeClosed?: boolean;
}

export interface NewInvoiceParams {
  amount: bigint;
  description: string;
  expirySeconds: bigint;
  /** Defaults to "Fibt" (testnet). */
  currency?: Currency;
}

/** Pays an invoice. There is deliberately no amount field: the node takes it from the invoice. */
export interface SendPaymentParams {
  invoice: string;
  /** Check that a route exists without spending anything. */
  dryRun?: boolean;
  maxFeeAmount?: bigint;
  timeoutSeconds?: bigint;
}

export interface FiberClient {
  readonly name: string;
  nodeInfo(): Promise<NodeInfo>;
  listPeers(): Promise<Peer[]>;
  listChannels(params?: ListChannelsParams): Promise<Channel[]>;
  newInvoice(params: NewInvoiceParams): Promise<Invoice>;
  getInvoice(paymentHash: Hash256): Promise<InvoiceWithStatus>;
  parseInvoice(invoice: string): Promise<Invoice>;
  /** Returns status "Created" at once; poll getPayment until "Success" or "Failed". */
  sendPayment(params: SendPaymentParams): Promise<Payment>;
  getPayment(paymentHash: Hash256): Promise<Payment>;
  cancelInvoice(paymentHash: Hash256): Promise<InvoiceWithStatus>;
}

/**
 * rpc: the node answered with a JSON-RPC error (message is the node's own text).
 * http / network / timeout / protocol: the call never got a usable answer.
 */
export type FiberErrorKind = "rpc" | "http" | "network" | "timeout" | "protocol";

export class FiberRpcError extends Error {
  readonly kind: FiberErrorKind;
  readonly method: string;
  readonly code: number | null;
  readonly data: unknown;

  constructor(
    message: string,
    opts: { kind: FiberErrorKind; method: string; code?: number | null; data?: unknown; cause?: unknown },
  ) {
    super(message, { cause: opts.cause });
    this.name = "FiberRpcError";
    this.kind = opts.kind;
    this.method = opts.method;
    this.code = opts.code ?? null;
    this.data = opts.data;
  }
}

const TERMINAL_PAYMENT: ReadonlySet<PaymentStatus> = new Set(["Success", "Failed"]);

export function isPaymentFinal(status: PaymentStatus): boolean {
  return TERMINAL_PAYMENT.has(status);
}

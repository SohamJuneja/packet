import "server-only";
import type {
  Channel,
  Currency,
  Invoice,
  InvoiceStatus,
  InvoiceWithStatus,
  NodeInfo,
  Payment,
  PaymentStatus,
  Peer,
} from "./client";
import { fromHex } from "./hex";

/** Decoders from raw fnn JSON (hex strings, snake_case) to the typed client shapes. They throw WireError on bad input. */

export class WireError extends Error {
  override name = "WireError";
}

type Obj = Record<string, unknown>;

const CURRENCIES: readonly Currency[] = ["Fibb", "Fibt", "Fibd"];
const INVOICE_STATUSES: readonly InvoiceStatus[] = ["Open", "Received", "Paid", "Cancelled", "Expired"];
const PAYMENT_STATUSES: readonly PaymentStatus[] = ["Created", "Inflight", "Success", "Failed"];

function obj(value: unknown, what: string): Obj {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new WireError(`${what}: expected an object`);
  }
  return value as Obj;
}

function arr(o: Obj, key: string): unknown[] {
  const v = o[key];
  if (!Array.isArray(v)) throw new WireError(`${key}: expected an array`);
  return v;
}

function str(o: Obj, key: string): string {
  const v = o[key];
  if (typeof v !== "string") throw new WireError(`${key}: expected a string`);
  return v;
}

function optStr(o: Obj, key: string): string | null {
  return o[key] == null ? null : str(o, key);
}

function bool(o: Obj, key: string): boolean {
  const v = o[key];
  if (typeof v !== "boolean") throw new WireError(`${key}: expected a boolean`);
  return v;
}

function hex(o: Obj, key: string): bigint {
  try {
    return fromHex(str(o, key));
  } catch {
    throw new WireError(`${key}: expected a 0x hex number`);
  }
}

function optHex(o: Obj, key: string): bigint | null {
  return o[key] == null ? null : hex(o, key);
}

function oneOf<T extends string>(value: string, allowed: readonly T[], what: string): T {
  if (!(allowed as readonly string[]).includes(value)) throw new WireError(`${what}: unknown value "${value}"`);
  return value as T;
}

export function decodeNodeInfo(raw: unknown): NodeInfo {
  const o = obj(raw, "node_info");
  return {
    version: str(o, "version"),
    commitHash: str(o, "commit_hash"),
    pubkey: str(o, "pubkey"),
    nodeName: optStr(o, "node_name"),
    addresses: arr(o, "addresses").filter((a): a is string => typeof a === "string"),
    chainHash: str(o, "chain_hash"),
    channelCount: hex(o, "channel_count"),
    pendingChannelCount: hex(o, "pending_channel_count"),
    peersCount: hex(o, "peers_count"),
  };
}

export function decodePeers(raw: unknown): Peer[] {
  return arr(obj(raw, "list_peers"), "peers").map((p) => {
    const o = obj(p, "peer");
    return { pubkey: str(o, "pubkey"), address: str(o, "address") };
  });
}

export function decodeChannels(raw: unknown): Channel[] {
  return arr(obj(raw, "list_channels"), "channels").map((c) => {
    const o = obj(c, "channel");
    return {
      channelId: str(o, "channel_id"),
      pubkey: str(o, "pubkey"),
      stateName: str(obj(o.state, "state"), "state_name"),
      isPublic: bool(o, "is_public"),
      enabled: bool(o, "enabled"),
      localBalance: hex(o, "local_balance"),
      remoteBalance: hex(o, "remote_balance"),
      offeredTlcBalance: hex(o, "offered_tlc_balance"),
      receivedTlcBalance: hex(o, "received_tlc_balance"),
      createdAt: hex(o, "created_at"),
    };
  });
}

/** Invoice attrs are a list of single-key objects, e.g. [{ "description": "..." }, { "expiry_time": "0xe10" }]. */
function attr(attrs: unknown[], key: string): unknown {
  for (const a of attrs) {
    if (typeof a === "object" && a !== null && key in a) return (a as Obj)[key];
  }
  return undefined;
}

function expirySeconds(value: unknown): bigint | null {
  if (typeof value === "string") return fromHex(value);
  if (typeof value === "object" && value !== null && "secs" in value) {
    const secs = (value as Obj).secs;
    if (typeof secs === "number" && Number.isSafeInteger(secs)) return BigInt(secs);
    if (typeof secs === "string") return fromHex(secs);
  }
  return null;
}

export function decodeInvoice(raw: unknown, address: string): Invoice {
  const o = obj(raw, "invoice");
  const data = obj(o.data, "invoice.data");
  const attrs = Array.isArray(data.attrs) ? data.attrs : [];
  const description = attr(attrs, "description");
  const payee = attr(attrs, "payee_public_key");
  return {
    address,
    currency: oneOf(str(o, "currency"), CURRENCIES, "currency"),
    amount: optHex(o, "amount"),
    paymentHash: str(data, "payment_hash"),
    timestamp: hex(data, "timestamp"),
    description: typeof description === "string" ? description : null,
    expirySeconds: expirySeconds(attr(attrs, "expiry_time")),
    payeePubkey: typeof payee === "string" ? payee : null,
  };
}

/** new_invoice result: { invoice_address, invoice }. */
export function decodeNewInvoice(raw: unknown): Invoice {
  const o = obj(raw, "new_invoice");
  return decodeInvoice(o.invoice, str(o, "invoice_address"));
}

/** get_invoice / cancel_invoice result: { invoice_address, invoice, status }. */
export function decodeInvoiceWithStatus(raw: unknown): InvoiceWithStatus {
  const o = obj(raw, "invoice result");
  return {
    invoice: decodeInvoice(o.invoice, str(o, "invoice_address")),
    status: oneOf(str(o, "status"), INVOICE_STATUSES, "invoice status"),
  };
}

/** send_payment / get_payment result. */
export function decodePayment(raw: unknown): Payment {
  const o = obj(raw, "payment");
  return {
    paymentHash: str(o, "payment_hash"),
    preimage: optStr(o, "payment_preimage"),
    status: oneOf(str(o, "status"), PAYMENT_STATUSES, "payment status"),
    createdAt: hex(o, "created_at"),
    lastUpdatedAt: hex(o, "last_updated_at"),
    failedError: optStr(o, "failed_error"),
    fee: hex(o, "fee"),
  };
}

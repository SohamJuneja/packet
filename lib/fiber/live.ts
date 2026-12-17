import "server-only";
import {
  FiberRpcError,
  TESTNET_CURRENCY,
  type Channel,
  type FiberClient,
  type Hash256,
  type Invoice,
  type InvoiceWithStatus,
  type ListChannelsParams,
  type NewInvoiceParams,
  type NodeInfo,
  type Payment,
  type Peer,
  type SendPaymentParams,
} from "./client";
import { toHex } from "./hex";
import {
  WireError,
  decodeChannels,
  decodeInvoice,
  decodeInvoiceWithStatus,
  decodeNewInvoice,
  decodeNodeInfo,
  decodePayment,
  decodePeers,
} from "./wire";

const DEFAULT_TIMEOUT_MS = 10_000;

/** Talks JSON-RPC 2.0 to a real fnn node. Params go out as [ { ... } ], or [] for methods without params. */
export class LiveFiberClient implements FiberClient {
  private nextId = 1;

  constructor(
    readonly name: string,
    private readonly rpcUrl: string,
    private readonly timeoutMs = DEFAULT_TIMEOUT_MS,
  ) {}

  async nodeInfo(): Promise<NodeInfo> {
    return this.call("node_info", null, decodeNodeInfo);
  }

  async listPeers(): Promise<Peer[]> {
    return this.call("list_peers", null, decodePeers);
  }

  async listChannels(params: ListChannelsParams = {}): Promise<Channel[]> {
    return this.call(
      "list_channels",
      compact({ pubkey: params.pubkey, include_closed: params.includeClosed }),
      decodeChannels,
    );
  }

  async newInvoice(params: NewInvoiceParams): Promise<Invoice> {
    return this.call(
      "new_invoice",
      {
        amount: toHex(params.amount),
        currency: params.currency ?? TESTNET_CURRENCY,
        description: params.description,
        expiry: toHex(params.expirySeconds),
        hash_algorithm: "sha256",
      },
      decodeNewInvoice,
    );
  }

  async getInvoice(paymentHash: Hash256): Promise<InvoiceWithStatus> {
    return this.call("get_invoice", { payment_hash: paymentHash }, decodeInvoiceWithStatus);
  }

  async parseInvoice(invoice: string): Promise<Invoice> {
    return this.call("parse_invoice", { invoice }, (raw) => {
      const result = raw as { invoice?: unknown } | null;
      return decodeInvoice(result?.invoice, invoice);
    });
  }

  async sendPayment(params: SendPaymentParams): Promise<Payment> {
    return this.call(
      "send_payment",
      compact({
        invoice: params.invoice,
        dry_run: params.dryRun,
        max_fee_amount: params.maxFeeAmount === undefined ? undefined : toHex(params.maxFeeAmount),
        timeout: params.timeoutSeconds === undefined ? undefined : toHex(params.timeoutSeconds),
      }),
      decodePayment,
    );
  }

  async getPayment(paymentHash: Hash256): Promise<Payment> {
    return this.call("get_payment", { payment_hash: paymentHash }, decodePayment);
  }

  async cancelInvoice(paymentHash: Hash256): Promise<InvoiceWithStatus> {
    return this.call("cancel_invoice", { payment_hash: paymentHash }, decodeInvoiceWithStatus);
  }

  private async call<T>(method: string, params: Record<string, unknown> | null, decode: (raw: unknown) => T): Promise<T> {
    const body = JSON.stringify({ jsonrpc: "2.0", id: this.nextId++, method, params: params ? [params] : [] });

    let res: Response;
    try {
      res = await fetch(this.rpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
        cache: "no-store",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (err) {
      if (err instanceof DOMException && (err.name === "TimeoutError" || err.name === "AbortError")) {
        throw new FiberRpcError(`${this.name}: ${method} timed out after ${this.timeoutMs} ms`, {
          kind: "timeout",
          method,
          cause: err,
        });
      }
      throw new FiberRpcError(`${this.name}: cannot reach the Fiber node (${networkReason(err)})`, {
        kind: "network",
        method,
        cause: err,
      });
    }

    if (!res.ok) {
      throw new FiberRpcError(`${this.name}: ${method} returned HTTP ${res.status}`, { kind: "http", method });
    }

    let json: { result?: unknown; error?: { code?: unknown; message?: unknown; data?: unknown } };
    try {
      json = await res.json();
    } catch (err) {
      throw new FiberRpcError(`${this.name}: ${method} returned invalid JSON`, { kind: "protocol", method, cause: err });
    }

    if (json.error) {
      const { code, message, data } = json.error;
      throw new FiberRpcError(typeof message === "string" ? message : `${method} failed`, {
        kind: "rpc",
        method,
        code: typeof code === "number" ? code : null,
        data,
      });
    }

    try {
      return decode(json.result);
    } catch (err) {
      if (!(err instanceof WireError)) throw err;
      throw new FiberRpcError(`${this.name}: unexpected ${method} result: ${err.message}`, {
        kind: "protocol",
        method,
        cause: err,
      });
    }
  }
}

/** Drops undefined fields so optional params are omitted rather than sent as null. */
function compact(params: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined));
}

function networkReason(err: unknown): string {
  const cause = err instanceof Error ? (err.cause as { code?: unknown } | undefined) : undefined;
  if (cause && typeof cause.code === "string") return cause.code;
  return err instanceof Error ? err.message : String(err);
}

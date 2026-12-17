import { afterEach, describe, expect, it, vi } from "vitest";
import { FiberRpcError } from "./client";
import { LiveFiberClient } from "./live";

const URL_ = "http://127.0.0.1:8227";
const HASH = `0x${"ab".repeat(32)}`;
const PUBKEY = `02${"cd".repeat(32)}`;

type FetchArgs = [string, RequestInit];

function stubFetch(result: unknown) {
  const fetchMock = vi.fn(async (..._args: FetchArgs) => Response.json({ jsonrpc: "2.0", id: 1, result }));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function sentBody(fetchMock: ReturnType<typeof stubFetch>) {
  const init = fetchMock.mock.calls[0]?.[1];
  return JSON.parse(String(init?.body));
}

const rawInvoice = {
  currency: "Fibt",
  amount: "0x14533f40",
  signature: "00",
  data: {
    timestamp: "0x193b0a4c000",
    payment_hash: HASH,
    attrs: [{ description: "red envelope" }, { expiry_time: "0xe10" }, { hash_algorithm: "sha256" }, { payee_public_key: PUBKEY }],
  },
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("LiveFiberClient", () => {
  it("sends node_info with params [] and decodes hex fields", async () => {
    const fetchMock = stubFetch({
      version: "0.10.1",
      commit_hash: "abc",
      pubkey: PUBKEY,
      features: [],
      node_name: null,
      addresses: ["/ip4/1.2.3.4/tcp/8228"],
      chain_hash: HASH,
      channel_count: "0x2",
      pending_channel_count: "0x0",
      peers_count: "0x3",
    });
    const info = await new LiveFiberClient("hub", URL_).nodeInfo();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(URL_);
    expect(sentBody(fetchMock)).toMatchObject({ jsonrpc: "2.0", method: "node_info", params: [] });
    expect(info).toMatchObject({ version: "0.10.1", pubkey: PUBKEY, channelCount: 2n, peersCount: 3n, nodeName: null });
  });

  it("sends new_invoice as one params object with hex numbers and sha256", async () => {
    const fetchMock = stubFetch({ invoice_address: "fibt1xyz", invoice: rawInvoice });
    const invoice = await new LiveFiberClient("hub", URL_).newInvoice({
      amount: 341_000_000n,
      description: "red envelope",
      expirySeconds: 3600n,
    });
    expect(sentBody(fetchMock).params).toEqual([
      { amount: "0x14533f40", currency: "Fibt", description: "red envelope", expiry: "0xe10", hash_algorithm: "sha256" },
    ]);
    expect(invoice).toEqual({
      address: "fibt1xyz",
      currency: "Fibt",
      amount: 341_000_000n,
      paymentHash: HASH,
      timestamp: 0x193b0a4c000n,
      description: "red envelope",
      expirySeconds: 3600n,
      payeePubkey: PUBKEY,
    });
  });

  it("sends send_payment with only the invoice (never an amount)", async () => {
    const fetchMock = stubFetch({
      payment_hash: HASH,
      payment_preimage: null,
      status: "Created",
      created_at: "0x10",
      last_updated_at: "0x10",
      failed_error: null,
      fee: "0x0",
      routers: [],
    });
    const payment = await new LiveFiberClient("sender", URL_).sendPayment({ invoice: "fibt1xyz", dryRun: true });
    expect(sentBody(fetchMock).params).toEqual([{ invoice: "fibt1xyz", dry_run: true }]);
    expect(payment).toEqual({
      paymentHash: HASH,
      preimage: null,
      status: "Created",
      createdAt: 16n,
      lastUpdatedAt: 16n,
      failedError: null,
      fee: 0n,
    });
  });

  it("decodes list_channels balances and state_name", async () => {
    stubFetch({
      channels: [
        {
          channel_id: HASH,
          is_public: true,
          pubkey: PUBKEY,
          state: { state_name: "ChannelReady", state_flags: [] },
          local_balance: "0x2540be400",
          remote_balance: "0x0",
          offered_tlc_balance: "0x0",
          received_tlc_balance: "0x0",
          created_at: "0x193b0a4c000",
          enabled: true,
        },
      ],
    });
    const [channel] = await new LiveFiberClient("hub", URL_).listChannels();
    expect(channel).toMatchObject({ stateName: "ChannelReady", localBalance: 10_000_000_000n, remoteBalance: 0n });
  });

  it("decodes get_invoice status", async () => {
    stubFetch({ invoice_address: "fibt1xyz", invoice: rawInvoice, status: "Paid" });
    const result = await new LiveFiberClient("hub", URL_).getInvoice(HASH);
    expect(result.status).toBe("Paid");
    expect(result.invoice.address).toBe("fibt1xyz");
  });

  it("throws FiberRpcError with the node's own message", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32000, message: `Payment session already exists: ${HASH}` } }),
      ),
    );
    const err = await new LiveFiberClient("sender", URL_).sendPayment({ invoice: "fibt1xyz" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(FiberRpcError);
    expect(err).toMatchObject({ kind: "rpc", code: -32000, method: "send_payment" });
    expect((err as Error).message).toBe(`Payment session already exists: ${HASH}`);
  });

  it("reports an unreachable node as a network error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } });
      }),
    );
    const err = await new LiveFiberClient("hub", URL_).nodeInfo().catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: "network", method: "node_info" });
    expect((err as Error).message).toContain("ECONNREFUSED");
  });

  it("times out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_, reject) => init.signal?.addEventListener("abort", () => reject(init.signal?.reason))),
      ),
    );
    const err = await new LiveFiberClient("hub", URL_, 20).nodeInfo().catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: "timeout" });
  });

  it("rejects a malformed result as a protocol error", async () => {
    stubFetch({ peers: [{ pubkey: 42 }] });
    const err = await new LiveFiberClient("hub", URL_).listPeers().catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: "protocol", method: "list_peers" });
  });
});

import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { runProbe, type ProbeUrls } from "./live-probe";

/**
 * A tiny fake fnn speaking the wire format by hand (hex numbers, snake_case, params as [ {...} ]), shared by
 * three "nodes". Quirks can be switched on to check that the probe reports FAIL and prints the raw JSON.
 */
interface Quirks {
  dryRunCreatesSession?: boolean;
  secondsTimestamps?: boolean;
  expiryAsSecsObject?: boolean;
}

interface FakeInvoice {
  address: string;
  hash: string;
  amount: bigint;
  description: string;
  expiry: bigint;
  status: "Open" | "Paid" | "Cancelled";
  owner: string;
}

function fakeNetwork(quirks: Quirks = {}) {
  const invoices = new Map<string, FakeInvoice>();
  const payments = new Map<string, { node: string; hash: string; created: number; updated: number; status: string }>();
  const hex = (n: bigint | number) => `0x${BigInt(n).toString(16)}`;
  const stamp = (ms: number) => (quirks.secondsTimestamps ? Math.floor(ms / 1000) : ms);

  const invoiceJson = (inv: FakeInvoice) => ({
    currency: "Fibt",
    amount: hex(inv.amount),
    signature: null,
    data: {
      timestamp: hex(Date.now()),
      payment_hash: inv.hash,
      attrs: [
        { description: inv.description },
        { expiry_time: quirks.expiryAsSecsObject ? { secs: Number(inv.expiry), nanos: 0 } : hex(inv.expiry) },
        { hash_algorithm: "sha256" },
      ],
    },
  });

  const handle = (node: string, method: string, p: any): { result?: unknown; error?: { code: number; message: string } } => {
    const err = (message: string) => ({ error: { code: -32000, message } });
    switch (method) {
      case "node_info":
        return { result: { version: "0.10.1-fake", pubkey: `02${node}` } };
      case "list_peers":
        return p === undefined ? { result: { peers: [{ pubkey: "02aa", address: "/ip4/127.0.0.1/tcp/8228" }] } } : err("bad params");
      case "new_invoice": {
        const preimage = randomBytes(32);
        const hash = `0x${createHash("sha256").update(preimage).digest("hex")}`;
        const inv: FakeInvoice = {
          address: `fibt${BigInt(p.amount)}1${randomBytes(20).toString("hex")}`,
          hash,
          amount: BigInt(p.amount),
          description: p.description,
          expiry: BigInt(p.expiry),
          status: "Open",
          owner: node,
        };
        invoices.set(inv.address, inv);
        return { result: { invoice_address: inv.address, invoice: invoiceJson(inv) } };
      }
      case "parse_invoice": {
        const inv = invoices.get(p.invoice);
        return inv ? { result: { invoice: invoiceJson(inv) } } : err("invalid invoice");
      }
      case "get_invoice":
      case "cancel_invoice": {
        const inv = [...invoices.values()].find((i) => i.hash === p.payment_hash && i.owner === node);
        if (!inv) return err("invoice not found");
        if (method === "cancel_invoice") {
          if (inv.status !== "Open") return err("invoice can not be cancelled");
          inv.status = "Cancelled";
        }
        return { result: { invoice_address: inv.address, invoice: invoiceJson(inv), status: inv.status } };
      }
      case "send_payment": {
        const inv = invoices.get(p.invoice);
        if (!inv) return err("invalid invoice");
        const now = Date.now();
        const pay = { node, hash: inv.hash, created: now, updated: now, status: "Created" };
        if (p.dry_run && !quirks.dryRunCreatesSession) {
          return { result: { payment_hash: inv.hash, status: "Created", created_at: hex(stamp(now)), last_updated_at: hex(stamp(now)), fee: "0x0" } };
        }
        payments.set(`${node}:${inv.hash}`, pay);
        if (!p.dry_run) {
          setTimeout(() => {
            pay.status = "Success";
            pay.updated = Date.now();
            inv.status = "Paid";
          }, 30);
        }
        return { result: { payment_hash: inv.hash, status: pay.status, created_at: hex(stamp(now)), last_updated_at: hex(stamp(now)), fee: "0x0" } };
      }
      case "get_payment": {
        const pay = payments.get(`${node}:${p.payment_hash}`);
        if (!pay) return err(`Payment session not found: ${p.payment_hash}`);
        return {
          result: {
            payment_hash: pay.hash,
            status: pay.status,
            created_at: hex(stamp(pay.created)),
            last_updated_at: hex(stamp(pay.updated)),
            fee: "0x186a0",
          },
        };
      }
      default:
        return err(`method ${method} not found`);
    }
  };

  const servers: Server[] = [];
  const start = async (): Promise<ProbeUrls> => {
    const urls: Record<string, string> = {};
    for (const node of ["hub", "sender", "receiver"]) {
      const server = createServer((req, res) => {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const msg = JSON.parse(body);
          expect(Array.isArray(msg.params)).toBe(true);
          const out = handle(node, msg.method, msg.params[0]);
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ jsonrpc: "2.0", id: msg.id, ...out }));
        });
      });
      await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
      servers.push(server);
      urls[node] = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    }
    return urls as unknown as ProbeUrls;
  };
  const stop = () => Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  return { start, stop, invoices };
}

let net: ReturnType<typeof fakeNetwork> | null = null;
afterEach(async () => {
  await net?.stop();
  net = null;
});

async function probe(quirks: Quirks = {}) {
  net = fakeNetwork(quirks);
  const urls = await net.start();
  const out: string[] = [];
  const lines = await runProbe(urls, (l) => out.push(l), { pollMs: 10, payWaitMs: 2000 });
  return { lines, out: out.join("\n") };
}

describe("live probe", () => {
  it("passes every line against a node that behaves as assumed, and cancels its receiver invoice", async () => {
    const { lines, out } = await probe();
    expect(lines.filter((l) => !l.pass)).toEqual([]);
    expect(lines.map((l) => l.name)).toEqual([
      "hub node_info",
      "sender node_info",
      "receiver node_info",
      "receiver new_invoice returns invoice_address and payment_hash",
      "hub parse_invoice of a receiver invoice gives Fibt and the amount",
      "invoice attrs decode to description and expiry",
      "hub send_payment dry_run succeeds for a routable invoice",
      "dry_run leaves no payment session (get_payment is an rpc error)",
      "get_payment of a random hash is an rpc error",
      "list_peers with [] params works",
      "get_invoice goes Open -> Paid after a real 0.5 CKB payment",
      "sender payment reaches Success",
      "created_at and last_updated_at are ms since epoch",
    ]);
    expect(out).toMatch(/PASS: 13\/13 checks passed/);
    expect([...net!.invoices.values()].filter((i) => i.owner === "receiver").map((i) => i.status)).toEqual(["Cancelled"]);
  });

  it("accepts expiry_time given as { secs }", async () => {
    const { lines } = await probe({ expiryAsSecsObject: true });
    expect(lines.every((l) => l.pass)).toBe(true);
  });

  it("FAILs and prints the raw JSON when dry_run leaves a session behind", async () => {
    const { lines, out } = await probe({ dryRunCreatesSession: true });
    expect(lines.find((l) => l.name.startsWith("dry_run leaves"))!.pass).toBe(false);
    expect(out).toMatch(/FAIL {2}dry_run leaves no payment session[^\n]*\n {6}raw: \{/);
    expect(out).toContain('"status": "Created"');
  });

  it("FAILs and prints the raw JSON when timestamps are not milliseconds", async () => {
    const { lines, out } = await probe({ secondsTimestamps: true });
    expect(lines.filter((l) => !l.pass).map((l) => l.name)).toEqual(["created_at and last_updated_at are ms since epoch"]);
    expect(out).toContain('"created_at": "0x');
  });

  it("stops early with FAIL when a node is unreachable", async () => {
    const lines = await runProbe(
      { hub: "http://127.0.0.1:1", sender: "http://127.0.0.1:1", receiver: "http://127.0.0.1:1" },
      () => {},
    );
    expect(lines).toHaveLength(1);
    expect(lines[0]!.pass).toBe(false);
  });
});

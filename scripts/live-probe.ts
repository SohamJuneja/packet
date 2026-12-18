/**
 * Live probe: checks, against the real fnn nodes, each assumption listed in PROGRESS.md under
 * "Assumptions about the real node". Run it on the server, next to the nodes:
 *
 *   node scripts/live-probe.ts            # or: pnpm probe:live
 *
 * Node URLs come from FNN_HUB_RPC, FNN_SENDER_RPC and FNN_RECEIVER_RPC (defaults: 127.0.0.1 ports 8227, 8237, 8247).
 * It spends at most 0.51 CKB: one 0.5 CKB payment from the sender to the hub (both ours) plus a fee capped at
 * 0.01 CKB. Invoices it creates on the receiver are cancelled at the end. Prints PASS/FAIL per line and, for
 * anything that does not match, the raw JSON the node returned. Exit code 0 only if every line passes.
 *
 * Self-contained on purpose (no app imports): it must run with plain `node` and show the wire format as-is.
 */
import { randomBytes } from "node:crypto";
import { pathToFileURL } from "node:url";

export interface ProbeUrls {
  hub: string;
  sender: string;
  receiver: string;
}

type RpcResult =
  | { ok: true; result: any; raw: unknown }
  | { ok: false; kind: "rpc" | "http" | "network" | "timeout" | "protocol"; message: string; raw: unknown };

const PAY_SHANNONS = 50_000_000n; // 0.5 CKB
const MAX_FEE_SHANNONS = 1_000_000n; // 0.01 CKB
const INVOICE_EXPIRY_SECONDS = 600n;
const DAY_MS = 86_400_000n;

let rpcId = 1;

export async function rpc(url: string, method: string, params: Record<string, unknown> | null, timeoutMs = 15_000): Promise<RpcResult> {
  const body = JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method, params: params ? [params] : [] });
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const name = (err as Error)?.name;
    const kind = name === "TimeoutError" || name === "AbortError" ? "timeout" : "network";
    return { ok: false, kind, message: String((err as Error)?.message ?? err), raw: null };
  }
  const text = await res.text();
  if (!res.ok) return { ok: false, kind: "http", message: `HTTP ${res.status}`, raw: text };
  let json: any;
  try {
    json = JSON.parse(text);
  } catch {
    return { ok: false, kind: "protocol", message: "invalid JSON", raw: text };
  }
  if (json && json.error) return { ok: false, kind: "rpc", message: String(json.error.message ?? "rpc error"), raw: json };
  return { ok: true, result: json?.result, raw: json };
}

const toHex = (n: bigint) => `0x${n.toString(16)}`;
function fromHex(v: unknown): bigint | null {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]+$/.test(v)) return null;
  return BigInt(v);
}

/** attrs are a list of single-key objects: [{ "description": "..." }, { "expiry_time": "0x258" or { "secs": 600 } }]. */
function attr(attrs: unknown, key: string): unknown {
  if (!Array.isArray(attrs)) return undefined;
  for (const a of attrs) if (a && typeof a === "object" && key in a) return (a as Record<string, unknown>)[key];
  return undefined;
}
function expirySeconds(v: unknown): bigint | null {
  if (typeof v === "string") return fromHex(v);
  if (v && typeof v === "object" && "secs" in v) {
    const s = (v as { secs: unknown }).secs;
    if (typeof s === "number" && Number.isSafeInteger(s)) return BigInt(s);
    return fromHex(s);
  }
  return null;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const randomHash = () => `0x${randomBytes(32).toString("hex")}`;

export interface ProbeLine {
  name: string;
  pass: boolean;
  detail: string;
  raw?: unknown;
}

export async function runProbe(
  urls: ProbeUrls,
  log: (line: string) => void = console.log,
  opts: { pollMs?: number; payWaitMs?: number } = {},
): Promise<ProbeLine[]> {
  const pollMs = opts.pollMs ?? 250;
  const payWaitMs = opts.payWaitMs ?? 30_000;
  const lines: ProbeLine[] = [];
  const toCancel: string[] = [];

  const report = (name: string, pass: boolean, detail: string, raw?: unknown) => {
    lines.push({ name, pass, detail, raw });
    log(`${pass ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
    if (!pass && raw !== undefined) log(`      raw: ${JSON.stringify(raw, null, 2).replace(/\n/g, "\n      ")}`);
  };
  const fail = (name: string, r: RpcResult) =>
    report(name, false, r.ok ? "unexpected result" : `${r.kind} error: ${r.message}`, r.raw);

  // 0. Nodes reachable.
  for (const [role, url] of Object.entries(urls)) {
    const info = await rpc(url, "node_info", null);
    if (info.ok) report(`${role} node_info`, true, `${url}, version ${info.result?.version ?? "?"}`);
    else {
      fail(`${role} node_info (${url})`, info);
      return lines; // nothing else can be checked meaningfully
    }
  }

  // 1. receiver new_invoice, then hub parse_invoice gives Fibt and the amount.
  const description = `packet live-probe ${new Date().toISOString()}`;
  const inv = await rpc(urls.receiver, "new_invoice", {
    amount: toHex(PAY_SHANNONS),
    currency: "Fibt",
    description,
    expiry: toHex(INVOICE_EXPIRY_SECONDS),
    hash_algorithm: "sha256",
  });
  const address: string | undefined = inv.ok ? inv.result?.invoice_address : undefined;
  const recvHash: string | undefined = inv.ok ? inv.result?.invoice?.data?.payment_hash : undefined;
  if (!inv.ok || typeof address !== "string" || typeof recvHash !== "string") {
    fail("receiver new_invoice returns invoice_address and payment_hash", inv);
  } else {
    toCancel.push(recvHash);
    report("receiver new_invoice returns invoice_address and payment_hash", true, `${address.slice(0, 24)}…`);

    const parsed = await rpc(urls.hub, "parse_invoice", { invoice: address });
    const pinv = parsed.ok ? parsed.result?.invoice : undefined;
    const currency = pinv?.currency;
    const amount = fromHex(pinv?.amount);
    if (parsed.ok && currency === "Fibt" && amount === PAY_SHANNONS) {
      report("hub parse_invoice of a receiver invoice gives Fibt and the amount", true, `${currency}, ${amount} shannons`);
    } else {
      report(
        "hub parse_invoice of a receiver invoice gives Fibt and the amount",
        false,
        parsed.ok ? `currency=${currency}, amount=${amount} (want Fibt, ${PAY_SHANNONS})` : `${parsed.kind}: ${parsed.message}`,
        parsed.raw,
      );
    }

    // 7. invoice attrs decode to description and expiry.
    const attrs = inv.result?.invoice?.data?.attrs;
    const gotDesc = attr(attrs, "description");
    const gotExpiry = expirySeconds(attr(attrs, "expiry_time"));
    if (gotDesc === description && gotExpiry === INVOICE_EXPIRY_SECONDS) {
      report("invoice attrs decode to description and expiry", true, `expiry ${gotExpiry}s`);
    } else {
      report(
        "invoice attrs decode to description and expiry",
        false,
        `description ${gotDesc === description ? "ok" : "mismatch"}, expiry=${gotExpiry} (want ${INVOICE_EXPIRY_SECONDS})`,
        attrs ?? inv.raw,
      );
    }

    // 2. hub send_payment dry_run creates no payment session.
    const dry = await rpc(urls.hub, "send_payment", { invoice: address, dry_run: true, max_fee_amount: toHex(MAX_FEE_SHANNONS) });
    if (!dry.ok) {
      report("hub send_payment dry_run succeeds for a routable invoice", false, `${dry.kind}: ${dry.message}`, dry.raw);
    } else {
      report("hub send_payment dry_run succeeds for a routable invoice", true, `status ${dry.result?.status}, fee ${fromHex(dry.result?.fee)}`);
    }
    const afterDry = await rpc(urls.hub, "get_payment", { payment_hash: recvHash });
    if (!afterDry.ok && afterDry.kind === "rpc") {
      report("dry_run leaves no payment session (get_payment is an rpc error)", true, afterDry.message);
    } else {
      report(
        "dry_run leaves no payment session (get_payment is an rpc error)",
        false,
        afterDry.ok ? `get_payment returned status ${afterDry.result?.status}` : `${afterDry.kind}: ${afterDry.message}`,
        afterDry.raw,
      );
    }
  }

  // 3. get_payment of a random hash is an rpc-kind error.
  const unknown = await rpc(urls.hub, "get_payment", { payment_hash: randomHash() });
  if (!unknown.ok && unknown.kind === "rpc") report("get_payment of a random hash is an rpc error", true, unknown.message);
  else
    report(
      "get_payment of a random hash is an rpc error",
      false,
      unknown.ok ? `returned status ${unknown.result?.status}` : `${unknown.kind}: ${unknown.message}`,
      unknown.raw,
    );

  // 6. list_peers with [] works.
  const peers = await rpc(urls.hub, "list_peers", null);
  if (peers.ok && Array.isArray(peers.result?.peers)) report("list_peers with [] params works", true, `${peers.result.peers.length} peers`);
  else fail("list_peers with [] params works", peers);

  // 4 + 5. get_invoice goes Open -> Paid after a real 0.5 CKB payment from sender to hub; timestamps are ms.
  const hubInv = await rpc(urls.hub, "new_invoice", {
    amount: toHex(PAY_SHANNONS),
    currency: "Fibt",
    description: "packet live-probe funding check",
    expiry: toHex(INVOICE_EXPIRY_SECONDS),
    hash_algorithm: "sha256",
  });
  const hubAddress: string | undefined = hubInv.ok ? hubInv.result?.invoice_address : undefined;
  const hubHash: string | undefined = hubInv.ok ? hubInv.result?.invoice?.data?.payment_hash : undefined;
  if (!hubInv.ok || typeof hubAddress !== "string" || typeof hubHash !== "string") {
    fail("hub new_invoice for the 0.5 CKB payment", hubInv);
  } else {
    const before = await rpc(urls.hub, "get_invoice", { payment_hash: hubHash });
    const beforeOk = before.ok && before.result?.status === "Open";
    if (!beforeOk) report("get_invoice is Open before payment", false, before.ok ? `status ${before.result?.status}` : before.message, before.raw);

    const sent = await rpc(urls.sender, "send_payment", { invoice: hubAddress, max_fee_amount: toHex(MAX_FEE_SHANNONS) }, 30_000);
    if (!sent.ok) {
      report("sender pays 0.5 CKB to the hub", false, `${sent.kind}: ${sent.message}`, sent.raw);
    } else {
      // Wait for the invoice to be Paid and the payment to be Success.
      const start = Date.now();
      let inv2: RpcResult = before;
      let pay: RpcResult = sent;
      while (Date.now() - start < payWaitMs) {
        inv2 = await rpc(urls.hub, "get_invoice", { payment_hash: hubHash });
        pay = await rpc(urls.sender, "get_payment", { payment_hash: hubHash });
        const invDone = inv2.ok && ["Paid", "Cancelled", "Expired"].includes(inv2.result?.status);
        const payDone = pay.ok && ["Success", "Failed"].includes(pay.result?.status);
        if (invDone && payDone) break;
        await sleep(pollMs);
      }
      const waited = Date.now() - start;
      const invStatus = inv2.ok ? inv2.result?.status : null;
      if (beforeOk && invStatus === "Paid") report("get_invoice goes Open -> Paid after a real 0.5 CKB payment", true, `Paid after ~${waited} ms`);
      else report("get_invoice goes Open -> Paid after a real 0.5 CKB payment", false, `status ${invStatus} after ${waited} ms`, inv2.raw);

      const p = pay.ok ? pay.result : null;
      if (!p || p.status !== "Success") report("sender payment reaches Success", false, `status ${p?.status ?? "?"}`, pay.raw);
      else report("sender payment reaches Success", true, `fee ${fromHex(p.fee)} shannons`);

      const created = fromHex(p?.created_at);
      const updated = fromHex(p?.last_updated_at);
      const now = BigInt(Date.now());
      const msOk =
        created !== null && updated !== null && updated >= created && created > now - DAY_MS && created < now + DAY_MS && updated < now + DAY_MS;
      if (msOk) report("created_at and last_updated_at are ms since epoch", true, `settled in ${updated! - created!} ms`);
      else
        report(
          "created_at and last_updated_at are ms since epoch",
          false,
          `created_at=${created}, last_updated_at=${updated}, now=${now}`,
          pay.raw,
        );
    }
  }

  // Clean up: receiver invoices we made are cancelled (ignore errors).
  for (const hash of toCancel) await rpc(urls.receiver, "cancel_invoice", { payment_hash: hash });

  const failed = lines.filter((l) => !l.pass).length;
  log(`\n${failed === 0 ? "PASS" : "FAIL"}: ${lines.length - failed}/${lines.length} checks passed`);
  return lines;
}

function urlsFromEnv(): ProbeUrls {
  return {
    hub: process.env.FNN_HUB_RPC || "http://127.0.0.1:8227",
    sender: process.env.FNN_SENDER_RPC || "http://127.0.0.1:8237",
    receiver: process.env.FNN_RECEIVER_RPC || "http://127.0.0.1:8247",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log("Packet live probe: checks the real fnn nodes against the app's assumptions (spends at most 0.51 CKB)\n");
  runProbe(urlsFromEnv())
    .then((lines) => process.exit(lines.length > 0 && lines.every((l) => l.pass) ? 0 : 1))
    .catch((err: unknown) => {
      console.error(err);
      process.exit(1);
    });
}

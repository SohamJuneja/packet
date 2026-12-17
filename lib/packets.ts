import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { immediate, type Deps } from "./deps";
import { FiberRpcError, type Payment, type PaymentStatus } from "./fiber/client";
import { PACKET_ID_RE, TOKEN_RE, randomBase62, randomToken, sameHex, sha256Hex } from "./ids";
import { formatCkb, parseCkbInput } from "./money";
import {
  getPayment,
  isPending,
  markFailed,
  markInflight,
  markSuccess,
  nodeSettleMs,
  type PaymentRow,
} from "./payments";
import { split, type SplitMode } from "./split";
import type { NewPacket, Theme } from "./validate";

export const FUNDING_EXPIRY_SECONDS = 15 * 60;
export const PACKET_LIFETIME_MS = 24 * 60 * 60 * 1000;
const DEFAULT_DEMO_MAX_SHANNONS = 888n * 100_000_000n;

export type PacketStatus = "awaiting_funding" | "live" | "exhausted" | "expired";

export interface PacketRow {
  id: string;
  owner_token_hash: string;
  theme: Theme;
  sender_name: string;
  message: string;
  total_shannons: string;
  count: number;
  split_mode: SplitMode;
  status: PacketStatus;
  funding_invoice: string;
  funding_payment_hash: string;
  funding_expires_at: number;
  funded_at: number | null;
  expires_at: number | null;
  seed_secret: string;
  seed_commit: string;
  created_at: number;
}

/** DEMO_MAX_CKB (default 888): the largest packet the demo wallet will fund. */
export function demoMaxShannons(): bigint {
  const raw = process.env.DEMO_MAX_CKB;
  return (raw ? parseCkbInput(raw) : null) ?? DEFAULT_DEMO_MAX_SHANNONS;
}

export function getPacketRow(db: DatabaseSync, id: string): PacketRow | undefined {
  if (!PACKET_ID_RE.test(id)) return undefined;
  return db.prepare("SELECT * FROM packets WHERE id = ?").get(id) as PacketRow | undefined;
}

export function isOwner(row: PacketRow, ownerToken: string | undefined): boolean {
  return !!ownerToken && TOKEN_RE.test(ownerToken) && sameHex(sha256Hex(ownerToken), row.owner_token_hash);
}

export function ownerCookieName(packetId: string): string {
  return `packet_owner_${packetId}`;
}

/** The PRNG seed for this packet's split. A later task mixes in a CKB block hash; keep it in one place. */
function splitSeed(row: PacketRow): Uint8Array {
  return Buffer.from(row.seed_secret, "hex");
}

// ---------------------------------------------------------------------------------------------------
// Create and fund
// ---------------------------------------------------------------------------------------------------

/** Creates the hub invoice for the total and stores the packet as awaiting_funding. */
export async function createPacket(deps: Deps, input: NewPacket): Promise<{ id: string; ownerToken: string }> {
  const id = randomBase62(12);
  const ownerToken = randomToken();
  const seed = randomBytes(32);

  const invoice = await deps.hub.newInvoice({
    amount: input.totalShannons,
    description: `Packet ${id}`,
    expirySeconds: BigInt(FUNDING_EXPIRY_SECONDS),
  });

  const now = deps.now();
  deps.db
    .prepare(
      `INSERT INTO packets (id, owner_token_hash, theme, sender_name, message, total_shannons, count, split_mode,
         status, funding_invoice, funding_payment_hash, funding_expires_at, seed_secret, seed_commit, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_funding', ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      sha256Hex(ownerToken),
      input.theme,
      input.senderName,
      input.message,
      input.totalShannons.toString(),
      input.count,
      input.splitMode,
      invoice.address,
      invoice.paymentHash,
      now + FUNDING_EXPIRY_SECONDS * 1000,
      seed.toString("hex"),
      sha256Hex(seed),
      now,
    );
  return { id, ownerToken };
}

/**
 * awaiting_funding -> live, in ONE transaction: set the times, compute and store the shares, and record the
 * funding payment as Success. Idempotent: returns false (and changes nothing) unless the packet was awaiting.
 */
export function markFunded(deps: Deps, id: string, demoSettleMs?: number | null): boolean {
  const { db } = deps;
  return immediate(db, () => {
    const row = getPacketRow(db, id);
    if (!row || row.status !== "awaiting_funding") return false;
    const at = deps.now();
    const moved = db
      .prepare("UPDATE packets SET status = 'live', funded_at = ?, expires_at = ? WHERE id = ? AND status = 'awaiting_funding'")
      .run(at, at + PACKET_LIFETIME_MS, id).changes;
    if (moved !== 1) return false;

    const shares = split(BigInt(row.total_shannons), row.count, row.split_mode, splitSeed(row));
    const insert = db.prepare("INSERT INTO packet_shares (packet_id, idx, amount_shannons, claimed) VALUES (?, ?, ?, 0)");
    shares.forEach((amount, idx) => insert.run(id, idx, amount.toString()));

    const demo = db
      .prepare("SELECT id, status FROM payments WHERE packet_id = ? AND purpose = 'fund_packet' AND node = 'sender'")
      .get(id) as Pick<PaymentRow, "id" | "status"> | undefined;
    let recorded = demo?.status === "Success";
    if (demo && isPending(demo.status)) recorded = markSuccess(db, demo.id, at, demoSettleMs);
    if (!recorded) {
      // Paid from a wallet outside Packet (or after the demo payment failed): record it so activity shows it.
      db.prepare(
        `INSERT INTO payments (id, purpose, node, payment_hash, invoice, amount_shannons, status, packet_id, created_at, settled_at)
         VALUES (?, 'fund_packet', 'external', ?, ?, ?, 'Success', ?, ?, ?)`,
      ).run(randomUUID(), row.funding_payment_hash, row.funding_invoice, row.total_shannons, id, at, at);
    }
    return true;
  });
}

function markFundingExpired(db: DatabaseSync, id: string): boolean {
  return db.prepare("UPDATE packets SET status = 'expired' WHERE id = ? AND status = 'awaiting_funding'").run(id).changes === 1;
}

/** live packets past expires_at -> expired. Returns how many moved. */
export function expireLivePackets(deps: Deps): number {
  return Number(
    deps.db.prepare("UPDATE packets SET status = 'expired' WHERE status = 'live' AND expires_at <= ?").run(deps.now()).changes,
  );
}

/**
 * Brings one packet's status up to date with the hub: Paid -> live, Expired/Cancelled -> expired, and a live
 * packet past its 24 h -> expired. If the hub cannot be reached the packet is left as it is.
 * Called by the worker every second and by the API on every read, so a lagging worker never shows a stale status.
 */
export async function reconcilePacket(deps: Deps, id: string): Promise<PacketRow | undefined> {
  const row = getPacketRow(deps.db, id);
  if (!row) return undefined;

  if (row.status === "awaiting_funding") {
    let status: string | undefined;
    try {
      status = (await deps.hub.getInvoice(row.funding_payment_hash)).status;
    } catch {
      return getPacketRow(deps.db, id); // node unreachable or does not know the invoice: try again later
    }
    switch (status) {
      case "Paid":
        markFunded(deps, id, await demoPaymentSettleMs(deps, id));
        break;
      case "Expired":
      case "Cancelled":
        markFundingExpired(deps.db, id);
        break;
      default: // Open, Received: keep waiting
        break;
    }
  } else if (row.status === "live" && row.expires_at !== null && deps.now() >= row.expires_at) {
    deps.db.prepare("UPDATE packets SET status = 'expired' WHERE id = ? AND status = 'live'").run(id);
  }
  return getPacketRow(deps.db, id);
}

/** If the demo wallet paid this packet, the sender node's own settle time for that payment. */
async function demoPaymentSettleMs(deps: Deps, packetId: string): Promise<number | null> {
  const demo = deps.db
    .prepare("SELECT payment_hash, status FROM payments WHERE packet_id = ? AND purpose = 'fund_packet' AND node = 'sender'")
    .get(packetId) as Pick<PaymentRow, "payment_hash" | "status"> | undefined;
  if (!demo || !isPending(demo.status)) return null;
  try {
    const payment = await deps.sender.getPayment(demo.payment_hash);
    return payment.status === "Success" ? nodeSettleMs(payment) : null;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------------
// Demo wallet
// ---------------------------------------------------------------------------------------------------

export type PayDemoResult =
  | { ok: true; paymentId: string; status: PaymentStatus }
  | { ok: false; code: "not_found" | "not_owner" | "not_awaiting_funding" | "over_demo_limit" | "already_paid" };

/** The sender node pays the packet's funding invoice. Owner only, once per packet, total <= DEMO_MAX_CKB. */
export async function payDemo(deps: Deps, id: string, ownerToken: string | undefined): Promise<PayDemoResult> {
  const row = await reconcilePacket(deps, id);
  if (!row) return { ok: false, code: "not_found" };
  if (!isOwner(row, ownerToken)) return { ok: false, code: "not_owner" };
  if (row.status !== "awaiting_funding") return { ok: false, code: "not_awaiting_funding" };
  if (BigInt(row.total_shannons) > demoMaxShannons()) return { ok: false, code: "over_demo_limit" };

  const { db } = deps;
  const paymentId = randomUUID();
  const inserted = immediate(db, () => {
    const existing = db.prepare("SELECT 1 FROM payments WHERE packet_id = ? AND purpose = 'fund_packet' AND node = 'sender'").get(id);
    if (existing) return false;
    db.prepare(
      `INSERT INTO payments (id, purpose, node, payment_hash, invoice, amount_shannons, status, packet_id, created_at)
       VALUES (?, 'fund_packet', 'sender', ?, ?, ?, 'Created', ?, ?)`,
    ).run(paymentId, row.funding_payment_hash, row.funding_invoice, row.total_shannons, id, deps.now());
    return true;
  });
  if (!inserted) return { ok: false, code: "already_paid" };

  try {
    const payment = await deps.sender.sendPayment({ invoice: row.funding_invoice });
    applyFundStatus(deps, paymentId, payment);
  } catch (err) {
    // The node answered with an error: nothing is in flight. Anything else (timeout, HTTP): keep polling.
    if (err instanceof FiberRpcError && err.kind === "rpc") markFailed(db, paymentId, deps.now(), err.message);
  }
  return { ok: true, paymentId, status: getPayment(db, paymentId)?.status ?? "Created" };
}

function applyFundStatus(deps: Deps, paymentId: string, payment: Payment): void {
  switch (payment.status) {
    case "Created":
      break;
    case "Inflight":
      markInflight(deps.db, paymentId);
      break;
    case "Success":
      markSuccess(deps.db, paymentId, deps.now(), nodeSettleMs(payment));
      break;
    case "Failed":
      markFailed(deps.db, paymentId, deps.now(), payment.failedError);
      break;
  }
}

/** Worker: follow a pending demo funding payment on the sender node. */
export async function reconcileFundPayment(deps: Deps, row: PaymentRow): Promise<void> {
  if (row.node !== "sender" || !isPending(row.status)) return;
  let payment: Payment;
  try {
    payment = await deps.sender.getPayment(row.payment_hash);
  } catch {
    return; // unknown yet or node unreachable: poll again
  }
  if (payment.status === "Success" && row.packet_id) {
    // Let the packet transition record the success, so funded_at and the payment settle in one transaction.
    await reconcilePacket(deps, row.packet_id);
  }
  applyFundStatus(deps, row.id, payment);
}

// ---------------------------------------------------------------------------------------------------
// Claim
// ---------------------------------------------------------------------------------------------------

export type ClaimResult =
  | { ok: true; amountShannons: bigint; shareIdx: number; last: boolean }
  | { ok: false; code: "already_claimed"; amountShannons: bigint }
  | { ok: false; code: "not_found" | "not_live" | "expired" | "all_opened" };

/**
 * Opens a packet for one pocket, in ONE immediate transaction: the packet must be live and not past
 * expires_at, the pocket must not have claimed it yet; take the lowest unclaimed share, record the claim,
 * credit the pocket with a ledger row, and mark the packet exhausted when that was the last share.
 */
export async function claimPacket(deps: Deps, id: string, pocketToken: string, name: string): Promise<ClaimResult> {
  if (!TOKEN_RE.test(pocketToken)) throw new Error("claimPacket: bad pocket token");
  const fresh = await reconcilePacket(deps, id);
  if (!fresh) return { ok: false, code: "not_found" };

  const { db } = deps;
  const pocketId = sha256Hex(pocketToken);
  return immediate(db, (): ClaimResult => {
    const row = getPacketRow(db, id)!;
    const prior = db
      .prepare("SELECT amount_shannons FROM claims WHERE packet_id = ? AND pocket_id = ?")
      .get(id, pocketId) as { amount_shannons: string } | undefined;
    if (prior) return { ok: false, code: "already_claimed", amountShannons: BigInt(prior.amount_shannons) };

    switch (row.status) {
      case "awaiting_funding":
        return { ok: false, code: "not_live" };
      case "expired":
        return { ok: false, code: "expired" };
      case "exhausted":
        return { ok: false, code: "all_opened" };
      case "live":
        break;
    }

    const at = deps.now();
    if (row.expires_at === null || at >= row.expires_at) {
      db.prepare("UPDATE packets SET status = 'expired' WHERE id = ? AND status = 'live'").run(id);
      return { ok: false, code: "expired" };
    }

    const share = db
      .prepare("SELECT idx, amount_shannons FROM packet_shares WHERE packet_id = ? AND claimed = 0 ORDER BY idx LIMIT 1")
      .get(id) as { idx: number; amount_shannons: string } | undefined;
    if (!share) {
      db.prepare("UPDATE packets SET status = 'exhausted' WHERE id = ? AND status = 'live'").run(id);
      return { ok: false, code: "all_opened" };
    }

    db.prepare(
      `INSERT INTO pockets (id, name, balance_shannons, created_at) VALUES (?, ?, '0', ?)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name`,
    ).run(pocketId, name, at);

    const took = db.prepare("UPDATE packet_shares SET claimed = 1 WHERE packet_id = ? AND idx = ? AND claimed = 0").run(id, share.idx);
    if (took.changes !== 1) throw new Error("share was taken inside the transaction");

    db.prepare(
      "INSERT INTO claims (packet_id, share_idx, pocket_id, name, amount_shannons, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).run(id, share.idx, pocketId, name, share.amount_shannons, at);

    const amount = BigInt(share.amount_shannons);
    creditPocket(db, pocketId, amount, "claim", id, at);

    const left = db.prepare("SELECT COUNT(*) AS n FROM packet_shares WHERE packet_id = ? AND claimed = 0").get(id) as { n: number };
    if (left.n === 0) db.prepare("UPDATE packets SET status = 'exhausted' WHERE id = ? AND status = 'live'").run(id);
    return { ok: true, amountShannons: amount, shareIdx: share.idx, last: left.n === 0 };
  });
}

/** Adds (or with a negative amount, removes) money from a pocket and writes the matching ledger row. Call inside a transaction. */
export function creditPocket(
  db: DatabaseSync,
  pocketId: string,
  amount: bigint,
  kind: "claim" | "cashout" | "cashout_reversal",
  ref: string,
  at: number,
): bigint {
  if (!db.isTransaction) throw new Error("creditPocket must run inside a transaction");
  const pocket = db.prepare("SELECT balance_shannons FROM pockets WHERE id = ?").get(pocketId) as
    | { balance_shannons: string }
    | undefined;
  if (!pocket) throw new Error("pocket not found");
  const balance = BigInt(pocket.balance_shannons) + amount;
  if (balance < 0n) throw new Error("pocket balance would go negative");
  db.prepare("UPDATE pockets SET balance_shannons = ? WHERE id = ?").run(balance.toString(), pocketId);
  db.prepare("INSERT INTO ledger (pocket_id, kind, amount_shannons, ref, created_at) VALUES (?, ?, ?, ?, ?)").run(
    pocketId,
    kind,
    amount.toString(),
    ref,
    at,
  );
  return balance;
}

// ---------------------------------------------------------------------------------------------------
// Public view
// ---------------------------------------------------------------------------------------------------

export interface ClaimView {
  name: string;
  amountCkb: string;
  at: number;
  luckiest: boolean;
}

export interface PacketView {
  id: string;
  theme: Theme;
  senderName: string;
  message: string;
  totalCkb: string;
  count: number;
  openedCount: number;
  splitMode: SplitMode;
  status: PacketStatus;
  seedCommit: string;
  createdAt: number;
  fundedAt: number | null;
  expiresAt: number | null;
  claims: ClaimView[];
  /** This viewer's own claim, if their pocket opened this packet. */
  you: { claimed: false } | { claimed: true; amountCkb: string; name: string };
  isOwner: boolean;
  /** Only for the owner. */
  owner: null | {
    invoice: string;
    paymentHash: string;
    fundingExpiresAt: number;
    demo: {
      maxCkb: string;
      allowed: boolean;
      payment: null | { status: PaymentStatus; error: string | null; settleMs: number | null };
    };
  };
}

export function packetView(
  deps: Deps,
  row: PacketRow,
  viewer: { ownerToken?: string; pocketToken?: string },
): PacketView {
  const { db } = deps;
  const claims = db
    .prepare("SELECT name, amount_shannons, created_at, pocket_id FROM claims WHERE packet_id = ? ORDER BY id")
    .all(row.id) as { name: string; amount_shannons: string; created_at: number; pocket_id: string }[];

  let luckiestIdx = -1;
  if (row.status === "exhausted" && claims.length > 1) {
    let best = -1n;
    claims.forEach((c, i) => {
      const amount = BigInt(c.amount_shannons);
      if (amount > best) {
        best = amount;
        luckiestIdx = i;
      }
    });
  }

  const pocketId = viewer.pocketToken && TOKEN_RE.test(viewer.pocketToken) ? sha256Hex(viewer.pocketToken) : null;
  const mine = pocketId ? claims.find((c) => c.pocket_id === pocketId) : undefined;
  const owner = isOwner(row, viewer.ownerToken);

  let ownerView: PacketView["owner"] = null;
  if (owner) {
    const demo = db
      .prepare("SELECT status, error, settle_ms FROM payments WHERE packet_id = ? AND purpose = 'fund_packet' AND node = 'sender'")
      .get(row.id) as Pick<PaymentRow, "status" | "error" | "settle_ms"> | undefined;
    const max = demoMaxShannons();
    ownerView = {
      invoice: row.funding_invoice,
      paymentHash: row.funding_payment_hash,
      fundingExpiresAt: row.funding_expires_at,
      demo: {
        maxCkb: formatCkb(max),
        allowed: BigInt(row.total_shannons) <= max,
        payment: demo ? { status: demo.status, error: demo.error, settleMs: demo.settle_ms } : null,
      },
    };
  }

  return {
    id: row.id,
    theme: row.theme,
    senderName: row.sender_name,
    message: row.message,
    totalCkb: formatCkb(row.total_shannons),
    count: row.count,
    openedCount: claims.length,
    splitMode: row.split_mode,
    status: row.status,
    seedCommit: row.seed_commit,
    createdAt: row.created_at,
    fundedAt: row.funded_at,
    expiresAt: row.expires_at,
    claims: claims.map((c, i) => ({
      name: c.name,
      amountCkb: formatCkb(c.amount_shannons),
      at: c.created_at,
      luckiest: i === luckiestIdx,
    })),
    you: mine ? { claimed: true, amountCkb: formatCkb(mine.amount_shannons), name: mine.name } : { claimed: false },
    isOwner: owner,
    owner: ownerView,
  };
}

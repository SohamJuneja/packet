import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { fetchAnchor, type CkbHeader } from "./ckb-chain";
import { immediate, type Deps } from "./deps";
import { CKB_EXPLORER_BLOCK_URL, FAIR_ANCHORED, FAIR_SECRET_ONLY, fairSeed, type FairVersion } from "./fair";
import { FiberRpcError, type Payment, type PaymentStatus } from "./fiber/client";
import { PACKET_ID_RE, TOKEN_RE, randomBase62, randomToken, sameHex, sha256Hex } from "./ids";
import { formatCkb, formatCkb2, parseCkbInput } from "./money";
import {
  getPayment,
  isPending,
  markFailed,
  markInflight,
  markSuccess,
  maxFeeFor,
  nodeSettleMs,
  type PaymentRow,
} from "./payments";
import { split, type SplitMode } from "./split";
import { THANKS_EDIT_MS } from "./thanks-rules";
import { miniAppLink, telegramConfig } from "./telegram";
import { publicBaseUrl } from "./urls";
import type { NewPacket, Theme } from "./validate";

export const FUNDING_EXPIRY_SECONDS = 15 * 60;
/** Default packet lifetime once funded (PACKET_TTL_MINUTES overrides it). */
export const PACKET_LIFETIME_MS = 24 * 60 * 60 * 1000;
/** An awaiting packet this long past its invoice expiry is cancelled and expired, and no longer polled. */
export const FUNDING_STALE_GRACE_MS = 2 * 60 * 1000;
const DEFAULT_DEMO_MAX_SHANNONS = 200n * 100_000_000n;

/** PACKET_TTL_MINUTES (default 1440): how long a funded packet stays open before unopened shares are refunded. */
export function packetLifetimeMs(): number {
  const raw = process.env.PACKET_TTL_MINUTES;
  const minutes = raw && /^\d+$/.test(raw.trim()) ? Number(raw.trim()) : NaN;
  return Number.isSafeInteger(minutes) && minutes > 0 ? minutes * 60 * 1000 : PACKET_LIFETIME_MS;
}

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
  /** The creator's pocket; unopened shares are refunded here. NULL only for packets made before migration 003. */
  owner_pocket_id: string | null;
  /** The CKB testnet tip when funded (fair_version 1), else NULL. */
  fair_block_number: number | null;
  fair_block_hash: string | null;
  fair_version: FairVersion;
  /** Optional label (T9.3, migration 005), e.g. "Birthday". */
  occasion: string | null;
  /** T10 (migration 006): 'fiber' = paid over Fiber; 'pocket' = a ledger move from the creator's pocket. */
  funding_source: "fiber" | "pocket";
}

/** DEMO_MAX_CKB (default 200): the largest packet the demo wallet will fund. */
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

/** Packets are revealed (seed_secret public, shares listed) once nobody can open them any more. */
export function isRevealed(row: Pick<PacketRow, "status">): boolean {
  return row.status === "exhausted" || row.status === "expired";
}

// ---------------------------------------------------------------------------------------------------
// Create and fund
// ---------------------------------------------------------------------------------------------------

/**
 * Creates the hub invoice for the total and stores the packet as awaiting_funding. The creator's pocket
 * (from the packet_pocket cookie token) is created if needed and recorded as owner_pocket_id, so unopened
 * shares can be refunded there.
 */
export async function createPacket(
  deps: Deps,
  input: NewPacket,
  ownerPocketToken?: string,
): Promise<{ id: string; ownerToken: string }> {
  if (ownerPocketToken !== undefined && !TOKEN_RE.test(ownerPocketToken)) throw new Error("createPacket: bad pocket token");
  const id = randomBase62(12);
  const ownerToken = randomToken();
  const seed = randomBytes(32);

  const invoice = await deps.hub.newInvoice({
    amount: input.totalShannons,
    description: `Packet ${id}`,
    expirySeconds: BigInt(FUNDING_EXPIRY_SECONDS),
  });

  const now = deps.now();
  const ownerPocketId = ownerPocketToken ? sha256Hex(ownerPocketToken) : null;
  immediate(deps.db, () => {
    if (ownerPocketId) {
      deps.db
        .prepare("INSERT INTO pockets (id, name, balance_shannons, created_at) VALUES (?, ?, '0', ?) ON CONFLICT (id) DO NOTHING")
        .run(ownerPocketId, input.senderName, now);
    }
    deps.db
    .prepare(
      `INSERT INTO packets (id, owner_token_hash, theme, sender_name, message, total_shannons, count, split_mode,
         status, funding_invoice, funding_payment_hash, funding_expires_at, seed_secret, seed_commit, created_at,
         owner_pocket_id, occasion)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'awaiting_funding', ?, ?, ?, ?, ?, ?, ?, ?)`,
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
      ownerPocketId,
      input.occasion ?? null,
    );
  });
  return { id, ownerToken };
}

/**
 * awaiting_funding -> live, in ONE transaction: set the times, compute and store the shares, and record the
 * funding payment as Success. Idempotent: returns false (and changes nothing) unless the packet was awaiting.
 *
 * `anchor` is the CKB tip header fetched just before (see fundWithAnchor). With it the seed is
 * sha256(secret || block hash) and fair_version 1; without it, the secret alone and fair_version 0.
 */
export function markFunded(deps: Deps, id: string, demoSettleMs?: number | null, anchor?: CkbHeader | null): boolean {
  const { db } = deps;
  return immediate(db, () => {
    const row = getPacketRow(db, id);
    if (!row || row.status !== "awaiting_funding") return false;
    const at = deps.now();
    const version: FairVersion = anchor ? FAIR_ANCHORED : FAIR_SECRET_ONLY;
    const moved = db
      .prepare(
        `UPDATE packets SET status = 'live', funded_at = ?, expires_at = ?,
           fair_block_number = ?, fair_block_hash = ?, fair_version = ?
         WHERE id = ? AND status = 'awaiting_funding'`,
      )
      .run(at, at + packetLifetimeMs(), anchor ? Number(anchor.number) : null, anchor?.hash ?? null, version, id).changes;
    if (moved !== 1) return false;

    const seed = fairSeed(row.seed_secret, version, anchor?.hash ?? null);
    const shares = split(BigInt(row.total_shannons), row.count, row.split_mode, seed);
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

/**
 * live -> expired and refund, for a packet past expires_at. Must run inside a transaction (the caller's).
 * The status move is conditional, so the refund happens exactly once: the sum of the shares nobody claimed
 * is credited to the owner's pocket with one "refund" ledger row, and those shares are marked refunded.
 * Returns the refunded amount (0n if nothing moved or nothing was left).
 */
function expireAndRefundInTx(db: DatabaseSync, id: string, at: number): bigint {
  if (!db.isTransaction) throw new Error("expireAndRefundInTx must run inside a transaction");
  const moved = db
    .prepare("UPDATE packets SET status = 'expired' WHERE id = ? AND status = 'live' AND expires_at <= ?")
    .run(id, at).changes;
  if (moved !== 1) return 0n;

  const row = db.prepare("SELECT owner_pocket_id FROM packets WHERE id = ?").get(id) as { owner_pocket_id: string | null };
  if (!row.owner_pocket_id) return 0n; // made before refunds existed: nowhere to send it
  const unclaimed = db
    .prepare("SELECT amount_shannons FROM packet_shares WHERE packet_id = ? AND claimed = 0 AND refunded = 0")
    .all(id) as { amount_shannons: string }[];
  const total = unclaimed.reduce((sum, s) => sum + BigInt(s.amount_shannons), 0n);
  if (total === 0n) return 0n;
  db.prepare("UPDATE packet_shares SET refunded = 1 WHERE packet_id = ? AND claimed = 0 AND refunded = 0").run(id);
  creditPocket(db, row.owner_pocket_id, total, "refund", id, at);
  return total;
}

/** Expires one live packet past its time and refunds its unopened shares, in ONE transaction. */
export function expirePacket(deps: Deps, id: string): bigint {
  return immediate(deps.db, () => expireAndRefundInTx(deps.db, id, deps.now()));
}

/** live packets past expires_at -> expired, each with its refund. Returns how many moved. */
export function expireLivePackets(deps: Deps): number {
  const due = deps.db
    .prepare("SELECT id FROM packets WHERE status = 'live' AND expires_at <= ?")
    .all(deps.now()) as { id: string }[];
  let moved = 0;
  for (const { id } of due) {
    const before = getPacketRow(deps.db, id)?.status;
    expirePacket(deps, id);
    if (before === "live" && getPacketRow(deps.db, id)?.status === "expired") moved++;
  }
  return moved;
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
    } catch (err) {
      // The hub answered but does not know the invoice, and its time is up: it can never be paid now.
      if (isRpcError(err) && deps.now() >= row.funding_expires_at) await expireStaleFunding(deps, row);
      return getPacketRow(deps.db, id); // otherwise unreachable: try again later
    }
    switch (status) {
      case "Paid":
        await fundWithAnchor(deps, id);
        break;
      case "Expired":
      case "Cancelled":
        markFundingExpired(deps.db, id);
        break;
      default: // Open, Received: keep waiting, unless it is well past its expiry
        if (deps.now() >= row.funding_expires_at + FUNDING_STALE_GRACE_MS) await expireStaleFunding(deps, row);
        break;
    }
  } else if (row.status === "live" && row.expires_at !== null && deps.now() >= row.expires_at) {
    expirePacket(deps, id);
  }
  return getPacketRow(deps.db, id);
}

function isRpcError(err: unknown): boolean {
  return err instanceof FiberRpcError && err.kind === "rpc";
}

/**
 * An awaiting packet whose invoice is past its time: cancel the invoice (an rpc-kind refusal, e.g. "already
 * expired", is fine), then look once more so a payment that landed at the last moment still goes live.
 * Network trouble at either step leaves the packet for the next tick.
 */
async function expireStaleFunding(deps: Deps, row: PacketRow): Promise<void> {
  try {
    await deps.hub.cancelInvoice(row.funding_payment_hash);
  } catch (err) {
    if (!isRpcError(err)) return;
  }
  let status: string | undefined;
  try {
    status = (await deps.hub.getInvoice(row.funding_payment_hash)).status;
  } catch (err) {
    if (!isRpcError(err)) return;
  }
  if (status === "Paid") await fundWithAnchor(deps, row.id);
  else markFundingExpired(deps.db, row.id);
}

/** The invoice is Paid: read the CKB tip (at most 3 s, never fatal) and the demo settle time, then go live. */
async function fundWithAnchor(deps: Deps, id: string): Promise<boolean> {
  const [anchor, settleMs] = await Promise.all([fetchAnchor(deps.chain), demoPaymentSettleMs(deps, id)]);
  return markFunded(deps, id, settleMs, anchor);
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
    const payment = await deps.sender.sendPayment({
      invoice: row.funding_invoice,
      maxFeeAmount: maxFeeFor(BigInt(row.total_shannons)),
    });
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
export async function claimPacket(
  deps: Deps,
  id: string,
  pocketToken: string,
  name: string,
  /** T11: set when the claim comes from a validated Telegram Mini App session. One claim per Telegram user. */
  opts: { telegramUserId?: number } = {},
): Promise<ClaimResult> {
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
    if (opts.telegramUserId !== undefined) {
      const tgPrior = db
        .prepare("SELECT amount_shannons FROM claims WHERE packet_id = ? AND telegram_user_id = ?")
        .get(id, opts.telegramUserId) as { amount_shannons: string } | undefined;
      if (tgPrior) return { ok: false, code: "already_claimed", amountShannons: BigInt(tgPrior.amount_shannons) };
    }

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
      expireAndRefundInTx(db, id, at);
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
      "INSERT INTO claims (packet_id, share_idx, pocket_id, name, amount_shannons, created_at, telegram_user_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
    ).run(id, share.idx, pocketId, name, share.amount_shannons, at, opts.telegramUserId ?? null);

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
  kind: "claim" | "cashout" | "cashout_reversal" | "refund" | "pocket_fund",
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
  /** T10: the opener's thank-you note, when they wrote one. */
  thanks?: string;
}

export interface PacketView {
  id: string;
  theme: Theme;
  senderName: string;
  message: string;
  occasion: string | null;
  /** T10: "pocket" means passed on from a Packet pocket, with no new Fiber payment. */
  fundingSource: "fiber" | "pocket";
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
  you:
    | { claimed: false }
    | { claimed: true; amountCkb: string; name: string; thanks?: string; thanksEditableUntil?: number };
  isOwner: boolean;
  /** Absolute share link from PUBLIC_BASE_URL; null when unset (the browser then uses its own origin, dev only). */
  shareUrl: string | null;
  /** T11: the Telegram Mini App link for this packet. Present only when the Telegram env is set. */
  telegramAppUrl?: string;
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
    /** Unopened shares returned to the owner's pocket when the packet expired. */
    refund: null | { shares: number; amountCkb: string };
  };
  /** Everything /p/:id/verify needs. The secret and the share list appear only once the packet is revealed. */
  fair: FairView;
}

export interface FairView {
  version: FairVersion;
  /** Decimal block number and 0x hash of the CKB testnet tip when funded (version 1 only). */
  blockNumber: string | null;
  blockHash: string | null;
  explorerUrl: string | null;
  totalShannons: string;
  /** Exhausted or expired: nobody can open it any more. */
  revealed: boolean;
  seedSecret: string | null;
  /** In packet_shares.idx order, i.e. the order split() produced them. */
  shares: null | FairShare[];
}

export interface FairShare {
  amountShannons: string;
  amountCkb: string;
  state: "opened" | "returned" | "unopened";
  /** Who opened it (already public in the opened list). */
  name: string | null;
}

export function packetView(
  deps: Deps,
  row: PacketRow,
  viewer: { ownerToken?: string; pocketToken?: string },
): PacketView {
  const { db } = deps;
  const claims = db
    .prepare("SELECT name, amount_shannons, created_at, pocket_id, thanks, thanks_at FROM claims WHERE packet_id = ? ORDER BY id")
    .all(row.id) as {
    name: string;
    amount_shannons: string;
    created_at: number;
    pocket_id: string;
    thanks: string | null;
    thanks_at: number | null;
  }[];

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
      refund: refundSummary(db, row.id),
    };
  }

  const tg = telegramConfig();
  return {
    id: row.id,
    theme: row.theme,
    senderName: row.sender_name,
    message: row.message,
    occasion: row.occasion,
    fundingSource: row.funding_source,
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
      // T10: present only once the opener wrote one (plain text; React renders it as text).
      ...(c.thanks ? { thanks: c.thanks } : {}),
    })),
    you: mine
      ? {
          claimed: true,
          amountCkb: formatCkb(mine.amount_shannons),
          name: mine.name,
          ...(mine.thanks_at !== null
            ? { thanks: mine.thanks ?? "", thanksEditableUntil: mine.thanks_at + THANKS_EDIT_MS }
            : {}),
        }
      : { claimed: false },
    isOwner: owner,
    shareUrl: publicBaseUrl() ? `${publicBaseUrl()}/p/${row.id}` : null,
    ...(tg ? { telegramAppUrl: miniAppLink(tg, row.id) } : {}),
    owner: ownerView,
    fair: fairView(db, row),
  };
}

function fairView(db: DatabaseSync, row: PacketRow): FairView {
  const revealed = isRevealed(row);
  let shares: FairShare[] | null = null;
  if (revealed && row.funded_at !== null) {
    const rows = db
      .prepare(
        `SELECT s.amount_shannons, s.claimed, s.refunded, c.name
           FROM packet_shares s LEFT JOIN claims c ON c.packet_id = s.packet_id AND c.share_idx = s.idx
          WHERE s.packet_id = ? ORDER BY s.idx`,
      )
      .all(row.id) as { amount_shannons: string; claimed: number; refunded: number; name: string | null }[];
    shares = rows.map((s) => ({
      amountShannons: s.amount_shannons,
      amountCkb: formatCkb(s.amount_shannons),
      state: s.claimed ? "opened" : s.refunded ? "returned" : "unopened",
      name: s.claimed ? s.name : null,
    }));
  }
  const anchored = row.fair_version === FAIR_ANCHORED && row.fair_block_hash !== null;
  return {
    version: row.fair_version,
    blockNumber: anchored && row.fair_block_number !== null ? String(row.fair_block_number) : null,
    blockHash: anchored ? row.fair_block_hash : null,
    explorerUrl: anchored ? `${CKB_EXPLORER_BLOCK_URL}${row.fair_block_hash}` : null,
    totalShannons: row.total_shannons,
    revealed,
    seedSecret: revealed ? row.seed_secret : null,
    shares,
  };
}

function refundSummary(db: DatabaseSync, packetId: string): { shares: number; amountCkb: string } | null {
  const rows = db
    .prepare("SELECT amount_shannons FROM packet_shares WHERE packet_id = ? AND refunded = 1")
    .all(packetId) as { amount_shannons: string }[];
  if (rows.length === 0) return null;
  return { shares: rows.length, amountCkb: formatCkb2(rows.reduce((sum, r) => sum + BigInt(r.amount_shannons), 0n)) };
}

// ---------------------------------------------------------------------------------------------------
// T10: Pass it on. Fund a packet from the creator's own pocket: a ledger move, not a Fiber payment.
// ---------------------------------------------------------------------------------------------------

export type PocketFundCode =
  | "not_found"
  | "no_pocket"
  | "not_owner_pocket"
  | "not_awaiting_funding"
  | "insufficient_balance"
  | "cashout_pending";

function pocketFundRefusal(db: DatabaseSync, pocketId: string, total: bigint): PocketFundCode | null {
  const pocket = db.prepare("SELECT balance_shannons FROM pockets WHERE id = ?").get(pocketId) as
    | { balance_shannons: string }
    | undefined;
  if (!pocket) return "no_pocket";
  const pending = db
    .prepare("SELECT 1 FROM payments WHERE pocket_id = ? AND purpose = 'cashout' AND status IN ('Created', 'Inflight')")
    .get(pocketId);
  if (pending) return "cashout_pending";
  if (BigInt(pocket.balance_shannons) < total) return "insufficient_balance";
  return null;
}

/** Checks before a pocket-funded packet is even created, so a refusal leaves nothing behind. */
export function pocketFundPrecheck(deps: Deps, pocketToken: string | undefined, total: bigint): PocketFundCode | null {
  const pocketId = pocketToken && TOKEN_RE.test(pocketToken) ? sha256Hex(pocketToken) : null;
  if (!pocketId) return "no_pocket";
  return pocketFundRefusal(deps.db, pocketId, total);
}

/**
 * In ONE transaction: debit the creator's pocket (ledger kind 'pocket_fund', unique per packet), move the packet
 * awaiting_funding -> live with funding_source 'pocket', and fix the shares exactly as markFunded does.
 * Refused if the pocket is not the packet's creator pocket, the balance is too low, or a cash-out is pending.
 * The packet's unused Fiber funding invoice is then cancelled on the hub, best effort.
 */
export async function fundFromPocket(
  deps: Deps,
  id: string,
  pocketToken: string | undefined,
): Promise<{ ok: true } | { ok: false; code: PocketFundCode }> {
  const pocketId = pocketToken && TOKEN_RE.test(pocketToken) ? sha256Hex(pocketToken) : null;
  if (!pocketId) return { ok: false, code: "no_pocket" };
  const anchor = await fetchAnchor(deps.chain);
  const { db } = deps;
  const refused = immediate(db, (): PocketFundCode | null => {
    const row = getPacketRow(db, id);
    if (!row) return "not_found";
    if (row.owner_pocket_id !== pocketId) return "not_owner_pocket";
    if (row.status !== "awaiting_funding") return "not_awaiting_funding";
    const total = BigInt(row.total_shannons);
    const refusal = pocketFundRefusal(db, pocketId, total);
    if (refusal) return refusal;

    const at = deps.now();
    creditPocket(db, pocketId, -total, "pocket_fund", id, at);
    const version: FairVersion = anchor ? FAIR_ANCHORED : FAIR_SECRET_ONLY;
    const moved = db
      .prepare(
        `UPDATE packets SET status = 'live', funded_at = ?, expires_at = ?, funding_source = 'pocket',
           fair_block_number = ?, fair_block_hash = ?, fair_version = ?
         WHERE id = ? AND status = 'awaiting_funding'`,
      )
      .run(at, at + packetLifetimeMs(), anchor ? Number(anchor.number) : null, anchor?.hash ?? null, version, id).changes;
    if (moved !== 1) throw new Error("fundFromPocket: the packet moved inside the transaction");
    const seed = fairSeed(row.seed_secret, version, anchor?.hash ?? null);
    const insert = db.prepare("INSERT INTO packet_shares (packet_id, idx, amount_shannons, claimed) VALUES (?, ?, ?, 0)");
    split(total, row.count, row.split_mode, seed).forEach((amount, idx) => insert.run(id, idx, amount.toString()));
    return null;
  });
  if (refused) return { ok: false, code: refused };

  const row = getPacketRow(db, id);
  if (row) {
    try {
      await deps.hub.cancelInvoice(row.funding_payment_hash);
    } catch {
      // best effort: the packet is live either way, and the worker never polls a live packet's invoice
    }
  }
  return { ok: true };
}

/** "My packets" on /pocket: the packets this pocket created, newest first. */
export interface MyPacket {
  id: string;
  theme: Theme;
  occasion: string | null;
  totalCkb: string;
  count: number;
  openedCount: number;
  status: PacketRow["status"];
  fundingSource: "fiber" | "pocket";
  createdAt: number;
  refund: { shares: number; amountCkb: string } | null;
}

export function myPackets(deps: Deps, pocketToken: string | undefined): MyPacket[] {
  const pocketId = pocketToken && TOKEN_RE.test(pocketToken) ? sha256Hex(pocketToken) : null;
  if (!pocketId) return [];
  const rows = deps.db
    .prepare(
      `SELECT p.*, (SELECT COUNT(*) FROM claims c WHERE c.packet_id = p.id) AS opened
       FROM packets p WHERE p.owner_pocket_id = ? ORDER BY p.created_at DESC, p.rowid DESC LIMIT 50`,
    )
    .all(pocketId) as unknown as (PacketRow & { opened: number })[];
  return rows.map((r) => ({
    id: r.id,
    theme: r.theme,
    occasion: r.occasion,
    totalCkb: formatCkb(r.total_shannons),
    count: r.count,
    openedCount: r.opened,
    status: r.status,
    fundingSource: r.funding_source,
    createdAt: r.created_at,
    refund: refundSummary(deps.db, r.id),
  }));
}

import "server-only";
import type { DatabaseSync } from "node:sqlite";
import type { PaymentStatus } from "./fiber/client";

/** Rows of the payments table and forward-only status moves (Created -> Inflight -> Success | Failed). */

export type PaymentPurpose = "fund_packet" | "cashout";
export type PayerNode = "sender" | "hub" | "external";

export interface PaymentRow {
  id: string;
  purpose: PaymentPurpose;
  node: PayerNode;
  payment_hash: string;
  invoice: string | null;
  amount_shannons: string;
  status: PaymentStatus;
  packet_id: string | null;
  pocket_id: string | null;
  error: string | null;
  created_at: number;
  settled_at: number | null;
  settle_ms: number | null;
  /** First time (ms) the hub confirmed it does not know this pending payment; see lib/pocket.ts. */
  missing_since: number | null;
}

export const PENDING_STATUSES: readonly PaymentStatus[] = ["Created", "Inflight"];

export function isPending(status: PaymentStatus): boolean {
  return status === "Created" || status === "Inflight";
}

export function getPayment(db: DatabaseSync, id: string): PaymentRow | undefined {
  return db.prepare("SELECT * FROM payments WHERE id = ?").get(id) as PaymentRow | undefined;
}

/** Created -> Inflight. Returns true if the row moved. */
export function markInflight(db: DatabaseSync, id: string): boolean {
  return db.prepare("UPDATE payments SET status = 'Inflight' WHERE id = ? AND status = 'Created'").run(id).changes === 1;
}

/**
 * Pending -> Success. settle_ms is the node's own measure (last_updated_at - created_at of the payment) when
 * we have it, otherwise our clock since the row was created (which includes polling lag).
 * Returns true if the row moved (so callers act exactly once).
 */
export function markSuccess(db: DatabaseSync, id: string, at: number, nodeSettleMs?: number | null): boolean {
  return (
    db
      .prepare(
        `UPDATE payments SET status = 'Success', settled_at = ?, settle_ms = COALESCE(?, MAX(0, ? - created_at)), error = NULL
         WHERE id = ? AND status IN ('Created', 'Inflight')`,
      )
      .run(at, nodeSettleMs ?? null, at, id).changes === 1
  );
}

const MIN_FEE_CAP = 1_000_000n; // 0.01 CKB
const MAX_FEE_CAP = 100_000_000n; // 1 CKB

/**
 * max_fee_amount for a payment of `amount`: 1% clamped to [0.01 CKB, 1 CKB]. Payments over a direct channel
 * from the hub cost nothing; this only bounds what a routed payment may spend on fees.
 */
export function maxFeeFor(amount: bigint): bigint {
  const pct = amount / 100n;
  return pct < MIN_FEE_CAP ? MIN_FEE_CAP : pct > MAX_FEE_CAP ? MAX_FEE_CAP : pct;
}

/** How long the node says a payment took, in ms, or null if its timestamps are unusable. */
export function nodeSettleMs(payment: { createdAt: bigint; lastUpdatedAt: bigint }): number | null {
  const ms = payment.lastUpdatedAt - payment.createdAt;
  return ms >= 0n && ms < 86_400_000n ? Number(ms) : null;
}

/** Pending -> Failed. Returns true if the row moved (so callers act exactly once). */
export function markFailed(db: DatabaseSync, id: string, at: number, error: string | null): boolean {
  return (
    db
      .prepare(
        `UPDATE payments SET status = 'Failed', settled_at = ?, error = ?
         WHERE id = ? AND status IN ('Created', 'Inflight')`,
      )
      .run(at, error, id).changes === 1
  );
}

export interface ActivityItem {
  purpose: PaymentPurpose;
  amountShannons: string;
  shortHash: string;
  status: PaymentStatus;
  settleMs: number | null;
  at: number;
}

/** The last payments for the public activity strip. No pocket ids, names or invoices. */
export function recentActivity(db: DatabaseSync, limit = 20): ActivityItem[] {
  const rows = db
    .prepare(
      `SELECT purpose, amount_shannons, payment_hash, status, settle_ms, created_at
       FROM payments ORDER BY created_at DESC, rowid DESC LIMIT ?`,
    )
    .all(limit) as Pick<PaymentRow, "purpose" | "amount_shannons" | "payment_hash" | "status" | "settle_ms" | "created_at">[];
  return rows.map((r) => ({
    purpose: r.purpose,
    amountShannons: r.amount_shannons,
    shortHash: shortHash(r.payment_hash),
    status: r.status,
    settleMs: r.settle_ms,
    at: r.created_at,
  }));
}

export function shortHash(hash: string): string {
  return hash.length > 14 ? `${hash.slice(0, 8)}…${hash.slice(-4)}` : hash;
}

import "server-only";
import type { DatabaseSync } from "node:sqlite";
import { formatCkb } from "./money";

/** Live numbers for /how, straight from Packet's own database. */
export interface FiberStats {
  packetsFunded: number;
  sharesOpened: number;
  /** Fiber payments that reached Success: packet funding (demo wallet or any outside wallet) and cash-outs. */
  paymentsSettled: number;
  /** Over payments whose settle time the node reported (created_at to last_updated_at); null if none yet. */
  medianSettleMs: number | null;
  p95SettleMs: number | null;
  settleSamples: number;
  /** Sum of settled Fiber payments, CKB. */
  ckbMoved: string;
  computedAt: number;
}

export const STATS_TTL_MS = 10_000;

/** Nearest-rank percentile of an ascending list (p in (0, 1]). */
export function percentile(sorted: number[], p: number): number | null {
  if (sorted.length === 0) return null;
  const rank = Math.ceil(p * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]!;
}

export function computeFiberStats(db: DatabaseSync, now: number): FiberStats {
  const count = (sql: string) => (db.prepare(sql).get() as { n: number }).n;
  const settled = db.prepare("SELECT amount_shannons, settle_ms FROM payments WHERE status = 'Success'").all() as {
    amount_shannons: string;
    settle_ms: number | null;
  }[];
  const times = settled
    .map((p) => p.settle_ms)
    .filter((ms): ms is number => ms !== null && ms >= 0)
    .sort((a, b) => a - b);
  return {
    packetsFunded: count("SELECT COUNT(*) AS n FROM packets WHERE funded_at IS NOT NULL"),
    sharesOpened: count("SELECT COUNT(*) AS n FROM claims"),
    paymentsSettled: settled.length,
    medianSettleMs: percentile(times, 0.5),
    p95SettleMs: percentile(times, 0.95),
    settleSamples: times.length,
    ckbMoved: formatCkb(settled.reduce((sum, p) => sum + BigInt(p.amount_shannons), 0n)),
    computedAt: now,
  };
}

const cache = globalThis as typeof globalThis & { __packetStats?: FiberStats };

/** computeFiberStats, cached for 10 s per process. */
export function fiberStats(db: DatabaseSync, now = Date.now()): FiberStats {
  const hit = cache.__packetStats;
  if (hit && now - hit.computedAt < STATS_TTL_MS && now >= hit.computedAt) return hit;
  const fresh = computeFiberStats(db, now);
  cache.__packetStats = fresh;
  return fresh;
}

export function clearStatsCache(): void {
  delete cache.__packetStats;
}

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
  /** T10: packets funded from a pocket (a ledger move, not a Fiber payment). Not in packetsFunded. */
  packetsPassedOn: number;
  /** T10: pockets that opened a share and later created a funded packet of their own. */
  openersPassedOn: number;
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
    packetsFunded: count("SELECT COUNT(*) AS n FROM packets WHERE funded_at IS NOT NULL AND funding_source = 'fiber'"),
    packetsPassedOn: count("SELECT COUNT(*) AS n FROM packets WHERE funded_at IS NOT NULL AND funding_source = 'pocket'"),
    openersPassedOn: count(
      `SELECT COUNT(DISTINCT c.pocket_id) AS n FROM claims c
       JOIN packets p ON p.owner_pocket_id = c.pocket_id AND p.funded_at IS NOT NULL AND p.created_at > c.created_at`,
    ),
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

/** Fewest timed payments before /how quotes our own median instead of the numbers measured by hand. */
export const MIN_SETTLE_SAMPLES = 3;
/** Measured on testnet with our three fnn v0.10.1 nodes (see README, Measured on testnet). */
export const MEASURED_SETTLE_RANGE = "255 to 318 ms";

/**
 * The settle-time sentence on /how. Uses the live median once at least MIN_SETTLE_SAMPLES payments were timed by
 * the node, but never in mock mode, where the times are simulated.
 */
export function settleSentence(stats: Pick<FiberStats, "medianSettleMs" | "settleSamples">, mock: boolean): string {
  if (!mock && stats.medianSettleMs !== null && stats.settleSamples >= MIN_SETTLE_SAMPLES) {
    return `On Fiber it settles in ${stats.medianSettleMs.toLocaleString("en-US")} ms (the median of our ${stats.settleSamples.toLocaleString("en-US")} timed payments) for a fee near zero.`;
  }
  return `On Fiber it settled in ${MEASURED_SETTLE_RANGE} in our testnet measurements, for a fee near zero.`;
}

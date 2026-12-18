import "server-only";
import type { Deps } from "./deps";
import { expireLivePackets, reconcileFundPayment, reconcilePacket } from "./packets";
import type { PaymentRow } from "./payments";
import { reconcileCashout } from "./pocket";

/**
 * The background loop. Every second:
 *   1. awaiting_funding packets: ask the hub for the invoice status (Paid -> live, Expired/Cancelled -> expired);
 *   2. live packets past their time -> expired, with unopened shares refunded to the owner's pocket;
 *   3. pending payments: follow demo funding payments on the sender, cash-outs on the hub.
 * Every transition is a conditional UPDATE, so running a tick twice (or alongside an API call) is harmless.
 */

export const TICK_MS = 1000;

export async function tick(deps: Deps): Promise<void> {
  const awaiting = deps.db.prepare("SELECT id FROM packets WHERE status = 'awaiting_funding'").all() as { id: string }[];
  await Promise.allSettled(awaiting.map(({ id }) => reconcilePacket(deps, id)));

  expireLivePackets(deps);

  // node_info at most once per tick, and only if some cash-out needs it (lost cash-out rule, lib/pocket.ts).
  let alive: Promise<boolean> | undefined;
  const hubAlive = () =>
    (alive ??= deps.hub.nodeInfo().then(
      () => true,
      () => false,
    ));

  const pending = deps.db
    .prepare("SELECT * FROM payments WHERE status IN ('Created', 'Inflight') ORDER BY created_at")
    .all() as unknown as PaymentRow[];
  await Promise.allSettled(
    pending.map((row) => (row.purpose === "cashout" ? reconcileCashout(deps, row, { hubAlive }) : reconcileFundPayment(deps, row))),
  );
}

interface WorkerState {
  timer: ReturnType<typeof setInterval>;
  running: boolean;
  ticks: number;
  lastError: string | null;
}

const globalForWorker = globalThis as typeof globalThis & { __packetWorker?: WorkerState };

/** Starts the loop once per process. Safe to call repeatedly (dev reloads, multiple imports). */
export function startWorker(getDeps: () => Deps): WorkerState {
  if (globalForWorker.__packetWorker) return globalForWorker.__packetWorker;
  const state: WorkerState = { timer: undefined as never, running: false, ticks: 0, lastError: null };
  state.timer = setInterval(async () => {
    if (state.running) return; // never overlap ticks
    state.running = true;
    try {
      await tick(getDeps());
      state.ticks++;
    } catch (err) {
      state.lastError = err instanceof Error ? err.message : String(err);
      console.error("[packet worker]", err);
    } finally {
      state.running = false;
    }
  }, TICK_MS);
  state.timer.unref?.();
  globalForWorker.__packetWorker = state;
  return state;
}

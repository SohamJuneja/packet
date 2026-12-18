import "server-only";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { immediate, type Deps } from "./deps";
import { FiberRpcError, TESTNET_CURRENCY, type Payment, type PaymentStatus } from "./fiber/client";
import { TOKEN_RE, sha256Hex } from "./ids";
import { formatCkb, parseCkbInput } from "./money";
import { creditPocket } from "./packets";
import {
  getPayment,
  isPending,
  markFailed,
  markInflight,
  markSuccess,
  maxFeeFor,
  nodeSettleMs,
  shortHash,
  type PaymentRow,
} from "./payments";

export const POCKET_COOKIE = "packet_pocket";
export const DEMO_INVOICE_EXPIRY_SECONDS = 10 * 60;
/** A pending cash-out the hub keeps saying it does not know, while itself reachable, for this long is failed. */
export const CASHOUT_LOST_AFTER_MS = 3 * 60 * 1000;

interface PocketRow {
  id: string;
  name: string | null;
  balance_shannons: string;
  created_at: number;
}

export function pocketIdFor(token: string | undefined): string | null {
  return token && TOKEN_RE.test(token) ? sha256Hex(token) : null;
}

function getPocket(db: DatabaseSync, pocketId: string): PocketRow | undefined {
  return db.prepare("SELECT * FROM pockets WHERE id = ?").get(pocketId) as PocketRow | undefined;
}

function pendingCashout(db: DatabaseSync, pocketId: string): PaymentRow | undefined {
  return db
    .prepare("SELECT * FROM payments WHERE pocket_id = ? AND purpose = 'cashout' AND status IN ('Created', 'Inflight')")
    .get(pocketId) as PaymentRow | undefined;
}

function invoiceUsed(db: DatabaseSync, paymentHash: string): boolean {
  return !!db.prepare("SELECT 1 FROM payments WHERE purpose = 'cashout' AND payment_hash = ?").get(paymentHash);
}

// ---------------------------------------------------------------------------------------------------
// View
// ---------------------------------------------------------------------------------------------------

export interface CashoutView {
  id: string;
  amountCkb: string;
  status: PaymentStatus;
  settleMs: number | null;
  shortHash: string;
  createdAt: number;
  error: string | null;
}

export interface PocketView {
  exists: boolean;
  name: string | null;
  balanceCkb: string;
  balanceShannons: string;
  history: {
    kind: "claim" | "cashout" | "cashout_reversal" | "refund" | "pocket_fund";
    amountCkb: string;
    signed: string;
    label: string;
    at: number;
  }[];
  cashouts: CashoutView[];
  pending: CashoutView | null;
}

export function pocketView(deps: Deps, token: string | undefined): PocketView {
  const pocketId = pocketIdFor(token);
  const pocket = pocketId ? getPocket(deps.db, pocketId) : undefined;
  if (!pocketId || !pocket) {
    return { exists: false, name: null, balanceCkb: "0", balanceShannons: "0", history: [], cashouts: [], pending: null };
  }

  const ledger = deps.db
    .prepare(
      `SELECT l.kind, l.amount_shannons, l.ref, l.created_at, p.sender_name
       FROM ledger l LEFT JOIN packets p ON l.kind IN ('claim', 'refund', 'pocket_fund') AND p.id = l.ref
       WHERE l.pocket_id = ? ORDER BY l.id DESC LIMIT 50`,
    )
    .all(pocketId) as { kind: PocketView["history"][number]["kind"]; amount_shannons: string; created_at: number; sender_name: string | null }[];

  const cashouts = (
    deps.db
      .prepare("SELECT * FROM payments WHERE pocket_id = ? AND purpose = 'cashout' ORDER BY created_at DESC, rowid DESC LIMIT 20")
      .all(pocketId) as unknown as PaymentRow[]
  ).map(cashoutView);

  return {
    exists: true,
    name: pocket.name,
    balanceCkb: formatCkb(pocket.balance_shannons),
    balanceShannons: pocket.balance_shannons,
    history: ledger.map((l) => {
      const amount = BigInt(l.amount_shannons);
      const abs = amount < 0n ? -amount : amount;
      return {
        kind: l.kind,
        amountCkb: formatCkb(abs),
        signed: `${amount < 0n ? "-" : "+"}${formatCkb(abs)}`,
        label:
          l.kind === "claim"
            ? `From ${l.sender_name ?? "a"}'s packet`
            : l.kind === "refund"
              ? "Unopened shares returned from your packet"
              : l.kind === "cashout"
                ? "Cash-out"
                : l.kind === "pocket_fund"
                  ? "Passed on as a new Packet (no Fiber payment)"
                  : "Cash-out failed, returned",
        at: l.created_at,
      };
    }),
    cashouts,
    pending: cashouts.find((c) => isPending(c.status)) ?? null,
  };
}

function cashoutView(row: PaymentRow): CashoutView {
  return {
    id: row.id,
    amountCkb: formatCkb(row.amount_shannons),
    status: row.status,
    settleMs: row.settle_ms,
    shortHash: shortHash(row.payment_hash),
    createdAt: row.created_at,
    error: row.error,
  };
}

// ---------------------------------------------------------------------------------------------------
// Cash-out
// ---------------------------------------------------------------------------------------------------

export type CashoutCode =
  | "no_pocket"
  | "invalid_request"
  | "invalid_amount"
  | "invalid_invoice"
  | "wrong_currency"
  | "missing_amount"
  | "zero_amount"
  | "invoice_already_used"
  | "insufficient_balance"
  | "cashout_pending"
  | "no_route"
  | "node_unavailable";

export type CashoutResult =
  | { ok: true; paymentId: string; status: PaymentStatus; amountShannons: bigint; invoice: string; paymentHash: string }
  | { ok: false; code: CashoutCode };

export type CashoutRequest = { invoice?: unknown; toDemoReceiver?: unknown; amountCkb?: unknown };

const fail = (code: CashoutCode): CashoutResult => ({ ok: false, code });

/**
 * Pays a pocket's money out over Fiber from the hub.
 * Checks first (nothing spent if any fails): parse the invoice, Fibt only, a non-zero amount within the
 * balance, never cashed out before, no other cash-out pending, and a dry run finds a route.
 * Then in ONE transaction: debit, ledger row, payments row as Created. Only after that is sendPayment called.
 */
export async function requestCashout(deps: Deps, token: string | undefined, req: CashoutRequest): Promise<CashoutResult> {
  const { db } = deps;
  const pocketId = pocketIdFor(token);
  const pocket = pocketId ? getPocket(db, pocketId) : undefined;
  if (!pocketId || !pocket) return fail("no_pocket");

  let invoice: string;
  if (req.toDemoReceiver === true) {
    const amount = typeof req.amountCkb === "string" ? parseCkbInput(req.amountCkb) : null;
    if (amount === null || amount <= 0n) return fail("invalid_amount");
    if (amount > BigInt(pocket.balance_shannons)) return fail("insufficient_balance");
    if (pendingCashout(db, pocketId)) return fail("cashout_pending");
    try {
      invoice = (
        await deps.receiver.newInvoice({
          amount,
          description: "Packet cash-out",
          expirySeconds: BigInt(DEMO_INVOICE_EXPIRY_SECONDS),
        })
      ).address;
    } catch {
      return fail("node_unavailable");
    }
  } else if (typeof req.invoice === "string" && req.invoice.trim() && req.invoice.length <= 4096) {
    invoice = req.invoice.trim();
  } else {
    return fail("invalid_request");
  }

  let parsed;
  try {
    parsed = await deps.hub.parseInvoice(invoice);
  } catch (err) {
    return fail(err instanceof FiberRpcError && err.kind === "rpc" ? "invalid_invoice" : "node_unavailable");
  }
  if (parsed.currency !== TESTNET_CURRENCY) return fail("wrong_currency");
  if (parsed.amount === null) return fail("missing_amount");
  if (parsed.amount === 0n) return fail("zero_amount");
  const amount = parsed.amount;
  if (invoiceUsed(db, parsed.paymentHash)) return fail("invoice_already_used");
  if (amount > BigInt(pocket.balance_shannons)) return fail("insufficient_balance");
  if (pendingCashout(db, pocketId)) return fail("cashout_pending");

  try {
    await deps.hub.sendPayment({ invoice, dryRun: true, maxFeeAmount: maxFeeFor(amount) });
  } catch (err) {
    return fail(err instanceof FiberRpcError && err.kind === "rpc" ? "no_route" : "node_unavailable");
  }

  const paymentId = randomUUID();
  const refused = immediate(db, (): CashoutCode | null => {
    const current = getPocket(db, pocketId)!;
    if (invoiceUsed(db, parsed.paymentHash)) return "invoice_already_used";
    if (pendingCashout(db, pocketId)) return "cashout_pending";
    if (amount > BigInt(current.balance_shannons)) return "insufficient_balance";
    const at = deps.now();
    creditPocket(db, pocketId, -amount, "cashout", paymentId, at);
    db.prepare(
      `INSERT INTO payments (id, purpose, node, payment_hash, invoice, amount_shannons, status, pocket_id, created_at)
       VALUES (?, 'cashout', 'hub', ?, ?, ?, 'Created', ?, ?)`,
    ).run(paymentId, parsed.paymentHash, invoice, amount.toString(), pocketId, at);
    return null;
  });
  if (refused) return fail(refused);

  try {
    const payment = await deps.hub.sendPayment({ invoice, maxFeeAmount: maxFeeFor(amount) });
    applyCashoutStatus(deps, paymentId, payment);
  } catch (err) {
    if (err instanceof FiberRpcError && err.kind === "rpc") {
      // The node refused. Re-credit only if it also confirms it has no payment for this hash.
      await confirmRefused(deps, paymentId, parsed.paymentHash, err.message);
    }
    // timeout / http / network / protocol: NOT a failure. Leave it Created; the worker polls get_payment.
  }

  return {
    ok: true,
    paymentId,
    status: getPayment(db, paymentId)?.status ?? "Created",
    amountShannons: amount,
    invoice,
    paymentHash: parsed.paymentHash,
  };
}

async function confirmRefused(deps: Deps, paymentId: string, paymentHash: string, error: string): Promise<void> {
  try {
    const payment = await deps.hub.getPayment(paymentHash);
    applyCashoutStatus(deps, paymentId, payment);
  } catch (err) {
    if (err instanceof FiberRpcError && err.kind === "rpc") failAndReverse(deps, paymentId, error);
    // otherwise unknown: leave pending, the worker keeps polling
  }
}

function applyCashoutStatus(deps: Deps, paymentId: string, payment: Payment): void {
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
      failAndReverse(deps, paymentId, payment.failedError);
      break;
  }
}

/** Pending -> Failed and re-credit the pocket, in one transaction. Exactly once: the status move is conditional. */
export function failAndReverse(deps: Deps, paymentId: string, error: string | null): boolean {
  const { db } = deps;
  return immediate(db, () => {
    const row = getPayment(db, paymentId);
    if (!row || row.purpose !== "cashout" || !row.pocket_id) return false;
    const at = deps.now();
    if (!markFailed(db, paymentId, at, error)) return false;
    creditPocket(db, row.pocket_id, BigInt(row.amount_shannons), "cashout_reversal", paymentId, at);
    return true;
  });
}

/** API reads call this so the pocket page sees a settled cash-out without waiting for the next worker tick. */
export async function reconcilePocket(deps: Deps, token: string | undefined): Promise<void> {
  const pocketId = pocketIdFor(token);
  const pending = pocketId ? pendingCashout(deps.db, pocketId) : undefined;
  if (pending) await reconcileCashout(deps, pending);
}

export interface ReconcileOptions {
  /** Worker only: does hub node_info answer in this tick? Memoized per tick by the caller. */
  hubAlive?: () => Promise<boolean>;
}

/**
 * Follow one pending cash-out on the hub.
 *
 * Lost cash-outs (worker only, i.e. with opts.hubAlive): when get_payment fails with an rpc-kind error (the hub
 * answered: it does not know this payment) AND node_info succeeds in the same tick, the first such time is kept
 * in missing_since. Once every check for CASHOUT_LOST_AFTER_MS has confirmed that, the cash-out is failed and
 * re-credited once through the normal reversal path. Any check that does not confirm it (network, timeout,
 * HTTP, the hub itself down, or the payment showing up) clears missing_since, so the 3 minutes start again.
 * Reads from the API (no opts) never touch missing_since.
 */
export async function reconcileCashout(deps: Deps, row: PaymentRow, opts: ReconcileOptions = {}): Promise<void> {
  if (row.purpose !== "cashout" || !isPending(row.status)) return;
  let payment: Payment;
  try {
    payment = await deps.hub.getPayment(row.payment_hash);
  } catch (err) {
    if (!opts.hubAlive) return;
    const confirmedMissing = err instanceof FiberRpcError && err.kind === "rpc" && (await opts.hubAlive());
    if (confirmedMissing) noteMissing(deps, row.id);
    else clearMissing(deps.db, row.id);
    return;
  }
  clearMissing(deps.db, row.id);
  applyCashoutStatus(deps, row.id, payment);
}

function noteMissing(deps: Deps, paymentId: string): void {
  const at = deps.now();
  deps.db
    .prepare("UPDATE payments SET missing_since = COALESCE(missing_since, ?) WHERE id = ? AND status IN ('Created', 'Inflight')")
    .run(at, paymentId);
  const row = getPayment(deps.db, paymentId);
  if (row && isPending(row.status) && row.missing_since !== null && at - row.missing_since >= CASHOUT_LOST_AFTER_MS) {
    failAndReverse(deps, paymentId, "lost: the hub did not know this payment for 3 minutes");
  }
}

function clearMissing(db: DatabaseSync, paymentId: string): void {
  db.prepare("UPDATE payments SET missing_since = NULL WHERE id = ? AND missing_since IS NOT NULL").run(paymentId);
}

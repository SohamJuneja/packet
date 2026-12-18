import { SHANNONS_PER_CKB, ckbToShannons, shannonsToCkb } from "./fiber/hex";

/** Packet money rules, shared by server and browser. Everything is BigInt shannons; floats never touch an amount. */

/** The smallest share: 0.01 CKB. Packet totals are whole units and every share is at least one unit. */
export const UNIT_SHANNONS = 1_000_000n;
export const MIN_TOTAL_SHANNONS = 1n * SHANNONS_PER_CKB;
export const MAX_TOTAL_SHANNONS = 10_000n * SHANNONS_PER_CKB;
export const MIN_COUNT = 1;
export const MAX_COUNT = 100;

/** Parses a CKB amount typed by a person ("88", "88.5", " 1,000 "), or returns null. */
export function parseCkbInput(input: string): bigint | null {
  const cleaned = input.trim().replace(/[,_\s]/g, "");
  if (!cleaned) return null;
  try {
    return ckbToShannons(cleaned.startsWith(".") ? `0${cleaned}` : cleaned);
  } catch {
    return null;
  }
}

/** "88" / "12.34" / "0.00012345". */
export function formatCkb(shannons: bigint | string): string {
  return shannonsToCkb(typeof shannons === "string" ? BigInt(shannons) : shannons);
}

/** Rounds down to 2 decimals for display: "about 11 CKB each". */
export function formatCkbShort(shannons: bigint): string {
  return shannonsToCkb((shannons / UNIT_SHANNONS) * UNIT_SHANNONS);
}

/** Always two decimals, for amounts that are whole 0.01 CKB units: 2140000000n -> "21.40". */
export function formatCkb2(shannons: bigint): string {
  const units = shannons / UNIT_SHANNONS;
  const whole = units / 100n;
  const cents = (units % 100n).toString().padStart(2, "0");
  const rest = shannons % UNIT_SHANNONS === 0n ? "" : (shannons % UNIT_SHANNONS).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole}.${cents}${rest}`;
}

export { SHANNONS_PER_CKB };

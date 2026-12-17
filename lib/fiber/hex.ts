/**
 * Amount and hex helpers for the Fiber RPC.
 * 1 CKB = 100,000,000 shannons. Everything is BigInt: floats never touch an amount.
 */

export const SHANNONS_PER_CKB = 100_000_000n;
const CKB_DECIMALS = 8;

const DECIMAL_RE = /^(\d+)(?:\.(\d+))?$/;
const HEX_RE = /^0x[0-9a-fA-F]+$/;

/** "3.41" -> 341000000n. Accepts plain decimal strings only: no sign, exponent, spaces or separators. */
export function ckbToShannons(input: string): bigint {
  if (typeof input !== "string") {
    throw new TypeError("CKB amount must be a string");
  }
  if (input.startsWith("-")) {
    throw new RangeError(`CKB amount must not be negative: "${input}"`);
  }
  const match = DECIMAL_RE.exec(input);
  if (!match) {
    throw new TypeError(`Not a decimal CKB amount: "${input}"`);
  }
  const whole = match[1] ?? "";
  const frac = match[2] ?? "";
  if (whole.length > 1 && whole.startsWith("0")) {
    throw new TypeError(`CKB amount has a leading zero: "${input}"`);
  }
  if (frac.length > CKB_DECIMALS) {
    throw new RangeError(`CKB amount has more than ${CKB_DECIMALS} decimals: "${input}"`);
  }
  return BigInt(whole) * SHANNONS_PER_CKB + BigInt(frac.padEnd(CKB_DECIMALS, "0"));
}

/** 341000000n -> "3.41". Up to 8 decimals, trailing zeros dropped, no decimal point for whole CKB. */
export function shannonsToCkb(shannons: bigint): string {
  assertNonNegative(shannons);
  const whole = shannons / SHANNONS_PER_CKB;
  const frac = (shannons % SHANNONS_PER_CKB).toString().padStart(CKB_DECIMALS, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** 255n -> "0xff". The Fiber RPC rejects plain JSON numbers, so every number goes out like this. */
export function toHex(value: bigint): string {
  assertNonNegative(value);
  return `0x${value.toString(16)}`;
}

/** "0xff" -> 255n. Requires the 0x prefix and at least one hex digit. */
export function fromHex(hex: string): bigint {
  if (typeof hex !== "string" || !HEX_RE.test(hex)) {
    throw new TypeError(`Not a 0x-prefixed hex number: "${String(hex)}"`);
  }
  return BigInt(hex);
}

function assertNonNegative(value: bigint): void {
  if (typeof value !== "bigint") {
    throw new TypeError("Expected a bigint");
  }
  if (value < 0n) {
    throw new RangeError(`Value must not be negative: ${value}`);
  }
}

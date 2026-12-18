import { sha256 } from "@noble/hashes/sha2.js";
import { UNIT_SHANNONS } from "./money";

/**
 * Splits a packet total into `count` shares. PURE: same inputs, same output, no I/O, no clock.
 *
 * Everything is counted in units of 0.01 CKB (1,000,000 shannons). The total must be a whole number of
 * units and every share gets at least one unit.
 *
 * - equal: every share gets floor(units / count); the remainder goes to the last share.
 * - lucky: the "double mean" method. Each draw is uniform in [1, 2 x remaining average], capped so every
 *   remaining share can still get one unit; the last share takes the rest. The shares are then shuffled
 *   with the same PRNG, so the order people open the packet in gives no advantage.
 *
 * Randomness comes only from `seed`: block i of the stream is sha256(seed || i as 8-byte big-endian).
 * The seed is sha256(seed_secret || CKB block hash) for anchored packets, see lib/fair.ts.
 *
 * ISOMORPHIC: no Node APIs (sha256 from @noble/hashes), so the browser runs the exact same code on /p/:id/verify.
 */

export type SplitMode = "lucky" | "equal";

export function split(totalShannons: bigint, count: number, mode: SplitMode, seed: Uint8Array): bigint[] {
  if (typeof totalShannons !== "bigint") throw new TypeError("totalShannons must be a bigint");
  if (!Number.isSafeInteger(count) || count < 1) throw new RangeError(`count must be a positive integer, got ${count}`);
  if (totalShannons % UNIT_SHANNONS !== 0n) {
    throw new RangeError("total must be a whole number of 0.01 CKB units");
  }
  const units = totalShannons / UNIT_SHANNONS;
  const n = BigInt(count);
  if (units < n) throw new RangeError("total must be at least 0.01 CKB per share");
  if (mode !== "lucky" && mode !== "equal") throw new RangeError(`unknown split mode: ${String(mode)}`);

  const shares = mode === "equal" ? equalUnits(units, n) : luckyUnits(units, n, new SeededRng(seed));
  return shares.map((u) => u * UNIT_SHANNONS);
}

function equalUnits(units: bigint, n: bigint): bigint[] {
  const each = units / n;
  const shares = Array.from({ length: Number(n) }, () => each);
  shares[shares.length - 1] = each + (units % n);
  return shares;
}

function luckyUnits(units: bigint, n: bigint, rng: SeededRng): bigint[] {
  const shares: bigint[] = [];
  let remaining = units;
  for (let left = n; left > 1n; left--) {
    const twiceMean = (2n * remaining) / left;
    const leaveForOthers = remaining - (left - 1n);
    const max = twiceMean < leaveForOthers ? twiceMean : leaveForOthers;
    const draw = 1n + rng.below(max);
    shares.push(draw);
    remaining -= draw;
  }
  shares.push(remaining);

  // Fisher-Yates with the same stream.
  for (let i = shares.length - 1; i > 0; i--) {
    const j = Number(rng.below(BigInt(i + 1)));
    [shares[i], shares[j]] = [shares[j]!, shares[i]!];
  }
  return shares;
}

const TWO_64 = 1n << 64n;

/** Deterministic stream: block i = sha256(seed || u64be(i)); each draw uses the first 8 bytes of a fresh block. */
export class SeededRng {
  private counter = 0n;
  /** seed bytes followed by 8 counter bytes, reused for every block. */
  private readonly buf: Uint8Array;
  private readonly ctr: DataView;

  constructor(seed: Uint8Array) {
    this.buf = new Uint8Array(seed.length + 8);
    this.buf.set(seed, 0);
    this.ctr = new DataView(this.buf.buffer, seed.length, 8);
  }

  nextU64(): bigint {
    this.ctr.setBigUint64(0, this.counter++, false);
    const digest = sha256(this.buf);
    return new DataView(digest.buffer, digest.byteOffset, 8).getBigUint64(0, false);
  }

  /** Uniform integer in [0, n), without modulo bias (rejection sampling). */
  below(n: bigint): bigint {
    if (n <= 0n) throw new RangeError("below() needs n > 0");
    const limit = TWO_64 - (TWO_64 % n);
    for (;;) {
      const x = this.nextU64();
      if (x < limit) return x % n;
    }
  }
}

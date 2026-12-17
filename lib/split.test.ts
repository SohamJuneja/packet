import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { UNIT_SHANNONS } from "./money";
import { SeededRng, split, type SplitMode } from "./split";

const CKB = 100_000_000n;
const seedOf = (label: string) => createHash("sha256").update(label).digest();
const sum = (xs: bigint[]) => xs.reduce((a, b) => a + b, 0n);

describe("split", () => {
  it("equal mode: equal units, remainder on the last share", () => {
    expect(split(10n * CKB, 4, "equal", seedOf("a"))).toEqual([250_000_000n, 250_000_000n, 250_000_000n, 250_000_000n]);
    // 1 CKB = 100 units over 3 shares: 33, 33, 34 units.
    expect(split(1n * CKB, 3, "equal", seedOf("a"))).toEqual([33_000_000n, 33_000_000n, 34_000_000n]);
  });

  it("lucky mode sums to the total with every share at least one unit", () => {
    const shares = split(88n * CKB, 8, "lucky", seedOf("packet"));
    expect(shares).toHaveLength(8);
    expect(sum(shares)).toBe(88n * CKB);
    for (const s of shares) {
      expect(s >= UNIT_SHANNONS).toBe(true);
      expect(s % UNIT_SHANNONS).toBe(0n);
    }
  });

  it("is deterministic for the same seed", () => {
    const a = split(888n * CKB, 20, "lucky", seedOf("same"));
    const b = split(888n * CKB, 20, "lucky", seedOf("same"));
    expect(a).toEqual(b);
  });

  it("differs for different seeds", () => {
    const a = split(888n * CKB, 20, "lucky", seedOf("one"));
    const b = split(888n * CKB, 20, "lucky", seedOf("two"));
    expect(a).not.toEqual(b);
  });

  it("handles a single share", () => {
    expect(split(5n * CKB, 1, "lucky", seedOf("x"))).toEqual([5n * CKB]);
    expect(split(5n * CKB, 1, "equal", seedOf("x"))).toEqual([5n * CKB]);
  });

  it("handles 100 shares, including the tightest total (1 unit each)", () => {
    const tight = split(100n * UNIT_SHANNONS, 100, "lucky", seedOf("tight"));
    expect(tight).toEqual(Array.from({ length: 100 }, () => UNIT_SHANNONS));

    const big = split(10_000n * CKB, 100, "lucky", seedOf("big"));
    expect(big).toHaveLength(100);
    expect(sum(big)).toBe(10_000n * CKB);
    expect(big.every((s) => s >= UNIT_SHANNONS)).toBe(true);
  });

  it("rejects totals that are not whole units, too small, or bad counts", () => {
    expect(() => split(1n * CKB + 1n, 2, "lucky", seedOf("x"))).toThrow(RangeError);
    expect(() => split(3n * UNIT_SHANNONS, 4, "equal", seedOf("x"))).toThrow(RangeError);
    expect(() => split(1n * CKB, 0, "equal", seedOf("x"))).toThrow(RangeError);
    expect(() => split(1n * CKB, 1.5, "equal", seedOf("x"))).toThrow(RangeError);
    expect(() => split(1n * CKB, 2, "weird" as SplitMode, seedOf("x"))).toThrow(RangeError);
  });

  it("does not depend on claim order: the biggest share is spread across positions", () => {
    const positions = new Array<number>(5).fill(0);
    for (let i = 0; i < 2000; i++) {
      const shares = split(50n * CKB, 5, "lucky", seedOf(`pos-${i}`));
      const max = shares.reduce((m, s) => (s > m ? s : m), 0n);
      positions[shares.indexOf(max)]!++;
    }
    // Each position should hold the max roughly 1/5 of the time (400); allow wide slack.
    for (const p of positions) expect(p).toBeGreaterThan(250);
  });

  it("property: 1,000 random seeds and sizes", () => {
    const rng = new SeededRng(seedOf("property"));
    for (let i = 0; i < 1000; i++) {
      const count = Number(rng.below(100n)) + 1;
      const minUnits = BigInt(count);
      const maxUnits = 1_000_000n; // 10,000 CKB
      const units = minUnits + rng.below(maxUnits - minUnits + 1n);
      const total = units * UNIT_SHANNONS;
      const mode: SplitMode = i % 3 === 0 ? "equal" : "lucky";
      const seed = seedOf(`seed-${i}`);

      const shares = split(total, count, mode, seed);
      expect(shares).toHaveLength(count);
      expect(sum(shares)).toBe(total);
      for (const s of shares) {
        expect(s >= UNIT_SHANNONS).toBe(true);
        expect(s % UNIT_SHANNONS).toBe(0n);
      }
      expect(split(total, count, mode, seed)).toEqual(shares);
    }
  });
});

describe("SeededRng", () => {
  it("is uniform enough over a small range", () => {
    const rng = new SeededRng(seedOf("uniform"));
    const buckets = new Array<number>(6).fill(0);
    for (let i = 0; i < 6000; i++) buckets[Number(rng.below(6n))]!++;
    for (const b of buckets) expect(b).toBeGreaterThan(850);
  });
});

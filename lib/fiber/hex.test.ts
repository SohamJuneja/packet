import { describe, expect, it } from "vitest";
import { ckbToShannons, fromHex, shannonsToCkb, toHex } from "./hex";

describe("ckbToShannons", () => {
  it.each([
    ["0", 0n],
    ["0.00000001", 1n],
    ["88", 8_800_000_000n],
    ["3.41", 341_000_000n],
    ["0.1", 10_000_000n],
    ["1.00000000", 100_000_000n],
    ["21000000000", 2_100_000_000_000_000_000n],
    ["12345678901234567890.12345678", 1_234_567_890_123_456_789_012_345_678n],
  ])("%s CKB -> %s shannons", (input, expected) => {
    expect(ckbToShannons(input)).toBe(expected);
  });

  it.each(["1e5", "", " ", " 1", "1 ", "abc", "1.2.3", ".5", "5.", "+1", "0x10", "1,000", "Infinity", "NaN", "01", "00.1"])(
    "rejects garbage %j",
    (input) => {
      expect(() => ckbToShannons(input)).toThrow(TypeError);
    },
  );

  it("rejects negatives", () => {
    expect(() => ckbToShannons("-1")).toThrow(RangeError);
    expect(() => ckbToShannons("-0.00000001")).toThrow(RangeError);
  });

  it("rejects more than 8 decimals", () => {
    expect(() => ckbToShannons("0.000000001")).toThrow(/more than 8 decimals/);
    expect(() => ckbToShannons("3.410000000")).toThrow(RangeError);
  });

  it("rejects non-strings at runtime", () => {
    expect(() => ckbToShannons(3.41 as unknown as string)).toThrow(TypeError);
  });
});

describe("shannonsToCkb", () => {
  it.each([
    [0n, "0"],
    [1n, "0.00000001"],
    [8_800_000_000n, "88"],
    [341_000_000n, "3.41"],
    [100_000_001n, "1.00000001"],
    [10_000_000n, "0.1"],
  ])("%s shannons -> %s CKB", (input, expected) => {
    expect(shannonsToCkb(input)).toBe(expected);
  });

  it("round-trips with ckbToShannons", () => {
    for (const s of ["0.00000001", "88", "3.41", "99999.99999999"]) {
      expect(shannonsToCkb(ckbToShannons(s))).toBe(s);
    }
  });

  it("rejects negatives", () => {
    expect(() => shannonsToCkb(-1n)).toThrow(RangeError);
  });
});

describe("toHex / fromHex", () => {
  it("encodes", () => {
    expect(toHex(0n)).toBe("0x0");
    expect(toHex(255n)).toBe("0xff");
    expect(toHex(341_000_000n)).toBe("0x14533f40");
  });

  it("decodes", () => {
    expect(fromHex("0x0")).toBe(0n);
    expect(fromHex("0xFF")).toBe(255n);
    expect(fromHex("0x14533f40")).toBe(341_000_000n);
  });

  it("round-trips values beyond 2^64", () => {
    const big = 2n ** 100n + 7n;
    expect(fromHex(toHex(big))).toBe(big);
  });

  it("rejects negatives in toHex", () => {
    expect(() => toHex(-1n)).toThrow(RangeError);
  });

  it.each(["", "0x", "ff", "12", "0xg1", "-0x1", " 0x1", "0x1 "])("fromHex rejects %j", (input) => {
    expect(() => fromHex(input)).toThrow(TypeError);
  });
});

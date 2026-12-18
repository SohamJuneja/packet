import { describe, expect, it } from "vitest";
import { MEASURED_SETTLE_RANGE, MIN_SETTLE_SAMPLES, settleSentence } from "./stats";

describe("/how settle time sentence", () => {
  it("quotes our live median once at least 3 payments were timed", () => {
    expect(MIN_SETTLE_SAMPLES).toBe(3);
    const s = settleSentence({ medianSettleMs: 287, settleSamples: 3 }, false);
    expect(s).toBe("On Fiber it settles in 287 ms (the median of our 3 timed payments) for a fee near zero.");
    expect(settleSentence({ medianSettleMs: 1234, settleSamples: 1500 }, false)).toContain("1,234 ms (the median of our 1,500 timed");
  });

  it("keeps the measured testnet numbers with fewer than 3 timed payments", () => {
    expect(MEASURED_SETTLE_RANGE).toBe("255 to 318 ms");
    for (const stats of [
      { medianSettleMs: null, settleSamples: 0 },
      { medianSettleMs: 250, settleSamples: 1 },
      { medianSettleMs: 250, settleSamples: 2 },
    ]) {
      expect(settleSentence(stats, false)).toBe("On Fiber it settled in 255 to 318 ms in our testnet measurements, for a fee near zero.");
    }
  });

  it("never quotes simulated times from mock mode", () => {
    expect(settleSentence({ medianSettleMs: 40, settleSamples: 50 }, true)).toContain(MEASURED_SETTLE_RANGE);
  });

  it("has no 'about 300 ms' left", () => {
    expect(settleSentence({ medianSettleMs: null, settleSamples: 0 }, false)).not.toContain("about 300");
  });
});

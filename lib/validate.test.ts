import { describe, expect, it } from "vitest";
import { validateNewPacket } from "./validate";

const good = { theme: "shagun", senderName: "Asha", message: "Shubh Diwali", totalCkb: "101", count: 5, splitMode: "lucky" };

describe("validateNewPacket", () => {
  it("accepts a good packet and converts the total to shannons", () => {
    const res = validateNewPacket(good);
    expect(res).toEqual({
      ok: true,
      value: { theme: "shagun", senderName: "Asha", message: "Shubh Diwali", totalShannons: 10_100_000_000n, count: 5, splitMode: "lucky" },
    });
  });

  it("accepts the edges", () => {
    expect(validateNewPacket({ ...good, totalCkb: "1", count: 1 }).ok).toBe(true);
    expect(validateNewPacket({ ...good, totalCkb: "10000", count: 100 }).ok).toBe(true);
    expect(validateNewPacket({ ...good, totalCkb: "1", count: 100 }).ok).toBe(true); // exactly 0.01 each
    expect(validateNewPacket({ ...good, senderName: "x".repeat(40), message: "y".repeat(120) }).ok).toBe(true);
    expect(validateNewPacket({ ...good, message: "" }).ok).toBe(true);
    expect(validateNewPacket({ ...good, totalCkb: "88.88" }).ok).toBe(true);
    expect(validateNewPacket({ ...good, totalCkb: 88 }).ok).toBe(true);
  });

  it.each([
    ["theme", { theme: "birthday" }],
    ["count", { count: 0 }],
    ["count", { count: 101 }],
    ["count", { count: 2.5 }],
    ["totalCkb", { totalCkb: "0.99" }],
    ["totalCkb", { totalCkb: "10000.01" }],
    ["totalCkb", { totalCkb: "1.001" }],
    ["totalCkb", { totalCkb: 88.5 }],
    ["totalCkb", { totalCkb: "-5" }],
    ["totalCkb", { totalCkb: "1e3" }],
    ["count", { totalCkb: "1.5", count: 151 }],
    ["count", { totalCkb: "1", count: 101 }],
    ["senderName", { senderName: "" }],
    ["senderName", { senderName: "   " }],
    ["senderName", { senderName: "x".repeat(41) }],
    ["message", { message: "y".repeat(121) }],
    ["splitMode", { splitMode: "random" }],
  ])("rejects bad %s", (field, patch) => {
    const res = validateNewPacket({ ...good, ...patch });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.field).toBe(field);
  });

  it("the 1 CKB minimum already covers 0.01 CKB for each of up to 100 envelopes", () => {
    expect(validateNewPacket({ ...good, totalCkb: "1", count: 100 }).ok).toBe(true);
    expect(validateNewPacket({ ...good, totalCkb: "1.01", count: 100 }).ok).toBe(true);
  });

  it("counts characters, not bytes, and trims", () => {
    const res = validateNewPacket({ ...good, senderName: "  红包".repeat(1) + "  " });
    expect(res.ok && res.value.senderName).toBe("红包");
    expect(validateNewPacket({ ...good, senderName: "🧧".repeat(40) }).ok).toBe(true);
  });
});

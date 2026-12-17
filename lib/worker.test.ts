import { afterEach, describe, expect, it, vi } from "vitest";
import { makeHarness, newPacket, type Harness } from "@/test/harness";
import { getPacketRow, payDemo } from "./packets";
import { startWorker } from "./worker";

const g = globalThis as typeof globalThis & { __packetWorker?: { timer: ReturnType<typeof setInterval> } };
let h: Harness | undefined;

afterEach(() => {
  if (g.__packetWorker) clearInterval(g.__packetWorker.timer);
  delete g.__packetWorker;
  h?.close();
  vi.useRealTimers();
});

describe("startWorker", () => {
  it("starts once per process, however often it is called", () => {
    const getDeps = vi.fn();
    const a = startWorker(getDeps);
    const b = startWorker(getDeps);
    expect(a).toBe(b);
  });

  it("ticks every second and takes a paid packet live on its own", async () => {
    vi.useFakeTimers();
    h = makeHarness();
    const { id, ownerToken } = await newPacket(h);
    await payDemo(h, id, ownerToken);
    startWorker(() => h!);
    await vi.advanceTimersByTimeAsync(1500);
    expect(getPacketRow(h.db, id)!.status).toBe("live");
  });
});

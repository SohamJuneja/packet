import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { openDb } from "@/lib/db";
import type { Deps } from "@/lib/deps";
import type { FiberClient } from "@/lib/fiber/client";
import { MockFiberClient } from "@/lib/fiber/mock";
import { seedPacketNetwork } from "@/lib/fiber/mock-network";
import { MockRegistry } from "@/lib/fiber/mock-registry";
import { randomToken } from "@/lib/ids";
import { createPacket } from "@/lib/packets";
import type { NewPacket } from "@/lib/validate";

/** A fresh SQLite file plus a fresh seeded mock Fiber network. Uses Date.now, so vi.useFakeTimers() controls time. */
export interface Harness extends Deps {
  registry: MockRegistry;
  close(): void;
}

export function makeHarness(): Harness {
  const dir = mkdtempSync(path.join(tmpdir(), "packet-test-"));
  const db = openDb(dir);
  const registry = seedPacketNetwork(new MockRegistry());
  return {
    db,
    registry,
    hub: new MockFiberClient("hub", registry),
    sender: new MockFiberClient("sender", registry),
    receiver: new MockFiberClient("receiver", registry),
    now: () => Date.now(),
    close() {
      db.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Wraps a client so individual methods can be replaced. */
export function override(client: FiberClient, methods: Partial<FiberClient>): FiberClient {
  return new Proxy(client, {
    get(target, prop, receiver) {
      if (prop in methods) return (methods as Record<string | symbol, unknown>)[prop];
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export const CKB = 100_000_000n;

export function packetInput(over: Partial<NewPacket> = {}): NewPacket {
  return {
    theme: "hongbao",
    senderName: "Mei",
    message: "Happy new year!",
    totalShannons: 88n * CKB,
    count: 8,
    splitMode: "lucky",
    ...over,
  };
}

/** A packet with no owner pocket (the T3-T5 shape; those tests count pockets). */
export async function newPacket(h: Harness, over: Partial<NewPacket> = {}) {
  return createPacket(h, packetInput(over));
}

/** Creates a packet the way the API does since T6: the creator has a pocket (returned as ownerPocketToken). */
export async function newOwnedPacket(h: Harness, over: Partial<NewPacket> = {}) {
  const ownerPocketToken = randomToken();
  const created = await createPacket(h, packetInput(over), ownerPocketToken);
  return { ...created, ownerPocketToken };
}

export { randomToken };

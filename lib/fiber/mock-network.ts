import "server-only";
import { ckbToShannons } from "./hex";
import { MockRegistry } from "./mock-registry";

/**
 * The mock testnet Packet runs against by default:
 *
 *   sender ── hub ── receiver        (all three online, channels ChannelReady)
 *              └──── carol           (channel ChannelReady, but carol is offline: not payable)
 *   receiver ─ hub                   (a second channel still AwaitingChannelReady)
 */
export function seedPacketNetwork(registry: MockRegistry): MockRegistry {
  registry.connect("hub", "sender");
  registry.connect("hub", "receiver");

  registry.openChannel("sender", "hub", { balanceA: ckbToShannons("500"), balanceB: ckbToShannons("0") });
  registry.openChannel("hub", "receiver", { balanceA: ckbToShannons("1000"), balanceB: ckbToShannons("61.5") });
  registry.openChannel("hub", "carol", { balanceA: ckbToShannons("250"), balanceB: ckbToShannons("250") });
  registry.openChannel("receiver", "hub", {
    stateName: "AwaitingChannelReady",
    balanceA: ckbToShannons("99"),
    balanceB: ckbToShannons("0"),
  });
  return registry;
}

const globalForMock = globalThis as typeof globalThis & { __packetMockRegistry?: MockRegistry };

/** One registry per server process (kept on globalThis so Next dev reloads do not wipe mock invoices). */
export function sharedMockRegistry(): MockRegistry {
  globalForMock.__packetMockRegistry ??= seedPacketNetwork(new MockRegistry());
  return globalForMock.__packetMockRegistry;
}

import { describe, expect, it } from "vitest";
import { FiberRpcError, type FiberClient } from "./client";
import { MockFiberClient } from "./mock";
import { seedPacketNetwork } from "./mock-network";
import { MockRegistry } from "./mock-registry";
import { getFiberStatus, nodeStatus } from "./status";

describe("nodeStatus", () => {
  it("marks ChannelReady channels payable only when the peer is online", async () => {
    const hub = new MockFiberClient("hub", seedPacketNetwork(new MockRegistry()));
    const status = await nodeStatus("hub", hub);
    if (!status.ok) throw new Error(status.error);

    expect(status.peersCount).toBe(2);
    const byState = status.channels.map((c) => [c.state, c.localCkb, c.peerOnline, c.payable]);
    expect(byState).toEqual([
      ["ChannelReady", "0", true, true], // sender
      ["ChannelReady", "1000", true, true], // receiver
      ["ChannelReady", "250", false, false], // carol: ready but offline
      ["AwaitingChannelReady", "0", true, false], // receiver, not ready yet
    ]);
  });

  it("turns a failing node into an error entry instead of throwing", async () => {
    const broken = {
      name: "hub",
      nodeInfo: async () => {
        throw new FiberRpcError("hub: cannot reach the Fiber node (ECONNREFUSED)", { kind: "network", method: "node_info" });
      },
      listPeers: async () => [],
      listChannels: async () => [],
    } as unknown as FiberClient;
    expect(await nodeStatus("hub", broken)).toEqual({
      name: "hub",
      ok: false,
      error: "hub: cannot reach the Fiber node (ECONNREFUSED)",
    });
  });
});

describe("getFiberStatus", () => {
  it("defaults to mock mode and names peers that are our own nodes", async () => {
    const status = await getFiberStatus();
    expect(status.mode).toBe("mock");
    expect(status.nodes.map((n) => n.name)).toEqual(["hub", "sender", "receiver"]);
    const sender = status.nodes.find((n) => n.name === "sender");
    expect(sender?.ok && sender.channels[0]?.peerName).toBe("hub");
  });
});

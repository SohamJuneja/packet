import "server-only";
import type { FiberClient } from "./client";
import { LiveFiberClient } from "./live";
import { MockFiberClient } from "./mock";

/** The three Fiber nodes Packet uses. Server-only: RPC URLs and clients never reach the browser bundle. */

export const NODE_NAMES = ["hub", "sender", "receiver"] as const;
export type NodeName = (typeof NODE_NAMES)[number];

export type FiberMode = "mock" | "live";

const RPC_ENV: Record<NodeName, string> = {
  hub: "FNN_HUB_RPC",
  sender: "FNN_SENDER_RPC",
  receiver: "FNN_RECEIVER_RPC",
};

const DEFAULT_RPC: Record<NodeName, string> = {
  hub: "http://127.0.0.1:8227",
  sender: "http://127.0.0.1:8237",
  receiver: "http://127.0.0.1:8247",
};

export function fiberMode(): FiberMode {
  const mode = process.env.FIBER_MODE || "mock";
  if (mode !== "mock" && mode !== "live") {
    throw new Error(`FIBER_MODE must be "mock" or "live", got "${mode}"`);
  }
  return mode;
}

export function rpcUrl(name: NodeName): string {
  return process.env[RPC_ENV[name]] || DEFAULT_RPC[name];
}

const clients = new Map<string, FiberClient>();

export function getNode(name: NodeName): FiberClient {
  const mode = fiberMode();
  const key = `${mode}:${name}`;
  let client = clients.get(key);
  if (!client) {
    client = mode === "live" ? new LiveFiberClient(name, rpcUrl(name)) : new MockFiberClient(name);
    clients.set(key, client);
  }
  return client;
}

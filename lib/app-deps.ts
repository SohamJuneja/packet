import "server-only";
import { ckbChainFromEnv } from "./ckb-chain";
import { getDb } from "./db";
import type { Deps } from "./deps";
import { getNode } from "./fiber/nodes";

/** The real wiring: the app's SQLite connection and the hub/sender/receiver nodes for the current FIBER_MODE. */
export function appDeps(): Deps {
  return {
    db: getDb(),
    hub: getNode("hub"),
    sender: getNode("sender"),
    receiver: getNode("receiver"),
    now: Date.now,
    chain: ckbChainFromEnv(),
  };
}

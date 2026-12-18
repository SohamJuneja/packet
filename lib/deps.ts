import "server-only";
import type { DatabaseSync } from "node:sqlite";
import type { CkbChain } from "./ckb-chain";
import type { FiberClient } from "./fiber/client";

/** Everything the packet and pocket logic touches, passed in so tests can use a temp DB and mock nodes. */
export interface Deps {
  db: DatabaseSync;
  /** Receives packet funding, pays cash-outs. */
  hub: FiberClient;
  /** The demo wallet that funds packets. */
  sender: FiberClient;
  /** The demo wallet people can cash out to. */
  receiver: FiberClient;
  now: () => number;
  /** CKB layer 1, to anchor the split to a block. Optional: without it packets use the secret-only seed. */
  chain?: CkbChain;
}

/** Runs fn inside BEGIN IMMEDIATE ... COMMIT. fn must be synchronous so nothing else interleaves. */
export function immediate<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  let result: T;
  try {
    result = fn();
    if (result instanceof Promise) throw new Error("immediate(): the transaction body must be synchronous");
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
  db.exec("COMMIT");
  return result;
}

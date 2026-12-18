import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, concatBytes, hexToBytes } from "@noble/hashes/utils.js";
import { split, type SplitMode } from "./split";

/**
 * Provably fair split, anchored to CKB. ISOMORPHIC: the server uses it to cut the shares when a packet is funded,
 * and /p/:id/verify runs the very same code in the browser.
 *
 *   seed_commit = sha256(seed_secret)                       published from the moment the packet exists
 *   seed        = sha256(seed_secret || ckb_block_hash)      fair_version 1: the CKB testnet tip when funded
 *   seed        = seed_secret                                fair_version 0: made before T7, or CKB RPC was down
 *   shares      = split(total, count, mode, seed)            stored in order as packet_shares.idx 0..count-1
 *
 * seed_secret is revealed once the packet is exhausted or expired.
 */

export const FAIR_SECRET_ONLY = 0;
export const FAIR_ANCHORED = 1;
export type FairVersion = typeof FAIR_SECRET_ONLY | typeof FAIR_ANCHORED;

export const CKB_EXPLORER_BLOCK_URL = "https://pudge.explorer.nervos.org/block/";

const HASH_RE = /^0x[0-9a-f]{64}$/;
const SECRET_RE = /^[0-9a-f]{64}$/;

export function isBlockHash(value: string): boolean {
  return HASH_RE.test(value);
}

/** sha256 of the secret, hex without 0x (the format of packets.seed_commit). */
export function commitOf(secretHex: string): string {
  return bytesToHex(sha256(hexToBytes(secretHex)));
}

/** The PRNG seed. version 1 needs the 0x-prefixed 32-byte block hash. */
export function fairSeed(secretHex: string, version: FairVersion, blockHash: string | null): Uint8Array {
  const secret = hexToBytes(secretHex);
  if (version === FAIR_SECRET_ONLY) return secret;
  if (!blockHash || !isBlockHash(blockHash)) throw new Error("anchored seed needs a 0x-prefixed 32-byte block hash");
  return sha256(concatBytes(secret, hexToBytes(blockHash.slice(2))));
}

export interface VerifyInput {
  seedCommit: string;
  seedSecret: string;
  version: FairVersion;
  blockHash: string | null;
  totalShannons: bigint;
  count: number;
  mode: SplitMode;
  /** The shares that were handed out, in packet_shares.idx order. */
  shares: bigint[];
}

export interface VerifyLine {
  id: "commit" | "anchor" | "split" | "sum";
  ok: boolean;
  label: string;
}

export interface VerifyResult {
  ok: boolean;
  lines: VerifyLine[];
  /** What split() gives for this seed, in order (empty if the inputs were unusable). */
  expected: bigint[];
}

/** Recomputes everything from public data. Never throws: bad input becomes a failed line. */
export function verifySplit(input: VerifyInput): VerifyResult {
  const lines: VerifyLine[] = [];
  const secretOk = SECRET_RE.test(input.seedSecret);

  lines.push({
    id: "commit",
    ok: secretOk && commitOf(input.seedSecret) === input.seedCommit.toLowerCase(),
    label: "sha256(secret) equals the seed commit published when the packet was made",
  });

  const anchored = input.version === FAIR_ANCHORED;
  lines.push({
    id: "anchor",
    ok: anchored ? !!input.blockHash && isBlockHash(input.blockHash) : true,
    label: anchored
      ? "The seed mixes in the CKB testnet block that was newest when the packet was funded"
      : "Not anchored to a block (made before anchoring, or CKB was unreachable): the seed is the secret alone",
  });

  let expected: bigint[] = [];
  if (secretOk && lines[1]!.ok) {
    try {
      expected = split(input.totalShannons, input.count, input.mode, fairSeed(input.seedSecret, input.version, input.blockHash));
    } catch {
      expected = [];
    }
  }
  lines.push({
    id: "split",
    ok: expected.length === input.shares.length && expected.length > 0 && expected.every((v, i) => v === input.shares[i]),
    label: `split(total, ${input.count}, ${input.mode}, seed) gives exactly the shares that were handed out, in order`,
  });

  lines.push({
    id: "sum",
    ok: input.shares.length === input.count && input.shares.reduce((a, b) => a + b, 0n) === input.totalShannons,
    label: "The shares add up to the packet total",
  });

  return { ok: lines.every((l) => l.ok), lines, expected };
}

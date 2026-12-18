import "server-only";
import { isBlockHash } from "./fair";

/** The CKB layer-1 chain, read-only: only the tip header, used to anchor the packet split (lib/fair.ts). */
export interface CkbChain {
  tipHeader(): Promise<CkbHeader>;
}

export interface CkbHeader {
  number: bigint;
  /** 0x-prefixed, 32 bytes, lowercase. */
  hash: string;
}

export const DEFAULT_CKB_RPC_URL = "https://testnet.ckbapp.dev";
export const CKB_RPC_TIMEOUT_MS = 3000;

/** JSON-RPC get_tip_header against a CKB node. Throws on any failure; callers fall back to the secret-only seed. */
export function ckbRpcChain(url: string, timeoutMs = CKB_RPC_TIMEOUT_MS): CkbChain {
  return {
    async tipHeader() {
      const res = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "get_tip_header", params: [] }),
        cache: "no-store",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`get_tip_header: HTTP ${res.status}`);
      const json = (await res.json()) as { result?: { number?: unknown; hash?: unknown }; error?: unknown };
      const number = json.result?.number;
      const hash = typeof json.result?.hash === "string" ? json.result.hash.toLowerCase() : "";
      if (typeof number !== "string" || !/^0x[0-9a-fA-F]+$/.test(number) || !isBlockHash(hash)) {
        throw new Error("get_tip_header: unexpected result");
      }
      return { number: BigInt(number), hash };
    },
  };
}

/** CKB_RPC_URL (default https://testnet.ckbapp.dev); "off" disables anchoring. */
export function ckbChainFromEnv(): CkbChain | undefined {
  const raw = process.env.CKB_RPC_URL?.trim();
  if (raw === "off") return undefined;
  return ckbRpcChain(raw || DEFAULT_CKB_RPC_URL);
}

/**
 * The tip header, or null if there is no chain or it does not answer within the timeout. Never throws, so
 * funding is never blocked on CKB.
 */
export async function fetchAnchor(chain: CkbChain | undefined, timeoutMs = CKB_RPC_TIMEOUT_MS): Promise<CkbHeader | null> {
  if (!chain) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      chain.tipHeader(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, newOwnedPacket, randomToken, type Harness } from "@/test/harness";
import { ckbRpcChain, fetchAnchor, type CkbChain } from "./ckb-chain";
import { FAIR_ANCHORED, FAIR_SECRET_ONLY, commitOf, fairSeed, verifySplit, type VerifyInput } from "./fair";
import { claimPacket, getPacketRow, packetView, payDemo, PACKET_LIFETIME_MS, type PacketView } from "./packets";
import { SeededRng, split } from "./split";
import { tick } from "./worker";

const BLOCK = { number: 23_427_102n, hash: "0xe99561e23bcbfba23336b2b240209b54e3ab69e9712e6f305d679b639962e7a6" };
const okChain: CkbChain = { tipHeader: async () => BLOCK };
const downChain: CkbChain = {
  tipHeader: async () => {
    throw new Error("ECONNREFUSED");
  },
};

let h: Harness;
beforeEach(() => {
  vi.useFakeTimers();
  h = makeHarness();
});
afterEach(() => {
  h.close();
  vi.useRealTimers();
});

async function fundWith(chain: CkbChain | undefined, over: Parameters<typeof newOwnedPacket>[1] = {}) {
  const deps = { ...h, chain };
  const p = await newOwnedPacket(h, { totalShannons: 88n * CKB, count: 8, splitMode: "lucky", ...over });
  await payDemo(deps, p.id, p.ownerToken);
  await vi.advanceTimersByTimeAsync(450);
  await tick(deps);
  expect(getPacketRow(h.db, p.id)!.status).toBe("live");
  return { ...p, deps };
}

const storedShares = (id: string) =>
  (h.db.prepare("SELECT amount_shannons FROM packet_shares WHERE packet_id = ? ORDER BY idx").all(id) as { amount_shannons: string }[]).map(
    (r) => BigInt(r.amount_shannons),
  );

/** What a browser does on /p/:id/verify, from the public JSON only. */
function verifyFromView(view: PacketView): ReturnType<typeof verifySplit> {
  const f = view.fair;
  const input: VerifyInput = {
    seedCommit: view.seedCommit,
    seedSecret: f.seedSecret!,
    version: f.version,
    blockHash: f.blockHash,
    totalShannons: BigInt(f.totalShannons),
    count: view.count,
    mode: view.splitMode,
    shares: f.shares!.map((s) => BigInt(s.amountShannons)),
  };
  return verifySplit(JSON.parse(JSON.stringify(input, (_, v) => (typeof v === "bigint" ? `${v}n` : v)), (_, v) =>
    typeof v === "string" && /^\d+n$/.test(v) ? BigInt(v.slice(0, -1)) : v,
  ));
}

describe("isomorphic split", () => {
  it("SeededRng (noble sha256) gives exactly the stream of the old node:crypto version", () => {
    const reference = (seed: Buffer, i: bigint) => {
      const ctr = Buffer.alloc(8);
      ctr.writeBigUInt64BE(i);
      return createHash("sha256").update(seed).update(ctr).digest().readBigUInt64BE(0);
    };
    for (const label of ["a", "packet", "unicode ✓"]) {
      const seed = createHash("sha256").update(label).digest();
      const rng = new SeededRng(seed);
      for (let i = 0n; i < 200n; i++) expect(rng.nextU64()).toBe(reference(seed, i));
    }
  });

  it("split.ts and fair.ts import nothing from Node", async () => {
    const { readFileSync } = await import("node:fs");
    for (const f of ["lib/split.ts", "lib/fair.ts", "lib/money.ts", "lib/fiber/hex.ts"]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).not.toMatch(/from "node:|require\(|server-only|\bBuffer\b/);
    }
  });
});

describe("anchored seed", () => {
  it("stores the CKB tip and cuts the shares with sha256(secret || block hash)", async () => {
    const { id } = await fundWith(okChain);
    const row = getPacketRow(h.db, id)!;
    expect(row).toMatchObject({ fair_version: FAIR_ANCHORED, fair_block_number: 23_427_102, fair_block_hash: BLOCK.hash });

    const anchoredSeed = createHash("sha256")
      .update(Buffer.from(row.seed_secret, "hex"))
      .update(Buffer.from(BLOCK.hash.slice(2), "hex"))
      .digest();
    expect(storedShares(id)).toEqual(split(88n * CKB, 8, "lucky", anchoredSeed));
    expect(storedShares(id)).not.toEqual(split(88n * CKB, 8, "lucky", Buffer.from(row.seed_secret, "hex")));
  });

  it("falls back to the secret-only seed (version 0) when the CKB RPC fails", async () => {
    const { id } = await fundWith(downChain);
    const row = getPacketRow(h.db, id)!;
    expect(row).toMatchObject({ fair_version: FAIR_SECRET_ONLY, fair_block_number: null, fair_block_hash: null });
    expect(storedShares(id)).toEqual(split(88n * CKB, 8, "lucky", Buffer.from(row.seed_secret, "hex")));
  });

  it("without a chain (tests, CKB_RPC_URL=off) packets are version 0", async () => {
    const { id } = await fundWith(undefined);
    expect(getPacketRow(h.db, id)!.fair_version).toBe(FAIR_SECRET_ONLY);
  });

  it("never blocks funding for more than 3 s on a CKB RPC that hangs", async () => {
    const hung: CkbChain = { tipHeader: () => new Promise(() => {}) };
    const deps = { ...h, chain: hung };
    const p = await newOwnedPacket(h);
    await payDemo(deps, p.id, p.ownerToken);
    await vi.advanceTimersByTimeAsync(450);
    const ticking = tick(deps);
    await vi.advanceTimersByTimeAsync(2999);
    expect(getPacketRow(h.db, p.id)!.status).toBe("awaiting_funding");
    await vi.advanceTimersByTimeAsync(1);
    await ticking;
    expect(getPacketRow(h.db, p.id)).toMatchObject({ status: "live", fair_version: FAIR_SECRET_ONLY });
  });

  it("fetchAnchor never throws", async () => {
    expect(await fetchAnchor(downChain)).toBeNull();
    expect(await fetchAnchor(undefined)).toBeNull();
    expect(await fetchAnchor(okChain)).toEqual(BLOCK);
  });
});

describe("reveal timing", () => {
  it("keeps the secret and the share list hidden until the packet is exhausted", async () => {
    const { id, ownerToken } = await fundWith(okChain, { totalShannons: 3n * CKB, count: 2 });
    const live = packetView(h, getPacketRow(h.db, id)!, { ownerToken });
    expect(live.fair).toMatchObject({ revealed: false, seedSecret: null, shares: null, blockHash: BLOCK.hash, blockNumber: "23427102" });
    expect(live.fair.explorerUrl).toBe(`https://pudge.explorer.nervos.org/block/${BLOCK.hash}`);
    expect(JSON.stringify(live)).not.toContain(getPacketRow(h.db, id)!.seed_secret);

    await claimPacket(h, id, randomToken(), "Ana");
    expect(packetView(h, getPacketRow(h.db, id)!, {}).fair.seedSecret).toBeNull();
    await claimPacket(h, id, randomToken(), "Bo");

    const done = packetView(h, getPacketRow(h.db, id)!, {});
    expect(done.status).toBe("exhausted");
    expect(done.fair.revealed).toBe(true);
    expect(done.fair.seedSecret).toBe(getPacketRow(h.db, id)!.seed_secret);
    expect(done.fair.shares!.map((s) => s.state)).toEqual(["opened", "opened"]);
    expect(done.fair.shares!.map((s) => s.name)).toEqual(["Ana", "Bo"]);
  });

  it("reveals on expiry, with returned shares marked", async () => {
    const { id } = await fundWith(okChain, { totalShannons: 3n * CKB, count: 3, splitMode: "equal" });
    await claimPacket(h, id, randomToken(), "Ana");
    vi.setSystemTime(Date.now() + PACKET_LIFETIME_MS);
    await tick(h);
    const view = packetView(h, getPacketRow(h.db, id)!, {});
    expect(view.status).toBe("expired");
    expect(view.fair.seedSecret).not.toBeNull();
    expect(view.fair.shares!.map((s) => s.state)).toEqual(["opened", "returned", "returned"]);
  });

  it("an awaiting packet that expired unfunded reveals the secret but has no shares", async () => {
    const p = await newOwnedPacket(h);
    h.db.prepare("UPDATE packets SET status = 'expired' WHERE id = ?").run(p.id);
    expect(packetView(h, getPacketRow(h.db, p.id)!, {}).fair).toMatchObject({ revealed: true, shares: null });
  });
});

describe("verify math", () => {
  it("recomputes the stored shares from the public view, anchored and not", async () => {
    for (const chain of [okChain, downChain]) {
      const { id } = await fundWith(chain, { totalShannons: 21n * CKB + 40_000_000n, count: 5 });
      for (let i = 0; i < 5; i++) await claimPacket(h, id, randomToken(), `P${i}`);
      const result = verifyFromView(packetView(h, getPacketRow(h.db, id)!, {}));
      expect(result.lines.map((l) => [l.id, l.ok])).toEqual([
        ["commit", true],
        ["anchor", true],
        ["split", true],
        ["sum", true],
      ]);
      expect(result.expected).toEqual(storedShares(id));
    }
  });

  it("catches a wrong secret, a wrong block, a swapped order and a changed amount", async () => {
    const { id } = await fundWith(okChain);
    for (let i = 0; i < 8; i++) await claimPacket(h, id, randomToken(), `P${i}`);
    const row = getPacketRow(h.db, id)!;
    const good: VerifyInput = {
      seedCommit: row.seed_commit,
      seedSecret: row.seed_secret,
      version: 1,
      blockHash: BLOCK.hash,
      totalShannons: 88n * CKB,
      count: 8,
      mode: "lucky",
      shares: storedShares(id),
    };
    expect(verifySplit(good).ok).toBe(true);

    const failing = (input: VerifyInput) => verifySplit(input).lines.filter((l) => !l.ok).map((l) => l.id);
    const otherSecret = "ab".repeat(32);
    expect(failing({ ...good, seedSecret: otherSecret })).toEqual(["commit", "split"]);
    expect(failing({ ...good, blockHash: `0x${"cd".repeat(32)}` })).toEqual(["split"]);
    expect(failing({ ...good, blockHash: "0x1234" })).toEqual(["anchor", "split"]);
    expect(failing({ ...good, version: 0 })).toEqual(["split"]);
    const swapped = [...good.shares];
    [swapped[0], swapped[1]] = [swapped[1]!, swapped[0]!];
    if (swapped[0] !== swapped[1]) expect(failing({ ...good, shares: swapped })).toEqual(["split"]);
    const changed = [...good.shares];
    changed[0]! += 1_000_000n;
    changed[1]! -= 1_000_000n;
    expect(failing({ ...good, shares: changed })).toEqual(["split"]);
    expect(failing({ ...good, shares: good.shares.slice(1) })).toEqual(["split", "sum"]);
    expect(failing({ ...good, seedSecret: "not hex" })).toEqual(["commit", "split"]);
  });

  it("commitOf and fairSeed agree with node:crypto", () => {
    const secret = "11".repeat(32);
    expect(commitOf(secret)).toBe(createHash("sha256").update(Buffer.from(secret, "hex")).digest("hex"));
    expect(Buffer.from(fairSeed(secret, 0, null)).toString("hex")).toBe(secret);
    expect(() => fairSeed(secret, 1, null)).toThrow();
  });
});

describe("CKB RPC client", () => {
  let server: Server | null = null;
  afterEach(async () => {
    vi.useRealTimers();
    await new Promise((r) => (server ? server.close(r) : r(null)));
    server = null;
  });

  async function serve(reply: (body: any) => { status?: number; json?: unknown; hang?: boolean }) {
    vi.useRealTimers();
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const r = reply(JSON.parse(body));
        if (r.hang) return;
        res.statusCode = r.status ?? 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify(r.json));
      });
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    return `http://127.0.0.1:${(server!.address() as AddressInfo).port}`;
  }

  it("reads get_tip_header", async () => {
    let seen: any;
    const url = await serve((body) => {
      seen = body;
      return { json: { jsonrpc: "2.0", id: 1, result: { number: "0x165781e", hash: BLOCK.hash.toUpperCase().replace("0X", "0x") } } };
    });
    expect(await ckbRpcChain(url).tipHeader()).toEqual({ number: 0x165781en, hash: BLOCK.hash });
    expect(seen).toMatchObject({ method: "get_tip_header", params: [] });
  });

  it("rejects errors and odd results, and gives up after the timeout", async () => {
    let mode = "error";
    const url = await serve(() =>
      mode === "error"
        ? { json: { jsonrpc: "2.0", id: 1, error: { code: -1, message: "x" } } }
        : mode === "http"
          ? { status: 502, json: {} }
          : mode === "short"
            ? { json: { jsonrpc: "2.0", id: 1, result: { number: "0x1", hash: "0x12" } } }
            : { hang: true },
    );
    for (mode of ["error", "http", "short"]) await expect(ckbRpcChain(url).tipHeader()).rejects.toThrow();
    mode = "hang";
    const started = Date.now();
    expect(await fetchAnchor(ckbRpcChain(url, 200), 5000)).toBeNull();
    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe("migration 004", () => {
  it("gives existing packets fair_version 0 and no block", async () => {
    const p = await newOwnedPacket(h);
    expect(getPacketRow(h.db, p.id)).toMatchObject({ fair_version: 0, fair_block_number: null, fair_block_hash: null });
    expect(() => h.db.prepare("UPDATE packets SET fair_version = 2 WHERE id = ?").run(p.id)).toThrow(/CHECK/);
  });
});

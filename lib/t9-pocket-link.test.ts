import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeHarness, newPacket, randomToken, type Harness } from "@/test/harness";
import { claimPacket, markFunded } from "./packets";
import { pocketView } from "./pocket";
import { POCKET_RESTORE_PATH, pocketLinkFor, pocketLinkPath, restorePocket } from "./pocket-link";
import { RESTORE_LIMIT, hit } from "./rate-limit";

/** A funded packet with one share opened into a new pocket; returns that pocket's token and amount. */
async function pocketWithMoney(h: Harness, name: string): Promise<{ token: string; amountCkb: string }> {
  const { id } = await newPacket(h, { count: 2 });
  expect(markFunded(h, id)).toBe(true);
  const token = randomToken();
  const res = await claimPacket(h, id, token, name);
  if (!res.ok) throw new Error(`claim failed: ${res.code}`);
  return { token, amountCkb: pocketView(h, token).balanceCkb };
}

describe("private pocket link", () => {
  let h: Harness;
  beforeEach(() => {
    h = makeHarness();
  });
  afterEach(() => h.close());

  it("is /pocket/restore#<token>: the token only in the fragment, never in a query string", async () => {
    const { token } = await pocketWithMoney(h, "Ana");
    const path = pocketLinkFor(h, token)!;
    expect(path).toBe(`${POCKET_RESTORE_PATH}#${token}`);
    expect(path).toBe(pocketLinkPath(token));
    expect(path).not.toContain("?");
    const url = new URL(path, "https://packet.test");
    expect(url.search).toBe("");
    expect(url.pathname).toBe("/pocket/restore");
    expect(url.hash).toBe(`#${token}`);
    // what a browser would send for this link: the fragment is dropped
    expect(`${url.origin}${url.pathname}${url.search}`).not.toContain(token);
  });

  it("is only offered for a pocket that exists", () => {
    expect(pocketLinkFor(h, undefined)).toBeNull();
    expect(pocketLinkFor(h, "not-a-token")).toBeNull();
    expect(pocketLinkFor(h, randomToken())).toBeNull();
  });

  it("restores the pocket in a fresh browser", async () => {
    const { token, amountCkb } = await pocketWithMoney(h, "Ana");
    expect(restorePocket(h, undefined, { token })).toEqual({ ok: true, outcome: "restored", setToken: token });
    // a cookie jar holding a malformed or unknown token has no pocket to lose: also a plain restore
    expect(restorePocket(h, "garbage", { token })).toEqual({ ok: true, outcome: "restored", setToken: token });
    expect(restorePocket(h, randomToken(), { token })).toEqual({ ok: true, outcome: "restored", setToken: token });
    // the browser that already holds it: nothing to set
    expect(restorePocket(h, token, { token })).toEqual({ ok: true, outcome: "same", setToken: null });
    // the restored cookie sees the same pocket
    const view = pocketView(h, token);
    expect(view.exists).toBe(true);
    expect(view.balanceCkb).toBe(amountCkb);
    expect(view.name).toBe("Ana");
  });

  it("fails a bad token the same way every time and reveals nothing", async () => {
    const mine = await pocketWithMoney(h, "Ana");
    const bad: unknown[] = [undefined, null, 42, "", "short", `${randomToken()}x`, randomToken(), "A".repeat(43).replace(/A$/, "!")];
    for (const token of bad) {
      for (const current of [undefined, mine.token]) {
        const res = restorePocket(h, current, token === undefined ? {} : { token });
        expect(res).toEqual({ ok: false, code: "invalid_link" });
        expect(Object.keys(res).sort()).toEqual(["code", "ok"]);
      }
    }
    expect(pocketView(h, mine.token).balanceCkb).toBe(mine.amountCkb);
  });

  it("asks when the browser already has a different pocket, and never merges", async () => {
    const a = await pocketWithMoney(h, "Ana");
    const b = await pocketWithMoney(h, "Bo");
    const res = restorePocket(h, a.token, { token: b.token });
    expect(res).toEqual({
      ok: false,
      code: "pocket_conflict",
      current: { name: "Ana", balanceCkb: a.amountCkb },
      incoming: { name: "Bo", balanceCkb: b.amountCkb },
    });
    // anything but an explicit keep: "link" leaves the choice open
    expect(restorePocket(h, a.token, { token: b.token, keep: "current" })).toMatchObject({ code: "pocket_conflict" });
    expect(restorePocket(h, a.token, { token: b.token, keep: true })).toMatchObject({ code: "pocket_conflict" });

    expect(restorePocket(h, a.token, { token: b.token, keep: "link" })).toEqual({ ok: true, outcome: "replaced", setToken: b.token });
    // both pockets are exactly as they were: switching moves no money
    expect(pocketView(h, a.token).balanceCkb).toBe(a.amountCkb);
    expect(pocketView(h, b.token).balanceCkb).toBe(b.amountCkb);
    expect(pocketView(h, a.token).history).toHaveLength(1);
    expect(pocketView(h, b.token).history).toHaveLength(1);
  });

  it("never writes the token to the server log", async () => {
    const lines: string[] = [];
    const capture = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
    };
    const spies = [
      vi.spyOn(console, "log").mockImplementation(capture),
      vi.spyOn(console, "info").mockImplementation(capture),
      vi.spyOn(console, "warn").mockImplementation(capture),
      vi.spyOn(console, "error").mockImplementation(capture),
      vi.spyOn(console, "debug").mockImplementation(capture),
      vi.spyOn(process.stdout, "write").mockImplementation((chunk: unknown) => (capture(chunk), true)),
      vi.spyOn(process.stderr, "write").mockImplementation((chunk: unknown) => (capture(chunk), true)),
    ];
    try {
      const a = await pocketWithMoney(h, "Ana");
      const b = await pocketWithMoney(h, "Bo");
      const unknown = randomToken();
      pocketLinkFor(h, a.token);
      restorePocket(h, undefined, { token: a.token });
      restorePocket(h, a.token, { token: b.token });
      restorePocket(h, a.token, { token: b.token, keep: "link" });
      restorePocket(h, a.token, { token: unknown });
      const all = lines.join("\n");
      for (const t of [a.token, b.token, unknown]) expect(all).not.toContain(t);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  it("server code for the link never logs and never reads the token from a URL", () => {
    for (const file of ["lib/pocket-link.ts", "app/api/pocket/restore/route.ts", "app/api/pocket/link/route.ts"]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).not.toMatch(/console\./);
      expect(src, file).not.toMatch(/searchParams|nextUrl|\?token=/);
    }
    // the restore page reads the fragment and sends it in a JSON body to a URL with no query string
    const page = readFileSync("app/pocket/restore/_Restore.tsx", "utf8");
    expect(page).toContain("window.location.hash");
    expect(page).toContain('"/api/pocket/restore",');
    expect(page).not.toMatch(/searchParams|\?token=|api\/pocket\/restore\?/);
  });

  it("restores are limited to 10 per 10 minutes per IP", () => {
    expect(RESTORE_LIMIT).toEqual({ name: "pocket-restore", max: 10, windowMs: 600_000 });
    const store = new Map<string, number[]>();
    const t0 = 5_000_000;
    for (let i = 0; i < 10; i++) expect(hit(RESTORE_LIMIT, "1.2.3.4", t0 + i, store)).toBe(0);
    expect(hit(RESTORE_LIMIT, "1.2.3.4", t0 + 20, store)).toBeGreaterThan(0);
    expect(hit(RESTORE_LIMIT, "9.9.9.9", t0 + 20, store)).toBe(0);
    expect(hit(RESTORE_LIMIT, "1.2.3.4", t0 + 600_000, store)).toBe(0);
  });
});

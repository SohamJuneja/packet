import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CKB, makeHarness, packetInput, randomToken, type Harness } from "@/test/harness";
import { TOKEN_RE, sha256Hex } from "./ids";
import { migrate, schemaVersion } from "./db";
import { claimPacket, createPacket, getPacketRow, markFunded, packetView } from "./packets";
import { pocketView } from "./pocket";
import {
  INIT_DATA_MAX_AGE_SECONDS,
  miniAppLink,
  packetIdFromStartParam,
  telegramConfig,
  telegramPocketToken,
  telegramSession,
  validateInitData,
  type TelegramConfig,
} from "./telegram";
import { TELEGRAM_HOW_LINE } from "./telegram-copy";

const BOT_TOKEN = "123456789:AAtest-bot-token-for-unit-tests-only";
const CFG: TelegramConfig = { botToken: BOT_TOKEN, botUsername: "packet_test_bot", appShortName: "open" };
const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

/**
 * An independent signer written straight from Telegram's documentation, so the validator is checked against
 * the spec and not against itself: data_check_string = sorted "key=value" lines without `hash`, secret_key =
 * HMAC_SHA256(key "WebAppData", msg bot_token), hash = hex HMAC_SHA256(key secret_key, msg data_check_string).
 */
function signInitData(fields: Record<string, string>, botToken = BOT_TOKEN): string {
  const dcs = Object.keys(fields)
    .sort()
    .map((k) => `${k}=${fields[k]}`)
    .join("\n");
  const secret = createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = createHmac("sha256", secret).update(dcs).digest("hex");
  const qs = new URLSearchParams(fields);
  qs.set("hash", hash);
  return qs.toString();
}

function initDataFor(
  user: { id: number; first_name: string },
  opts: { authDate?: number; startParam?: string; botToken?: string } = {},
): string {
  const fields: Record<string, string> = {
    auth_date: String(opts.authDate ?? Math.floor(Date.now() / 1000)),
    query_id: "AAHdF6IQAAAAAN0XohDhrOrc",
    user: JSON.stringify({ id: user.id, first_name: user.first_name, last_name: "", username: "u", language_code: "en" }),
    // Newer clients also send `signature` (for third-party validation); it stays in the data-check-string.
    signature: "c2lnbmF0dXJlLWZvci10ZXN0cw",
  };
  if (opts.startParam) fields.start_param = opts.startParam;
  return signInitData(fields, opts.botToken);
}

let h: Harness;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-18T18:30:00Z"));
  h = makeHarness();
});
afterEach(() => {
  h.close();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

async function livePacket(count = 3): Promise<string> {
  const { id } = await createPacket(h, packetInput({ totalShannons: 9n * CKB, count, splitMode: "equal" }));
  expect(markFunded(h, id)).toBe(true);
  return id;
}

describe("initData validation (Telegram's spec)", () => {
  it("accepts valid initData and returns the user and start_param", () => {
    const data = initDataFor({ id: 4242, first_name: "Mei" }, { startParam: "AbCdEf123456" });
    const v = validateInitData(data, BOT_TOKEN, Date.now());
    expect(v).toEqual({
      ok: true,
      user: { id: 4242, firstName: "Mei" },
      startParam: "AbCdEf123456",
      authDate: Math.floor(Date.now() / 1000),
    });
  });

  it("rejects a tampered hash", () => {
    const data = initDataFor({ id: 4242, first_name: "Mei" });
    const qs = new URLSearchParams(data);
    const hash = qs.get("hash")!;
    qs.set("hash", (hash[0] === "0" ? "1" : "0") + hash.slice(1));
    expect(validateInitData(qs.toString(), BOT_TOKEN, Date.now())).toEqual({ ok: false, code: "bad_hash" });
    qs.delete("hash");
    expect(validateInitData(qs.toString(), BOT_TOKEN, Date.now())).toEqual({ ok: false, code: "bad_hash" });
  });

  it("rejects a tampered field (another user id under the original hash)", () => {
    const data = initDataFor({ id: 4242, first_name: "Mei" });
    const forged = data.replace(encodeURIComponent('"id":4242'), encodeURIComponent('"id":4243'));
    expect(forged).not.toBe(data);
    expect(validateInitData(forged, BOT_TOKEN, Date.now())).toEqual({ ok: false, code: "bad_hash" });
  });

  it("rejects initData signed with a different bot token", () => {
    const data = initDataFor({ id: 4242, first_name: "Mei" }, { botToken: "999:other-bot" });
    expect(validateInitData(data, BOT_TOKEN, Date.now())).toEqual({ ok: false, code: "bad_hash" });
  });

  it("rejects a stale auth_date (older than 24 hours), accepts one just inside", () => {
    const nowSec = Math.floor(Date.now() / 1000);
    const stale = initDataFor({ id: 1, first_name: "A" }, { authDate: nowSec - INIT_DATA_MAX_AGE_SECONDS - 1 });
    expect(validateInitData(stale, BOT_TOKEN, Date.now())).toEqual({ ok: false, code: "stale" });
    const edge = initDataFor({ id: 1, first_name: "A" }, { authDate: nowSec - INIT_DATA_MAX_AGE_SECONDS });
    expect(validateInitData(edge, BOT_TOKEN, Date.now()).ok).toBe(true);
    expect(INIT_DATA_MAX_AGE_SECONDS).toBe(86_400);
  });

  it("rejects missing or junk input and a far-future auth_date", () => {
    for (const bad of [undefined, null, 42, "", "hash=abc", "x".repeat(9000)]) {
      expect(validateInitData(bad, BOT_TOKEN, Date.now()).ok).toBe(false);
    }
    const future = initDataFor({ id: 1, first_name: "A" }, { authDate: Math.floor(Date.now() / 1000) + 3600 });
    expect(validateInitData(future, BOT_TOKEN, Date.now())).toEqual({ ok: false, code: "bad_auth_date" });
  });

  it("compares the hash in constant time (timingSafeEqual), never with ===", () => {
    const code = src("lib/telegram.ts");
    expect(code).toContain("timingSafeEqual(given, expected)");
    expect(code).toMatch(/createHmac\("sha256", "WebAppData"\)\.update\(botToken\)/);
    expect(code).not.toMatch(/hash\s*===|===\s*hash|computed\s*===/);
  });

  it("start_param must look like a packet id to be routed to", () => {
    expect(packetIdFromStartParam("AbCdEf123456")).toBe("AbCdEf123456");
    expect(packetIdFromStartParam("../pocket")).toBeNull();
    expect(packetIdFromStartParam(null)).toBeNull();
  });
});

describe("Telegram sessions and pockets", () => {
  it("creates a pocket linked to the Telegram user, and reuses it across sessions", () => {
    const first = telegramSession(h, CFG, initDataFor({ id: 777, first_name: "Ravi" }));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.firstName).toBe("Ravi");
    expect(TOKEN_RE.test(first.token)).toBe(true);
    expect(first.pocketId).toBe(sha256Hex(first.token));
    const row = h.db.prepare("SELECT telegram_user_id, name FROM pockets WHERE id = ?").get(first.pocketId);
    expect(row).toEqual({ telegram_user_id: 777, name: "Ravi" });

    // A day later, on another device: new initData, same pocket.
    vi.advanceTimersByTime(20 * 60 * 60 * 1000);
    const again = telegramSession(h, CFG, initDataFor({ id: 777, first_name: "Ravi" }));
    expect(again.ok && again.token).toBe(first.token);
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM pockets WHERE telegram_user_id = 777").get()).toEqual({ n: 1 });

    // Another Telegram user gets a different pocket.
    const other = telegramSession(h, CFG, initDataFor({ id: 778, first_name: "Sita" }));
    expect(other.ok && other.token).not.toBe(first.token);
  });

  it("the pocket keeps its balance across sessions", async () => {
    const id = await livePacket(3);
    const s1 = telegramSession(h, CFG, initDataFor({ id: 900, first_name: "Lan" }));
    if (!s1.ok) throw new Error("session");
    const res = await claimPacket(h, id, s1.token, s1.firstName, { telegramUserId: s1.telegramUserId });
    expect(res.ok).toBe(true);

    vi.advanceTimersByTime(60 * 60 * 1000);
    const s2 = telegramSession(h, CFG, initDataFor({ id: 900, first_name: "Lan" }));
    if (!s2.ok) throw new Error("session");
    expect(pocketView(h, s2.token).balanceShannons).toBe((3n * CKB).toString());
  });

  it("refuses stale or forged initData without creating a pocket", () => {
    const before = h.db.prepare("SELECT COUNT(*) AS n FROM pockets").get();
    const stale = initDataFor({ id: 5, first_name: "Old" }, { authDate: Math.floor(Date.now() / 1000) - 2 * 86_400 });
    expect(telegramSession(h, CFG, stale)).toEqual({ ok: false, code: "stale_telegram" });
    expect(telegramSession(h, CFG, stale.replace(/hash=[0-9a-f]{4}/, "hash=ffff"))).toEqual({ ok: false, code: "invalid_telegram" });
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM pockets").get()).toEqual(before);
  });

  it("uses the Telegram first name, cleaned and cut to the name limit", () => {
    const s = telegramSession(h, CFG, initDataFor({ id: 6, first_name: `  Ana\u0007 ${"x".repeat(60)}` }));
    expect(s.ok && Array.from(s.firstName).length).toBe(40);
    expect(s.ok && s.firstName.startsWith("Ana x")).toBe(true);
  });

  it("the derived pocket token depends on the bot token and the user id", () => {
    expect(telegramPocketToken(BOT_TOKEN, 1)).toBe(telegramPocketToken(BOT_TOKEN, 1));
    expect(telegramPocketToken(BOT_TOKEN, 1)).not.toBe(telegramPocketToken(BOT_TOKEN, 2));
    expect(telegramPocketToken(BOT_TOKEN, 1)).not.toBe(telegramPocketToken("other:token", 1));
  });

  it("never logs initData or the bot token", () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {}));
    const good = initDataFor({ id: 31, first_name: "Q" });
    telegramSession(h, CFG, good);
    telegramSession(h, CFG, good.replace("hash=", "hash=0"));
    telegramSession(h, CFG, "garbage");
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    spies.forEach((s) => s.mockRestore());
    for (const file of ["lib/telegram.ts", "app/api/tg/session/route.ts", "app/api/packets/[id]/claim/route.ts", "app/tg/_TelegramEntry.tsx"]) {
      expect(src(file)).not.toMatch(/console\./);
    }
  });
});

describe("one claim per Telegram user per packet", () => {
  it("refuses a second claim by the same Telegram user even from a different pocket", async () => {
    const id = await livePacket(3);
    const s = telegramSession(h, CFG, initDataFor({ id: 1234, first_name: "Kim" }));
    if (!s.ok) throw new Error("session");
    const first = await claimPacket(h, id, s.token, "Kim", { telegramUserId: 1234 });
    expect(first.ok).toBe(true);

    // Same Telegram account, some other pocket token (for example a pocket from before a bot token change).
    const second = await claimPacket(h, id, randomToken(), "Kim", { telegramUserId: 1234 });
    expect(second).toEqual({ ok: false, code: "already_claimed", amountShannons: 3n * CKB });

    // Same pocket again: the per-pocket rule still applies.
    expect(await claimPacket(h, id, s.token, "Kim", { telegramUserId: 1234 })).toMatchObject({ code: "already_claimed" });

    // A different Telegram user can still open one.
    const other = telegramSession(h, CFG, initDataFor({ id: 5678, first_name: "Lee" }));
    if (!other.ok) throw new Error("session");
    expect((await claimPacket(h, id, other.token, "Lee", { telegramUserId: 5678 })).ok).toBe(true);
    expect(h.db.prepare("SELECT COUNT(*) AS n FROM claims WHERE packet_id = ?").get(id)).toEqual({ n: 2 });
  });

  it("the database itself refuses a duplicate (packet, telegram_user_id)", async () => {
    const id = await livePacket(3);
    expect((await claimPacket(h, id, randomToken(), "A", { telegramUserId: 99 })).ok).toBe(true);
    expect(() =>
      h.db
        .prepare(
          "INSERT INTO claims (packet_id, share_idx, pocket_id, name, amount_shannons, created_at, telegram_user_id) VALUES (?, 1, ?, 'B', '1', 0, 99)",
        )
        .run(id, sha256Hex(randomToken())),
    ).toThrow(/UNIQUE/);
    // Web claims carry no Telegram id and are not affected by the index.
    expect((await claimPacket(h, id, randomToken(), "Web 1")).ok).toBe(true);
    expect((await claimPacket(h, id, randomToken(), "Web 2")).ok).toBe(true);
  });

  it("one pocket per Telegram user id in the database", () => {
    h.db.prepare("INSERT INTO pockets (id, name, balance_shannons, created_at, telegram_user_id) VALUES ('a', 'x', '0', 0, 7)").run();
    expect(() =>
      h.db.prepare("INSERT INTO pockets (id, name, balance_shannons, created_at, telegram_user_id) VALUES ('b', 'y', '0', 0, 7)").run(),
    ).toThrow(/UNIQUE/);
    h.db.prepare("INSERT INTO pockets (id, name, balance_shannons, created_at) VALUES ('c', 'z', '0', 0)").run();
    h.db.prepare("INSERT INTO pockets (id, name, balance_shannons, created_at) VALUES ('d', 'z', '0', 0)").run();
  });

  it("web claims are unchanged: no Telegram id stored", async () => {
    const id = await livePacket(2);
    const token = randomToken();
    expect((await claimPacket(h, id, token, "Web")).ok).toBe(true);
    expect(h.db.prepare("SELECT telegram_user_id FROM claims WHERE pocket_id = ?").get(sha256Hex(token))).toEqual({ telegram_user_id: null });
  });
});

describe("feature switch", () => {
  it("is off unless all three env vars are set", () => {
    expect(telegramConfig({})).toBeNull();
    expect(telegramConfig({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_BOT_USERNAME: "b" })).toBeNull();
    expect(telegramConfig({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_APP_SHORT_NAME: "a" })).toBeNull();
    expect(telegramConfig({ TELEGRAM_BOT_USERNAME: "b", TELEGRAM_APP_SHORT_NAME: "a" })).toBeNull();
    expect(telegramConfig({ TELEGRAM_BOT_TOKEN: " ", TELEGRAM_BOT_USERNAME: "b", TELEGRAM_APP_SHORT_NAME: "a" })).toBeNull();
    expect(telegramConfig({ TELEGRAM_BOT_TOKEN: BOT_TOKEN, TELEGRAM_BOT_USERNAME: "@b", TELEGRAM_APP_SHORT_NAME: "a" })).toEqual({
      botToken: BOT_TOKEN,
      botUsername: "b",
      appShortName: "a",
    });
  });

  it("with the env unset the packet view has no Mini App link; with it set, the link is t.me/<bot>/<app>?startapp=<id>", async () => {
    const id = await livePacket(1);
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "");
    vi.stubEnv("TELEGRAM_APP_SHORT_NAME", "");
    const off = packetView(h, getPacketRow(h.db, id)!, {});
    expect("telegramAppUrl" in off).toBe(false);

    vi.stubEnv("TELEGRAM_BOT_TOKEN", BOT_TOKEN);
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "packet_test_bot");
    vi.stubEnv("TELEGRAM_APP_SHORT_NAME", "open");
    const on = packetView(h, getPacketRow(h.db, id)!, {});
    expect(on.telegramAppUrl).toBe(`https://t.me/packet_test_bot/open?startapp=${id}`);
    expect(miniAppLink(CFG, id)).toBe(on.telegramAppUrl);
  });

  it("with the env unset, /api/tg/session is a 404 and the routes and pages gate on telegramConfig()", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
    vi.stubEnv("TELEGRAM_BOT_USERNAME", "");
    vi.stubEnv("TELEGRAM_APP_SHORT_NAME", "");
    const { POST } = await import("@/app/api/tg/session/route");
    const res = await POST(
      new Request("http://localhost/api/tg/session", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ initData: initDataFor({ id: 1, first_name: "A" }) }),
      }),
    );
    expect(res.status).toBe(404);

    expect(src("app/tg/page.tsx")).toContain("if (!telegramConfig()) notFound();");
    const claim = src("app/api/packets/[id]/claim/route.ts");
    expect(claim).toContain("const tg = telegramConfig();");
    expect(claim).toContain("if (tg && body.initData !== undefined) {");
    expect(src("app/how/page.tsx")).toContain("{telegram && (");
    expect(src("app/p/[id]/fund/page.tsx")).toContain("{packet.telegramAppUrl && (");
    // The Telegram script is loaded only by the Mini App entry, never on the regular pages.
    expect(src("app/tg/_TelegramEntry.tsx")).toContain('src="https://telegram.org/js/telegram-web-app.js"');
    for (const file of ["app/layout.tsx", "app/p/[id]/_OpenPacket.tsx", "app/p/[id]/fund/page.tsx"]) {
      expect(src(file)).not.toContain("telegram-web-app.js");
    }
  });

  it("the Mini App uses ready, expand, theme colours and haptics, and skips the name prompt", () => {
    const entry = src("app/tg/_TelegramEntry.tsx");
    expect(entry).toContain("app.ready();");
    expect(entry).toContain("app.expand();");
    expect(entry).toContain("setHeaderColor");
    expect(entry).toContain('"/api/tg/session"');
    const open = src("app/p/[id]/_OpenPacket.tsx");
    expect(open).toContain("tgInit ? { initData: tgInit } : { name: who }");
    expect(open).toContain('telegramHaptic(res.status === 200 ? "success" : "warning")');
    expect(src("app/p/[id]/fund/page.tsx")).toContain("Share as Telegram Mini App");
  });

  it("/how and the README carry the one line about Telegram accounts", () => {
    expect(TELEGRAM_HOW_LINE).toBe("Inside Telegram, each Telegram account can open a packet once, and the pocket follows the account.");
    expect(src("app/how/page.tsx")).toContain("{TELEGRAM_HOW_LINE}");
    expect(src("README.md")).toContain(TELEGRAM_HOW_LINE);
  });
});

describe("migration 007", () => {
  it("adds the Telegram columns and partial unique indexes", () => {
    expect(schemaVersion(h.db)).toBe(7);
    expect(migrate(h.db)).toEqual([]);
    const idx = h.db
      .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'index' AND name IN ('pockets_one_per_telegram_user', 'claims_one_per_telegram_user') ORDER BY name")
      .all() as { name: string; sql: string }[];
    expect(idx.map((i) => i.name)).toEqual(["claims_one_per_telegram_user", "pockets_one_per_telegram_user"]);
    for (const i of idx) expect(i.sql).toMatch(/UNIQUE INDEX .* WHERE telegram_user_id IS NOT NULL/);
  });
});

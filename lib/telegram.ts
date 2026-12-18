import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { immediate, type Deps } from "./deps";
import { PACKET_ID_RE, sha256Hex } from "./ids";
import { NAME_MAX, cleanText } from "./validate";

/**
 * T11: Packets as a Telegram Mini App.
 *
 * The feature exists only when TELEGRAM_BOT_TOKEN, TELEGRAM_BOT_USERNAME and TELEGRAM_APP_SHORT_NAME are all
 * set. With any of them unset, telegramConfig() returns null and every caller behaves exactly as before.
 *
 * Nothing in this module logs. initData and the bot token are secrets and must never reach a log line.
 */

export interface TelegramConfig {
  botToken: string;
  botUsername: string;
  appShortName: string;
}

export function telegramConfig(env: Record<string, string | undefined> = process.env): TelegramConfig | null {
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  const botUsername = env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, "");
  const appShortName = env.TELEGRAM_APP_SHORT_NAME?.trim();
  if (!botToken || !botUsername || !appShortName) return null;
  return { botToken, botUsername, appShortName };
}

/** The direct Mini App link that opens this packet inside Telegram: https://t.me/<bot>/<app>?startapp=<id>. */
export function miniAppLink(cfg: TelegramConfig, packetId: string): string {
  return `https://t.me/${encodeURIComponent(cfg.botUsername)}/${encodeURIComponent(cfg.appShortName)}?startapp=${encodeURIComponent(packetId)}`;
}

/** initData older than this is refused (the task's rule; Telegram's spec leaves the window to the app). */
export const INIT_DATA_MAX_AGE_SECONDS = 24 * 60 * 60;
/** How far auth_date may be in the future (clock skew between Telegram and this server). */
export const INIT_DATA_FUTURE_SKEW_SECONDS = 5 * 60;
/** initData is a short query string; anything far larger is not from Telegram. */
const INIT_DATA_MAX_LENGTH = 8 * 1024;

export interface TelegramUser {
  id: number;
  firstName: string;
}

export type InitDataResult =
  | { ok: true; user: TelegramUser; startParam: string | null; authDate: number }
  | { ok: false; code: "missing" | "bad_hash" | "stale" | "bad_auth_date" | "bad_user" };

/**
 * Validates Telegram.WebApp.initData exactly as Telegram documents it for bot-token validation:
 *   data_check_string = every received field except `hash`, sorted by key, as `key=value`, joined by "\n"
 *   secret_key        = HMAC_SHA256(key = "WebAppData", message = bot_token)
 *   valid             = hex(HMAC_SHA256(key = secret_key, message = data_check_string)) == hash
 * The hash comparison is constant time. auth_date must be an integer no older than maxAgeSeconds.
 */
export function validateInitData(
  initData: unknown,
  botToken: string,
  nowMs: number,
  maxAgeSeconds = INIT_DATA_MAX_AGE_SECONDS,
): InitDataResult {
  if (typeof initData !== "string" || initData.length === 0 || initData.length > INIT_DATA_MAX_LENGTH) {
    return { ok: false, code: "missing" };
  }
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-f]{64}$/i.test(hash)) return { ok: false, code: "bad_hash" };

  const pairs: string[] = [];
  const seen = new Set<string>();
  for (const [key, value] of params) {
    if (key === "hash") continue;
    if (seen.has(key)) return { ok: false, code: "bad_hash" }; // a repeated key is not something Telegram sends
    seen.add(key);
    pairs.push(`${key}=${value}`);
  }
  pairs.sort((a, b) => {
    const ka = a.slice(0, a.indexOf("="));
    const kb = b.slice(0, b.indexOf("="));
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
  const dataCheckString = pairs.join("\n");

  const secretKey = createHmac("sha256", "WebAppData").update(botToken).digest();
  const expected = createHmac("sha256", secretKey).update(dataCheckString).digest();
  const given = Buffer.from(hash.toLowerCase(), "hex");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, code: "bad_hash" };

  const authDateRaw = params.get("auth_date") ?? "";
  if (!/^\d{1,12}$/.test(authDateRaw)) return { ok: false, code: "bad_auth_date" };
  const authDate = Number(authDateRaw);
  const nowSec = Math.floor(nowMs / 1000);
  if (nowSec - authDate > maxAgeSeconds) return { ok: false, code: "stale" };
  if (authDate - nowSec > INIT_DATA_FUTURE_SKEW_SECONDS) return { ok: false, code: "bad_auth_date" };

  let user: TelegramUser;
  try {
    const raw = JSON.parse(params.get("user") ?? "") as { id?: unknown; first_name?: unknown };
    if (typeof raw.id !== "number" || !Number.isSafeInteger(raw.id) || raw.id <= 0) return { ok: false, code: "bad_user" };
    user = { id: raw.id, firstName: typeof raw.first_name === "string" ? raw.first_name : "" };
  } catch {
    return { ok: false, code: "bad_user" };
  }

  const startParam = params.get("start_param");
  return { ok: true, user, startParam: startParam && startParam.length > 0 ? startParam : null, authDate };
}

/** The packet id carried in start_param, or null when it is not a packet id. */
export function packetIdFromStartParam(startParam: string | null): string | null {
  return startParam && PACKET_ID_RE.test(startParam) ? startParam : null;
}

/** The Telegram first name as a Packet display name: cleaned like any name, cut to NAME_MAX code points. */
export function telegramDisplayName(firstName: string): string {
  const cleaned = cleanText(firstName);
  if (!cleaned) return "Telegram friend";
  return Array.from(cleaned).slice(0, NAME_MAX).join("");
}

/**
 * The pocket token for a Telegram user. It is derived, not stored: base64url(HMAC_SHA256(k, "tg-pocket:" + id))
 * with k = HMAC_SHA256("PacketTelegramPocket", bot_token). 32 bytes give the same 43-character shape as a
 * random cookie token, so the rest of the app treats it like any other pocket token, and the database keeps
 * only its sha256 as before. The same Telegram account always gets the same pocket, on any device.
 */
export function telegramPocketToken(botToken: string, telegramUserId: number): string {
  const key = createHmac("sha256", "PacketTelegramPocket").update(botToken).digest();
  return createHmac("sha256", key).update(`tg-pocket:${telegramUserId}`).digest("base64url");
}

/**
 * Finds or creates the pocket linked to this Telegram user id. The pocket id is sha256(token); the row also
 * records telegram_user_id (UNIQUE). If another pocket holds this Telegram id (only possible after the bot
 * token changed, which changes the derived token), the link moves to the new pocket.
 */
export function ensureTelegramPocket(db: DatabaseSync, token: string, telegramUserId: number, name: string, at: number): string {
  const pocketId = sha256Hex(token);
  immediate(db, () => {
    db.prepare("UPDATE pockets SET telegram_user_id = NULL WHERE telegram_user_id = ? AND id <> ?").run(telegramUserId, pocketId);
    db.prepare(
      `INSERT INTO pockets (id, name, balance_shannons, created_at, telegram_user_id) VALUES (?, ?, '0', ?, ?)
       ON CONFLICT (id) DO UPDATE SET telegram_user_id = excluded.telegram_user_id`,
    ).run(pocketId, name, at, telegramUserId);
  });
  return pocketId;
}

export type TelegramSessionResult =
  | { ok: true; token: string; pocketId: string; telegramUserId: number; firstName: string; packetId: string | null }
  | { ok: false; code: "invalid_telegram" | "stale_telegram" };

/** Validates initData and returns the pocket for that Telegram account (creating it on first use). */
export function telegramSession(deps: Pick<Deps, "db" | "now">, cfg: TelegramConfig, initData: unknown): TelegramSessionResult {
  const v = validateInitData(initData, cfg.botToken, deps.now());
  if (!v.ok) return { ok: false, code: v.code === "stale" ? "stale_telegram" : "invalid_telegram" };
  const firstName = telegramDisplayName(v.user.firstName);
  const token = telegramPocketToken(cfg.botToken, v.user.id);
  const pocketId = ensureTelegramPocket(deps.db, token, v.user.id, firstName, deps.now());
  return { ok: true, token, pocketId, telegramUserId: v.user.id, firstName, packetId: packetIdFromStartParam(v.startParam) };
}

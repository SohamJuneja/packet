import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { ONE_YEAR, cookieOptions, error, json, readJson } from "@/lib/http";
import { POCKET_COOKIE } from "@/lib/pocket";
import { TG_SESSION_LIMIT, rateLimited } from "@/lib/rate-limit";
import { telegramConfig, telegramSession } from "@/lib/telegram";

export const dynamic = "force-dynamic";

/**
 * T11: POST { initData } from the Telegram Mini App. Validates initData per Telegram's spec, finds or creates
 * the pocket for that Telegram account, sets the pocket cookie and returns the first name and the packet id
 * from start_param. 404 when the Telegram env is not set. Never logs initData or the bot token.
 */
export async function POST(req: Request) {
  const cfg = telegramConfig();
  if (!cfg) return error("not_found", 404);
  const limited = rateLimited(req, TG_SESSION_LIMIT);
  if (limited) return limited;
  const body = await readJson(req);
  if (!body) return error("invalid_request", 400, { message: "Send a JSON body." });

  const session = telegramSession(appDeps(), cfg, body.initData);
  if (!session.ok) return error(session.code, 401, { message: "Telegram could not confirm this account. Close and reopen the Mini App." });

  (await cookies()).set(POCKET_COOKIE, session.token, cookieOptions(req, ONE_YEAR));
  return json({ firstName: session.firstName, packetId: session.packetId });
}

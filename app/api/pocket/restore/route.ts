import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { ONE_YEAR, cookieOptions, error, json, readJson } from "@/lib/http";
import { POCKET_COOKIE } from "@/lib/pocket";
import { restorePocket } from "@/lib/pocket-link";
import { RESTORE_LIMIT, rateLimited } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/**
 * Body: {"token": "<from the link's #fragment>", "keep"?: "link"}. The token comes only in this JSON body, never
 * in the URL, and is never logged. A bad token gets 404 invalid_link whether it is malformed or unknown.
 */
export async function POST(req: Request) {
  const limited = rateLimited(req, RESTORE_LIMIT);
  if (limited) return limited;
  const body = await readJson(req);
  if (!body) return error("invalid_request", 400);
  const jar = await cookies();
  const res = restorePocket(appDeps(), jar.get(POCKET_COOKIE)?.value, body);
  if (!res.ok) {
    if (res.code === "pocket_conflict") return error(res.code, 409, { current: res.current, incoming: res.incoming });
    return error(res.code, 404);
  }
  if (res.setToken) jar.set(POCKET_COOKIE, res.setToken, cookieOptions(req, ONE_YEAR));
  return json({ outcome: res.outcome });
}

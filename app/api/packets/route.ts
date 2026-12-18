import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { ONE_YEAR, THIRTY_DAYS, cookieOptions, error, json, readJson } from "@/lib/http";
import { TOKEN_RE, randomToken } from "@/lib/ids";
import { createPacket, ownerCookieName } from "@/lib/packets";
import { POCKET_COOKIE } from "@/lib/pocket";
import { LIMITS, rateLimited } from "@/lib/rate-limit";
import { validateNewPacket } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const limited = rateLimited(req, LIMITS.create);
  if (limited) return limited;
  const body = await readJson(req);
  if (!body) return error("invalid_request", 400, { message: "Send a JSON body." });
  const input = validateNewPacket(body);
  if (!input.ok) return error("invalid_input", 400, { field: input.field, message: input.message });

  // The creator gets a pocket too: unopened shares come back to it when the packet expires.
  const jar = await cookies();
  let pocketToken = jar.get(POCKET_COOKIE)?.value;
  const newPocket = !pocketToken || !TOKEN_RE.test(pocketToken);
  if (newPocket) pocketToken = randomToken();

  let created;
  try {
    created = await createPacket(appDeps(), input.value, pocketToken);
  } catch (err) {
    console.error("[packets] create failed", err);
    return error("node_unavailable", 503, { message: "The Fiber hub could not make an invoice. Try again." });
  }

  if (newPocket) jar.set(POCKET_COOKIE, pocketToken!, cookieOptions(req, ONE_YEAR));
  jar.set(ownerCookieName(created.id), created.ownerToken, cookieOptions(req, THIRTY_DAYS));
  return json({ id: created.id }, 201);
}

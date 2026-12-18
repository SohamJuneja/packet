import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { ONE_YEAR, THIRTY_DAYS, cookieOptions, error, json, readJson } from "@/lib/http";
import { TOKEN_RE, randomToken } from "@/lib/ids";
import { createPacket, fundFromPocket, ownerCookieName, pocketFundPrecheck, type PocketFundCode } from "@/lib/packets";
import { POCKET_COOKIE } from "@/lib/pocket";
import { LIMITS, rateLimited } from "@/lib/rate-limit";
import { validateNewPacket } from "@/lib/validate";

export const dynamic = "force-dynamic";

const POCKET_FUND_STATUS: Record<PocketFundCode, number> = {
  not_found: 404,
  no_pocket: 400,
  not_owner_pocket: 403,
  not_awaiting_funding: 409,
  insufficient_balance: 400,
  cashout_pending: 409,
};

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

  // T10 "Pass it on": fund from this browser's pocket instead of a Fiber invoice. Checked before anything is made.
  const fromPocket = body.fundFrom === "pocket";
  if (fromPocket) {
    if (newPocket) return error("no_pocket", 400);
    const refusal = pocketFundPrecheck(appDeps(), pocketToken, input.value.totalShannons);
    if (refusal) return error(refusal, POCKET_FUND_STATUS[refusal]);
  }

  let created;
  try {
    created = await createPacket(appDeps(), input.value, pocketToken);
  } catch (err) {
    console.error("[packets] create failed", err);
    return error("node_unavailable", 503, { message: "The Fiber hub could not make an invoice. Try again." });
  }

  if (newPocket) jar.set(POCKET_COOKIE, pocketToken!, cookieOptions(req, ONE_YEAR));
  jar.set(ownerCookieName(created.id), created.ownerToken, cookieOptions(req, THIRTY_DAYS));
  if (fromPocket) {
    const funded = await fundFromPocket(appDeps(), created.id, pocketToken);
    // A refusal here (a race since the precheck) leaves an unfunded packet that expires like any other.
    if (!funded.ok) return error(funded.code, POCKET_FUND_STATUS[funded.code], { id: created.id });
    return json({ id: created.id, fundingSource: "pocket" }, 201);
  }
  return json({ id: created.id }, 201);
}

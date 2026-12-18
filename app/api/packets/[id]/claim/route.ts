import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { ONE_YEAR, cookieOptions, error, json, readJson } from "@/lib/http";
import { TOKEN_RE, randomToken } from "@/lib/ids";
import { formatCkb } from "@/lib/money";
import { claimPacket } from "@/lib/packets";
import { POCKET_COOKIE } from "@/lib/pocket";
import { validateName } from "@/lib/validate";
import { LIMITS, rateLimited } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const STATUS = { not_found: 404, not_live: 409, expired: 410, already_claimed: 409, all_opened: 409 } as const;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const limited = rateLimited(req, LIMITS.claim);
  if (limited) return limited;
  const { id } = await params;
  const body = await readJson(req);
  if (!body) return error("invalid_request", 400, { message: "Send a JSON body." });
  const name = validateName(body.name);
  if (!name.ok) return error("invalid_name", 400, { message: name.message });

  const jar = await cookies();
  let token = jar.get(POCKET_COOKIE)?.value;
  if (!token || !TOKEN_RE.test(token)) {
    token = randomToken();
    jar.set(POCKET_COOKIE, token, cookieOptions(req, ONE_YEAR));
  }

  const res = await claimPacket(appDeps(), id, token, name.value);
  if (res.ok) {
    return json({ amountShannons: res.amountShannons.toString(), amountCkb: formatCkb(res.amountShannons), last: res.last });
  }
  if (res.code === "already_claimed") {
    return error(res.code, STATUS[res.code], {
      amountShannons: res.amountShannons.toString(),
      amountCkb: formatCkb(res.amountShannons),
    });
  }
  return error(res.code, STATUS[res.code]);
}

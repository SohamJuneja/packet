import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { error, json, readJson } from "@/lib/http";
import { POCKET_COOKIE } from "@/lib/pocket";
import { THANKS_LIMIT, rateLimited } from "@/lib/rate-limit";
import { sayThanks } from "@/lib/thanks";

export const dynamic = "force-dynamic";

const STATUS = { invalid_thanks: 400, not_claimed: 404, thanks_locked: 409 } as const;

/** Body: {"thanks": "<up to 60 characters>"}. Saves or edits this pocket's note on its claim of the packet. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const limited = rateLimited(req, THANKS_LIMIT);
  if (limited) return limited;
  const { id } = await params;
  const body = await readJson(req);
  if (!body) return error("invalid_request", 400);
  const res = sayThanks(appDeps(), id, (await cookies()).get(POCKET_COOKIE)?.value, body.thanks);
  if (!res.ok) return error(res.code, STATUS[res.code]);
  return json({ thanks: res.thanks, editableUntil: res.editableUntil });
}

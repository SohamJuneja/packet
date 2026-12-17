import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { THIRTY_DAYS, cookieOptions, error, json, readJson } from "@/lib/http";
import { createPacket, ownerCookieName } from "@/lib/packets";
import { validateNewPacket } from "@/lib/validate";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const body = await readJson(req);
  if (!body) return error("invalid_request", 400, { message: "Send a JSON body." });
  const input = validateNewPacket(body);
  if (!input.ok) return error("invalid_input", 400, { field: input.field, message: input.message });

  let created;
  try {
    created = await createPacket(appDeps(), input.value);
  } catch (err) {
    console.error("[packets] create failed", err);
    return error("node_unavailable", 503, { message: "The Fiber hub could not make an invoice. Try again." });
  }

  (await cookies()).set(ownerCookieName(created.id), created.ownerToken, cookieOptions(req, THIRTY_DAYS));
  return json({ id: created.id }, 201);
}

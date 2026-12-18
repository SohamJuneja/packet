import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { error, json } from "@/lib/http";
import { POCKET_COOKIE } from "@/lib/pocket";
import { pocketLinkFor } from "@/lib/pocket-link";

export const dynamic = "force-dynamic";

/** The private pocket link for this browser's pocket. Read only by same-origin pages; the response is no-store. */
export async function GET() {
  const token = (await cookies()).get(POCKET_COOKIE)?.value;
  const path = pocketLinkFor(appDeps(), token);
  if (!path) return error("no_pocket", 404);
  return json({ path });
}

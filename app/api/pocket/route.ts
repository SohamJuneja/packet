import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { json } from "@/lib/http";
import { POCKET_COOKIE, pocketView } from "@/lib/pocket";

export const dynamic = "force-dynamic";

export async function GET() {
  const token = (await cookies()).get(POCKET_COOKIE)?.value;
  return json(pocketView(appDeps(), token));
}

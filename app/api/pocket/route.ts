import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { json } from "@/lib/http";
import { POCKET_COOKIE, pocketView, reconcilePocket } from "@/lib/pocket";

export const dynamic = "force-dynamic";

export async function GET() {
  const token = (await cookies()).get(POCKET_COOKIE)?.value;
  const deps = appDeps();
  await reconcilePocket(deps, token);
  return json(pocketView(deps, token));
}

import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { error, json } from "@/lib/http";
import { ownerCookieName, packetView, reconcilePacket } from "@/lib/packets";
import { POCKET_COOKIE } from "@/lib/pocket";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const deps = appDeps();
  const row = await reconcilePacket(deps, id);
  if (!row) return error("not_found", 404);
  const jar = await cookies();
  return json(
    packetView(deps, row, {
      ownerToken: jar.get(ownerCookieName(id))?.value,
      pocketToken: jar.get(POCKET_COOKIE)?.value,
    }),
  );
}

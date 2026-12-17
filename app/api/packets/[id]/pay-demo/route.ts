import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { error, json } from "@/lib/http";
import { ownerCookieName, payDemo } from "@/lib/packets";

export const dynamic = "force-dynamic";

const STATUS: Record<string, number> = {
  not_found: 404,
  not_owner: 403,
  not_awaiting_funding: 409,
  over_demo_limit: 400,
  already_paid: 409,
};

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(req.headers.get("content-type") ?? "").startsWith("application/json")) return error("invalid_request", 400);
  const { id } = await params;
  const ownerToken = (await cookies()).get(ownerCookieName(id))?.value;
  const res = await payDemo(appDeps(), id, ownerToken);
  if (!res.ok) return error(res.code, STATUS[res.code] ?? 400);
  return json({ paymentId: res.paymentId, status: res.status });
}

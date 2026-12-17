import { appDeps } from "@/lib/app-deps";
import { fiberMode } from "@/lib/fiber/nodes";
import { json } from "@/lib/http";
import { recentActivity } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** The last 20 payments: purpose, amount, short hash, status, settle time. No pocket ids, names or invoices. */
export async function GET() {
  return json({ mode: fiberMode(), items: recentActivity(appDeps().db, 20) });
}

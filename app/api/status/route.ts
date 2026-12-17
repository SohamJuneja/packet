import { getFiberStatus } from "@/lib/fiber/status";
import { storageStatus } from "@/lib/storage-status";

export const dynamic = "force-dynamic";

export async function GET() {
  const fiber = await getFiberStatus();
  return Response.json({ ...fiber, storage: storageStatus() }, { headers: { "cache-control": "no-store" } });
}

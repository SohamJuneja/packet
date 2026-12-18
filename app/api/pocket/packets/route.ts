import { cookies } from "next/headers";
import { appDeps } from "@/lib/app-deps";
import { json } from "@/lib/http";
import { myPackets } from "@/lib/packets";
import { POCKET_COOKIE } from "@/lib/pocket";

export const dynamic = "force-dynamic";

/** "My packets": the packets this browser's pocket created. */
export async function GET() {
  return json({ packets: myPackets(appDeps(), (await cookies()).get(POCKET_COOKIE)?.value) });
}

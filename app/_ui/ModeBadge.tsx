import { connection } from "next/server";
import { fiberMode } from "@/lib/fiber/nodes";

/** MOCK / LIVE corner badge. Reads FIBER_MODE at request time, so a build made in mock mode still says LIVE when run live. */
export async function CornerModeBadge() {
  await connection();
  const live = fiberMode() === "live";
  return (
    <a
      href="/status"
      className={`mode-badge ${live ? "is-live" : "is-mock"}`}
      title={live ? "Talking to real Fiber nodes on CKB testnet" : "In-memory mock Fiber nodes, no real money"}
    >
      {live ? "LIVE" : "MOCK"}
    </a>
  );
}

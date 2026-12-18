import Link from "next/link";

/** T10: "Pass it on" closes the loop from opener to sender: make a Packet funded from your pocket. */
export function PassItOn({ className = "" }: { className?: string }) {
  return (
    <Link href="/new?from=pocket" className={`btn gold block ${className}`}>
      Pass it on: send a Packet from your pocket
    </Link>
  );
}

/** Shown wherever a pocket-funded packet appears. */
export const POCKET_FUNDED_LABEL = "Funded from a Packet pocket (no new Fiber payment needed)";

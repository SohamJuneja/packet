"use client";

import Link from "next/link";
import { usePoll } from "../_ui/usePoll";
import { POCKET_FUNDED_LABEL } from "../_ui/PassItOn";
import { THEME_INFO } from "../_ui/themes";
import type { Theme } from "@/lib/validate";

interface MyPacket {
  id: string;
  theme: Theme;
  occasion: string | null;
  totalCkb: string;
  count: number;
  openedCount: number;
  status: "awaiting_funding" | "live" | "exhausted" | "expired";
  fundingSource: "fiber" | "pocket";
  createdAt: number;
  refund: { shares: number; amountCkb: string } | null;
}

const STATUS: Record<MyPacket["status"], string> = {
  awaiting_funding: "Waiting for payment",
  live: "Live",
  exhausted: "All opened",
  expired: "Expired",
};

/** T10 "My packets": the packets this pocket created, with status, opened count and any refund. */
export function MyPackets() {
  const { data } = usePoll<{ packets: MyPacket[] }>("/api/pocket/packets", 5000);
  if (!data || data.packets.length === 0) return null;
  return (
    <section id="my-packets" className="mt-6">
      <h2 className="display text-xl">My packets</h2>
      <ul className="history mt-2">
        {data.packets.map((p) => (
          <li key={p.id}>
            <span>
              <Link href={`/p/${p.id}/fund`} className="link">
                {p.totalCkb} CKB {THEME_INFO[p.theme].name}
                {p.occasion ? ` for ${p.occasion}` : ""}
              </Link>
              <span className="muted block text-xs">
                {STATUS[p.status]} · {p.openedCount} of {p.count} opened
                {p.refund ? ` · ${p.refund.amountCkb} CKB refunded` : ""}
              </span>
              {p.fundingSource === "pocket" && <span className="muted block text-xs">{POCKET_FUNDED_LABEL}</span>}
            </span>
            <span className="muted text-xs">{new Date(p.createdAt).toLocaleDateString()}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

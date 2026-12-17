"use client";

import { Crown } from "../_ui/Envelope";
import type { PacketJson } from "./_view";

/** "3 of 8 opened" with little envelopes, and the list of who got what. */
export function Openers({ packet }: { packet: PacketJson }) {
  return (
    <section className="mt-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="display text-xl">
          {packet.openedCount} of {packet.count} opened
        </h2>
        <span className="muted text-sm">{packet.splitMode === "lucky" ? "Lucky split" : "Equal split"}</span>
      </div>
      <div className="dots mt-2" aria-hidden>
        {Array.from({ length: packet.count }, (_, i) => (
          <span key={i} className={i < packet.openedCount ? "open" : ""} />
        ))}
      </div>
      {packet.claims.length > 0 && (
        <ul className="openers mt-3">
          {packet.claims.map((c, i) => (
            <li key={`${c.at}-${i}`} className={c.luckiest ? "luckiest" : ""}>
              <span>
                {c.luckiest && <Crown className="crown" />}
                {c.name}
                {c.luckiest && <span className="hand muted"> luckiest!</span>}
              </span>
              <span className="amt">{c.amountCkb} CKB</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

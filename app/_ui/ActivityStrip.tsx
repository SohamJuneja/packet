"use client";

import { formatCkb } from "@/lib/money";
import { usePoll } from "./usePoll";

interface Activity {
  mode: "mock" | "live";
  items: {
    purpose: "fund_packet" | "cashout";
    amountShannons: string;
    shortHash: string;
    status: "Created" | "Inflight" | "Success" | "Failed";
    settleMs: number | null;
    at: number;
  }[];
}

/** "Live on Fiber testnet": the last payments through Packet's nodes, refreshed every 2 s. */
export function ActivityStrip() {
  const { data } = usePoll<Activity>("/api/activity", 2000);
  const items = data?.items ?? [];

  return (
    <section className="activity" aria-label="Recent Fiber payments">
      <h2 className="activity-title">
        <span className="pulse" aria-hidden /> Live on Fiber testnet
        {data?.mode === "mock" && <span className="activity-note"> · mock nodes</span>}
      </h2>
      {items.length === 0 ? (
        <p className="activity-empty">No payments yet. Yours could be the first.</p>
      ) : (
        <ul className="activity-list">
          {items.map((item, i) => (
            <li key={`${item.shortHash}-${item.at}-${i}`} className={`activity-item s-${item.status.toLowerCase()}`}>
              <span className="activity-kind">{item.purpose === "fund_packet" ? "Packet funded" : "Cash-out"}</span>
              <span className="activity-amount">{formatCkb(item.amountShannons)} CKB</span>
              <span className="activity-hash">{item.shortHash}</span>
              <span className="activity-status">
                {item.status === "Success"
                  ? item.settleMs !== null
                    ? `✓ ${item.settleMs} ms`
                    : "✓ settled"
                  : item.status === "Failed"
                    ? "✗ failed"
                    : "… in flight"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

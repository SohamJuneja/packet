import type { Theme } from "@/lib/validate";

/** The JSON shape of GET /api/packets/:id (mirrors PacketView in lib/packets.ts, which is server-only). */
export interface PacketJson {
  id: string;
  theme: Theme;
  senderName: string;
  message: string;
  totalCkb: string;
  count: number;
  openedCount: number;
  splitMode: "lucky" | "equal";
  status: "awaiting_funding" | "live" | "exhausted" | "expired";
  seedCommit: string;
  createdAt: number;
  fundedAt: number | null;
  expiresAt: number | null;
  claims: { name: string; amountCkb: string; at: number; luckiest: boolean }[];
  you: { claimed: false } | { claimed: true; amountCkb: string; name: string };
  isOwner: boolean;
  shareUrl: string | null;
  owner: null | {
    invoice: string;
    paymentHash: string;
    fundingExpiresAt: number;
    demo: {
      maxCkb: string;
      allowed: boolean;
      payment: null | { status: "Created" | "Inflight" | "Success" | "Failed"; error: string | null; settleMs: number | null };
    };
    refund: null | { shares: number; amountCkb: string };
  };
}

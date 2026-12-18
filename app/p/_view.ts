import type { Theme } from "@/lib/validate";

/** The JSON shape of GET /api/packets/:id (mirrors PacketView in lib/packets.ts, which is server-only). */
export interface PacketJson {
  id: string;
  theme: Theme;
  senderName: string;
  message: string;
  occasion: string | null;
  fundingSource: "fiber" | "pocket";
  totalCkb: string;
  count: number;
  openedCount: number;
  splitMode: "lucky" | "equal";
  status: "awaiting_funding" | "live" | "exhausted" | "expired";
  seedCommit: string;
  createdAt: number;
  fundedAt: number | null;
  expiresAt: number | null;
  claims: { name: string; amountCkb: string; at: number; luckiest: boolean; thanks?: string }[];
  you:
    | { claimed: false }
    | { claimed: true; amountCkb: string; name: string; thanks?: string; thanksEditableUntil?: number };
  isOwner: boolean;
  shareUrl: string | null;
  /** T11: present only when the Telegram Mini App env is set. */
  telegramAppUrl?: string;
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
  fair: {
    version: 0 | 1;
    blockNumber: string | null;
    blockHash: string | null;
    explorerUrl: string | null;
    totalShannons: string;
    revealed: boolean;
    seedSecret: string | null;
    shares: null | { amountShannons: string; amountCkb: string; state: "opened" | "returned" | "unopened"; name: string | null }[];
  };
}

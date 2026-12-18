import { formatCkb } from "./money";
import { PREVIEW_TESTNET_SUFFIX } from "./testnet-copy";

/**
 * What a chat app shows when a packet link is pasted (Telegram, WhatsApp). Only the sender, the total and the
 * number of shares: never amounts already claimed or names of people who opened it.
 */
export interface ShareText {
  title: string;
  description: string;
}

export const GENERIC_SHARE_TEXT: ShareText = {
  title: "Packet: lucky money over Fiber",
  description: "Drop lucky money into any group chat. Everyone gets paid in a second, no wallet needed.",
};

export function packetShareText(row: { sender_name: string; total_shannons: string; count: number }): ShareText {
  return {
    title: `${row.sender_name} sent you a Packet`,
    description: `${formatCkb(row.total_shannons)} CKB for ${row.count} ${row.count === 1 ? "person" : "people"}. Tap to open, no wallet needed.`,
  };
}

/** The link preview for /p/:id: packetShareText with " (testnet)" on the description, so nobody takes it for cash. */
export function packetPreviewText(row: { sender_name: string; total_shannons: string; count: number }): ShareText {
  const text = packetShareText(row);
  return { ...text, description: `${text.description}${PREVIEW_TESTNET_SUFFIX}` };
}

/**
 * T9.3: the /p/:id preview with the occasion. Title "<sender> sent you a Packet for <occasion>" when one is set,
 * otherwise exactly packetPreviewText. The description keeps the " (testnet)" suffix.
 */
export function withOccasionTitle(text: ShareText, row: { sender_name: string; occasion: string | null }): ShareText {
  return row.occasion ? { ...text, title: `${row.sender_name} sent you a Packet for ${row.occasion}` } : text;
}

export function packetPreviewTextWithOccasion(row: {
  sender_name: string;
  total_shannons: string;
  count: number;
  occasion: string | null;
}): ShareText {
  return withOccasionTitle(packetPreviewText(row), row);
}

/** Sender name for the preview image: trimmed to fit, never empty. */
export function ogSenderName(name: string | undefined): string {
  const n = (name ?? "").trim();
  if (!n) return "Someone";
  return [...n].length > 28 ? `${[...n].slice(0, 27).join("")}…` : n;
}

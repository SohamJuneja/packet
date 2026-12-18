import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { getPacketRow } from "@/lib/packets";
import { GENERIC_SHARE_TEXT, packetPreviewText, withOccasionTitle } from "@/lib/share-meta";
import OpenPacketPage from "./_OpenPacket";

/**
 * Server wrapper so the link preview (title, description, Open Graph image from ./opengraph-image.tsx) is in
 * the HTML that Telegram and WhatsApp fetch. The page itself is the client component in _OpenPacket.tsx.
 * Absolute URLs come from metadataBase (PUBLIC_BASE_URL) in the root layout.
 */
export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const row = getPacketRow(getDb(), id);
  const { title, description } = row ? withOccasionTitle(packetPreviewText(row), row) : GENERIC_SHARE_TEXT;
  return {
    title: { absolute: title },
    description,
    openGraph: { title, description, type: "website", siteName: "Packet", url: `/p/${id}` },
    twitter: { card: "summary_large_image", title, description },
  };
}

export default function Page() {
  return <OpenPacketPage />;
}

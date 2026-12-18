import type { Metadata, Viewport } from "next";
import { GENERIC_SHARE_TEXT } from "@/lib/share-meta";
import { publicBaseUrl } from "@/lib/urls";
import { CornerModeBadge } from "./_ui/ModeBadge";
import "./globals.css";

const base = publicBaseUrl();

/** Absolute URLs in metadata (og:image, og:url) resolve against PUBLIC_BASE_URL. */
export const metadata: Metadata = {
  metadataBase: base ? new URL(base) : undefined,
  title: { default: "Packet", template: "%s · Packet" },
  description: GENERIC_SHARE_TEXT.description,
  openGraph: { title: "Packet", description: GENERIC_SHARE_TEXT.description, type: "website", siteName: "Packet", url: "/" },
  twitter: { card: "summary_large_image", title: "Packet", description: GENERIC_SHARE_TEXT.description },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#fbf3e4",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh font-sans">
        {children}
        <CornerModeBadge />
      </body>
    </html>
  );
}

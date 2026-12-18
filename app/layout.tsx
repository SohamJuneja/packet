import type { Metadata, Viewport } from "next";
import { CornerModeBadge } from "./_ui/ModeBadge";
import "./globals.css";

const base = process.env.PUBLIC_BASE_URL?.trim();

export const metadata: Metadata = {
  metadataBase: base && /^https?:\/\//.test(base) ? new URL(base) : undefined,
  title: { default: "Packet", template: "%s · Packet" },
  description: "Drop lucky money into any group chat. Everyone gets paid in a second, no wallet needed.",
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

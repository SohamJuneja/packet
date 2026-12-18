import { ImageResponse } from "next/og";
import { getDb } from "@/lib/db";
import { getPacketRow } from "@/lib/packets";
import { ogSenderName } from "@/lib/share-meta";
import { OG_SIZE, OgEnvelope } from "../../_ui/og";
import { THEME_INFO } from "../../_ui/themes";

/**
 * The link preview image for one packet: theme colors, an envelope, the sender's name and "Tap to open".
 * Deliberately nothing else: no amounts already claimed, no names of people who opened it.
 */
export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "A red envelope from Packet. Tap to open.";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = getPacketRow(getDb(), id);
  const theme = row?.theme ?? "hongbao";
  const t = THEME_INFO[theme];
  const sender = ogSenderName(row?.sender_name);

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          background: `linear-gradient(135deg, ${t.body} 0%, ${t.deep} 100%)`,
          padding: "0 80px",
          gap: 70,
        }}
      >
        <div style={{ display: "flex" }}>
          <OgEnvelope theme={theme} width={300} rotate={-6} />
        </div>
        <div style={{ display: "flex", flexDirection: "column", flex: 1, color: "#FFF8EC" }}>
          <div style={{ display: "flex", fontSize: 34, color: t.accent, letterSpacing: 2 }}>{t.name.toUpperCase()}</div>
          <div style={{ display: "flex", fontSize: sender.length > 16 ? 58 : 72, lineHeight: 1.1, marginTop: 16 }}>{sender}</div>
          {row?.occasion ? (
            <div style={{ display: "flex", marginTop: 12 }}>
              <div
                style={{
                  display: "flex",
                  background: "#FFFAF0",
                  color: t.deep,
                  fontSize: 34,
                  fontWeight: 700,
                  padding: "6px 26px",
                  borderRadius: 10,
                  border: "4px solid #2B1B17",
                }}
              >
                {row.occasion}
              </div>
            </div>
          ) : null}
          <div style={{ display: "flex", fontSize: 46, marginTop: 6, opacity: 0.92 }}>sent you a Packet</div>
          <div style={{ display: "flex", marginTop: 44 }}>
            <div
              style={{
                display: "flex",
                background: t.accent,
                color: "#2B1B17",
                fontSize: 42,
                padding: "16px 40px",
                borderRadius: 18,
                border: "5px solid #2B1B17",
                boxShadow: "8px 9px 0 #2B1B17",
              }}
            >
              Tap to open
            </div>
          </div>
          <div style={{ display: "flex", fontSize: 26, marginTop: 40, opacity: 0.75 }}>No wallet needed · paid over Fiber</div>
        </div>
      </div>
    ),
    size,
  );
}

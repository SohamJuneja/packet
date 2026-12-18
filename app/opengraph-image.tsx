import { ImageResponse } from "next/og";
import { THEMES } from "@/lib/validate";
import { OG_SIZE, OgEnvelope } from "./_ui/og";

/** Static link preview for the landing page (and any page without its own). Rendered once at build time. */
export const size = OG_SIZE;
export const contentType = "image/png";
export const alt = "Packet: lucky money for any group chat, paid over Fiber.";

export default function Image() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(160deg, #FBF3E4 0%, #F5E6CC 100%)",
          color: "#2B1B17",
        }}
      >
        <div style={{ display: "flex", gap: 22, alignItems: "flex-end" }}>
          {THEMES.map((theme, i) => (
            <OgEnvelope key={theme} theme={theme} width={150} rotate={[-10, -3, 4, 11][i] ?? 0} />
          ))}
        </div>
        <div style={{ display: "flex", fontSize: 92, marginTop: 34 }}>Packet</div>
        <div style={{ display: "flex", fontSize: 38, marginTop: 6, color: "#6B5048" }}>
          Lucky money for any group chat. No wallet needed.
        </div>
        <div style={{ display: "flex", fontSize: 26, marginTop: 22, color: "#8A0A1F" }}>Paid over Nervos Fiber · CKB testnet</div>
      </div>
    ),
    size,
  );
}

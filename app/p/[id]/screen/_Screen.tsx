"use client";

import { useParams } from "next/navigation";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { Crown, Envelope } from "../../../_ui/Envelope";
import { SiteFooter } from "../../../_ui/Footer";
import { messageFor } from "../../../_ui/messages";
import { THEME_INFO, themeVars } from "../../../_ui/themes";
import { usePoll } from "../../../_ui/usePoll";
import { POCKET_FUNDED_LABEL } from "../../../_ui/PassItOn";
import type { PacketJson } from "../../_view";

/** Most openers shown at once; the rest are counted. */
const SHOW = 12;

/**
 * Big screen mode for streams, meetups and events. Read-only: the same public view anyone with the link gets,
 * polled every second, with a large QR code of the share link. Opener names are the first names already shown in
 * the opened list. Motion is CSS only, and the global prefers-reduced-motion rule turns it off.
 */
export default function BigScreen() {
  const { id } = useParams<{ id: string }>();
  const { data: packet, httpStatus } = usePoll<PacketJson>(`/api/packets/${id}`, 1000);
  const [origin, setOrigin] = useState("");
  const [svg, setSvg] = useState("");
  const [full, setFull] = useState(false);
  const seen = useRef<Set<string> | null>(null);

  useEffect(() => setOrigin(window.location.origin), []);
  useEffect(() => {
    const onChange = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  // Openers already there when the screen loaded show without the pop-in; later ones pop in once.
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const claimKeys = packet ? packet.claims.map((c, i) => `${i}-${c.at}`).join(",") : null;
  useEffect(() => {
    if (claimKeys === null) return;
    const keys = claimKeys ? claimKeys.split(",") : [];
    if (seen.current === null) {
      seen.current = new Set(keys);
      return;
    }
    const added = keys.filter((k) => !seen.current!.has(k));
    if (added.length === 0) return;
    for (const k of added) seen.current.add(k);
    setFresh((prev) => new Set([...prev, ...added]));
  }, [claimKeys]);

  const shareUrl = packet ? (packet.shareUrl ?? (origin ? `${origin}/p/${packet.id}` : "")) : "";
  useEffect(() => {
    if (!shareUrl) return;
    QRCode.toString(shareUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#2b1b17", light: "#ffffff" } })
      .then(setSvg)
      .catch(() => setSvg(""));
  }, [shareUrl]);

  if (httpStatus === 404) {
    return (
      <Frame>
        <p className="card screen-note">{messageFor("not_found")}</p>
      </Frame>
    );
  }
  if (!packet) {
    return (
      <Frame>
        <p className="muted screen-note">Loading the packet…</p>
      </Frame>
    );
  }

  const keyed = packet.claims.map((c, i) => ({ ...c, key: `${i}-${c.at}` }));

  const info = THEME_INFO[packet.theme];
  const newestFirst = [...keyed].reverse();
  const shown = newestFirst.slice(0, SHOW);
  const more = newestFirst.length - shown.length;
  const luckiest = keyed.find((c) => c.luckiest);
  const done = packet.status === "exhausted";

  async function toggleFull() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else await document.documentElement.requestFullscreen();
    } catch {
      // not allowed here: the page still fills the window
    }
  }

  return (
    <Frame theme={packet.theme} onFull={toggleFull} full={full}>
      <div className="screen-grid">
        <section className="screen-left">
          <div className="screen-from">
            <Envelope theme={packet.theme} className="screen-envelope" occasion={packet.occasion} />
            <div>
              <p className="hand muted screen-kind">{info.name} from</p>
              <h1 className="display screen-sender">{packet.senderName}</h1>
              {packet.occasion && <p className="occasion-tag screen-occasion">{packet.occasion}</p>}
              {packet.fundingSource === "pocket" && <p className="muted screen-small">{POCKET_FUNDED_LABEL}</p>}
              {packet.message && <p className="hand screen-message">“{packet.message}”</p>}
            </div>
          </div>
          <div className="screen-qr-wrap">
            <div className="qr screen-qr" aria-label="QR code of the share link" dangerouslySetInnerHTML={{ __html: svg }} />
            <div>
              <p className="display screen-scan">Scan to open yours</p>
              <p className="muted screen-url">{shareUrl.replace(/^https?:\/\//, "")}</p>
              <p className="muted screen-small">No wallet needed. {packet.totalCkb} CKB in {packet.count} envelopes.</p>
            </div>
          </div>
        </section>

        <section className="screen-right" aria-live="polite">
          {packet.status === "awaiting_funding" ? (
            <p className="display screen-count">Waiting for {packet.senderName} to fill it</p>
          ) : (
            <p className="display screen-count">
              {done ? (
                `All ${packet.count} opened`
              ) : (
                <>
                  <b>{packet.openedCount}</b> of {packet.count} opened
                </>
              )}
            </p>
          )}
          {packet.status === "expired" && <p className="muted screen-small">This packet has expired.</p>}
          <div className="dots screen-dots" aria-hidden>
            {Array.from({ length: packet.count }, (_, i) => (
              <span key={i} className={i < packet.openedCount ? "open" : ""} />
            ))}
          </div>

          {done && luckiest && (
            <div className="screen-luckiest fresh">
              <Crown className="crown" />
              <span>
                <b>{luckiest.name}</b> is the luckiest with <b>{luckiest.amountCkb} CKB</b>
              </span>
            </div>
          )}

          <ul className="screen-openers">
            {shown.map((c) => (
              <li key={c.key} className={`${fresh.has(c.key) ? "fresh" : ""} ${c.luckiest ? "luckiest" : ""}`}>
                <span className="who">
                  {c.luckiest && <Crown className="crown" />}
                  {c.name}
                  {c.thanks && <span className="screen-thanks hand">“{c.thanks}”</span>}
                </span>
                <span className="amt">{c.amountCkb} CKB</span>
              </li>
            ))}
          </ul>
          {more > 0 && <p className="muted screen-small">and {more} more</p>}
          {packet.openedCount === 0 && packet.status === "live" && (
            <p className="muted screen-small">Names appear here the moment someone opens an envelope.</p>
          )}
        </section>
      </div>
    </Frame>
  );
}

function Frame({
  children,
  theme = "hongbao",
  onFull,
  full = false,
}: {
  children: React.ReactNode;
  theme?: PacketJson["theme"];
  onFull?: () => void;
  full?: boolean;
}) {
  return (
    <div className="festive screen" style={themeVars(theme)}>
      <main className="screen-page">
        <header className="screen-head">
          <span className="wordmark">Packet</span>
          <span className="muted screen-small">Paid over Fiber on CKB testnet</span>
          {onFull && !full && (
            <button type="button" className="btn plain small screen-full" onClick={onFull}>
              Full screen
            </button>
          )}
        </header>
        {children}
        <SiteFooter />
      </main>
    </div>
  );
}

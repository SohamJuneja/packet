"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { ActivityStrip } from "../../../_ui/ActivityStrip";
import { Envelope } from "../../../_ui/Envelope";
import { messageFor } from "../../../_ui/messages";
import { THEME_INFO, themeVars } from "../../../_ui/themes";
import { TopBar } from "../../../_ui/TopBar";
import { postJson, usePoll } from "../../../_ui/usePoll";
import { SiteFooter } from "../../../_ui/Footer";
import { Openers } from "../../_Openers";
import type { PacketJson } from "../../_view";
import { TESTNET_LINE } from "@/lib/testnet-copy";
import { POCKET_FUNDED_LABEL } from "../../../_ui/PassItOn";

export default function FundPage() {
  const { id } = useParams<{ id: string }>();
  const { data: packet, httpStatus, refresh } = usePoll<PacketJson>(`/api/packets/${id}`, 1000);
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);

  if (httpStatus === 404) return <Shell>{<p className="card mt-4">{messageFor("not_found")}</p>}</Shell>;
  if (!packet) return <Shell>{<p className="muted mt-10 text-center">Loading your packet…</p>}</Shell>;

  if (!packet.isOwner) {
    return (
      <Shell theme={packet.theme}>
        <div className="card mt-4 space-y-3">
          <p>This page is for the person who made the packet.</p>
          <Link href={`/p/${packet.id}`} className="btn block">
            Open the packet
          </Link>
        </div>
      </Shell>
    );
  }

  // PUBLIC_BASE_URL from the server; the browser's own origin only as a dev fallback.
  const shareUrl = packet.shareUrl ?? `${origin}/p/${packet.id}`;
  return (
    <Shell theme={packet.theme}>
      <div className="flex items-center gap-4">
        <Envelope theme={packet.theme} className="h-24 w-16 flex-none -rotate-6" occasion={packet.occasion} />
        <div>
          <h1 className="display text-[1.7rem]">
            {packet.totalCkb} CKB in {packet.count} {packet.count === 1 ? "envelope" : "envelopes"}
          </h1>
          <p className="muted">
            {THEME_INFO[packet.theme].name} from {packet.senderName}
          </p>
          {packet.occasion && <p className="occasion-tag mt-1">{packet.occasion}</p>}
        </div>
      </div>
      <p className="testnet-note mt-3">{TESTNET_LINE}</p>

      {packet.status === "awaiting_funding" && <Funding packet={packet} onPaid={refresh} />}
      {(packet.status === "live" || packet.status === "exhausted") && <Share packet={packet} url={shareUrl} />}
      {packet.status === "expired" && (
        <div className="card mt-6">
          <h2 className="display text-xl">This packet expired</h2>
          <p className="muted mt-1">
            {packet.fundedAt === null
              ? "The invoice ran out before it was paid. Nothing was charged."
              : packet.owner?.refund
                ? `Its time ran out. ${packet.owner.refund.shares} unopened ${packet.owner.refund.shares === 1 ? "share" : "shares"}, ${packet.owner.refund.amountCkb} CKB, returned to your pocket.`
                : "Its time ran out, and every envelope had been opened."}
          </p>
          {packet.owner?.refund && (
            <Link href="/pocket" className="btn gold mt-4 block">
              See my pocket
            </Link>
          )}
          <Link href="/new" className="btn mt-4 block">
            Make a new one
          </Link>
        </div>
      )}
      {packet.fundedAt !== null && <Openers packet={packet} />}

      <ActivityStrip />
    </Shell>
  );
}

function Shell({ children, theme = "hongbao" }: { children: React.ReactNode; theme?: PacketJson["theme"] }) {
  return (
    <div className="festive" style={themeVars(theme)}>
      <main className="page">
        <TopBar />
        {children}
        <SiteFooter />
      </main>
    </div>
  );
}

function Funding({ packet, onPaid }: { packet: PacketJson; onPaid: () => void }) {
  const owner = packet.owner!;
  const [svg, setSvg] = useState("");
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    QRCode.toString(owner.invoice, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#2b1b17", light: "#ffffff" } })
      .then(setSvg)
      .catch(() => setSvg(""));
  }, [owner.invoice]);

  const left = Math.max(0, owner.fundingExpiresAt - Date.now());
  const mm = Math.floor(left / 60000);
  const ss = Math.floor((left % 60000) / 1000);
  const payment = owner.demo.payment;

  async function payDemo() {
    setBusy(true);
    setError(null);
    try {
      const res = await postJson(`/api/packets/${packet.id}/pay-demo`);
      if (res.status !== 200) setError(messageFor(res.body.error));
      onPaid();
    } catch {
      setError(messageFor("node_unavailable"));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(owner.invoice);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // clipboard blocked: the invoice text is selectable below
    }
  }

  return (
    <section className="card tilt-l mt-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="display text-xl">Fill your packet</h2>
        <StatusPill payment={payment} />
      </div>
      <p className="muted text-sm">
        Pay this Fiber invoice for <b>{packet.totalCkb} CKB</b> from a testnet Fiber node with a funded route to our hub (see{" "}
        <Link href="/status#connect" className="link">
          how to connect
        </Link>
        ), or use the demo wallet. It expires in{" "}
        <b className="tabular-nums">
          {mm}:{String(ss).padStart(2, "0")}
        </b>
        .
      </p>
      <div className="qr" aria-label="Invoice QR code" dangerouslySetInnerHTML={{ __html: svg }} />
      <p className="mono stitch">{owner.invoice}</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="btn plain small" onClick={copy}>
          {copied ? "Copied ✓" : "Copy invoice"}
        </button>
        <button
          type="button"
          className="btn gold small"
          onClick={payDemo}
          disabled={busy || !owner.demo.allowed || (payment !== null && payment.status !== "Failed")}
        >
          {busy ? "Paying…" : "Pay with demo wallet"}
        </button>
      </div>
      {!owner.demo.allowed && <p className="hint">The demo wallet pays packets up to {owner.demo.maxCkb} CKB.</p>}
      {payment?.status === "Failed" && <p className="err">The demo payment failed. Pay the invoice from another wallet.</p>}
      {error && <p className="err">{error}</p>}
    </section>
  );
}

function StatusPill({ payment }: { payment: NonNullable<PacketJson["owner"]>["demo"]["payment"] }) {
  if (!payment) return <span className="pill wait">Waiting for payment</span>;
  switch (payment.status) {
    case "Created":
    case "Inflight":
      return <span className="pill wait">Payment in flight…</span>;
    case "Success":
      return <span className="pill ok">Paid ✓</span>;
    case "Failed":
      return <span className="pill bad">Payment failed</span>;
  }
}

function Share({ packet, url }: { packet: PacketJson; url: string }) {
  const [copied, setCopied] = useState(false);
  const text = `${packet.senderName} sent you a lucky packet. Tap to open yours:`;
  const settle = packet.owner?.demo.payment?.settleMs;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore
    }
  }

  return (
    <section className="card tilt-r mt-6 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="display text-xl">{packet.status === "exhausted" ? "All opened!" : "Your packet is live"}</h2>
        <span className="pill ok">
          {packet.fundingSource === "pocket" ? "Funded" : `Funded${settle != null ? ` in ${settle} ms` : ""}`}
        </span>
      </div>
      {packet.fundingSource === "pocket" && <p className="hint">{POCKET_FUNDED_LABEL}</p>}
      <p className="share-link">{url}</p>
      <div className="grid gap-3">
        <button type="button" className="btn plain" onClick={copy}>
          {copied ? "Link copied ✓" : "Copy link"}
        </button>
        <div className="grid grid-cols-2 gap-3">
          <a
            className="btn tg small"
            href={`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Share to Telegram
          </a>
          <a
            className="btn wa small"
            href={`https://wa.me/?text=${encodeURIComponent(`${text} ${url}`)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Share to WhatsApp
          </a>
        </div>
        {packet.telegramAppUrl && (
          <a
            className="btn tg small block"
            href={`https://t.me/share/url?url=${encodeURIComponent(packet.telegramAppUrl)}&text=${encodeURIComponent(text)}`}
            target="_blank"
            rel="noopener noreferrer"
            data-testid="share-mini-app"
          >
            Share as Telegram Mini App
          </a>
        )}
      </div>
      <a className="btn plain small block" href={`/p/${packet.id}/screen`} target="_blank" rel="noopener">
        Show on a big screen
      </a>
      <p className="hint">
        The link works for 24 hours. The split was fixed when you paid (commitment {packet.seedCommit.slice(0, 10)}…).
      </p>
    </section>
  );
}

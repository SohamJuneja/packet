"use client";

import { useEffect, useRef, useState } from "react";

/**
 * "Keep your pocket": copies the private pocket link (/pocket/restore#<token>) for this browser's pocket.
 * People often open a packet inside the Telegram or WhatsApp browser and later come back in their normal one,
 * which has a different cookie jar. The link carries the pocket across. The token sits in the #fragment, so it is
 * never sent to the server in a URL.
 */
export function PocketLink({ className = "", title = "Keep your pocket", compact = false }: { className?: string; title?: string; compact?: boolean }) {
  const [path, setPath] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showText, setShowText] = useState(false);
  const field = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let stopped = false;
    fetch("/api/pocket/link", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<{ path: string }>) : null))
      .then((body) => {
        if (!stopped && body) setPath(body.path);
      })
      .catch(() => undefined);
    return () => {
      stopped = true;
    };
  }, []);

  useEffect(() => {
    if (showText) field.current?.select();
  }, [showText]);

  if (!path) return null;
  const url = `${window.location.origin}${path}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Some in-app browsers block the clipboard: show the link to copy by hand.
      setShowText(true);
    }
  }

  return (
    <section className={`card keep-pocket text-left ${className}`}>
      <h2 className="display text-lg">{title}</h2>
      {!compact && (
        <p className="muted text-sm">
          Opened this inside Telegram or WhatsApp? Copy your private pocket link and open it in your usual browser to
          take your pocket with you.
        </p>
      )}
      <button type="button" className="btn plain small mt-3 block" onClick={copy}>
        {copied ? "Pocket link copied ✓" : "Copy your private pocket link"}
      </button>
      {showText && (
        <input
          ref={field}
          className="input mono mt-2"
          readOnly
          value={url}
          aria-label="Your private pocket link"
          onFocus={(e) => e.currentTarget.select()}
        />
      )}
      <p className="hint warn-line mt-2">Anyone with this link can spend your pocket, so keep it to yourself.</p>
    </section>
  );
}

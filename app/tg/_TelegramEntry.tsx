"use client";

import Script from "next/script";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SiteFooter } from "../_ui/Footer";
import { messageFor } from "../_ui/messages";
import { TG_INIT_KEY, TG_NAME_KEY, telegramWebApp } from "../_ui/telegram";
import { TopBar } from "../_ui/TopBar";
import { postJson } from "../_ui/usePoll";

/** Paper colour of the Packet pages, so Telegram's header and background match the page. */
const PAPER = "#fbf3e4";
const PACKET_ID = /^[0-9A-Za-z]{10,32}$/;

export default function TelegramEntry() {
  const router = useRouter();
  const [state, setState] = useState<"loading" | "outside" | "error">("loading");
  const [code, setCode] = useState<string | null>(null);
  const started = useRef(false);

  async function start() {
    if (started.current) return;
    const app = telegramWebApp();
    if (!app) {
      setState("outside");
      return;
    }
    started.current = true;
    app.ready();
    app.expand();
    try {
      app.setHeaderColor?.(PAPER);
      app.setBackgroundColor?.(PAPER);
    } catch {
      // older Telegram clients
    }

    const res = await postJson<{ firstName?: string; packetId?: string | null }>("/api/tg/session", {
      initData: app.initData,
    }).catch(() => null);
    if (!res || res.status !== 200) {
      setCode(res?.body.error ?? "network");
      setState("error");
      app.HapticFeedback?.notificationOccurred("error");
      return;
    }
    try {
      sessionStorage.setItem(TG_INIT_KEY, app.initData);
      if (res.body.firstName) sessionStorage.setItem(TG_NAME_KEY, res.body.firstName);
    } catch {
      // ignore
    }
    const id = res.body.packetId ?? app.initDataUnsafe?.start_param ?? null;
    router.replace(id && PACKET_ID.test(id) ? `/p/${id}` : "/pocket");
  }

  // If the script was already loaded (client navigation back to /tg), onLoad does not fire again.
  useEffect(() => {
    if (window.Telegram?.WebApp) void start();
    const t = setTimeout(() => {
      if (!started.current && !telegramWebApp()) setState("outside");
    }, 4000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="festive">
      <main className="page">
        <TopBar />
        <Script src="https://telegram.org/js/telegram-web-app.js" strategy="afterInteractive" onLoad={() => void start()} />
        <div className="card mt-6 text-center">
          {state === "loading" && <p className="muted">Opening Packet in Telegram…</p>}
          {state === "outside" && (
            <p>This page is the Telegram Mini App entry. Open the packet link you were sent, or open it from Telegram.</p>
          )}
          {state === "error" && <p className="err">{messageFor(code ?? undefined)}</p>}
        </div>
        <SiteFooter />
      </main>
    </div>
  );
}

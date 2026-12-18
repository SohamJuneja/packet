"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Envelope } from "../../_ui/Envelope";
import { SiteFooter } from "../../_ui/Footer";
import { OPENED_TESTNET_NOTE } from "@/lib/testnet-copy";
import { messageFor } from "../../_ui/messages";
import { PocketLink } from "../../_ui/PocketLink";
import { POCKET_FUNDED_LABEL, PassItOn } from "../../_ui/PassItOn";
import { SayThanks } from "../_Thanks";
import { telegramFirstName, telegramHaptic, telegramInitData } from "../../_ui/telegram";
import { THEME_INFO, themeVars } from "../../_ui/themes";
import { TopBar } from "../../_ui/TopBar";
import { postJson, usePoll } from "../../_ui/usePoll";
import { Openers } from "../_Openers";
import type { PacketJson } from "../_view";

const NAME_KEY = "packet_name";
type Phase = "idle" | "tearing" | "opened";

export default function OpenPacketPage() {
  const { id } = useParams<{ id: string }>();
  const { data: packet, httpStatus, refresh } = usePoll<PacketJson>(`/api/packets/${id}`, 1000);

  const [name, setName] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editingName, setEditingName] = useState(false);
  const [phase, setPhase] = useState<Phase>("idle");
  const [instant, setInstant] = useState(false);
  const [amount, setAmount] = useState<string | null>(null);
  const [again, setAgain] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [nameError, setNameError] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  // T11: the signed Telegram initData when this runs inside the Mini App. Null on the web.
  const [tgInit, setTgInit] = useState<string | null>(null);

  useEffect(() => {
    const init = telegramInitData();
    if (init) {
      // Inside Telegram: no name prompt. The server uses the signed Telegram first name.
      setTgInit(init);
      setName(telegramFirstName() ?? "you");
      return;
    }
    try {
      const saved = localStorage.getItem(NAME_KEY);
      if (saved) setName(saved);
    } catch {
      // ignore
    }
  }, []);

  // Coming back to a packet you already opened: show it open, no animation.
  useEffect(() => {
    if (packet?.you.claimed && phase === "idle" && amount === null) {
      setAmount(packet.you.amountCkb);
      setAgain(true);
      setInstant(true);
      setPhase("opened");
    }
  }, [packet, phase, amount]);

  if (httpStatus === 404) {
    return (
      <Shell>
        <div className="card mt-6">{messageFor("not_found")}</div>
      </Shell>
    );
  }
  if (!packet) {
    return (
      <Shell>
        <p className="muted mt-16 text-center">Finding your envelope…</p>
      </Shell>
    );
  }

  const info = THEME_INFO[packet.theme];
  const canOpen = packet.status === "live" && !packet.you.claimed && phase === "idle";
  const luckiest = packet.claims.find((c) => c.luckiest);

  async function open() {
    if (!canOpen) return;
    const who = tgInit ? (name ?? "") : (editingName ? draft : name ?? draft).trim();
    if (!who && !tgInit) {
      setNameError(true);
      nameInput.current?.focus();
      return;
    }
    if (!tgInit) {
      try {
        localStorage.setItem(NAME_KEY, who);
      } catch {
        // ignore
      }
    }
    setName(who);
    setEditingName(false);
    setRefusal(null);
    setInstant(false);
    setPhase("tearing");

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const [res] = await Promise.all([
      postJson<{ amountCkb?: string }>(`/api/packets/${id}/claim`, tgInit ? { initData: tgInit } : { name: who }).catch(() => null),
      new Promise((r) => setTimeout(r, reduced ? 0 : 650)),
    ]);

    if (res && (res.status === 200 || res.body.error === "already_claimed") && res.body.amountCkb) {
      setAmount(res.body.amountCkb);
      setAgain(res.body.error === "already_claimed");
      setPhase("opened");
      if (tgInit) telegramHaptic(res.status === 200 ? "success" : "warning");
    } else {
      setRefusal(res?.body.error ?? "node_unavailable");
      setPhase("idle");
      if (tgInit) telegramHaptic("error");
    }
    void refresh();
  }

  const askName = canOpen && (name === null || editingName);

  return (
    <Shell theme={packet.theme}>
      <div className="text-center">
        <p className="hand muted text-lg">{info.name} for you</p>
        <h1 className="display text-[1.9rem]">From {packet.senderName}</h1>
        {packet.message && <p className="hand mx-auto mt-2 max-w-[22rem] text-lg">“{packet.message}”</p>}
        {packet.fundingSource === "pocket" && <p className="hint">{POCKET_FUNDED_LABEL}</p>}
      </div>

      <div
        className="tear-wrap mt-4"
        data-phase={phase}
        data-instant={instant || undefined}
        data-dim={(packet.status !== "live" && phase !== "opened") || undefined}
      >
        <button
          type="button"
          className="tear-stage"
          onClick={open}
          disabled={!canOpen}
          aria-label={canOpen ? "Tap to tear the envelope open" : "Envelope"}
        >
          <div className="tear-card" aria-hidden={phase !== "opened"}>
            <span className="muted text-sm">You got</span>
            <span className="big">{amount ?? "…"}</span>
            <span className="font-bold">CKB</span>
            <span className="hand muted mt-1 text-sm">{info.wish}</span>
          </div>
          <Envelope theme={packet.theme} part="body" className="layer tear-body" occasion={packet.occasion} />
          {!instant && <Envelope theme={packet.theme} part="strip" className="layer tear-strip" />}
          {phase === "opened" && !instant && <Confetti colors={[info.accent, info.body, "#fffaf0"]} />}
        </button>
      </div>

      <div className="mt-2 text-center" aria-live="polite">
        {phase === "opened" && amount && (
          <div className="space-y-3">
            <p className="display text-2xl">
              {again ? `You already opened this: ${amount} CKB` : `${amount} CKB is yours!`}
            </p>
            <p className="testnet-note">{OPENED_TESTNET_NOTE}</p>
            <p className="muted">It&apos;s in your pocket. Cash out over Fiber whenever you like.</p>
            <Link href="/pocket" className="btn block">
              Go to my pocket
            </Link>
            <SayThanks packet={packet} onSaved={refresh} />
            <PassItOn className="mx-auto max-w-[22rem]" />
            <PocketLink className="mx-auto max-w-[22rem]" />
          </div>
        )}

        {phase !== "opened" && packet.status === "live" && !packet.you.claimed && (
          <div className="space-y-3">
            {askName ? (
              <div className="card mx-auto max-w-[20rem] text-left">
                <label className="field" htmlFor="first-name">
                  Your first name
                </label>
                <input
                  id="first-name"
                  ref={nameInput}
                  className="input"
                  autoComplete="given-name"
                  value={draft}
                  maxLength={80}
                  onChange={(e) => {
                    setDraft(e.target.value);
                    setNameError(false);
                  }}
                  onKeyDown={(e) => e.key === "Enter" && open()}
                  placeholder={`So ${packet.senderName} knows`}
                />
                {nameError && <p className="err">{messageFor("invalid_name")}</p>}
                <p className="hint">Then tap the envelope.</p>
              </div>
            ) : tgInit ? (
              <p className="muted">
                Opening as <b>{name}</b> (your Telegram name)
              </p>
            ) : (
              <p className="muted">
                Opening as <b>{name}</b> ·{" "}
                <button
                  type="button"
                  className="link"
                  onClick={() => {
                    setDraft(name ?? "");
                    setEditingName(true);
                  }}
                >
                  change
                </button>
              </p>
            )}
            <p className="display text-xl">{phase === "tearing" ? "Tearing it open…" : "Tap the envelope to tear it open"}</p>
            {refusal && <p className="err">{messageFor(refusal)}</p>}
          </div>
        )}

        {packet.status === "awaiting_funding" && (
          <p className="card mx-auto max-w-[22rem]">
            {packet.senderName} is still filling this packet. It opens here the moment it&apos;s paid.
          </p>
        )}

        {packet.status === "exhausted" && !packet.you.claimed && phase !== "opened" && (
          <div className="card mx-auto max-w-[22rem] space-y-1">
            <p className="display text-xl">All {packet.count} envelopes have been opened</p>
            <p className="muted">
              You were just a little late this time.
              {luckiest ? ` ${luckiest.name} was the luckiest.` : ""} Maybe you&apos;ll be first next time!
            </p>
          </div>
        )}

        {packet.status === "expired" && !packet.you.claimed && (
          <p className="card mx-auto max-w-[22rem]">This packet has expired. Envelopes only stay open for 24 hours.</p>
        )}
      </div>

      {packet.fundedAt !== null && <Openers packet={packet} />}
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

function Confetti({ colors }: { colors: string[] }) {
  return (
    <span className="confetti" aria-hidden>
      {Array.from({ length: 18 }, (_, i) => {
        const angle = (i / 18) * Math.PI * 2;
        const dist = 70 + ((i * 37) % 60);
        return (
          <i
            key={i}
            style={
              {
                left: "50%",
                background: colors[i % colors.length],
                "--dx": `${Math.cos(angle) * dist}px`,
                "--dy": `${Math.sin(angle) * dist - 40}px`,
                "--rot": `${(i * 77) % 360}deg`,
              } as React.CSSProperties
            }
          />
        );
      })}
    </span>
  );
}

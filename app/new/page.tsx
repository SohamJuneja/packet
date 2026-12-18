"use client";

import { SiteFooter } from "../_ui/Footer";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { MAX_COUNT, MIN_COUNT, UNIT_SHANNONS, formatCkbShort, parseCkbInput } from "@/lib/money";
import { MESSAGE_MAX, NAME_MAX, OCCASION_MAX, THEMES, textLength, type Theme } from "@/lib/validate";
import { Envelope } from "../_ui/Envelope";
import { messageFor } from "../_ui/messages";
import { THEME_INFO, themeVars } from "../_ui/themes";
import { TopBar } from "../_ui/TopBar";
import { postJson } from "../_ui/usePoll";

const NAME_KEY = "packet_name";

export default function NewPacketPage() {
  const router = useRouter();
  const [theme, setTheme] = useState<Theme>("hongbao");
  const [total, setTotal] = useState("88");
  const [count, setCount] = useState("8");
  const [mode, setMode] = useState<"lucky" | "equal">("lucky");
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [occasion, setOccasion] = useState("");
  // T10 "Pass it on": fund from this browser's pocket instead of paying a Fiber invoice.
  const [pocketCkb, setPocketCkb] = useState<string | null>(null);
  const [fundFrom, setFundFrom] = useState<"fiber" | "pocket">("fiber");

  useEffect(() => {
    const wantsPocket = new URLSearchParams(window.location.search).get("from") === "pocket";
    fetch("/api/pocket", { cache: "no-store" })
      .then((r) => (r.ok ? (r.json() as Promise<{ exists: boolean; balanceCkb: string; balanceShannons: string }>) : null))
      .then((p) => {
        if (p?.exists && p.balanceShannons !== "0") {
          setPocketCkb(p.balanceCkb);
          if (wantsPocket) setFundFrom("pocket");
        }
      })
      .catch(() => undefined);
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ field?: string; message: string } | null>(null);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(NAME_KEY);
      if (saved) setName(saved);
    } catch {
      // storage unavailable: fine
    }
  }, []);

  const info = THEME_INFO[theme];
  const n = /^\d+$/.test(count) ? Number(count) : NaN;
  const shannons = parseCkbInput(total);
  const each = useMemo(() => {
    if (shannons === null || !Number.isInteger(n) || n < 1) return null;
    return shannons / BigInt(n);
  }, [shannons, n]);

  const pickTheme = (t: Theme) => {
    setTheme(t);
    // Switch to the new theme's favourite amount if the current one was a preset of the old theme.
    if (THEME_INFO[theme].presets.includes(total)) setTotal(THEME_INFO[t].presets[2] ?? total);
  };

  const stepCount = (delta: number) => {
    const next = Math.min(MAX_COUNT, Math.max(MIN_COUNT, (Number.isInteger(n) ? n : 1) + delta));
    setCount(String(next));
  };

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const res = await postJson<{ id: string }>("/api/packets", {
        theme,
        totalCkb: total.trim(),
        count: n,
        splitMode: mode,
        senderName: name,
        message,
        ...(occasion.trim() ? { occasion } : {}),
        ...(fundFrom === "pocket" ? { fundFrom: "pocket" } : {}),
      });
      if (res.status === 201 && res.body.id) {
        try {
          localStorage.setItem(NAME_KEY, name.trim());
        } catch {
          // ignore
        }
        router.push(`/p/${res.body.id}/fund`);
        return;
      }
      setError({ field: res.body.field, message: res.body.message ?? messageFor(res.body.error) });
    } catch {
      setError({ message: messageFor("node_unavailable") });
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (field: string) => (error?.field === field ? <p className="err">{error.message}</p> : null);

  return (
    <div className="festive" style={themeVars(theme)}>
      <main className="page">
        <TopBar />
        <h1 className="display text-3xl">Make a Packet</h1>
        <p className="muted mt-1">Fill it once, share one link, everyone opens their own envelope.</p>

        <form onSubmit={submit} className="mt-6 space-y-6" noValidate>
          <fieldset>
            <legend className="field mb-2 font-bold">Envelope</legend>
            <div className="theme-grid" role="radiogroup" aria-label="Envelope design">
              {THEMES.map((t) => (
                <button
                  key={t}
                  type="button"
                  role="radio"
                  aria-checked={theme === t}
                  className="theme-opt"
                  onClick={() => pickTheme(t)}
                >
                  <Envelope theme={t} />
                  <span>
                    <b>{THEME_INFO[t].name}</b>
                    <small>{THEME_INFO[t].occasion}</small>
                  </span>
                </button>
              ))}
            </div>
          </fieldset>

          <div>
            <label className="field" htmlFor="occasion">
              Occasion <span className="muted font-normal">(optional)</span>
            </label>
            <input
              id="occasion"
              className="input"
              autoComplete="off"
              value={occasion}
              onChange={(e) => setOccasion(e.target.value)}
              placeholder="Birthday, Trip money back, Stream drop, Thank you"
              aria-invalid={error?.field === "occasion"}
            />
            <p className="hint text-right">
              {textLength(occasion.trim())}/{OCCASION_MAX}
            </p>
            {fieldError("occasion")}
          </div>

          <div>
            <label className="field" htmlFor="total">
              Total (CKB)
            </label>
            <input
              id="total"
              className="input"
              inputMode="decimal"
              autoComplete="off"
              value={total}
              onChange={(e) => setTotal(e.target.value)}
              aria-invalid={error?.field === "totalCkb"}
            />
            <div className="chips" aria-label="Suggested amounts">
              {info.presets.map((p) => (
                <button key={p} type="button" className="chip" aria-pressed={total === p} onClick={() => setTotal(p)}>
                  {p}
                </button>
              ))}
            </div>
            {fieldError("totalCkb")}
          </div>

          <div>
            <label className="field" htmlFor="count">
              How many envelopes?
            </label>
            <div className="stepper">
              <button type="button" onClick={() => stepCount(-1)} aria-label="One fewer">
                −
              </button>
              <input
                id="count"
                className="input"
                inputMode="numeric"
                value={count}
                onChange={(e) => setCount(e.target.value.replace(/\D/g, "").slice(0, 3))}
                aria-invalid={error?.field === "count"}
              />
              <button type="button" onClick={() => stepCount(1)} aria-label="One more">
                +
              </button>
            </div>
            {fieldError("count")}
          </div>

          <div>
            <span className="field">Split</span>
            <div className="segmented" role="group" aria-label="Split">
              <button type="button" aria-pressed={mode === "lucky"} onClick={() => setMode("lucky")}>
                Lucky
                <small>random amounts</small>
              </button>
              <button type="button" aria-pressed={mode === "equal"} onClick={() => setMode("equal")}>
                Equal
                <small>same for everyone</small>
              </button>
            </div>
            <p className="hint" aria-live="polite">
              {each !== null && each >= UNIT_SHANNONS
                ? `About ${formatCkbShort(each)} CKB each${mode === "lucky" ? ", some get more, some less" : ""}.`
                : "Every envelope needs at least 0.01 CKB."}
            </p>
          </div>

          <div>
            <label className="field" htmlFor="name">
              Your name
            </label>
            <input
              id="name"
              className="input"
              autoComplete="given-name"
              maxLength={NAME_MAX * 2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="So they know who it's from"
              aria-invalid={error?.field === "senderName"}
            />
            {fieldError("senderName")}
          </div>

          <div>
            <label className="field" htmlFor="message">
              A message <span className="muted font-normal">(optional)</span>
            </label>
            <textarea
              id="message"
              className="input"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder={info.wish}
              aria-invalid={error?.field === "message"}
            />
            <p className="hint text-right">
              {textLength(message)}/{MESSAGE_MAX}
            </p>
            {fieldError("message")}
          </div>

          {pocketCkb !== null && (
            <fieldset>
              <legend className="field">How will you fund it?</legend>
              <div className="segmented" aria-label="Funding">
                <button type="button" aria-pressed={fundFrom === "fiber"} onClick={() => setFundFrom("fiber")}>
                  Pay a Fiber invoice
                </button>
                <button type="button" aria-pressed={fundFrom === "pocket"} onClick={() => setFundFrom("pocket")}>
                  Fund from my pocket ({pocketCkb} CKB available)
                </button>
              </div>
              {fundFrom === "pocket" && (
                <p className="hint">Funded from a Packet pocket (no new Fiber payment needed). It goes live at once.</p>
              )}
            </fieldset>
          )}

          {error && !error.field && <p className="err">{error.message}</p>}

          <button type="submit" className="btn block" disabled={busy}>
            {busy
              ? fundFrom === "pocket"
                ? "Filling it from your pocket…"
                : "Making your invoice…"
              : `Fill ${Number.isInteger(n) && n > 0 ? n : ""} envelopes`}
          </button>
        </form>
        <SiteFooter />
      </main>
    </div>
  );
}

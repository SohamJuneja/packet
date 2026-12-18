"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { SiteFooter } from "../../_ui/Footer";
import { messageFor } from "../../_ui/messages";
import { PocketLink } from "../../_ui/PocketLink";
import { TopBar } from "../../_ui/TopBar";
import { postJson } from "../../_ui/usePoll";

interface Summary {
  name: string | null;
  balanceCkb: string;
}
type State =
  | { kind: "working" }
  | { kind: "conflict"; current: Summary; incoming: Summary }
  | { kind: "error"; code: string };

/**
 * Reads the pocket token from the #fragment (never sent to the server in a URL), wipes it from the address bar,
 * and POSTs it as JSON. If this browser already has a different pocket, the person chooses; nothing is merged.
 */
export default function RestorePocket() {
  const router = useRouter();
  const token = useRef<string | null>(null);
  const started = useRef(false);
  const [state, setState] = useState<State>({ kind: "working" });
  const [busy, setBusy] = useState(false);

  async function send(keep?: "link") {
    if (!token.current) return setState({ kind: "error", code: "invalid_link" });
    setBusy(true);
    try {
      const res = await postJson<{ outcome?: string; current?: Summary; incoming?: Summary }>(
        "/api/pocket/restore",
        keep ? { token: token.current, keep } : { token: token.current },
      );
      if (res.status === 200) {
        token.current = null;
        router.replace("/pocket");
      } else if (res.body.error === "pocket_conflict" && res.body.current && res.body.incoming) {
        setState({ kind: "conflict", current: res.body.current, incoming: res.body.incoming });
      } else {
        setState({ kind: "error", code: res.body.error ?? "invalid_link" });
      }
    } catch {
      setState({ kind: "error", code: "network" });
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    token.current = window.location.hash.slice(1) || null;
    // Take the secret out of the address bar and this history entry.
    window.history.replaceState(null, "", window.location.pathname);
    void send();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="festive">
      <main className="page">
        <TopBar />
        <h1 className="display text-3xl">Your pocket link</h1>

        {state.kind === "working" && <p className="muted mt-6 text-center">Opening your pocket…</p>}

        {state.kind === "error" && (
          <div className="card mt-6 space-y-3">
            <p>{messageFor(state.code, "We couldn't open that pocket link. Please try again.")}</p>
            <Link href="/pocket" className="btn block">
              Go to my pocket
            </Link>
          </div>
        )}

        {state.kind === "conflict" && (
          <div className="mt-4 space-y-4">
            <p>This browser already has a different pocket. Which one do you want to use here?</p>
            <div className="choice-grid">
              <PocketCard title="Pocket from the link" pocket={state.incoming} />
              <PocketCard title="Pocket in this browser" pocket={state.current} />
            </div>
            <p className="muted text-sm">
              Pockets are never merged. The one you don&apos;t pick is not deleted, and its own link still opens it.
            </p>
            <PocketLink compact title="Before you switch: save this browser's pocket link" />
            <button type="button" className="btn block" disabled={busy} onClick={() => send("link")}>
              {busy ? "Switching…" : "Use the pocket from the link"}
            </button>
            <button type="button" className="btn plain block" disabled={busy} onClick={() => router.replace("/pocket")}>
              Keep this browser&apos;s pocket
            </button>
          </div>
        )}

        <SiteFooter />
      </main>
    </div>
  );
}

function PocketCard({ title, pocket }: { title: string; pocket: Summary }) {
  return (
    <div className="card text-center">
      <p className="muted text-sm">{title}</p>
      <p className="display text-2xl">{pocket.balanceCkb} CKB</p>
      {pocket.name && <p className="muted text-sm">{pocket.name}</p>}
    </div>
  );
}

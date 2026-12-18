"use client";

import { useState } from "react";
import { THANKS_MAX } from "@/lib/thanks-rules";
import { messageFor } from "../_ui/messages";
import { postJson } from "../_ui/usePoll";
import type { PacketJson } from "./_view";

/** T10: an optional thank-you to the sender, one per claim, editable for 10 minutes after it is first sent. */
export function SayThanks({ packet, onSaved }: { packet: PacketJson; onSaved: () => void }) {
  const you = packet.you.claimed ? packet.you : null;
  const [text, setText] = useState(you?.thanks ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  if (!you) return null;
  const locked = you.thanksEditableUntil !== undefined && Date.now() >= you.thanksEditableUntil;
  const length = Array.from(text.trim()).length;

  if (locked) {
    return (
      <div className="card keep-pocket mx-auto max-w-[22rem] text-left">
        <p className="muted text-sm">You said thanks:</p>
        <p className="hand">“{you.thanks}”</p>
      </div>
    );
  }

  async function send(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await postJson(`/api/packets/${packet.id}/thanks`, { thanks: text });
      if (res.status === 200) {
        setSaved(true);
        onSaved();
      } else setError(messageFor(res.body.error));
    } catch {
      setError(messageFor("network"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={send} className="card keep-pocket mx-auto max-w-[22rem] text-left">
      <label className="field" htmlFor="thanks">
        Say thanks to {packet.senderName} <span className="muted font-normal">(optional)</span>
      </label>
      <input
        id="thanks"
        className="input"
        value={text}
        autoComplete="off"
        onChange={(e) => {
          setText(e.target.value);
          setSaved(false);
        }}
        placeholder="Thank you! Dumplings on me next time."
      />
      <p className="hint text-right">
        {length}/{THANKS_MAX}
      </p>
      {error && <p className="err">{error}</p>}
      <button type="submit" className="btn plain small block" disabled={busy || length === 0 || length > THANKS_MAX}>
        {busy ? "Sending…" : saved ? "Sent ✓" : you.thanks ? "Update thanks" : "Send thanks"}
      </button>
      <p className="hint">{packet.senderName} and everyone with the link can read it. You can change it for 10 minutes.</p>
    </form>
  );
}

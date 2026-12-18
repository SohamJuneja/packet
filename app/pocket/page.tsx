"use client";

import { SiteFooter } from "../_ui/Footer";
import Link from "next/link";
import { useEffect, useState } from "react";
import { ActivityStrip } from "../_ui/ActivityStrip";
import { messageFor } from "../_ui/messages";
import { PocketLink } from "../_ui/PocketLink";
import { PassItOn } from "../_ui/PassItOn";
import { MyPackets } from "./_MyPackets";
import { TopBar } from "../_ui/TopBar";
import { postJson, usePoll } from "../_ui/usePoll";

interface Cashout {
  id: string;
  amountCkb: string;
  status: "Created" | "Inflight" | "Success" | "Failed";
  settleMs: number | null;
  shortHash: string;
  createdAt: number;
  error: string | null;
}

interface PocketJson {
  exists: boolean;
  name: string | null;
  balanceCkb: string;
  balanceShannons: string;
  history: {
    kind: "claim" | "cashout" | "cashout_reversal" | "refund" | "pocket_fund";
    amountCkb: string;
    signed: string;
    label: string;
    at: number;
  }[];
  cashouts: Cashout[];
  pending: Cashout | null;
}

export default function PocketPage() {
  const { data: pocket, refresh } = usePoll<PocketJson>("/api/pocket", 1000);
  const [tab, setTab] = useState<"demo" | "invoice">("demo");
  const [amount, setAmount] = useState("");
  const [invoice, setInvoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastId, setLastId] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  // Default the demo amount to the whole balance until the person edits it.
  useEffect(() => {
    if (pocket && !touched) setAmount(pocket.balanceCkb === "0" ? "" : pocket.balanceCkb);
  }, [pocket, touched]);

  const latest = pocket?.cashouts.find((c) => c.id === lastId) ?? pocket?.pending ?? null;
  const hasMoney = !!pocket && pocket.balanceShannons !== "0";

  async function cashOut(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const body = tab === "demo" ? { toDemoReceiver: true, amountCkb: amount.trim() } : { invoice: invoice.trim() };
      const res = await postJson<{ paymentId: string }>("/api/pocket/cashout", body);
      if (res.status === 200) {
        setLastId(res.body.paymentId);
        setInvoice("");
        setTouched(false);
      } else {
        setError(messageFor(res.body.error));
      }
    } catch {
      setError(messageFor("node_unavailable"));
    } finally {
      setBusy(false);
      void refresh();
    }
  }

  return (
    <div className="festive">
      <main className="page">
        <TopBar pocket={false} />
        <h1 className="display text-3xl">{pocket?.name ? `${pocket.name}'s pocket` : "My pocket"}</h1>

        <section className="card tilt-l mt-4 text-center">
          <p className="muted text-sm">Balance</p>
          <p className="balance">
            {pocket ? pocket.balanceCkb : "…"} <span className="text-2xl">CKB</span>
          </p>
          {pocket && !pocket.exists && (
            <p className="muted mt-2">
              Nothing here yet. When someone shares a packet with you, open it and your share lands here.
            </p>
          )}
        </section>

        {latest && <CashoutStatus cashout={latest} />}

        {pocket?.exists && (
          <section className="card mt-6">
            <h2 className="display mb-3 text-xl">Cash out</h2>
            <div className="tabs" role="tablist">
              <button type="button" role="tab" aria-selected={tab === "demo"} onClick={() => setTab("demo")}>
                Send to demo Fiber wallet
              </button>
              <button type="button" role="tab" aria-selected={tab === "invoice"} onClick={() => setTab("invoice")}>
                Paste an invoice
              </button>
            </div>
            <form onSubmit={cashOut} className="space-y-3">
              {tab === "demo" ? (
                <div>
                  <label className="field" htmlFor="amount">
                    Amount (CKB)
                  </label>
                  <input
                    id="amount"
                    className="input"
                    inputMode="decimal"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setTouched(true);
                    }}
                  />
                  <p className="hint">Packet&apos;s demo receiver node makes an invoice for this amount and the hub pays it.</p>
                </div>
              ) : (
                <div>
                  <label className="field" htmlFor="invoice">
                    Fiber invoice (testnet, with an amount)
                  </label>
                  <textarea
                    id="invoice"
                    className="input mono"
                    value={invoice}
                    onChange={(e) => setInvoice(e.target.value)}
                    placeholder="fibt1…"
                    spellCheck={false}
                  />
                  <p className="hint">
                    Your node needs a funded route to our hub. Today that means a channel to it; see{" "}
                    <Link href="/status#connect" className="link">
                      how to connect
                    </Link>
                    .
                  </p>
                </div>
              )}
              {error && <p className="err">{error}</p>}
              <button
                type="submit"
                className="btn block"
                disabled={busy || !hasMoney || !!pocket?.pending || (tab === "invoice" && !invoice.trim())}
              >
                {busy ? "Checking the route…" : pocket?.pending ? "Cash-out on its way…" : "Cash out"}
              </button>
            </form>
          </section>
        )}

        {hasMoney && !pocket?.pending && <PassItOn className="mt-6" />}

        {pocket?.exists && <PocketLink className="mt-6" />}

        <MyPackets />

        {pocket && pocket.history.length > 0 && (
          <section className="mt-6">
            <h2 className="display text-xl">History</h2>
            <ul className="history mt-2">
              {pocket.history.map((h, i) => (
                <li key={`${h.at}-${i}`}>
                  <span>
                    {h.label}
                    <span className="muted block text-xs">{new Date(h.at).toLocaleString()}</span>
                  </span>
                  <span className={h.signed.startsWith("-") ? "minus" : "plus"}>{h.signed} CKB</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!pocket?.exists && (
          <p className="mt-6 text-center">
            <Link href="/new" className="link">
              Or make a packet of your own
            </Link>
          </p>
        )}

        <ActivityStrip />
        <SiteFooter />
      </main>
    </div>
  );
}

function CashoutStatus({ cashout }: { cashout: Cashout }) {
  const pending = cashout.status === "Created" || cashout.status === "Inflight";
  return (
    <section className="card tilt-r mt-6" aria-live="polite">
      <div className="flex items-center justify-between gap-2">
        <h2 className="display text-lg">Cash-out of {cashout.amountCkb} CKB</h2>
        {pending && <span className="pill wait">On its way…</span>}
        {cashout.status === "Success" && <span className="pill ok">Arrived ✓</span>}
        {cashout.status === "Failed" && <span className="pill bad">Failed</span>}
      </div>
      <p className="muted mt-1 text-sm">
        {pending && "Paying over Fiber. This usually takes under a second."}
        {cashout.status === "Success" &&
          (cashout.settleMs !== null ? `Settled over Fiber in ${cashout.settleMs} ms.` : "Settled over Fiber.")}
        {cashout.status === "Failed" && "The payment didn't go through, so the money is back in your pocket."}
      </p>
      <p className="mono muted mt-1">payment {cashout.shortHash}</p>
    </section>
  );
}

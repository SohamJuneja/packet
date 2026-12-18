import type { Metadata } from "next";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { fiberMode } from "@/lib/fiber/nodes";
import { fiberStats, settleSentence } from "@/lib/stats";
import { telegramConfig } from "@/lib/telegram";
import { TELEGRAM_HOW_LINE } from "@/lib/telegram-copy";
import { SiteFooter } from "../_ui/Footer";
import { TopBar } from "../_ui/TopBar";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "How Packet uses Fiber",
  description: "Funding and cash-outs are real Fiber testnet payments. Live numbers from Packet's own database.",
};

export default function HowPage() {
  const stats = fiberStats(getDb());
  const mock = fiberMode() === "mock";
  const telegram = telegramConfig() !== null;
  const ms = (v: number | null) => (v === null ? "–" : `${v.toLocaleString("en-US")} ms`);

  return (
    <div className="festive">
      <main className="page">
        <TopBar />
        <h1 className="display mt-2 text-[2rem]">How Packet uses Fiber</h1>
        <p className="muted mt-1">Lucky money for a group chat: one payment in, a share for everyone, cash out over Fiber.</p>

        <section className="card mt-5">
          <FlowDiagram />
        </section>

        <section className="mt-6">
          <h2 className="display text-xl">Live from our database</h2>
          <p className="muted text-sm">
            Refreshed every 10 seconds.{" "}
            {mock && <b>This server runs in mock mode, so these payments are simulated.</b>}
          </p>
          <div className="stat-grid mt-3">
            <Stat value={stats.packetsFunded.toLocaleString("en-US")} label="packets funded over Fiber" />
            <Stat value={stats.sharesOpened.toLocaleString("en-US")} label="shares opened" />
            <Stat value={stats.paymentsSettled.toLocaleString("en-US")} label="Fiber payments settled" />
            <Stat value={stats.packetsPassedOn.toLocaleString("en-US")} label="packets passed on (from a pocket, no new Fiber payment)" />
            <Stat
              value={stats.openersPassedOn.toLocaleString("en-US")}
              label="openers who later sent a packet"
              hint="includes packets funded over Fiber or from a pocket"
            />
            <Stat value={`${stats.ckbMoved} CKB`} label="moved through Fiber" />
            <Stat value={ms(stats.medianSettleMs)} label="median settle time" />
            <Stat value={ms(stats.p95SettleMs)} label={`p95 settle time (${stats.settleSamples} timed)`} />
          </div>
        </section>

        <section className="card tilt-l prose mt-6 text-[0.95rem] leading-snug">
          <h2 className="display mb-2 text-xl">What is real and what is not</h2>
          <p>
            <b>Real:</b> funding a packet and cashing out are Fiber payments on CKB testnet. The sender pays one Fiber
            invoice to our hub node, and every cash-out is a Fiber payment from the hub to a Fiber invoice.
          </p>
          <p>
            <b>Not a payment:</b> opening a packet credits a pocket in our own ledger. It is custodial, like a Cashu
            mint, and not a Fiber payment per share. That is what lets someone with no wallet open it in a tap.
          </p>
          {telegram && (
            <p data-testid="telegram-line">
              <b>Telegram:</b> {TELEGRAM_HOW_LINE}
            </p>
          )}
          <p>
            <b>The demo wallets</b> are our own sender and receiver nodes, so judges can try it without a Fiber wallet.
          </p>
          <p>
            <b>Who else can pay and be paid:</b> funding and cash-outs work with any Fiber node that has a funded route
            to our hub. Today that means our demo wallets, or a node that opens a channel to our hub. The hub&apos;s
            pubkey and address are on <Link href="/status#connect" className="link">the status page</Link>. The hub is
            not yet connected to the public testnet graph.
          </p>
        </section>

        <section className="card tilt-r prose mt-6 text-[0.95rem] leading-snug">
          <h2 className="display mb-2 text-xl">Why Fiber</h2>
          <p>
            On CKB layer 1, every person who receives needs a wallet first, and every claim is its own on-chain
            transaction with its own cell (at least 61 CKB). In a real group most people have no wallet, and a stream
            with 500 viewers would mean 500 transactions. With Fiber the sender pays once, in about 70 ms, and nobody
            needs a wallet until they choose to cash out.
          </p>
          <p>{settleSentence(stats, mock)}</p>
        </section>

        <p className="mt-6 text-center">
          <Link href="/new" className="link">
            Make a Packet
          </Link>
        </p>

        <SiteFooter />
      </main>
    </div>
  );
}

function Stat({ value, label, hint }: { value: string; label: string; hint?: string }) {
  return (
    <div className="stat">
      <b>{value}</b>
      <span>{label}</span>
      {hint && <small className="hint block">{hint}</small>}
    </div>
  );
}

const INK = "#2B1B17";
const REAL = "#1F7A4D";
const SOFT = "#6B5048";

function FlowDiagram() {
  return (
    <svg
      className="diagram"
      viewBox="0 0 360 520"
      role="img"
      aria-labelledby="flow-title flow-desc"
      fontFamily="ui-rounded, 'Segoe UI', system-ui, sans-serif"
    >
      <title id="flow-title">How money moves through Packet</title>
      <desc id="flow-desc">
        The sender&apos;s wallet pays one Fiber invoice to the Packet hub node. The packet is split into shares. Opening a
        share credits a pocket in Packet&apos;s ledger. A pocket cashes out with a Fiber payment from the hub to a Fiber
        invoice.
      </desc>
      <defs>
        <marker id="arrow-real" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill={REAL} />
        </marker>
        <marker id="arrow-ledger" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" fill={SOFT} />
        </marker>
      </defs>

      {/* 1. sender wallet */}
      <Box y={8} title="Sender's wallet" sub="a node linked to our hub" />
      <line x1="180" y1="60" x2="180" y2="104" stroke={REAL} strokeWidth="3.5" markerEnd="url(#arrow-real)" />
      <Label y={80} lines={["① pays one Fiber invoice"]} color={REAL} />

      {/* 2. hub */}
      <Box y={108} title="Packet hub" sub="our Fiber node" fill="#C8102E" text="#FFF8EC" />
      <line x1="180" y1="160" x2="180" y2="198" stroke={SOFT} strokeWidth="2.5" strokeDasharray="6 5" markerEnd="url(#arrow-ledger)" />
      <Label y={174} lines={["② split into shares", "(secret + CKB block)"]} color={SOFT} />

      {/* shares */}
      {[0, 1, 2, 3].map((i) => (
        <MiniEnvelope key={i} x={96 + i * 44} y={204} />
      ))}
      <line x1="180" y1="256" x2="180" y2="296" stroke={SOFT} strokeWidth="2.5" strokeDasharray="6 5" markerEnd="url(#arrow-ledger)" />
      <Label y={272} lines={["③ tap to open:", "credit in our ledger"]} color={SOFT} />

      {/* pockets */}
      <rect x="50" y="300" width="260" height="56" rx="12" fill="#FFFAF0" stroke={INK} strokeWidth="2" strokeDasharray="7 5" />
      <text x="180" y="324" textAnchor="middle" fontSize="15" fontWeight="700" fill={INK}>
        Pockets
      </text>
      <text x="180" y="343" textAnchor="middle" fontSize="11.5" fill={SOFT}>
        balances in Packet&apos;s ledger (custodial)
      </text>
      <line x1="180" y1="358" x2="180" y2="404" stroke={REAL} strokeWidth="3.5" markerEnd="url(#arrow-real)" />
      <Label y={374} lines={["④ cash out: the hub", "pays a Fiber invoice"]} color={REAL} />

      {/* the invoice being paid */}
      <Box y={408} title="A Fiber invoice" sub="on a node linked to our hub" />

      {/* legend */}
      <line x1="40" y1="492" x2="72" y2="492" stroke={REAL} strokeWidth="3.5" />
      <text x="78" y="496" fontSize="11.5" fill={INK}>
        real Fiber testnet payment
      </text>
      <line x1="232" y1="492" x2="262" y2="492" stroke={SOFT} strokeWidth="2.5" strokeDasharray="6 5" />
      <text x="268" y="496" fontSize="11.5" fill={INK}>
        ledger only
      </text>
    </svg>
  );
}

function Box({ y, title, sub, fill = "#FFFAF0", text = INK }: { y: number; title: string; sub: string; fill?: string; text?: string }) {
  return (
    <g>
      <rect x="92" y={y + 3} width="180" height="50" rx="12" fill={INK} />
      <rect x="88" y={y} width="180" height="50" rx="12" fill={fill} stroke={INK} strokeWidth="2" />
      <text x="178" y={y + 22} textAnchor="middle" fontSize="15" fontWeight="700" fill={text}>
        {title}
      </text>
      <text x="178" y={y + 39} textAnchor="middle" fontSize="11.5" fill={text} opacity="0.85">
        {sub}
      </text>
    </g>
  );
}

function Label({ y, lines, color }: { y: number; lines: string[]; color: string }) {
  return (
    <text x="192" y={y} fontSize="11.5" fontWeight="650" fill={color}>
      {lines.map((line, i) => (
        <tspan key={i} x="192" dy={i === 0 ? 0 : 14}>
          {line}
        </tspan>
      ))}
    </text>
  );
}

function MiniEnvelope({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <rect x="0" y="0" width="32" height="46" rx="4" fill="#C8102E" stroke={INK} strokeWidth="2" />
      <path d="M0,6 L16,20 L32,6" fill="none" stroke="#F2C14E" strokeWidth="2.2" />
      <circle cx="16" cy="20" r="3.4" fill="#F2C14E" />
    </g>
  );
}

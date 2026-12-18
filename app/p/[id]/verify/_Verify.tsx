"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { verifySplit, type VerifyResult } from "@/lib/fair";
import { formatCkb } from "@/lib/money";
import { SiteFooter } from "../../../_ui/Footer";
import { themeVars } from "../../../_ui/themes";
import { TopBar } from "../../../_ui/TopBar";
import { usePoll } from "../../../_ui/usePoll";
import type { PacketJson } from "../../_view";

/**
 * /p/:id/verify: recomputes the split IN THE BROWSER with the same lib/split.ts and lib/fair.ts the server used,
 * from the public JSON only (commit, block, revealed secret, shares in order).
 */
export default function VerifySplit() {
  const { id } = useParams<{ id: string }>();
  const { data: packet, httpStatus } = usePoll<PacketJson>(`/api/packets/${id}`, 3000);
  const [result, setResult] = useState<VerifyResult | null>(null);

  if (!packet) {
    return (
      <Shell>
        <p className="muted mt-10 text-center">{httpStatus === 404 ? "No packet here." : "Loading…"}</p>
      </Shell>
    );
  }

  const fair = packet.fair;
  const canVerify = fair.revealed && fair.seedSecret !== null && fair.shares !== null;

  function runVerify() {
    if (!packet || !fair.seedSecret || !fair.shares) return;
    setResult(
      verifySplit({
        seedCommit: packet.seedCommit,
        seedSecret: fair.seedSecret,
        version: fair.version,
        blockHash: fair.blockHash,
        totalShannons: BigInt(fair.totalShannons),
        count: packet.count,
        mode: packet.splitMode,
        shares: fair.shares.map((s) => BigInt(s.amountShannons)),
      }),
    );
  }

  return (
    <Shell theme={packet.theme}>
      <h1 className="display mt-2 text-[1.9rem]">Check the split was fair</h1>
      <p className="muted mt-1">
        {packet.senderName}&apos;s {packet.totalCkb} CKB packet for {packet.count}, {packet.splitMode === "lucky" ? "lucky" : "equal"} split
      </p>

      <section className="card prose mt-5 text-[0.95rem] leading-snug">
        <p>
          Before anyone could open this packet, Packet published a fingerprint (the seed commit) of a secret it had
          picked.
        </p>
        <p>
          When the packet was paid, that secret was mixed with the newest block on the CKB testnet, which nobody could
          know in advance, and the result decided how the money was cut.
        </p>
        <p>
          Once every envelope is opened or the packet expires, the secret is shown here, so your own browser can check
          the fingerprint and cut the shares again.
        </p>
      </section>

      <section className="card mt-5">
        <dl className="facts">
          <dt>Seed commit</dt>
          <dd className="mono">{packet.seedCommit}</dd>
          <dt>CKB block</dt>
          <dd>
            {fair.blockHash && fair.explorerUrl ? (
              <>
                <a href={fair.explorerUrl} target="_blank" rel="noreferrer" className="link">
                  #{Number(fair.blockNumber).toLocaleString("en-US")}
                </a>
                <div className="mono mt-1">{fair.blockHash}</div>
              </>
            ) : packet.fundedAt === null ? (
              <span className="muted">Chosen when the packet is paid.</span>
            ) : (
              <span className="muted">
                Not anchored: this packet was paid before anchoring existed, or the CKB node did not answer in time. Its
                seed is the secret alone.
              </span>
            )}
          </dd>
          <dt>Secret</dt>
          <dd>
            {fair.seedSecret ? (
              <span className="mono">{fair.seedSecret}</span>
            ) : (
              <span className="muted">Shown once every envelope is opened or the packet expires.</span>
            )}
          </dd>
        </dl>
      </section>

      {packet.fundedAt === null ? (
        <p className="muted mt-5 text-center">This packet was never paid, so there is no split to check.</p>
      ) : canVerify ? (
        <button type="button" className="btn block mt-5" onClick={runVerify}>
          {result ? "Verify again" : "Verify"}
        </button>
      ) : (
        <p className="hint mt-5 text-center">
          {packet.openedCount} of {packet.count} opened. The Verify button appears when the packet is finished.
        </p>
      )}

      {result && fair.shares && (
        <section className="card mt-5" aria-live="polite">
          <h2 className="display mb-3 text-xl">{result.ok ? "Everything checks out" : "Something does not match"}</h2>
          <ul className="checks">
            {result.lines.map((line) => (
              <li key={line.id} className={line.ok ? "ok" : "bad"}>
                <span className="mark" aria-label={line.ok ? "pass" : "fail"}>
                  {line.ok ? "✓" : "✗"}
                </span>
                <span>{line.label}</span>
              </li>
            ))}
          </ul>
          <table className="shares mt-4">
            <thead>
              <tr>
                <th>#</th>
                <th className="num">Your browser</th>
                <th className="num">Handed out</th>
                <th>Went to</th>
              </tr>
            </thead>
            <tbody>
              {fair.shares.map((share, i) => {
                const mine = result.expected[i];
                const same = mine !== undefined && mine === BigInt(share.amountShannons);
                return (
                  <tr key={i} className={same ? "" : "diff"}>
                    <td>{i + 1}</td>
                    <td className="num">{mine === undefined ? "–" : formatCkb(mine)}</td>
                    <td className="num">{share.amountCkb}</td>
                    <td>{share.state === "opened" ? share.name : share.state === "returned" ? "returned to sender" : "unopened"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}

      <p className="mt-6 text-center">
        <Link href={`/p/${packet.id}`} className="link">
          Back to the packet
        </Link>
      </p>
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

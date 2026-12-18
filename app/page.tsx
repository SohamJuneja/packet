import Link from "next/link";
import { TESTNET_LINE } from "@/lib/testnet-copy";
import { THEMES } from "@/lib/validate";
import { Envelope } from "./_ui/Envelope";
import { SiteFooter } from "./_ui/Footer";
import { TopBar } from "./_ui/TopBar";

export default function Home() {
  return (
    <div className="festive">
      <main className="page">
        <TopBar />

        <div className="hero-stack" aria-hidden>
          {THEMES.map((t) => (
            <Envelope key={t} theme={t} />
          ))}
        </div>

        <h1 className="display text-center text-[2.1rem]">
          Drop lucky money into any group chat. Everyone gets paid in a second, no wallet needed.
        </h1>
        <p className="testnet-note mt-2 text-center">{TESTNET_LINE}</p>

        <div className="mt-7 flex flex-col items-center gap-3">
          <Link href="/new" className="btn block text-lg">
            Make a Packet
          </Link>
          <p className="hand muted text-center">Any occasion · Hongbao · Shagun · Duit Raya · Lì xì</p>
        </div>

        <section className="card tilt-r mt-8">
          <h2 className="display mb-3 text-xl">How it works</h2>
          <ol className="steps">
            <li>
              <span>
                <b>Fill it.</b> Pick an envelope, a total and how many people. Pay one Fiber invoice.
              </span>
            </li>
            <li>
              <span>
                <b>Share the link</b> in Telegram, WhatsApp, anywhere.
              </span>
            </li>
            <li>
              <span>
                <b>Tap to tear it open.</b> Each person gets a share in about a second, then cashes out over Fiber.
              </span>
            </li>
          </ol>
        </section>

        <p className="mt-6 text-center">
          <Link href="/how" className="link">
            How Packet uses Fiber
          </Link>
        </p>

        <SiteFooter />
      </main>
    </div>
  );
}

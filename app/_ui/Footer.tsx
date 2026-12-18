import Link from "next/link";

/** Shown at the bottom of every festive page. */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <p>Built for Show Me the Use Case on Fiber testnet. Funding and cash-outs are real Fiber payments.</p>
      <p className="site-footer-links">
        <Link href="/how">How Packet uses Fiber</Link>
        <span aria-hidden> · </span>
        <Link href="/status">Node status</Link>
      </p>
    </footer>
  );
}

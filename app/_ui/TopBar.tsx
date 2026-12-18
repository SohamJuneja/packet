import Link from "next/link";

export function TopBar({ pocket = true }: { pocket?: boolean }) {
  return (
    <header className="topbar">
      <Link href="/" className="wordmark" aria-label="Packet home">
        <svg viewBox="0 0 20 30" aria-hidden>
          <rect x="1" y="1" width="18" height="28" rx="2" fill="#C8102E" stroke="#2B1B17" strokeWidth="1.5" />
          <path d="M1,4 L10,13 L19,4" fill="none" stroke="#F2C14E" strokeWidth="1.8" />
          <circle cx="10" cy="13" r="2.4" fill="#F2C14E" />
        </svg>
        Packet
      </Link>
      {pocket && (
        <nav className="flex items-center gap-3">
          <Link href="/pocket#my-packets" className="link text-sm font-bold">
            My packets
          </Link>
          <Link href="/pocket" className="pocket-link">
            My pocket
          </Link>
        </nav>
      )}
    </header>
  );
}

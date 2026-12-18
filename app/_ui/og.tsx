import type { Theme } from "@/lib/validate";
import { THEME_INFO } from "./themes";

/** Shared drawing for the Open Graph images (next/og: flexbox only, inline SVG allowed). */

export const OG_SIZE = { width: 1200, height: 630 };

export function OgEnvelope({ theme, width, rotate = 0 }: { theme: Theme; width: number; rotate?: number }) {
  const t = THEME_INFO[theme];
  const height = Math.round(width * 1.42);
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 200 284"
      style={{ transform: `rotate(${rotate}deg)` }}
    >
      <rect x="4" y="4" width="192" height="276" rx="14" fill={t.body} stroke="#2B1B17" strokeWidth="6" />
      <path d="M4,30 L100,128 L196,30 L196,18 Q196,4 182,4 L18,4 Q4,4 4,18 Z" fill={t.deep} stroke="#2B1B17" strokeWidth="6" />
      <circle cx="100" cy="128" r="22" fill={t.accent} stroke="#2B1B17" strokeWidth="5" />
      <rect x="90" y="118" width="20" height="20" rx="3" fill="none" stroke={t.body} strokeWidth="4" />
      <rect x="26" y="168" width="148" height="88" rx="10" fill="none" stroke={t.accent} strokeWidth="4" strokeDasharray="10 8" />
    </svg>
  );
}

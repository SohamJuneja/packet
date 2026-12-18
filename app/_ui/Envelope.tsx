"use client";

import { useId } from "react";
import type { Theme } from "@/lib/validate";
import { THEME_INFO } from "./themes";

/**
 * A hand-drawn style envelope, drawn from scratch: slightly wobbly outline, stitched trim, a flap with a seal,
 * and one motif per theme (coin, marigold, ketupat, apricot blossom). `part` clips it along a zig-zag tear line
 * so the open animation can rip the top strip off.
 */

const TEAR = Array.from({ length: 21 }, (_, i) => `${i * 10},${i % 2 === 0 ? 47 : 56}`);
const STRIP_CLIP = `M-5,-5 L205,-5 L205,47 ${[...TEAR].reverse().map((p) => `L${p}`).join(" ")} L-5,47 Z`;
const BODY_CLIP = `M-5,305 L205,305 L205,47 ${[...TEAR].reverse().map((p) => `L${p}`).join(" ")} L-5,47 Z`;

export function Envelope({
  theme,
  part = "whole",
  className,
  title,
  occasion,
}: {
  theme: Theme;
  part?: "whole" | "strip" | "body";
  className?: string;
  title?: string;
  /** T9.3: optional label drawn on a small ribbon across the lower envelope (React escapes it: text only). */
  occasion?: string | null;
}) {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const t = THEME_INFO[theme];
  const clip = part === "strip" ? STRIP_CLIP : part === "body" ? BODY_CLIP : null;

  return (
    <svg
      viewBox="0 0 200 300"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      overflow="visible"
    >
      {title && <title>{title}</title>}
      <defs>
        <filter id={`rough-${uid}`} x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.035" numOctaves="2" seed="7" />
          <feDisplacementMap in="SourceGraphic" scale="2.6" />
        </filter>
        <pattern id={`dots-${uid}`} width="14" height="14" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
          <circle cx="3" cy="3" r="1.3" fill={t.deep} opacity="0.35" />
        </pattern>
        {clip && (
          <clipPath id={`clip-${uid}`}>
            <path d={clip} />
          </clipPath>
        )}
      </defs>

      <g clipPath={clip ? `url(#clip-${uid})` : undefined} filter={`url(#rough-${uid})`}>
        {/* paper */}
        <path d="M11,6 Q100,1 190,7 Q197,150 193,293 Q101,299 8,294 Q3,152 11,6 Z" fill={t.body} />
        <path d="M11,6 Q100,1 190,7 Q197,150 193,293 Q101,299 8,294 Q3,152 11,6 Z" fill={`url(#dots-${uid})`} />
        {/* stitched trim */}
        <path
          d="M20,16 Q100,12 181,17 Q186,150 183,283 Q101,288 18,284 Q14,152 20,16 Z"
          fill="none"
          stroke={t.accent}
          strokeWidth="2"
          strokeDasharray="5 5"
          strokeLinecap="round"
        />
        <Motif theme={theme} />
        {/* flap */}
        <path d="M9,8 Q100,3 191,9 L191,34 Q150,92 100,120 Q50,92 9,34 Z" fill={t.deep} />
        <path d="M9,34 Q50,92 100,120 Q150,92 191,34" fill="none" stroke={t.accent} strokeWidth="2.5" strokeLinecap="round" />
        {/* seal */}
        <circle cx="100" cy="120" r="16" fill={t.accent} stroke={t.deep} strokeWidth="2" />
        <path d="M100,109 L103,117 L111,120 L103,123 L100,131 L97,123 L89,120 L97,117 Z" fill={t.deep} />
        {/* tear guide */}
        {part === "whole" ? null : (
          <polyline points={TEAR.join(" ")} fill="none" stroke={t.accent} strokeWidth="1" strokeDasharray="2 3" opacity="0.7" />
        )}
      </g>
      {occasion && part !== "strip" && <OccasionRibbon text={occasion} theme={theme} />}
    </svg>
  );
}

/** A notched ribbon across the lower envelope with the occasion on it. Long labels are squeezed to fit. */
function OccasionRibbon({ text, theme }: { text: string; theme: Theme }) {
  const t = THEME_INFO[theme];
  const long = Array.from(text).length > 15;
  return (
    <g className="occasion-ribbon">
      <path d="M2,252 L198,252 L188,265 L198,278 L2,278 L12,265 Z" fill="#FFFAF0" stroke={t.deep} strokeWidth="2" />
      <text
        x="100"
        y="270"
        textAnchor="middle"
        fontSize="14"
        fontWeight="700"
        fill={t.deep}
        fontFamily="ui-rounded, 'Segoe UI', system-ui, sans-serif"
        {...(long ? { textLength: 160, lengthAdjust: "spacingAndGlyphs" } : {})}
      >
        {text}
      </text>
    </g>
  );
}

function Motif({ theme }: { theme: Theme }) {
  const t = THEME_INFO[theme];
  switch (theme) {
    case "any":
      return (
        <g>
          {/* a gift ribbon tied round the envelope, with a bow and two tails */}
          <rect x="91" y="110" width="18" height="184" fill={t.accent} />
          <rect x="10" y="196" width="182" height="18" fill={t.accent} />
          <path d="M100,205 C78,176 50,180 58,200 C64,216 86,214 100,205 Z" fill={t.accent} stroke={t.deep} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M100,205 C122,176 150,180 142,200 C136,216 114,214 100,205 Z" fill={t.accent} stroke={t.deep} strokeWidth="2.5" strokeLinejoin="round" />
          <path d="M96,210 L80,244 L88,240 L92,249 Z" fill={t.accent} stroke={t.deep} strokeWidth="2" strokeLinejoin="round" />
          <path d="M104,210 L120,244 L112,240 L108,249 Z" fill={t.accent} stroke={t.deep} strokeWidth="2" strokeLinejoin="round" />
          <circle cx="100" cy="205" r="8" fill={t.accent} stroke={t.deep} strokeWidth="2.5" />
          <path d="M70,192 q6,4 12,2 M118,194 q6,2 12,-2" stroke={t.deep} strokeWidth="1.5" fill="none" opacity="0.5" />
        </g>
      );
    case "hongbao":
      return (
        <g>
          {/* a square-holed coin with ribbon tassel and two cloud curls */}
          <circle cx="100" cy="205" r="32" fill="none" stroke={t.accent} strokeWidth="6" />
          <circle cx="100" cy="205" r="22" fill="none" stroke={t.accent} strokeWidth="1.5" strokeDasharray="3 3" />
          <rect x="90" y="195" width="20" height="20" fill="none" stroke={t.accent} strokeWidth="5" transform="rotate(2 100 205)" />
          <path d="M100,237 q-4,14 2,26 M100,237 q6,14 -1,28" stroke={t.accent} strokeWidth="2.5" fill="none" strokeLinecap="round" />
          <path d="M34,262 q-8,-12 4,-16 q12,-2 8,10 q-4,6 -10,0" stroke={t.accent} strokeWidth="2.5" fill="none" strokeLinecap="round" />
          <path d="M158,158 q-8,-12 4,-16 q12,-2 8,10 q-4,6 -10,0" stroke={t.accent} strokeWidth="2.5" fill="none" strokeLinecap="round" />
        </g>
      );
    case "shagun":
      return (
        <g>
          {/* marigold inside a ring of rangoli dots, with a small diya below */}
          {Array.from({ length: 12 }, (_, i) => (
            <ellipse key={i} cx="100" cy="184" rx="7" ry="17" fill={t.accent} opacity={i % 2 ? 0.85 : 1} transform={`rotate(${i * 30} 100 200)`} />
          ))}
          <circle cx="100" cy="200" r="9" fill={t.deep} stroke={t.accent} strokeWidth="2" />
          {Array.from({ length: 18 }, (_, i) => {
            const a = (i / 18) * Math.PI * 2;
            return <circle key={i} cx={100 + Math.cos(a) * 44} cy={200 + Math.sin(a) * 44} r="2.2" fill={t.accent} />;
          })}
          <path d="M80,262 q20,16 40,0 q-6,10 -20,10 q-14,0 -20,-10 Z" fill={t.accent} />
          <path d="M100,250 q-5,-7 0,-14 q5,7 0,14 Z" fill="#FFD9A0" />
        </g>
      );
    case "duitraya":
      return (
        <g>
          {/* woven ketupat with ribbon tails, and a crescent with a star */}
          <g transform="rotate(45 100 205)">
            <rect x="76" y="181" width="48" height="48" rx="4" fill={t.accent} />
            {[0, 1, 2].map((i) => (
              <g key={i} stroke={t.deep} strokeWidth="2.5" opacity="0.55">
                <line x1={88 + i * 12} y1="183" x2={88 + i * 12} y2="227" />
                <line x1="78" y1={193 + i * 12} x2="122" y2={193 + i * 12} />
              </g>
            ))}
          </g>
          <path d="M100,240 q-10,14 -4,30 M100,240 q10,12 6,30" stroke={t.accent} strokeWidth="3" fill="none" strokeLinecap="round" />
          <path d="M160,148 a16,16 0 1,0 6,26 a12,12 0 1,1 -6,-26 Z" fill={t.accent} />
          <path d="M44,250 l3,7 7,1 -5,5 1,7 -6,-3 -6,3 1,-7 -5,-5 7,-1 Z" fill={t.accent} />
        </g>
      );
    case "lixi":
      return (
        <g>
          {/* apricot blossoms on a branch */}
          <path d="M30,270 q40,-30 70,-60 q20,-20 60,-40" stroke={t.deep} strokeWidth="5" fill="none" strokeLinecap="round" />
          <Blossom cx={100} cy={205} r={14} petal={t.accent} heart={t.body} />
          <Blossom cx={150} cy={172} r={9} petal={t.accent} heart={t.body} />
          <Blossom cx={56} cy={250} r={8} petal={t.accent} heart={t.body} />
          <circle cx="128" cy="196" r="4" fill={t.accent} />
          <circle cx="76" cy="232" r="3.5" fill={t.accent} />
        </g>
      );
  }
}

function Blossom({ cx, cy, r, petal, heart }: { cx: number; cy: number; r: number; petal: string; heart: string }) {
  return (
    <g>
      {Array.from({ length: 5 }, (_, i) => {
        const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
        return <circle key={i} cx={cx + Math.cos(a) * r} cy={cy + Math.sin(a) * r} r={r * 0.78} fill={petal} />;
      })}
      <circle cx={cx} cy={cy} r={r * 0.45} fill={heart} />
      <circle cx={cx} cy={cy} r={r * 0.18} fill={petal} />
    </g>
  );
}

/** A small crown for the luckiest opener. */
export function Crown({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 18" className={className} aria-label="luckiest">
      <path d="M2,15 L4,5 L9,10 L12,2 L15,10 L20,5 L22,15 Z" fill="#F2C14E" stroke="#8A5A00" strokeWidth="1.3" strokeLinejoin="round" />
      <circle cx="12" cy="2.5" r="1.6" fill="#C8102E" />
    </svg>
  );
}

import {
  MAX_COUNT,
  MAX_TOTAL_SHANNONS,
  MIN_COUNT,
  MIN_TOTAL_SHANNONS,
  UNIT_SHANNONS,
  parseCkbInput,
} from "./money";
import type { SplitMode } from "./split";

/** Input rules for a new packet. Shared by the API (authoritative) and the /new form (hints only). */

/** "any" (Any occasion, T9.3) is listed first in the picker. */
export const THEMES = ["any", "hongbao", "shagun", "duitraya", "lixi"] as const;
export type Theme = (typeof THEMES)[number];
export const SPLIT_MODES: readonly SplitMode[] = ["lucky", "equal"];

export const NAME_MAX = 40;
export const MESSAGE_MAX = 120;
export const OCCASION_MAX = 24;

export interface NewPacket {
  theme: Theme;
  senderName: string;
  message: string;
  totalShannons: bigint;
  count: number;
  splitMode: SplitMode;
  /** Optional label such as "Birthday" (T9.3). Absent when not given. */
  occasion?: string;
}

export type Invalid = { ok: false; field: string; message: string };
export type Validated<T> = { ok: true; value: T } | Invalid;

/** Trims, collapses inner whitespace runs, drops control characters. Length is counted in code points. */
export function cleanText(input: unknown): string | null {
  if (typeof input !== "string") return null;
  // eslint-disable-next-line no-control-regex
  return input.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
}

export function textLength(s: string): number {
  return Array.from(s).length;
}

export function validateName(input: unknown, field = "name"): Validated<string> {
  const name = cleanText(input);
  if (name === null || textLength(name) < 1) return { ok: false, field, message: "Please enter a name." };
  if (textLength(name) > NAME_MAX) return { ok: false, field, message: `Names are at most ${NAME_MAX} characters.` };
  return { ok: true, value: name };
}

/**
 * The optional occasion label: control characters stripped (cleanText), at most OCCASION_MAX code points.
 * Missing, null or blank means no occasion (value null). Always rendered as text, never as HTML.
 */
export function validateOccasion(input: unknown): Validated<string | null> {
  if (input === undefined || input === null) return { ok: true, value: null };
  const occasion = cleanText(input);
  if (occasion === null) return { ok: false, field: "occasion", message: "The occasion must be text." };
  if (occasion === "") return { ok: true, value: null };
  if (textLength(occasion) > OCCASION_MAX) {
    return { ok: false, field: "occasion", message: `Occasions are at most ${OCCASION_MAX} characters.` };
  }
  return { ok: true, value: occasion };
}

/** Accepts a CKB amount as a decimal string ("88.5") or a whole number. Never a fractional JS number. */
export function totalFromInput(input: unknown): bigint | null {
  if (typeof input === "number") return Number.isSafeInteger(input) && input >= 0 ? BigInt(input) * 100_000_000n : null;
  if (typeof input === "string") return parseCkbInput(input);
  return null;
}

export function validateNewPacket(body: unknown): Validated<NewPacket> {
  const b = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;

  const theme = b.theme;
  if (typeof theme !== "string" || !(THEMES as readonly string[]).includes(theme)) {
    return { ok: false, field: "theme", message: "Pick one of the envelope designs." };
  }

  const splitMode = b.splitMode ?? "lucky";
  if (typeof splitMode !== "string" || !(SPLIT_MODES as readonly string[]).includes(splitMode)) {
    return { ok: false, field: "splitMode", message: "Split must be lucky or equal." };
  }

  const count = typeof b.count === "string" && /^\d+$/.test(b.count) ? Number(b.count) : b.count;
  if (typeof count !== "number" || !Number.isSafeInteger(count) || count < MIN_COUNT || count > MAX_COUNT) {
    return { ok: false, field: "count", message: `Between ${MIN_COUNT} and ${MAX_COUNT} envelopes.` };
  }

  const total = totalFromInput(b.totalCkb);
  if (total === null) return { ok: false, field: "totalCkb", message: "Enter an amount in CKB, like 88 or 88.5." };
  if (total < MIN_TOTAL_SHANNONS || total > MAX_TOTAL_SHANNONS) {
    return { ok: false, field: "totalCkb", message: "The total must be between 1 and 10,000 CKB." };
  }
  if (total % UNIT_SHANNONS !== 0n) {
    return { ok: false, field: "totalCkb", message: "Use at most 2 decimals (0.01 CKB steps)." };
  }
  if (total < BigInt(count) * UNIT_SHANNONS) {
    return { ok: false, field: "totalCkb", message: "Every envelope needs at least 0.01 CKB." };
  }

  const senderName = validateName(b.senderName, "senderName");
  if (!senderName.ok) return senderName;

  const message = b.message === undefined || b.message === null ? "" : cleanText(b.message);
  if (message === null) return { ok: false, field: "message", message: "The message must be text." };
  if (textLength(message) > MESSAGE_MAX) {
    return { ok: false, field: "message", message: `Messages are at most ${MESSAGE_MAX} characters.` };
  }

  const occasion = validateOccasion(b.occasion);
  if (!occasion.ok) return occasion;

  return {
    ok: true,
    value: {
      theme: theme as Theme,
      senderName: senderName.value,
      message,
      totalShannons: total,
      count,
      splitMode: splitMode as SplitMode,
      ...(occasion.value !== null ? { occasion: occasion.value } : {}),
    },
  };
}

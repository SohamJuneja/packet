import "server-only";
import { immediate, type Deps } from "./deps";
import { TOKEN_RE, sha256Hex } from "./ids";
import { THANKS_EDIT_MS, THANKS_MAX } from "./thanks-rules";
import { cleanText, textLength, type Validated } from "./validate";

/** Plain text: control characters stripped and whitespace collapsed (cleanText), 1 to 60 code points. */
export function validateThanks(input: unknown): Validated<string> {
  const text = cleanText(input);
  if (text === null || textLength(text) < 1) return { ok: false, field: "thanks", message: "Write a short thank-you." };
  if (textLength(text) > THANKS_MAX) return { ok: false, field: "thanks", message: `Thank-you notes are at most ${THANKS_MAX} characters.` };
  return { ok: true, value: text };
}

export type ThanksResult =
  | { ok: true; thanks: string; editableUntil: number }
  | { ok: false; code: "invalid_thanks" | "not_claimed" | "thanks_locked" };

/**
 * One note per claim: it lives on the claim row of (packet, this pocket). The first save starts a 10 minute
 * window in which it can be changed; after that it is fixed.
 */
export function sayThanks(deps: Deps, packetId: string, pocketToken: string | undefined, input: unknown): ThanksResult {
  const text = validateThanks(input);
  if (!text.ok) return { ok: false, code: "invalid_thanks" };
  const pocketId = pocketToken && TOKEN_RE.test(pocketToken) ? sha256Hex(pocketToken) : null;
  if (!pocketId) return { ok: false, code: "not_claimed" };
  return immediate(deps.db, (): ThanksResult => {
    const claim = deps.db
      .prepare("SELECT id, thanks_at FROM claims WHERE packet_id = ? AND pocket_id = ?")
      .get(packetId, pocketId) as { id: number; thanks_at: number | null } | undefined;
    if (!claim) return { ok: false, code: "not_claimed" };
    const at = deps.now();
    if (claim.thanks_at !== null && at - claim.thanks_at >= THANKS_EDIT_MS) return { ok: false, code: "thanks_locked" };
    const first = claim.thanks_at ?? at;
    deps.db.prepare("UPDATE claims SET thanks = ?, thanks_at = ? WHERE id = ?").run(text.value, first, claim.id);
    return { ok: true, thanks: text.value, editableUntil: first + THANKS_EDIT_MS };
  });
}

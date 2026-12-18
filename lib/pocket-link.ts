import "server-only";
import type { DatabaseSync } from "node:sqlite";
import type { Deps } from "./deps";
import { TOKEN_RE } from "./ids";
import { formatCkb } from "./money";
import { pocketIdFor } from "./pocket";

/**
 * The private pocket link: /pocket/restore#<token>.
 *
 * The token is the pocket cookie's value. It only ever travels in the URL fragment, which browsers never send to
 * the server, and in the JSON body of POST /api/pocket/restore. It is never put in a query string, and nothing
 * here logs it. Anyone holding the link can spend the pocket, so the UI says so next to it.
 */
export const POCKET_RESTORE_PATH = "/pocket/restore";

export function pocketLinkPath(token: string): string {
  return `${POCKET_RESTORE_PATH}#${token}`;
}

export interface PocketSummary {
  name: string | null;
  balanceCkb: string;
}

function summary(db: DatabaseSync, token: string | undefined): PocketSummary | null {
  const id = pocketIdFor(token);
  if (!id) return null;
  const row = db.prepare("SELECT name, balance_shannons FROM pockets WHERE id = ?").get(id) as
    | { name: string | null; balance_shannons: string }
    | undefined;
  return row ? { name: row.name, balanceCkb: formatCkb(row.balance_shannons) } : null;
}

/** The link path for the pocket in this cookie, or null when the cookie holds no pocket. */
export function pocketLinkFor(deps: Deps, token: string | undefined): string | null {
  return token && summary(deps.db, token) ? pocketLinkPath(token) : null;
}

export type RestoreResult =
  /** setToken: the cookie value to set, or null when this browser already holds that pocket. */
  | { ok: true; outcome: "restored" | "same" | "replaced"; setToken: string | null }
  /** Malformed and unknown tokens get the same answer, so a guess learns nothing. */
  | { ok: false; code: "invalid_link" }
  /** This browser already holds a different pocket: the person must choose. Nothing is merged. */
  | { ok: false; code: "pocket_conflict"; current: PocketSummary; incoming: PocketSummary };

/**
 * body: { token: string, keep?: "link" }. keep "link" is the person's answer to pocket_conflict: switch this
 * browser to the pocket from the link. The other pocket is untouched and its own link keeps working.
 */
export function restorePocket(deps: Deps, currentToken: string | undefined, body: Record<string, unknown>): RestoreResult {
  const token = typeof body.token === "string" && TOKEN_RE.test(body.token) ? body.token : undefined;
  const incoming = token ? summary(deps.db, token) : null;
  if (!token || !incoming) return { ok: false, code: "invalid_link" };

  if (currentToken === token) return { ok: true, outcome: "same", setToken: null };
  const current = summary(deps.db, currentToken);
  if (!current) return { ok: true, outcome: "restored", setToken: token };
  if (body.keep === "link") return { ok: true, outcome: "replaced", setToken: token };
  return { ok: false, code: "pocket_conflict", current, incoming };
}

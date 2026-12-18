import "server-only";

/**
 * In-memory, per-process, sliding-window rate limits per client IP. Good enough for one Node process behind
 * Caddy; it resets on restart and is not shared between processes.
 */

export interface Limit {
  name: string;
  max: number;
  windowMs: number;
}

export const LIMITS = {
  create: { name: "create", max: 10, windowMs: 10 * 60_000 },
  payDemo: { name: "pay-demo", max: 5, windowMs: 10 * 60_000 },
  claim: { name: "claim", max: 30, windowMs: 60_000 },
  cashout: { name: "cashout", max: 10, windowMs: 10 * 60_000 },
} as const satisfies Record<string, Limit>;

/** Restoring a pocket from its private link. Kept out of LIMITS so the agreed T6 set stays as it was. */
export const RESTORE_LIMIT: Limit = { name: "pocket-restore", max: 10, windowMs: 10 * 60_000 };
/** T10 thank-you notes (saving or editing). Also kept out of LIMITS. */
export const THANKS_LIMIT: Limit = { name: "thanks", max: 20, windowMs: 10 * 60_000 };
/** T11 Telegram Mini App sessions. Also kept out of LIMITS. */
export const TG_SESSION_LIMIT: Limit = { name: "tg-session", max: 30, windowMs: 10 * 60_000 };

type Store = Map<string, number[]>;
const globalForLimits = globalThis as typeof globalThis & { __packetRateLimits?: Store };

function store(): Store {
  globalForLimits.__packetRateLimits ??= new Map();
  return globalForLimits.__packetRateLimits;
}

/** Records one hit for (limit, key). Returns 0 if allowed, otherwise the ms until the next hit would be allowed. */
export function hit(limit: Limit, key: string, now = Date.now(), s: Store = store()): number {
  const id = `${limit.name}:${key}`;
  const recent = (s.get(id) ?? []).filter((t) => now - t < limit.windowMs);
  if (recent.length >= limit.max) {
    s.set(id, recent);
    return limit.windowMs - (now - recent[0]!);
  }
  recent.push(now);
  s.set(id, recent);
  if (s.size > 50_000) sweep(s, now);
  return 0;
}

function sweep(s: Store, now: number): void {
  const longest = Math.max(RESTORE_LIMIT.windowMs, THANKS_LIMIT.windowMs, TG_SESSION_LIMIT.windowMs, ...Object.values(LIMITS).map((l) => l.windowMs));
  for (const [id, times] of s) if (times.every((t) => now - t >= longest)) s.delete(id);
}

/**
 * The client IP for rate limiting. X-Forwarded-For is trusted only when TRUST_PROXY=1 (Caddy in front), and
 * then its LAST entry is used: the address our own proxy saw, which a client cannot forge by sending the header.
 * Without a trusted proxy, Next's route handlers do not expose the socket address, so everyone shares one key.
 */
export function clientIp(req: Request): string {
  if (process.env.TRUST_PROXY === "1") {
    const parts = (req.headers.get("x-forwarded-for") ?? "").split(",").map((p) => p.trim()).filter(Boolean);
    const last = parts[parts.length - 1];
    if (last) return last;
  }
  return "direct";
}

/** null if allowed, else a 429 {"error":"rate_limited"} response. */
export function rateLimited(req: Request, limit: Limit): Response | null {
  const waitMs = hit(limit, clientIp(req));
  if (waitMs === 0) return null;
  return Response.json(
    { error: "rate_limited" },
    { status: 429, headers: { "cache-control": "no-store", "retry-after": String(Math.ceil(waitMs / 1000)) } },
  );
}

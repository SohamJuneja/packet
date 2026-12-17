import "server-only";

/** Small helpers shared by the route handlers. Errors are stable codes: { error: "<code>", ... }. */

const NO_STORE = { "cache-control": "no-store" };

export function json(body: unknown, status = 200): Response {
  return Response.json(body, { status, headers: NO_STORE });
}

export function error(code: string, status: number, extra: Record<string, unknown> = {}): Response {
  return json({ error: code, ...extra }, status);
}

/**
 * Reads a small JSON body. Requires content-type application/json: a cross-site HTML form cannot send that
 * without a CORS preflight, which (with SameSite=Lax cookies) closes the obvious CSRF hole.
 */
export async function readJson(req: Request, maxBytes = 8 * 1024): Promise<Record<string, unknown> | null> {
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return null;
  const text = await req.text();
  if (text.length > maxBytes) return null;
  try {
    const value: unknown = text ? JSON.parse(text) : {};
    return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Cookie options: httpOnly, SameSite=Lax, Secure when the request came in over https. */
export function cookieOptions(req: Request, maxAgeSeconds: number) {
  const proto = req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "");
  return { httpOnly: true, sameSite: "lax" as const, path: "/", maxAge: maxAgeSeconds, secure: proto === "https" };
}

export const ONE_YEAR = 365 * 24 * 60 * 60;
export const THIRTY_DAYS = 30 * 24 * 60 * 60;

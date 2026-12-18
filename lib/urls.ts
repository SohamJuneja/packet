/**
 * PUBLIC_BASE_URL, e.g. https://packetfi.indiasouthcentral.cloudapp.azure.com: the origin used for share links and any
 * other absolute URL. Returns null when unset or invalid; the browser's own origin is then only a dev fallback.
 */
export function publicBaseUrl(): string | null {
  const raw = process.env.PUBLIC_BASE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
  } catch {
    return null;
  }
}

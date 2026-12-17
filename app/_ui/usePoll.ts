"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Fetches JSON from `url` every `ms` while the tab is visible (and at once when it becomes visible again). */
export function usePoll<T>(url: string | null, ms = 1000) {
  const [data, setData] = useState<T | null>(null);
  const [httpStatus, setHttpStatus] = useState<number | null>(null);
  const [offline, setOffline] = useState(false);
  const inFlight = useRef(false);

  const refresh = useCallback(async () => {
    if (!url || inFlight.current) return;
    inFlight.current = true;
    try {
      const res = await fetch(url, { cache: "no-store" });
      setHttpStatus(res.status);
      setOffline(false);
      if (res.ok) setData((await res.json()) as T);
    } catch {
      setOffline(true);
    } finally {
      inFlight.current = false;
    }
  }, [url]);

  useEffect(() => {
    if (!url) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const loop = async () => {
      if (document.visibilityState === "visible") await refresh();
      if (!stopped) timer = setTimeout(loop, ms);
    };
    void loop();
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [url, ms, refresh]);

  return { data, httpStatus, offline, refresh };
}

export async function postJson<T = Record<string, unknown>>(
  url: string,
  body: unknown = {},
): Promise<{ status: number; body: T & { error?: string; message?: string; field?: string } }> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  let parsed: unknown = {};
  try {
    parsed = await res.json();
  } catch {
    // empty or non-JSON body
  }
  return { status: res.status, body: parsed as T & { error?: string; message?: string; field?: string } };
}

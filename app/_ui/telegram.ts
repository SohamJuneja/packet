"use client";

/**
 * T11: the small part of Telegram.WebApp that Packet uses. window.Telegram exists only after
 * https://telegram.org/js/telegram-web-app.js has loaded, which happens only on /tg (the Mini App entry).
 * Outside Telegram none of this is present and the web flow is unchanged.
 */
export interface TelegramWebApp {
  initData: string;
  initDataUnsafe?: { user?: { first_name?: string }; start_param?: string };
  ready(): void;
  expand(): void;
  setHeaderColor?(color: string): void;
  setBackgroundColor?(color: string): void;
  HapticFeedback?: { notificationOccurred(type: "error" | "success" | "warning"): void };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

/** Kept in sessionStorage (this Mini App tab only) so a reload inside Telegram still knows it is Telegram. */
export const TG_INIT_KEY = "packet_tg_init";
export const TG_NAME_KEY = "packet_tg_name";

export function telegramWebApp(): TelegramWebApp | null {
  if (typeof window === "undefined") return null;
  const app = window.Telegram?.WebApp;
  return app && typeof app.initData === "string" && app.initData.length > 0 ? app : null;
}

function session(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The signed initData when this page runs inside the Telegram Mini App, else null. */
export function telegramInitData(): string | null {
  return telegramWebApp()?.initData ?? session(TG_INIT_KEY);
}

/** The first name to show before the server confirms it (the server uses the signed one). */
export function telegramFirstName(): string | null {
  return session(TG_NAME_KEY) ?? telegramWebApp()?.initDataUnsafe?.user?.first_name ?? null;
}

export function telegramHaptic(type: "error" | "success" | "warning"): void {
  try {
    telegramWebApp()?.HapticFeedback?.notificationOccurred(type);
  } catch {
    // older Telegram clients
  }
}

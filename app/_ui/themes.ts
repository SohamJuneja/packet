import type { CSSProperties } from "react";
import type { Theme } from "@/lib/validate";

export interface ThemeInfo {
  name: string;
  occasion: string;
  /** Envelope paper. */
  body: string;
  /** Flap and shadows. */
  deep: string;
  /** Gold / saffron / yellow trim. */
  accent: string;
  /** Suggested totals in CKB. */
  presets: string[];
  wish: string;
}

export const THEME_INFO: Record<Theme, ThemeInfo> = {
  any: {
    name: "Any occasion",
    occasion: "Birthdays, thanks, anything",
    body: "#2F5D62",
    deep: "#1E3E42",
    accent: "#E9C46A",
    presets: ["10", "25", "50", "100"],
    wish: "Just for you",
  },
  hongbao: {
    name: "Hongbao",
    occasion: "Lunar New Year",
    body: "#C8102E",
    deep: "#8A0A1F",
    accent: "#F2C14E",
    presets: ["8.88", "88", "168", "888"],
    wish: "Wishing you a prosperous year",
  },
  shagun: {
    name: "Shagun",
    occasion: "Weddings & Diwali",
    body: "#7A1F2B",
    deep: "#4E111A",
    accent: "#F4A300",
    presets: ["11", "51", "101", "501"],
    wish: "With blessings",
  },
  duitraya: {
    name: "Duit Raya",
    occasion: "Eid",
    body: "#0F6B3E",
    deep: "#084429",
    accent: "#E8C547",
    presets: ["10", "50", "100", "200"],
    wish: "Selamat Hari Raya",
  },
  lixi: {
    name: "Lì xì",
    occasion: "Tết",
    body: "#D7263D",
    deep: "#9A1427",
    accent: "#FFD23F",
    presets: ["20", "50", "100", "200"],
    wish: "Chúc mừng năm mới",
  },
};

/** CSS variables that recolor a page section for a theme. */
export function themeVars(theme: Theme): CSSProperties {
  const t = THEME_INFO[theme];
  return { "--env-body": t.body, "--env-deep": t.deep, "--env-accent": t.accent } as CSSProperties;
}

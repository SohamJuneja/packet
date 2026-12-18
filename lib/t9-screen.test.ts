import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const screen = readFileSync("app/p/[id]/screen/_Screen.tsx", "utf8");
const css = readFileSync("app/globals.css", "utf8");

describe("big screen mode (/p/:id/screen)", () => {
  it("is read-only: no owner data, no buttons that change anything", () => {
    expect(screen).not.toMatch(/\.owner\b|isOwner|postJson|method:\s*"POST"|pay-demo|\/claim|cashout/);
    // it reads the same public view as the open page, every second
    expect(screen).toContain("usePoll<PacketJson>(`/api/packets/${id}`, 1000)");
  });

  it("shows the share link as a QR code, the opened count, openers and the crowned luckiest", () => {
    expect(screen).toContain("QRCode.toString(shareUrl");
    expect(screen).toContain("of {packet.count} opened");
    expect(screen).toMatch(/c\.name/);
    expect(screen).toMatch(/c\.amountCkb/);
    expect(screen).toMatch(/luckiest/);
  });

  it("respects prefers-reduced-motion", () => {
    const reduced = css.split("@media (prefers-reduced-motion: reduce)").slice(1).join("");
    expect(reduced).toContain(".screen-openers li.fresh");
    expect(reduced).toContain("animation: none");
  });

  it("is linked from the fund page as Show on a big screen", () => {
    const fund = readFileSync("app/p/[id]/fund/page.tsx", "utf8");
    expect(fund).toContain("href={`/p/${packet.id}/screen`}");
    expect(fund).toContain("Show on a big screen");
  });
});

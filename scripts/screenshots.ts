/**
 * Mobile screenshots (390 px wide) of the main screens, saved to docs/screenshots.
 * Like the e2e script it starts nothing: run it against `pnpm start` in mock mode.
 * Uses the locally installed Chrome through playwright-core (no browser download).
 *
 *   node scripts/screenshots.ts            # BASE_URL defaults to http://localhost:3000
 */
import { mkdirSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = "docs/screenshots";

async function phone(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({
    baseURL: BASE,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
}

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  console.log(`saved ${OUT}/${name}.png`);
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
  try {
    const sender = await phone(browser);
    const s = await sender.newPage();

    await s.goto("/");
    await shot(s, "01-landing");

    await s.goto("/new");
    await s.getByLabel("Your name").fill("Mei");
    await s.getByLabel(/A message/).fill("Happy new year! Spend it on dumplings.");
    await shot(s, "02-new");

    // Create through the form, like a person would.
    await s.getByRole("button", { name: /Fill .* envelopes/ }).click();
    await s.waitForURL(/\/p\/[0-9A-Za-z]+\/fund$/);
    const id = s.url().split("/p/")[1]!.split("/")[0]!;
    await s.getByText("Fill your packet").waitFor();
    await s.locator(".qr svg").waitFor();
    await shot(s, "03-fund-awaiting");

    await s.getByRole("button", { name: "Pay with demo wallet" }).click();
    await s.getByText("Your packet is live").waitFor({ timeout: 15_000 });
    await shot(s, "04-fund-live");

    // A few friends open it first so the list has names.
    for (const name of ["Jun", "Priya", "Tuan"]) {
      const friend = await phone(browser);
      await friend.request.post(`/api/packets/${id}/claim`, { data: { name } });
      await friend.close();
    }

    const guest = await phone(browser);
    const g = await guest.newPage();
    await g.goto(`/p/${id}`);
    await g.getByLabel("Your first name").waitFor();
    await shot(g, "05-packet-closed");

    await g.getByLabel("Your first name").fill("Ana");
    await g.getByRole("button", { name: "Tap to tear the envelope open" }).click();
    await g.getByText(/CKB is yours!/).waitFor({ timeout: 10_000 });
    await g.waitForTimeout(1500); // let the tear animation finish
    await shot(g, "06-packet-opened");

    await g.goto("/pocket");
    await g.getByRole("button", { name: "Cash out" }).waitFor();
    await g.getByRole("button", { name: "Cash out" }).click();
    await g.getByText("Arrived ✓").waitFor({ timeout: 10_000 });
    await shot(g, "07-pocket-cashed-out");

    // The rest open it: the luckiest gets a crown.
    for (const name of ["Kai", "Lin", "Omar", "Sita"]) {
      const friend = await phone(browser);
      await friend.request.post(`/api/packets/${id}/claim`, { data: { name } });
      await friend.close();
    }
    const late = await phone(browser);
    const l = await late.newPage();
    await l.goto(`/p/${id}`);
    await l.getByText(/All 8 envelopes have been opened/).waitFor();
    await shot(l, "08-packet-all-opened");
  } finally {
    await browser.close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

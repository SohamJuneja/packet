/**
 * T9.3 retakes: landing, new packet (Any occasion with an occasion label) and an opened envelope with the
 * occasion ribbon. Run against `pnpm start` in mock mode; starts nothing itself. Overwrites only these three:
 *   docs/screenshots/01-landing.png, 02-new.png, 06-packet-opened.png
 */
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = "docs/screenshots";

async function phone(browser: Browser): Promise<BrowserContext> {
  return browser.newContext({ baseURL: BASE, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
}

async function shot(page: Page, name: string): Promise<void> {
  // Capture only: pin the MOCK corner badge to the page bottom so it does not cover content.
  await page.addStyleTag({ content: ".mode-badge{position:absolute!important;top:auto!important;bottom:.6rem!important}body{position:relative}" });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });
  console.log(`saved ${OUT}/${name}.png`);
}

async function main(): Promise<void> {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
  try {
    const sender = await phone(browser);
    const s = await sender.newPage();
    await s.goto("/");
    await shot(s, "01-landing");

    await s.goto("/new");
    await s.getByRole("radio", { name: /Any occasion/ }).click();
    await s.getByLabel(/Occasion/).fill("Birthday");
    await s.getByRole("button", { name: "25", exact: true }).click();
    await s.getByLabel("Your name").fill("Mei");
    await s.getByLabel(/A message/).fill("Happy birthday, Jun! Dinner is on me.");
    await shot(s, "02-new");

    await s.getByRole("button", { name: /Fill .* envelopes/ }).click();
    await s.waitForURL(/\/p\/[0-9A-Za-z]+\/fund$/);
    const id = s.url().split("/p/")[1]!.split("/")[0]!;
    await s.getByRole("button", { name: "Pay with demo wallet" }).click();
    await s.getByText("Your packet is live").waitFor({ timeout: 15_000 });

    for (const name of ["Priya", "Tuan"]) {
      const friend = await phone(browser);
      await friend.request.post(`/api/packets/${id}/claim`, { data: { name } });
      await friend.close();
    }
    const g = await (await phone(browser)).newPage();
    await g.goto(`/p/${id}`);
    await g.getByLabel("Your first name").fill("Jun");
    await g.getByRole("button", { name: "Tap to tear the envelope open" }).click();
    await g.getByText(/CKB is yours!/).waitFor({ timeout: 10_000 });
    await g.waitForTimeout(1500);
    await shot(g, "06-packet-opened");
  } finally {
    await browser.close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

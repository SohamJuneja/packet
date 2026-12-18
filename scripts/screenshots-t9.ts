/**
 * T9 screenshots, saved to docs/screenshots. Like scripts/screenshots.ts it starts nothing: run it against
 * `pnpm start` in mock mode. Kept separate so the earlier screenshots are not retaken with new random data.
 *
 *   node scripts/screenshots-t9.ts         # BASE_URL defaults to http://localhost:3000
 *
 * 15-big-screen.png             /p/:id/screen at 1920x1080 while the packet is live, one opener just popped in
 * 16-pocket-link.png            the "Keep your pocket" prompt right after opening an envelope (phone)
 * 17-big-screen-all-opened.png  the big screen once every envelope is open, luckiest crowned
 */
import { mkdirSync } from "node:fs";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
const OUT = "docs/screenshots";

async function phone(browser: Browser): Promise<BrowserContext> {
  const ctx = await browser.newContext({
    baseURL: BASE,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  return ctx;
}

async function claim(browser: Browser, id: string, name: string): Promise<void> {
  const friend = await phone(browser);
  await friend.request.post(`/api/packets/${id}/claim`, { data: { name } });
  await friend.close();
}

async function save(page: Page, name: string, fullPage: boolean): Promise<void> {
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage });
  console.log(`saved ${OUT}/${name}.png`);
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "chrome" });
  try {
    // The sender makes and funds a packet through the UI.
    const sender = await phone(browser);
    const s = await sender.newPage();
    await s.goto("/new");
    await s.getByLabel("Your name").fill("Mei");
    await s.getByLabel(/A message/).fill("Happy new year! Spend it on dumplings.");
    await s.getByRole("button", { name: /Fill .* envelopes/ }).click();
    await s.waitForURL(/\/p\/[0-9A-Za-z]+\/fund$/);
    const id = s.url().split("/p/")[1]!.split("/")[0]!;
    await s.getByRole("button", { name: "Pay with demo wallet" }).click();
    await s.getByText("Your packet is live").waitFor({ timeout: 15_000 });
    await s.getByRole("link", { name: "Show on a big screen" }).waitFor();

    // The big screen, as a projector would show it.
    const big = await browser.newContext({ baseURL: BASE, viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const b = await big.newPage();
    for (const name of ["Jun", "Priya", "Tuan"]) await claim(browser, id, name);
    await b.goto(`/p/${id}/screen`);
    await b.locator(".screen-qr svg").waitFor();
    await b.getByText("3 of", { exact: false }).waitFor();

    // A guest opens one on their phone while the screen is up.
    const guest = await phone(browser);
    const g = await guest.newPage();
    await g.goto(`/p/${id}`);
    await g.getByLabel("Your first name").fill("Ana");
    await g.getByRole("button", { name: "Tap to tear the envelope open" }).click();
    await g.getByText(/CKB is yours!/).waitFor({ timeout: 10_000 });

    await b.locator(".screen-openers li.fresh").first().waitFor({ timeout: 5_000 });
    await b.waitForTimeout(800); // pop-in done, gold glow still on
    await save(b, "15-big-screen", false);

    // The pocket link prompt under the opened envelope.
    await g.getByRole("button", { name: "Copy your private pocket link" }).waitFor();
    // Capture only: move the MOCK corner badge to the top so it does not cover the prompt.
    await g.addStyleTag({ content: ".mode-badge{top:.6rem!important;bottom:auto!important}" });
    await g.waitForTimeout(1200); // let the tear animation finish
    await g.getByRole("button", { name: "Copy your private pocket link" }).click();
    await g.getByText("Pocket link copied ✓").waitFor();
    await g.locator(".keep-pocket").evaluate((el) => el.scrollIntoView({ block: "end" }));
    await g.evaluate(() => window.scrollBy(0, 24));
    await g.waitForTimeout(200);
    await save(g, "16-pocket-link", false);

    // Everyone else opens; the screen crowns the luckiest.
    for (const name of ["Wei", "Sam", "Lin", "Kofi"]) await claim(browser, id, name);
    await b.getByText(/is the luckiest/).waitFor({ timeout: 5_000 });
    await b.waitForTimeout(4500); // the new openers' glow has faded
    await save(b, "17-big-screen-all-opened", false);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CKB } from "@/test/harness";
import { packetPreviewText, packetShareText } from "./share-meta";
import { OPENED_TESTNET_NOTE, PREVIEW_TESTNET_SUFFIX, TESTNET_LINE } from "./testnet-copy";

describe("T9.2: testnet labels", () => {
  it("use the agreed wording", () => {
    expect(OPENED_TESTNET_NOTE).toBe("This is testnet CKB for our hackathon demo. It has no cash value yet.");
    expect(TESTNET_LINE).toBe("Runs on CKB testnet. Test money, no cash value.");
    expect(PREVIEW_TESTNET_SUFFIX).toBe(" (testnet)");
  });

  it("the /p/:id link preview ends with (testnet); the title is unchanged", () => {
    const row = { sender_name: "Mei", total_shannons: (88n * CKB).toString(), count: 8 };
    expect(packetPreviewText(row)).toEqual({
      title: "Mei sent you a Packet",
      description: "88 CKB for 8 people. Tap to open, no wallet needed. (testnet)",
    });
    expect(packetPreviewText(row).description).toBe(`${packetShareText(row).description} (testnet)`);
    const page = readFileSync("app/p/[id]/page.tsx", "utf8");
    expect(page).toContain("packetPreviewText(row)");
    expect(page).not.toContain("packetShareText(row)");
  });

  it("the opened envelope shows the note right under the amount", () => {
    const open = readFileSync("app/p/[id]/_OpenPacket.tsx", "utf8");
    const amount = open.indexOf("CKB is yours!");
    const note = open.indexOf("{OPENED_TESTNET_NOTE}");
    expect(amount).toBeGreaterThan(0);
    expect(note).toBeGreaterThan(amount);
    expect(open.slice(amount, note)).not.toMatch(/<Link|<button/);
  });

  it("the landing hero and the fund page carry the testnet line", () => {
    const landing = readFileSync("app/page.tsx", "utf8");
    expect(landing.indexOf("{TESTNET_LINE}")).toBeGreaterThan(landing.indexOf("</h1>"));
    expect(readFileSync("app/p/[id]/fund/page.tsx", "utf8")).toContain("{TESTNET_LINE}");
  });

  it("the README says why the labels exist", () => {
    const readme = readFileSync("README.md", "utf8");
    const at = readme.indexOf("## What is real and what is not");
    expect(readme.slice(at, at + 400)).toContain("The first real users asked whether the money was real, so we added testnet labels");
  });
});

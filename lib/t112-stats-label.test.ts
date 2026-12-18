import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const how = readFileSync(new URL("../app/how/page.tsx", import.meta.url), "utf8");

describe("T11.2 /how stats label", () => {
  it("names the openers stat for what it counts, with a hint under it", () => {
    expect(how).toContain('label="openers who later sent a packet"');
    expect(how).toContain('hint="includes packets funded over Fiber or from a pocket"');
    expect(how).toContain("value={stats.openersPassedOn.");
    expect(how).not.toContain("openers who passed it on");
  });

  it("the hint renders as its own line under the label", () => {
    expect(how).toContain('{hint && <small className="hint block">{hint}</small>}');
  });
});

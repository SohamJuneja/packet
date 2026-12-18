import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CKB, makeHarness, newPacket, type Harness } from "@/test/harness";
import { THEME_INFO } from "@/app/_ui/themes";
import { MIGRATIONS_DIR, migrate, openDb, schemaVersion } from "./db";
import { getPacketRow, packetView } from "./packets";
import { packetPreviewText, packetPreviewTextWithOccasion, withOccasionTitle } from "./share-meta";
import { OCCASION_MAX, THEMES, validateNewPacket, validateOccasion } from "./validate";

const base = { theme: "any", totalCkb: "25", count: 5, senderName: "Mei" };

describe("occasion validation", () => {
  it("is optional: missing, null and blank mean no occasion", () => {
    for (const v of [undefined, null, "", "   ", "\u0000\u0007"]) expect(validateOccasion(v)).toEqual({ ok: true, value: null });
    const res = validateNewPacket(base);
    expect(res.ok).toBe(true);
    if (res.ok) expect("occasion" in res.value).toBe(false);
  });

  it("strips control characters and trims", () => {
    expect(validateOccasion("  Birthday \n")).toEqual({ ok: true, value: "Birthday" });
    expect(validateOccasion("Trip\u0000money\tback")).toEqual({ ok: true, value: "Trip money back" });
    expect(validateOccasion("Thank\u007fyou")).toEqual({ ok: true, value: "Thank you" });
  });

  it("allows at most 24 code points, counting emoji and CJK as one each", () => {
    expect(OCCASION_MAX).toBe(24);
    expect(validateOccasion("a".repeat(24))).toEqual({ ok: true, value: "a".repeat(24) });
    expect(validateOccasion("🎂".repeat(24))).toEqual({ ok: true, value: "🎂".repeat(24) }); // 48 UTF-16 units
    expect(validateOccasion("生日快乐".repeat(6))).toMatchObject({ ok: true });
    expect(validateOccasion("a".repeat(25))).toMatchObject({ ok: false, field: "occasion" });
    expect(validateOccasion("🎂".repeat(25))).toMatchObject({ ok: false, field: "occasion" });
  });

  it("rejects non-text and keeps markup as plain text", () => {
    expect(validateOccasion(42)).toMatchObject({ ok: false, field: "occasion" });
    expect(validateOccasion({})).toMatchObject({ ok: false, field: "occasion" });
    expect(validateOccasion("<b>hi</b>")).toEqual({ ok: true, value: "<b>hi</b>" });
  });

  it("flows through validateNewPacket for every theme", () => {
    for (const theme of THEMES) {
      const res = validateNewPacket({ ...base, theme, occasion: "Stream drop" });
      expect(res).toMatchObject({ ok: true, value: { theme, occasion: "Stream drop" } });
    }
    expect(validateNewPacket({ ...base, occasion: "x".repeat(25) })).toMatchObject({ ok: false, field: "occasion" });
  });
});

describe("Any occasion theme", () => {
  it("is listed first, with its own palette and presets 10, 25, 50, 100", () => {
    expect(THEMES[0]).toBe("any");
    expect(THEME_INFO.any.name).toBe("Any occasion");
    expect(THEME_INFO.any.presets).toEqual(["10", "25", "50", "100"]);
    const others = THEMES.filter((t) => t !== "any").map((t) => THEME_INFO[t].body);
    expect(others).not.toContain(THEME_INFO.any.body);
  });

  it("has its own drawn motif, and the occasion is drawn as text, never as HTML", () => {
    const src = readFileSync("app/_ui/Envelope.tsx", "utf8");
    expect(src).toContain('case "any":');
    expect(src).toContain("function OccasionRibbon");
    expect(src).not.toContain("dangerouslySetInnerHTML");
    for (const f of ["app/p/[id]/screen/_Screen.tsx", "app/p/[id]/fund/page.tsx", "app/p/[id]/_OpenPacket.tsx"]) {
      expect(readFileSync(f, "utf8"), f).toContain("occasion={packet.occasion}");
    }
    expect(readFileSync("app/p/[id]/opengraph-image.tsx", "utf8")).toContain("{row.occasion}");
  });
});

describe("occasion is stored and shown", () => {
  let h: Harness;
  beforeEach(() => {
    h = makeHarness();
  });
  afterEach(() => h.close());

  it("an any-occasion packet keeps its label; others have none", async () => {
    const a = await newPacket(h, { theme: "any", occasion: "Birthday", totalShannons: 25n * CKB, count: 5 });
    const b = await newPacket(h);
    expect(getPacketRow(h.db, a.id)!.occasion).toBe("Birthday");
    expect(getPacketRow(h.db, b.id)!.occasion).toBeNull();
    expect(packetView(h, getPacketRow(h.db, a.id)!, {})).toMatchObject({ theme: "any", occasion: "Birthday" });
    expect(packetView(h, getPacketRow(h.db, b.id)!, {}).occasion).toBeNull();
  });
});

describe("link preview with an occasion", () => {
  const row = { sender_name: "Mei", total_shannons: (25n * CKB).toString(), count: 5 };

  it("titles it '<sender> sent you a Packet for <occasion>' when set", () => {
    expect(packetPreviewTextWithOccasion({ ...row, occasion: "Birthday" })).toEqual({
      title: "Mei sent you a Packet for Birthday",
      description: "25 CKB for 5 people. Tap to open, no wallet needed. (testnet)",
    });
  });

  it("is unchanged without one", () => {
    expect(packetPreviewTextWithOccasion({ ...row, occasion: null })).toEqual(packetPreviewText(row));
    expect(withOccasionTitle(packetPreviewText(row), { sender_name: "Mei", occasion: null }).title).toBe("Mei sent you a Packet");
  });
});

describe("migration 005 on a populated database", () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), "packet-m5-"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("keeps every row and link, adds occasion, and allows the any theme", () => {
    const v4 = path.join(dir, "v4");
    for (const f of ["001_meta.sql", "002_packets.sql", "003_refunds.sql", "004_fair.sql"]) {
      cpSync(path.join(MIGRATIONS_DIR, f), path.join(v4, f), { recursive: true });
    }
    const data = path.join(dir, "data");
    let db = openDb(data, v4);
    expect(schemaVersion(db)).toBe(4);
    db.exec(`
      INSERT INTO pockets (id, name, balance_shannons, created_at) VALUES ('pk1', 'Ana', '300000000', 1), ('pk2', 'Mei', '0', 1);
      INSERT INTO packets (id, owner_token_hash, theme, sender_name, message, total_shannons, count, split_mode, status,
        funding_invoice, funding_payment_hash, funding_expires_at, funded_at, expires_at, seed_secret, seed_commit,
        created_at, owner_pocket_id, fair_block_number, fair_block_hash, fair_version)
      VALUES
        ('p1', 'h1', 'shagun', 'Mei', 'Shubh Diwali', '1000000000', 2, 'lucky', 'live', 'fibt1a', 'ph1', 10, 5, 99, 's1', 'c1', 1, 'pk2', 23427164, '0xabc', 1),
        ('p2', 'h2', 'lixi', 'Lan', '', '500000000', 1, 'equal', 'awaiting_funding', 'fibt1b', 'ph2', 10, NULL, NULL, 's2', 'c2', 2, NULL, NULL, NULL, 0);
      INSERT INTO packet_shares (packet_id, idx, amount_shannons, claimed) VALUES ('p1', 0, '300000000', 1), ('p1', 1, '700000000', 0), ('p2', 0, '500000000', 0);
      INSERT INTO claims (packet_id, share_idx, pocket_id, name, amount_shannons, created_at) VALUES ('p1', 0, 'pk1', 'Ana', '300000000', 6);
      INSERT INTO ledger (pocket_id, kind, amount_shannons, ref, created_at) VALUES ('pk1', 'claim', '300000000', 'p1', 6);
      INSERT INTO payments (id, purpose, node, payment_hash, invoice, amount_shannons, status, packet_id, created_at)
        VALUES ('pay1', 'fund_packet', 'sender', 'ph1', 'fibt1a', '1000000000', 'Success', 'p1', 4);
    `);
    const before = db.prepare("SELECT * FROM packets ORDER BY id").all();
    db.close();

    db = openDb(data, v4); // reopen at v4, then run the real migrations directory
    expect(migrate(db)).toEqual([5, 6, 7]); // T10: 006 follows 005; T11: 007
    expect(schemaVersion(db)).toBe(7); // T10: 006; T11: 007

    const after = db.prepare("SELECT * FROM packets ORDER BY id").all() as Record<string, unknown>[];
    // T10: migration 006 also runs here and adds funding_source, 'fiber' for every packet made before it
    expect(
      after.map(({ occasion, funding_source, ...rest }) => (expect(occasion).toBeNull(), expect(funding_source).toBe("fiber"), rest)),
    ).toEqual(before);
    expect(db.prepare("SELECT COUNT(*) AS n FROM packet_shares").get()).toEqual({ n: 3 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM claims").get()).toEqual({ n: 1 });
    expect(db.prepare("SELECT COUNT(*) AS n FROM payments").get()).toEqual({ n: 1 });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'packets_by_status'").get()).toBeTruthy();
    expect(db.prepare("SELECT name FROM sqlite_temp_master WHERE name = 'packets_copy'").get()).toBeUndefined();

    // the new theme and an occasion are accepted; the CHECK still rejects anything else
    db.exec(`INSERT INTO packets (id, owner_token_hash, theme, sender_name, total_shannons, count, split_mode, status,
      funding_invoice, funding_payment_hash, funding_expires_at, seed_secret, seed_commit, created_at, occasion)
      VALUES ('p3', 'h3', 'any', 'Jo', '1000000000', 1, 'lucky', 'awaiting_funding', 'fibt1c', 'ph3', 10, 's3', 'c3', 3, 'Birthday')`);
    expect(() =>
      db.exec(`INSERT INTO packets (id, owner_token_hash, theme, sender_name, total_shannons, count, split_mode, status,
        funding_invoice, funding_payment_hash, funding_expires_at, seed_secret, seed_commit, created_at)
        VALUES ('p4', 'h4', 'bogus', 'Jo', '1', 1, 'lucky', 'awaiting_funding', 'x', 'ph4', 10, 's', 'c', 3)`),
    ).toThrow(/CHECK/);
    // foreign keys still point at the rebuilt table and are still enforced
    expect(() =>
      db.exec("INSERT INTO packet_shares (packet_id, idx, amount_shannons) VALUES ('nope', 0, '1')"),
    ).toThrow(/FOREIGN KEY/);
    db.close();
  });
});

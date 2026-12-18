import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MIGRATIONS_DIR, migrate, openDb, schemaVersion } from "./db";

describe("migration 003", () => {
  it("upgrades a populated v2 database without losing ledger rows, and allows refunds", () => {
    const dataDir = mkdtempSync(path.join(tmpdir(), "packet-mig-"));
    const v2 = mkdtempSync(path.join(tmpdir(), "packet-mig-sql-"));
    try {
      for (const f of ["001_meta.sql", "002_packets.sql"]) cpSync(path.join(MIGRATIONS_DIR, f), path.join(v2, f));
      const db = openDb(dataDir, v2);
      expect(schemaVersion(db)).toBe(2);
      db.prepare("INSERT INTO pockets (id, name, balance_shannons, created_at) VALUES ('p1', 'Ana', '500', 1)").run();
      db.prepare("INSERT INTO ledger (pocket_id, kind, amount_shannons, ref, created_at) VALUES ('p1', 'claim', '700', 'x', 1)").run();
      db.prepare("INSERT INTO ledger (pocket_id, kind, amount_shannons, ref, created_at) VALUES ('p1', 'cashout', '-200', 'y', 2)").run();
      expect(() =>
        db.prepare("INSERT INTO ledger (pocket_id, kind, amount_shannons, ref, created_at) VALUES ('p1', 'refund', '1', 'z', 3)").run(),
      ).toThrow(/CHECK/);

      expect(migrate(db)).toEqual([3, 4, 5, 6, 7]); // T7: 004 follows 003; T9.3: 005; T10: 006; T11: 007
      expect(db.prepare("SELECT id, kind, amount_shannons FROM ledger ORDER BY id").all()).toEqual([
        { id: 1, kind: "claim", amount_shannons: "700" },
        { id: 2, kind: "cashout", amount_shannons: "-200" },
      ]);
      db.prepare("INSERT INTO ledger (pocket_id, kind, amount_shannons, ref, created_at) VALUES ('p1', 'refund', '1', 'pk', 3)").run();
      expect((db.prepare("SELECT id FROM ledger WHERE kind = 'refund'").get() as { id: number }).id).toBe(3);
      // one refund per packet
      expect(() =>
        db.prepare("INSERT INTO ledger (pocket_id, kind, amount_shannons, ref, created_at) VALUES ('p1', 'refund', '1', 'pk', 4)").run(),
      ).toThrow(/UNIQUE/);
      // new columns exist with safe defaults
      expect(db.prepare("SELECT owner_pocket_id FROM packets LIMIT 0").all()).toEqual([]);
      expect(db.prepare("SELECT refunded FROM packet_shares LIMIT 0").all()).toEqual([]);
      expect(db.prepare("SELECT missing_since FROM payments LIMIT 0").all()).toEqual([]);
      db.close();
    } finally {
      rmSync(dataDir, { recursive: true, force: true });
      rmSync(v2, { recursive: true, force: true });
    }
  });
});

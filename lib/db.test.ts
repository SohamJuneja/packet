import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { DatabaseSync } from "node:sqlite";
import { MIGRATIONS_DIR, migrate, openDb, schemaVersion } from "./db";

// T3: was the literal 1 while 001 was the only migration; now the highest bundled migration number.
const LATEST = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d{3}_[\w-]+\.sql$/.test(f)).length;

const cleanups: (() => void)[] = [];

function tempDir(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "packet-db-"));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function track(db: DatabaseSync): DatabaseSync {
  cleanups.unshift(() => db.close());
  return db;
}

afterEach(() => {
  while (cleanups.length) cleanups.shift()?.();
});

describe("openDb", () => {
  it("creates packet.db in WAL mode with migration 001 applied", () => {
    const db = track(openDb(tempDir()));
    expect(LATEST).toBeGreaterThanOrEqual(2);
    expect(schemaVersion(db)).toBe(LATEST);
    expect(db.prepare("PRAGMA journal_mode").get()).toEqual({ journal_mode: "wal" });
    db.prepare("INSERT INTO meta (key, value) VALUES (?, ?)").run("hello", "world");
    expect(db.prepare("SELECT value FROM meta WHERE key = ?").get("hello")).toEqual({ value: "world" });
  });

  it("does not re-run migrations on reopen", () => {
    const dir = tempDir();
    openDb(dir).close();
    const db = track(openDb(dir));
    expect(migrate(db)).toEqual([]);
    expect(schemaVersion(db)).toBe(LATEST);
  });
});

describe("migrate", () => {
  it("applies pending files in order and rolls back a failing one", () => {
    const migrations = tempDir();
    writeFileSync(path.join(migrations, "001_a.sql"), "CREATE TABLE a (id INTEGER PRIMARY KEY);");
    writeFileSync(path.join(migrations, "002_b.sql"), "CREATE TABLE b (id INTEGER PRIMARY KEY); INSERT INTO nope VALUES (1);");
    writeFileSync(path.join(migrations, "README.md"), "ignored");
    const db = track(freshDb());

    expect(schemaVersion(db)).toBe(0);
    expect(() => migrate(db, migrations)).toThrow(/002_b\.sql failed/);
    expect(schemaVersion(db)).toBe(1);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'b'").get()).toBeUndefined();
  });

  it("rejects gaps in numbering", () => {
    const migrations = tempDir();
    writeFileSync(path.join(migrations, "001_a.sql"), "SELECT 1;");
    writeFileSync(path.join(migrations, "003_c.sql"), "SELECT 1;");
    const db = track(freshDb());
    expect(() => migrate(db, migrations)).toThrow(/without gaps/);
  });
});

/** A fresh database with no migrations applied (opened against an empty migrations folder). */
function freshDb(): DatabaseSync {
  return openDb(tempDir(), tempDir());
}

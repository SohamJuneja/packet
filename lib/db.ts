import "server-only";
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

/**
 * SQLite via Node's built-in node:sqlite (no native modules).
 * Migrations are numbered files in /migrations (001_name.sql, 002_name.sql, ...). The applied
 * number is kept in PRAGMA user_version; each pending file runs once, in its own transaction.
 */

// Runtime paths (data dir, migrations) are resolved on the server; tell Turbopack not to trace them.
export const MIGRATIONS_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), "migrations");
const MIGRATION_FILE = /^(\d{3})_[\w-]+\.sql$/;

export function openDb(dataDir = process.env.DATA_DIR || "./data", migrationsDir = MIGRATIONS_DIR): DatabaseSync {
  mkdirSync(/*turbopackIgnore: true*/ dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(/*turbopackIgnore: true*/ dataDir, "packet.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  migrate(db, migrationsDir);
  return db;
}

export function schemaVersion(db: DatabaseSync): number {
  const row = db.prepare("PRAGMA user_version").get() as { user_version: number } | undefined;
  return row?.user_version ?? 0;
}

/** Applies every migration numbered above the current user_version. Returns the numbers applied. */
export function migrate(db: DatabaseSync, migrationsDir = MIGRATIONS_DIR): number[] {
  const files = readdirSync(/*turbopackIgnore: true*/ migrationsDir)
    .map((file) => ({ file, match: MIGRATION_FILE.exec(file) }))
    .filter((f): f is { file: string; match: RegExpExecArray } => f.match !== null)
    .map(({ file, match }) => ({ file, version: Number(match[1]) }))
    .sort((a, b) => a.version - b.version);

  files.forEach((f, i) => {
    if (f.version !== i + 1) throw new Error(`Migrations must be numbered 001, 002, ... without gaps: ${f.file}`);
  });

  const applied: number[] = [];
  for (const { file, version } of files) {
    if (version <= schemaVersion(db)) continue;
    const sql = readFileSync(path.join(/*turbopackIgnore: true*/ migrationsDir, file), "utf8");
    db.exec("BEGIN");
    try {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${version}`);
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw new Error(`Migration ${file} failed: ${err instanceof Error ? err.message : String(err)}`, { cause: err });
    }
    applied.push(version);
  }
  return applied;
}

const globalForDb = globalThis as typeof globalThis & { __packetDb?: DatabaseSync };

/** The app-wide connection, opened (and migrated) on first use. */
export function getDb(): DatabaseSync {
  globalForDb.__packetDb ??= openDb();
  return globalForDb.__packetDb;
}

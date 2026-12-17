import "server-only";
import { getDb, schemaVersion } from "./db";

export type StorageStatus = { ok: true; schemaVersion: number } | { ok: false; error: string };

export function storageStatus(): StorageStatus {
  try {
    return { ok: true, schemaVersion: schemaVersion(getDb()) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

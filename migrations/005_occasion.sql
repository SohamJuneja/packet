-- T9.3: the "any" (Any occasion) theme and an optional occasion label on every packet.
-- SQLite cannot change a CHECK constraint in place, and packet_shares, claims and payments reference packets,
-- so the table is rebuilt under deferred foreign keys: copy the rows aside, drop packets (its implicit delete
-- counts the child rows as deferred violations), create the new packets table and copy the rows back (each
-- re-inserted parent clears its children's violations). Any row lost on the way would fail the COMMIT.
PRAGMA defer_foreign_keys = ON;

CREATE TEMP TABLE packets_copy AS SELECT * FROM packets;
DROP TABLE packets;

CREATE TABLE packets (
  id                   TEXT PRIMARY KEY,
  owner_token_hash     TEXT NOT NULL,
  theme                TEXT NOT NULL CHECK (theme IN ('hongbao', 'shagun', 'duitraya', 'lixi', 'any')),
  sender_name          TEXT NOT NULL,
  message              TEXT NOT NULL DEFAULT '',
  total_shannons       TEXT NOT NULL,
  count                INTEGER NOT NULL CHECK (count BETWEEN 1 AND 100),
  split_mode           TEXT NOT NULL CHECK (split_mode IN ('lucky', 'equal')),
  status               TEXT NOT NULL CHECK (status IN ('awaiting_funding', 'live', 'exhausted', 'expired')),
  funding_invoice      TEXT NOT NULL,
  funding_payment_hash TEXT NOT NULL UNIQUE,
  funding_expires_at   INTEGER NOT NULL,
  funded_at            INTEGER,
  expires_at           INTEGER,
  seed_secret          TEXT NOT NULL,
  seed_commit          TEXT NOT NULL,
  created_at           INTEGER NOT NULL,
  owner_pocket_id      TEXT REFERENCES pockets (id),
  fair_block_number    INTEGER,
  fair_block_hash      TEXT,
  fair_version         INTEGER NOT NULL DEFAULT 0 CHECK (fair_version IN (0, 1)),
  -- Optional label, at most 24 code points, control characters stripped (lib/validate.ts).
  occasion             TEXT
) STRICT;

INSERT INTO packets (id, owner_token_hash, theme, sender_name, message, total_shannons, count, split_mode, status,
  funding_invoice, funding_payment_hash, funding_expires_at, funded_at, expires_at, seed_secret, seed_commit,
  created_at, owner_pocket_id, fair_block_number, fair_block_hash, fair_version)
SELECT id, owner_token_hash, theme, sender_name, message, total_shannons, count, split_mode, status,
  funding_invoice, funding_payment_hash, funding_expires_at, funded_at, expires_at, seed_secret, seed_commit,
  created_at, owner_pocket_id, fair_block_number, fair_block_hash, fair_version
FROM packets_copy;

DROP TABLE packets_copy;

CREATE INDEX packets_by_status ON packets (status);

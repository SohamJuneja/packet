-- T6: refunds of unopened shares to the sender's pocket, and lost cash-out tracking.

-- The creator's pocket: unopened shares go back here when the packet expires.
ALTER TABLE packets ADD COLUMN owner_pocket_id TEXT REFERENCES pockets (id);

-- A share that was refunded to the owner instead of being claimed.
ALTER TABLE packet_shares ADD COLUMN refunded INTEGER NOT NULL DEFAULT 0 CHECK (refunded IN (0, 1));

-- When the hub first said it does not know this pending payment (rpc-kind error from get_payment while the
-- hub itself was reachable). Cleared whenever a check does not confirm that. See lib/pocket.ts.
ALTER TABLE payments ADD COLUMN missing_since INTEGER;

-- SQLite cannot change a CHECK constraint in place: rebuild the ledger to allow kind 'refund'.
CREATE TABLE ledger_new (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  pocket_id       TEXT NOT NULL REFERENCES pockets (id),
  kind            TEXT NOT NULL CHECK (kind IN ('claim', 'cashout', 'cashout_reversal', 'refund')),
  amount_shannons TEXT NOT NULL,
  ref             TEXT NOT NULL,
  created_at      INTEGER NOT NULL
) STRICT;

INSERT INTO ledger_new (id, pocket_id, kind, amount_shannons, ref, created_at)
  SELECT id, pocket_id, kind, amount_shannons, ref, created_at FROM ledger;
DROP TABLE ledger;
ALTER TABLE ledger_new RENAME TO ledger;

CREATE INDEX ledger_by_pocket ON ledger (pocket_id, id);
CREATE UNIQUE INDEX ledger_one_reversal ON ledger (ref) WHERE kind = 'cashout_reversal';
-- A packet is refunded at most once (ref = packet id).
CREATE UNIQUE INDEX ledger_one_refund ON ledger (ref) WHERE kind = 'refund';

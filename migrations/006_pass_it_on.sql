-- T10: "Pass it on" (fund a packet from a pocket) and thank-you notes.

-- How a packet was funded: 'fiber' (a Fiber payment to the hub, every packet before T10) or 'pocket' (a ledger
-- move from the creator's pocket, no Fiber payment).
ALTER TABLE packets ADD COLUMN funding_source TEXT NOT NULL DEFAULT 'fiber' CHECK (funding_source IN ('fiber', 'pocket'));

-- One optional thank-you note per claim (at most 60 code points, plain text), editable for 10 minutes after it
-- was first written (thanks_at).
ALTER TABLE claims ADD COLUMN thanks TEXT;
ALTER TABLE claims ADD COLUMN thanks_at INTEGER;

-- The ledger gets kind 'pocket_fund'. SQLite cannot change a CHECK in place; nothing references the ledger, so
-- it is rebuilt the same way as in 003.
CREATE TABLE ledger_new (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  pocket_id       TEXT NOT NULL REFERENCES pockets (id),
  kind            TEXT NOT NULL CHECK (kind IN ('claim', 'cashout', 'cashout_reversal', 'refund', 'pocket_fund')),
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
CREATE UNIQUE INDEX ledger_one_refund ON ledger (ref) WHERE kind = 'refund';
-- A packet is funded from a pocket at most once (ref = packet id).
CREATE UNIQUE INDEX ledger_one_pocket_fund ON ledger (ref) WHERE kind = 'pocket_fund';

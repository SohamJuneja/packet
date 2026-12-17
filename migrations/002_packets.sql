-- Packets, their pre-computed shares, anonymous pockets, claims, the pocket ledger and Fiber payments.
-- Money is always shannons as a decimal TEXT (BigInt in code). Timestamps are INTEGER ms since epoch.

CREATE TABLE packets (
  id                   TEXT PRIMARY KEY,
  owner_token_hash     TEXT NOT NULL,
  theme                TEXT NOT NULL CHECK (theme IN ('hongbao', 'shagun', 'duitraya', 'lixi')),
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
  created_at           INTEGER NOT NULL
) STRICT;

CREATE INDEX packets_by_status ON packets (status);

CREATE TABLE packet_shares (
  packet_id       TEXT NOT NULL REFERENCES packets (id),
  idx             INTEGER NOT NULL CHECK (idx >= 0),
  amount_shannons TEXT NOT NULL,
  claimed         INTEGER NOT NULL DEFAULT 0 CHECK (claimed IN (0, 1)),
  PRIMARY KEY (packet_id, idx)
) STRICT;

CREATE TABLE pockets (
  id               TEXT PRIMARY KEY,
  name             TEXT,
  balance_shannons TEXT NOT NULL DEFAULT '0',
  created_at       INTEGER NOT NULL
) STRICT;

CREATE TABLE claims (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  packet_id       TEXT NOT NULL REFERENCES packets (id),
  share_idx       INTEGER NOT NULL,
  pocket_id       TEXT NOT NULL REFERENCES pockets (id),
  name            TEXT NOT NULL,
  amount_shannons TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  UNIQUE (packet_id, pocket_id),
  UNIQUE (packet_id, share_idx),
  FOREIGN KEY (packet_id, share_idx) REFERENCES packet_shares (packet_id, idx)
) STRICT;

CREATE TABLE ledger (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  pocket_id       TEXT NOT NULL REFERENCES pockets (id),
  kind            TEXT NOT NULL CHECK (kind IN ('claim', 'cashout', 'cashout_reversal')),
  amount_shannons TEXT NOT NULL,
  ref             TEXT NOT NULL,
  created_at      INTEGER NOT NULL
) STRICT;

CREATE INDEX ledger_by_pocket ON ledger (pocket_id, id);
-- A cash-out can be reversed at most once.
CREATE UNIQUE INDEX ledger_one_reversal ON ledger (ref) WHERE kind = 'cashout_reversal';

CREATE TABLE payments (
  id              TEXT PRIMARY KEY,
  purpose         TEXT NOT NULL CHECK (purpose IN ('fund_packet', 'cashout')),
  -- Who pays: our sender node (demo wallet), our hub (cash-outs), or a wallet outside Packet.
  node            TEXT NOT NULL CHECK (node IN ('sender', 'hub', 'external')),
  payment_hash    TEXT NOT NULL,
  invoice         TEXT,
  amount_shannons TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('Created', 'Inflight', 'Success', 'Failed')),
  packet_id       TEXT REFERENCES packets (id),
  pocket_id       TEXT REFERENCES pockets (id),
  error           TEXT,
  created_at      INTEGER NOT NULL,
  settled_at      INTEGER,
  settle_ms       INTEGER
) STRICT;

CREATE INDEX payments_by_status ON payments (status);
CREATE INDEX payments_recent ON payments (created_at DESC);
-- One demo-wallet payment per packet.
CREATE UNIQUE INDEX payments_one_demo ON payments (packet_id) WHERE purpose = 'fund_packet' AND node = 'sender';
-- An invoice is cashed out to at most once.
CREATE UNIQUE INDEX payments_cashout_hash ON payments (payment_hash) WHERE purpose = 'cashout';
-- At most one pending cash-out per pocket.
CREATE UNIQUE INDEX payments_one_pending_cashout ON payments (pocket_id)
  WHERE purpose = 'cashout' AND status IN ('Created', 'Inflight');

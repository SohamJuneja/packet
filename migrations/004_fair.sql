-- Provably fair split anchored to CKB (lib/fair.ts).
-- fair_version 0: seed = seed_secret (packets funded before this migration, or when the CKB RPC was unreachable).
-- fair_version 1: seed = sha256(seed_secret || fair_block_hash), the CKB testnet tip when the packet was funded.
ALTER TABLE packets ADD COLUMN fair_block_number INTEGER;
ALTER TABLE packets ADD COLUMN fair_block_hash TEXT;
ALTER TABLE packets ADD COLUMN fair_version INTEGER NOT NULL DEFAULT 0 CHECK (fair_version IN (0, 1));

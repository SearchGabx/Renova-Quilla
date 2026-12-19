-- Issue #6 (renova_badge) and Issue #9 (Trustless Work escrows & campaign cancellation)
-- Preserves 001, 002, and 003 checksums intact.

ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS credential_tx_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS credential_contract_id text,
  ADD COLUMN IF NOT EXISTS credential_updated_at timestamptz;

ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS engagement_id text UNIQUE,
  ADD COLUMN IF NOT EXISTS escrow_status text NOT NULL DEFAULT 'deployed'
    CHECK (escrow_status IN ('pending','deployed','cancelled','completed')),
  ADD COLUMN IF NOT EXISTS deploy_tx_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS cancel_tx_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS refund_policy text,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz;

UPDATE campaigns
  SET engagement_id = id::text
  WHERE engagement_id IS NULL;

CREATE INDEX IF NOT EXISTS stellar_intents_entity_lookup
  ON stellar_intents(operation_type, entity_type, entity_id, status, expires_at DESC);

CREATE INDEX IF NOT EXISTS campaigns_escrow_status
  ON campaigns(escrow_status, status);

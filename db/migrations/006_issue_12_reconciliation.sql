-- Issue #12 (donations reconciliation, foundation bridge forward, milestone evidence/approve/release/dispute)
-- Preserves 001, 002, 003, 004, and 005 checksums intact.

ALTER TABLE milestones
  ADD COLUMN IF NOT EXISTS evidence_tx_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS approve_tx_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS dispute_tx_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS dispute_resolve_tx_hash text UNIQUE,
  ADD COLUMN IF NOT EXISTS dispute_resolution text
    CHECK (dispute_resolution IN ('Approved','Rejected'));

CREATE INDEX IF NOT EXISTS donation_receipts_channel_status
  ON donation_receipts(donation_channel, receipt_status, issued_at DESC);

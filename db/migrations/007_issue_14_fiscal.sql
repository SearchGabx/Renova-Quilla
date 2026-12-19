-- Issue #14 (treasury close, receipts and private reports)
-- Preserves 001, 002, 003, 004, 005, and 006 checksums intact.

ALTER TABLE donation_receipts
  ADD COLUMN IF NOT EXISTS tax_validated boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS tax_validated_at timestamptz;

CREATE INDEX IF NOT EXISTS donation_receipts_tax_validated
  ON donation_receipts(tax_validated, issued_at DESC);

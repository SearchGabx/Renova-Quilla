-- Issue #10 (private supports and quote/invoice XML validation)
-- Preserves 001, 002, 003 and 004 checksums intact.

ALTER TABLE invoice_xml
  ADD COLUMN IF NOT EXISTS subtotal_cop integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS sha256_hash text;

CREATE INDEX IF NOT EXISTS invoice_milestone_latest
  ON invoice_xml(milestone_id, uploaded_at DESC);

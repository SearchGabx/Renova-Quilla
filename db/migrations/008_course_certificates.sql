-- Certificados de curso generados por Renova. Conserva 001-007 intactas.

CREATE SEQUENCE IF NOT EXISTS course_certificate_seq;

ALTER TABLE module_progress
  DROP CONSTRAINT IF EXISTS module_progress_status_check;

ALTER TABLE module_progress
  ADD COLUMN IF NOT EXISTS certificate_folio text UNIQUE,
  ADD COLUMN IF NOT EXISTS certificate_issued_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text;

ALTER TABLE module_progress
  ADD CONSTRAINT module_progress_status_check
  CHECK (status IN ('pending', 'completed', 'approved', 'rejected'));

UPDATE module_progress
SET
  certificate_folio = 'RNV-' ||
    CASE module_key
      WHEN 'marketing' THEN 'MKT'
      WHEN 'proyectos' THEN 'PRY'
      ELSE 'CON'
    END || '-' ||
    to_char(COALESCE(completed_at, reviewed_at, now()), 'YYYY') || '-' ||
    lpad(nextval('course_certificate_seq')::text, 4, '0'),
  certificate_issued_at = COALESCE(completed_at, reviewed_at, now())
WHERE status IN ('completed', 'approved')
  AND certificate_folio IS NULL;

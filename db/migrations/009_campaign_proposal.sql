ALTER TABLE campaigns
  ADD COLUMN IF NOT EXISTS problem_summary text,
  ADD COLUMN IF NOT EXISTS beneficiary_profile text,
  ADD COLUMN IF NOT EXISTS beneficiary_count integer CHECK (beneficiary_count > 0),
  ADD COLUMN IF NOT EXISTS location_label text;

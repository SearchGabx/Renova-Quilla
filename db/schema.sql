CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL CHECK (email = lower(email)),
  password_hash text NOT NULL,
  role text NOT NULL CHECK (role IN ('org','donor','admin')),
  stellar_address text UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid UNIQUE NOT NULL REFERENCES users,
  name text NOT NULL,
  rut_status text NOT NULL DEFAULT 'pending',
  credential_status text NOT NULL DEFAULT 'None' CHECK (credential_status IN ('None','Active','Revoked'))
);

CREATE TABLE IF NOT EXISTS module_progress (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  module_key text NOT NULL CHECK (module_key IN ('marketing','proyectos','contabilidad')),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','approved')),
  mock_deliverable text, completed_at timestamptz, reviewed_at timestamptz,
  UNIQUE (org_id, module_key)
);

CREATE TABLE IF NOT EXISTS campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES organizations,
  trustless_contract_id text UNIQUE,
  title text NOT NULL, category text NOT NULL,
  public_summary text NOT NULL, description text,
  goal_cop integer NOT NULL CHECK (goal_cop > 0),
  status text NOT NULL DEFAULT 'Active' CHECK (status IN ('Active','Cancelled','Completed')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS milestones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES campaigns,
  position integer NOT NULL CHECK (position > 0),
  title text NOT NULL, amount_cop integer NOT NULL CHECK (amount_cop > 0),
  status text NOT NULL DEFAULT 'Pending' CHECK (status IN
    ('Pending','Submitted','Approved','Released','Rejected','Disputed')),
  reason_code text, release_tx_hash text UNIQUE,
  UNIQUE (campaign_id, position)
);

CREATE TABLE IF NOT EXISTS evidence_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id uuid NOT NULL REFERENCES milestones,
  encrypted_file bytea NOT NULL, mime_type text NOT NULL,
  privacy_checked boolean NOT NULL CHECK (privacy_checked),
  private_nonce bytea NOT NULL, sha256_hash text NOT NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS invoice_xml (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  milestone_id uuid NOT NULL REFERENCES milestones,
  doc_type text NOT NULL CHECK (doc_type IN ('quote','invoice')),
  encrypted_xml bytea NOT NULL, total_cop integer NOT NULL CHECK (total_cop > 0),
  validation_status text NOT NULL DEFAULT 'pending' CHECK (validation_status IN ('pending','valid','rejected')),
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS donation_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  campaign_id uuid NOT NULL REFERENCES campaigns,
  donor_user_id uuid NOT NULL REFERENCES users,
  donation_channel text NOT NULL CHECK (donation_channel IN ('DirectToOrg','ViaFoundation')),
  tax_eligible boolean GENERATED ALWAYS AS (donation_channel = 'ViaFoundation') STORED,
  receipt_status text NOT NULL CHECK (receipt_status IN ('ReceivedByFoundation','EscrowFunded')),
  encrypted_identity bytea,
  amount_cop integer NOT NULL CHECK (amount_cop > 0),
  stellar_tx_hash text UNIQUE, funding_tx_hash text UNIQUE,
  simulated boolean NOT NULL DEFAULT false,
  issued_at timestamptz NOT NULL DEFAULT now(),
  CHECK (simulated OR stellar_tx_hash IS NOT NULL),
  CHECK (donation_channel = 'ViaFoundation' OR receipt_status = 'EscrowFunded'),
  CHECK (donation_channel = 'DirectToOrg' OR encrypted_identity IS NOT NULL),
  CHECK (simulated OR donation_channel = 'DirectToOrg' OR receipt_status <> 'EscrowFunded' OR funding_tx_hash IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES users, actor_role text NOT NULL,
  entity_type text NOT NULL, entity_id uuid NOT NULL,
  action text NOT NULL, metadata_json jsonb NOT NULL DEFAULT '{}',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wallet_challenges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users,
  stellar_address text NOT NULL,
  network text NOT NULL CHECK (network = 'TESTNET'),
  network_passphrase text NOT NULL,
  nonce text NOT NULL UNIQUE,
  challenge_message text NOT NULL,
  challenge_xdr text NOT NULL,
  challenge_tx_hash text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','confirmed','cancelled','expired')),
  signature_mode text CHECK (signature_mode IN ('xdr','sep53')),
  signature_hash text UNIQUE,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stellar_intents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL REFERENCES users,
  operation_type text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  signer_address text NOT NULL,
  network text NOT NULL CHECK (network = 'TESTNET'),
  network_passphrase text NOT NULL,
  unsigned_xdr text NOT NULL,
  tx_hash text UNIQUE,
  status text NOT NULL DEFAULT 'prepared' CHECK (status IN ('prepared','submitted','confirmed','cancelled','failed','expired')),
  ledger integer,
  metadata_json jsonb NOT NULL DEFAULT '{}',
  expires_at timestamptz NOT NULL,
  reconciled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS wallet_challenges_user ON wallet_challenges(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS stellar_intents_actor ON stellar_intents(actor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS receipt_project ON donation_receipts(campaign_id, receipt_status);
CREATE INDEX IF NOT EXISTS receipt_owner ON donation_receipts(donor_user_id, issued_at);
CREATE INDEX IF NOT EXISTS audit_time ON audit_log(created_at DESC);

CREATE OR REPLACE VIEW project_balances AS
SELECT c.id, c.org_id, o.name AS organization, c.title, c.category, c.public_summary,
       c.goal_cop, c.status, c.trustless_contract_id,
       COALESCE((SELECT sum(amount_cop) FROM donation_receipts
                 WHERE campaign_id=c.id AND receipt_status='EscrowFunded'),0)::integer AS raised,
       COALESCE((SELECT sum(amount_cop) FROM milestones
                 WHERE campaign_id=c.id AND status='Released'),0)::integer AS released
FROM campaigns c JOIN organizations o ON c.org_id=o.id;

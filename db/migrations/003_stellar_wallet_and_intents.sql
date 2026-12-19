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

CREATE TABLE IF NOT EXISTS line_shared_bot (
  singleton integer PRIMARY KEY CHECK (singleton=1),
  id uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  bot_id text NOT NULL,
  bot_name text NOT NULL,
  basic_id text NOT NULL DEFAULT '',
  token_encrypted bytea NOT NULL,
  secret_encrypted bytea NOT NULL,
  webhook_verified_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
-- Existing per-account credentials remain encrypted for rollback. Only the explicit
-- administrator migration chooses which bot becomes shared.
ALTER TABLE user_line_connections DROP CONSTRAINT IF EXISTS user_line_connections_user_id_fkey;
ALTER TABLE user_line_connections ADD CONSTRAINT user_line_connections_user_id_fkey
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE user_line_connections DROP CONSTRAINT IF EXISTS user_line_connections_bot_id_key;
CREATE UNIQUE INDEX IF NOT EXISTS line_binding_hash_unique ON user_line_connections(binding_hash)
  WHERE binding_hash IS NOT NULL;

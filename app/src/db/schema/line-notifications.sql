CREATE TABLE IF NOT EXISTS user_line_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id integer NOT NULL UNIQUE REFERENCES user_line_bot_tokens(user_id) ON DELETE CASCADE,
  bot_id text NOT NULL UNIQUE,
  bot_name text NOT NULL,
  secret_encrypted bytea NOT NULL,
  recipient_id text,
  bound_at timestamptz,
  binding_hash text,
  binding_expires_at timestamptz,
  binding_issued_at timestamptz,
  webhook_verified_at timestamptz,
  enabled boolean NOT NULL DEFAULT false,
  dry_enabled boolean NOT NULL DEFAULT true,
  weather_enabled boolean NOT NULL DEFAULT true,
  enabled_since timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS line_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  connection_id uuid NOT NULL REFERENCES user_line_connections(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('dry','suitable','unsuitable','test')),
  event_key text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','cancelled','failed')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  last_error text,
  UNIQUE(connection_id,event_key)
);
CREATE INDEX IF NOT EXISTS line_outbox_pending ON line_notification_outbox(available_at) WHERE status='pending';
ALTER TABLE line_notification_outbox ADD COLUMN IF NOT EXISTS message_text text
  CHECK (message_text IS NULL OR (kind='test' AND char_length(message_text) BETWEEN 1 AND 1000));
CREATE TABLE IF NOT EXISTS line_notification_weather (
  id integer PRIMARY KEY CHECK (id=1),
  verdict text CHECK (verdict IN ('suitable','unsuitable')),
  evaluated_at timestamptz NOT NULL
);

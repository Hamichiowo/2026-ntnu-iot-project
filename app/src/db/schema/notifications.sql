CREATE TABLE IF NOT EXISTS app_notification_preferences (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false,
  dry_enabled boolean NOT NULL DEFAULT true,
  weather_enabled boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS app_notification_devices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id uuid REFERENCES auth_sessions(id) ON DELETE SET NULL,
  installation_id uuid NOT NULL UNIQUE,
  token_encrypted bytea NOT NULL CHECK (octet_length(token_encrypted) BETWEEN 49 AND 4125),
  token_hash char(64) NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT true,
  enabled_since timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS notification_devices_owner ON app_notification_devices(user_id);
CREATE TABLE IF NOT EXISTS app_notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_id uuid NOT NULL REFERENCES app_notification_devices(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('dry','weather','test')),
  event_key text NOT NULL CHECK (char_length(event_key) BETWEEN 1 AND 160),
  target_path text NOT NULL DEFAULT '/',
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','cancelled','failed')),
  attempts integer NOT NULL DEFAULT 0,
  available_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  sent_at timestamptz,
  last_error text,
  UNIQUE(device_id,event_key)
);
CREATE INDEX IF NOT EXISTS notification_outbox_pending ON app_notification_outbox(status,available_at);
CREATE TABLE IF NOT EXISTS app_notification_weather (
  id integer PRIMARY KEY CHECK (id=1),
  eligible boolean NOT NULL,
  evaluated_at timestamptz NOT NULL
);
ALTER TABLE app_notification_outbox ADD COLUMN IF NOT EXISTS weather_verdict text NOT NULL DEFAULT 'suitable'
  CHECK (weather_verdict IN ('suitable','unsuitable'));
ALTER TABLE app_notification_weather ADD COLUMN IF NOT EXISTS verdict text
  CHECK (verdict IN ('suitable','unsuitable'));
ALTER TABLE app_notification_outbox ADD COLUMN IF NOT EXISTS message_text text
  CHECK (message_text IS NULL OR (kind='test' AND char_length(message_text) BETWEEN 1 AND 1000));
CREATE OR REPLACE FUNCTION revoke_notification_session() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL THEN
    UPDATE app_notification_devices SET enabled=false, updated_at=now() WHERE session_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS auth_session_notification_revoked ON auth_sessions;
CREATE TRIGGER auth_session_notification_revoked AFTER UPDATE OF revoked_at ON auth_sessions
  FOR EACH ROW EXECUTE FUNCTION revoke_notification_session();
CREATE OR REPLACE FUNCTION revoke_notification_user() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.disabled IS DISTINCT FROM OLD.disabled OR NEW.role IS DISTINCT FROM OLD.role
      OR NEW.password_changed_at IS DISTINCT FROM OLD.password_changed_at THEN
    UPDATE app_notification_devices SET enabled=false, updated_at=now() WHERE user_id=NEW.id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS user_notification_credentials_changed ON users;
CREATE TRIGGER user_notification_credentials_changed AFTER UPDATE OF disabled,role,password_changed_at ON users
  FOR EACH ROW EXECUTE FUNCTION revoke_notification_user();

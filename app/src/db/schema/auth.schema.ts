import { requireSql } from '../client';

export async function ensureAuthSchema(requireAdministrator = true): Promise<void> {
  const sql = requireSql();
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'viewer'`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled BOOLEAN NOT NULL DEFAULT false`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS password_changed_at TIMESTAMPTZ NOT NULL DEFAULT now()`;
  await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TIMESTAMPTZ`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_unique ON users (lower(username))`;
  await sql`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_role_check') THEN
      ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('administrator', 'operator', 'viewer'));
    END IF;
  END $$`;
  await sql`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      token_hash CHAR(64) NOT NULL UNIQUE,
      previous_token_hash CHAR(64),
      previous_valid_until TIMESTAMPTZ,
      csrf_hash CHAR(64) NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      rotated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL,
      absolute_expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      ip_hash CHAR(64) NOT NULL,
      user_agent TEXT NOT NULL DEFAULT ''
    )`;
  await sql`CREATE INDEX IF NOT EXISTS auth_sessions_user_active_idx ON auth_sessions (user_id, created_at DESC) WHERE revoked_at IS NULL`;
  await sql`CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON auth_sessions (expires_at)`;
  await sql`
    CREATE TABLE IF NOT EXISTS login_attempts (
      key_hash CHAR(64) PRIMARY KEY,
      failures INTEGER NOT NULL,
      window_started_at TIMESTAMPTZ NOT NULL,
      blocked_until TIMESTAMPTZ,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`
    CREATE TABLE IF NOT EXISTS auth_audit_log (
      id BIGSERIAL PRIMARY KEY,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      username TEXT,
      event TEXT NOT NULL,
      ip_hash CHAR(64),
      detail TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`CREATE INDEX IF NOT EXISTS auth_audit_created_idx ON auth_audit_log (created_at DESC)`;
  await sql`
    UPDATE users SET disabled = true, updated_at = now()
    WHERE password_hash !~ '^\\$(argon2(id|i|d)|2[aby]|apr1)\\$' AND NOT disabled`;
  if (requireAdministrator) {
    const rows = await sql`SELECT count(*)::int AS count FROM users WHERE role = 'administrator' AND NOT disabled`;
    if (rows[0].count < 1) throw new Error('No active database administrator; run the administrator bootstrap before starting the app');
  }
}

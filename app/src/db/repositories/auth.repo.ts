import { ensureNotificationsSchema } from '../schema/notifications.schema';
import { ensureAuthSchema } from '../schema/auth.schema';
import { dbClient } from '../client';
import {
  digest, hashPassword, normalizeUsername, passwordNeedsUpgrade, verifyPassword,
  type AuthRole,
} from '../../services/auth/security';
import type { AuthUser } from '../../services/auth/session.service';

const LOGIN_WINDOW_MS = 15 * 60 * 1000;
const MAX_LOGIN_FAILURES = 5;
const DUMMY_HASH = '$argon2id$v=19$m=65536,t=2,p=1$tFq+9AVr1bfPxQdh6E8DQRhEXg/M/SqYCNu6gVdRRNs$GzJ8PuBi+K+BVojzPfS5mjnC8OpLGtv8KJqF99eP6a4';

export interface ManagedUser extends AuthUser {
  disabled: boolean;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

interface UserRow {
  id: number;
  username: string;
  password_hash: string;
  role: AuthRole;
  disabled: boolean;
}

export function authDatabase() {
  if (!dbClient.isConnected()) throw new Error('Authentication database unavailable');
  return dbClient.sql;
}

export async function audit(event: string, data: { userId?: number; username?: string; ip?: string; detail?: string } = {}) {
  try {
    await authDatabase()`
      INSERT INTO auth_audit_log (user_id, username, event, ip_hash, detail)
      VALUES (${data.userId ?? null}, ${data.username ?? null}, ${event}, ${data.ip ? digest(data.ip) : null}, ${data.detail?.slice(0, 240) ?? null})`;
  } catch (error) {
    console.error('[Auth] Could not write audit event:', (error as Error).message);
  }
}

const attemptKey = (ip: string, username: string) => digest(`${ip}\0${normalizeUsername(username)}`);

export async function loginAllowed(ip: string, username: string): Promise<{ allowed: boolean; retryAfter: number }> {
  const rows = await authDatabase()`SELECT blocked_until FROM login_attempts WHERE key_hash = ${attemptKey(ip, username)}`;
  if (!rows.length || !rows[0].blocked_until) return { allowed: true, retryAfter: 0 };
  const remaining = new Date(rows[0].blocked_until).getTime() - Date.now();
  return remaining > 0 ? { allowed: false, retryAfter: Math.ceil(remaining / 1000) } : { allowed: true, retryAfter: 0 };
}

export async function recordLoginFailure(ip: string, username: string) {
  const key = attemptKey(ip, username);
  await authDatabase().begin(async (tx: ReturnType<typeof authDatabase>) => {
    await tx`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    const rows = await tx`SELECT failures, window_started_at FROM login_attempts WHERE key_hash = ${key} FOR UPDATE`;
    const now = Date.now();
    if (!rows.length || now - new Date(rows[0].window_started_at).getTime() > LOGIN_WINDOW_MS) {
      await tx`
        INSERT INTO login_attempts (key_hash, failures, window_started_at, blocked_until, updated_at)
        VALUES (${key}, 1, now(), NULL, now())
        ON CONFLICT (key_hash) DO UPDATE SET failures = 1, window_started_at = now(), blocked_until = NULL, updated_at = now()`;
      return;
    }
    const failures = Number(rows[0].failures) + 1;
    await tx`
      UPDATE login_attempts SET failures = ${failures},
        blocked_until = ${failures >= MAX_LOGIN_FAILURES ? new Date(now + LOGIN_WINDOW_MS) : null}, updated_at = now()
      WHERE key_hash = ${key}`;
  });
}

export async function clearLoginFailures(ip: string, username: string) {
  await authDatabase()`DELETE FROM login_attempts WHERE key_hash = ${attemptKey(ip, username)}`;
}

export async function verifyCredentials(username: string, password: string, sql: ReturnType<typeof authDatabase>): Promise<AuthUser | null> {
  const rows = await sql`
    SELECT id, username, password_hash, role, disabled FROM users WHERE lower(username) = ${normalizeUsername(username)} LIMIT 1 FOR UPDATE` as UserRow[];
  const row = rows[0];
  const valid = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH);
  if (!row || row.disabled || !valid) return null;
  if (passwordNeedsUpgrade(row.password_hash)) {
    const upgraded = await hashPassword(password);
    await sql`UPDATE users SET password_hash = ${upgraded}, password_changed_at = now(), updated_at = now() WHERE id = ${row.id}`;
  }
  return { id: row.id, username: row.username, role: row.role };
}

export async function listUsers(): Promise<ManagedUser[]> {
  return await authDatabase()`
    SELECT id, username, role, disabled, created_at, updated_at, last_login_at FROM users ORDER BY lower(username)` as ManagedUser[];
}

export async function createUser(username: string, password: string, role: AuthRole): Promise<ManagedUser> {
  const hash = await hashPassword(password);
  const rows = await authDatabase()`
    INSERT INTO users (username, password_hash, role, disabled, password_changed_at, updated_at)
    VALUES (${username}, ${hash}, ${role}, false, now(), now())
    RETURNING id, username, role, disabled, created_at, updated_at, last_login_at` as ManagedUser[];
  return rows[0]!;
}

async function activeAdministratorCount(tx = authDatabase()) {
  const rows = await tx`SELECT count(*)::int AS count FROM users WHERE role = 'administrator' AND NOT disabled`;
  return Number(rows[0].count);
}

export async function updateUser(
  actorId: number,
  id: number,
  changes: { role?: AuthRole; disabled?: boolean; password?: string },
): Promise<ManagedUser | null> {
  return await authDatabase().begin(async (tx: ReturnType<typeof authDatabase>) => {
    await tx`SELECT pg_advisory_xact_lock(208901)`;
    const rows = await tx`SELECT id, role, disabled FROM users WHERE id = ${id} FOR UPDATE`;
    if (!rows.length) return null;
    const current = rows[0];
    const nextRole = changes.role ?? current.role;
    const nextDisabled = changes.disabled ?? current.disabled;
    if (id === actorId && (nextDisabled || nextRole !== 'administrator')) throw new Error('不能停用自己或移除自己的管理員權限');
    if (current.role === 'administrator' && !current.disabled && (nextRole !== 'administrator' || nextDisabled)) {
      if (await activeAdministratorCount(tx) <= 1) throw new Error('至少要保留一個啟用中的管理員');
    }
    const passwordHash = changes.password ? await hashPassword(changes.password) : null;
    const updated = await tx`
      UPDATE users SET role = ${nextRole}, disabled = ${nextDisabled},
        password_hash = COALESCE(${passwordHash}, password_hash),
        password_changed_at = CASE WHEN ${passwordHash !== null} THEN now() ELSE password_changed_at END,
        updated_at = now()
      WHERE id = ${id}
      RETURNING id, username, role, disabled, created_at, updated_at, last_login_at`;
    if (changes.role !== undefined || changes.disabled !== undefined || passwordHash) {
      await tx`UPDATE auth_sessions SET revoked_at = now() WHERE user_id = ${id} AND revoked_at IS NULL`;
    }
    return updated[0] as ManagedUser;
  });
}

export async function deleteUser(actorId: number, id: number): Promise<boolean> {
  if (actorId === id) throw new Error('不能刪除自己的帳號');
  return await authDatabase().begin(async (tx: ReturnType<typeof authDatabase>) => {
    await tx`SELECT pg_advisory_xact_lock(208901)`;
    const rows = await tx`SELECT role, disabled FROM users WHERE id = ${id} FOR UPDATE`;
    if (!rows.length) return false;
    if (rows[0].role === 'administrator' && !rows[0].disabled && await activeAdministratorCount(tx) <= 1) {
      throw new Error('至少要保留一個啟用中的管理員');
    }
    await tx`DELETE FROM users WHERE id = ${id}`;
    return true;
  });
}

export async function changeOwnPassword(userId: number, currentPassword: string, password: string): Promise<boolean> {
  const rows = await authDatabase()`SELECT password_hash FROM users WHERE id = ${userId} AND NOT disabled`;
  if (!rows.length || !await verifyPassword(currentPassword, rows[0].password_hash)) return false;
  const hash = await hashPassword(password);
  return authDatabase().begin(async (tx: ReturnType<typeof authDatabase>) => {
    const updated = await tx`UPDATE users SET password_hash = ${hash}, password_changed_at = now(), updated_at = now()
      WHERE id = ${userId} AND password_hash = ${rows[0].password_hash} AND NOT disabled RETURNING id`;
    if (!updated.length) return false;
    await tx`UPDATE auth_sessions SET revoked_at = now() WHERE user_id = ${userId} AND revoked_at IS NULL`;
    return true;
  });
}

export async function listSessions(userId: number, currentId: string) {
  const rows = await authDatabase()`
    SELECT id, created_at, last_seen_at, expires_at, absolute_expires_at, user_agent, ip_hash
    FROM auth_sessions WHERE user_id = ${userId} AND revoked_at IS NULL AND expires_at > now() AND absolute_expires_at > now()
    ORDER BY last_seen_at DESC`;
  return rows.map((row: Record<string, unknown>) => ({
    id: row.id, current: row.id === currentId, created_at: row.created_at, last_seen_at: row.last_seen_at,
    expires_at: row.expires_at, absolute_expires_at: row.absolute_expires_at,
    user_agent: String(row.user_agent || '').slice(0, 120),
  }));
}

export async function revokeSession(userId: number, sessionId: string) {
  return authDatabase().begin(async (tx: ReturnType<typeof authDatabase>) => {
    await tx`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
    const rows = await tx`UPDATE auth_sessions SET revoked_at=clock_timestamp()
      WHERE id=${sessionId}::uuid AND user_id=${userId} AND revoked_at IS NULL RETURNING id`;
    return rows.length>0;
  });
}

export async function revokeAllSessions(userId: number, exceptId?: string) {
  await authDatabase().begin(async (tx: ReturnType<typeof authDatabase>) => {
    await tx`SELECT id FROM users WHERE id=${userId} FOR UPDATE`;
    await tx`UPDATE auth_sessions SET revoked_at=clock_timestamp()
      WHERE user_id=${userId} AND (${exceptId ?? null}::uuid IS NULL OR id<>${exceptId ?? null}::uuid) AND revoked_at IS NULL`;
    if (!exceptId) await tx`UPDATE app_notification_devices SET enabled=false,updated_at=clock_timestamp() WHERE user_id=${userId}`;
  });
}

export async function cleanupAuthData() {
  const sql = authDatabase();
  const accounts = await sql`SELECT DISTINCT user_id FROM auth_sessions
    WHERE absolute_expires_at<clock_timestamp()-interval '7 days' OR revoked_at<clock_timestamp()-interval '7 days'
    ORDER BY user_id LIMIT 100`;
  for (const account of accounts) {
    await sql.begin(async (tx: ReturnType<typeof authDatabase>) => {
      const users = await tx`SELECT id FROM users WHERE id=${account.user_id} FOR UPDATE SKIP LOCKED`;
      if (!users.length) return;
      await tx`DELETE FROM auth_sessions WHERE user_id=${account.user_id}
        AND (absolute_expires_at<clock_timestamp()-interval '7 days' OR revoked_at<clock_timestamp()-interval '7 days')`;
    });
  }
  await sql`DELETE FROM login_attempts WHERE updated_at<clock_timestamp()-interval '1 day'`;
  await sql`DELETE FROM auth_audit_log WHERE created_at<clock_timestamp()-interval '180 days'`;
}

export async function bootstrapAdministrator(username: string, password: string) {
  await ensureAuthSchema(false);
  await ensureNotificationsSchema();
  const hash = await hashPassword(password);
  await authDatabase().begin(async (tx: ReturnType<typeof authDatabase>) => {
    await tx`UPDATE users SET disabled = true, updated_at = now() WHERE role = 'administrator'`;
    await tx`
      INSERT INTO users (username, password_hash, role, disabled, password_changed_at, updated_at)
      VALUES (${username}, ${hash}, 'administrator', false, now(), now())
      ON CONFLICT ((lower(username))) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = 'administrator',
        disabled = false, password_changed_at = now(), updated_at = now()`;
    await tx`UPDATE auth_sessions SET revoked_at = now() WHERE revoked_at IS NULL`;
    await tx`UPDATE app_notification_devices SET enabled=false,updated_at=now()`;
  });
}

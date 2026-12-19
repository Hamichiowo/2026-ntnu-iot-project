import { randomBytes } from 'node:crypto';
import type { Context, Next } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { dbClient } from '../../db/client';
import {
  apr1, digest, mayMutate, safeEqual, sessionDeadline, shouldRotate, shouldTouch,
  SESSION_ABSOLUTE_MS, type AuthRole,
} from './security';

export { apr1 };

export interface AuthUser {
  id: number;
  username: string;
  role: AuthRole;
}

export interface AuthSession {
  id: string;
  user: AuthUser;
  csrfToken: string;
  createdAt: number;
  expiresAt: number;
  absoluteExpiresAt: number;
}

interface SessionRow {
  id: string;
  token_hash: string;
  previous_token_hash: string | null;
  csrf_hash: string;
  user_id: number;
  username: string;
  role: AuthRole;
  created_at: Date | string;
  last_seen_at: Date | string;
  rotated_at: Date | string;
  expires_at: Date | string;
  absolute_expires_at: Date | string;
}

const requestSessions = new WeakMap<object, AuthSession>();
const testSessions = new Map<string, AuthSession>();
const token = () => randomBytes(32).toString('base64url');
const secureCookies = () => process.env.AUTH_COOKIE_SECURE !== 'false';
const sessionCookie = () => secureCookies() ? '__Host-maps6_session' : 'maps6_session';
const csrfCookie = () => secureCookies() ? '__Host-maps6_csrf' : 'maps6_csrf';
const toMs = (value: Date | string) => new Date(value).getTime();
const testing = () => process.env.NODE_ENV === 'test';

function setSessionCookie(context: Context, value: string, maxAge: number) {
  setCookie(context, sessionCookie(), value, {
    path: '/', httpOnly: true, secure: secureCookies(), sameSite: 'Strict', maxAge, priority: 'High',
  });
}

function setCsrfCookie(context: Context, value: string, maxAge: number) {
  setCookie(context, csrfCookie(), value, {
    path: '/', httpOnly: false, secure: secureCookies(), sameSite: 'Strict', maxAge, priority: 'High',
  });
}

function clearCookies(context: Context) {
  deleteCookie(context, sessionCookie(), { path: '/', secure: secureCookies() });
  deleteCookie(context, csrfCookie(), { path: '/', secure: secureCookies() });
}

export async function createSession(context: Context, user: AuthUser, transaction?: typeof dbClient.sql): Promise<AuthSession> {
  const now = Date.now();
  const rawToken = token();
  const csrfToken = token();
  const absoluteExpiresAt = now + SESSION_ABSOLUTE_MS;
  const expiresAt = sessionDeadline(now, absoluteExpiresAt);
  const maxAge = Math.floor((expiresAt - now) / 1000);

  if (testing() && !dbClient.isConnected()) {
    const session: AuthSession = { id: crypto.randomUUID(), user, csrfToken, createdAt: now, expiresAt, absoluteExpiresAt };
    testSessions.set(rawToken, session);
    setSessionCookie(context, rawToken, maxAge);
    setCsrfCookie(context, csrfToken, maxAge);
    return session;
  }

  const sql = dbClient.sql;
  const ipHash = digest(context.req.header('X-Real-IP') || 'unknown');
  const userAgent = (context.req.header('User-Agent') || '').slice(0, 240);
  const insert = async (tx: typeof sql) => {
    await tx`SELECT id FROM users WHERE id = ${user.id} FOR UPDATE`;
    const inserted = await tx`
      INSERT INTO auth_sessions (token_hash, csrf_hash, user_id, expires_at, absolute_expires_at, ip_hash, user_agent)
      VALUES (${digest(rawToken)}, ${digest(csrfToken)}, ${user.id}, ${new Date(expiresAt)}, ${new Date(absoluteExpiresAt)}, ${ipHash}, ${userAgent})
      RETURNING id`;
    await tx`
      DELETE FROM auth_sessions WHERE id IN (
        SELECT id FROM auth_sessions WHERE user_id = ${user.id} AND revoked_at IS NULL
        ORDER BY created_at DESC OFFSET 10
      )`;
    await tx`UPDATE users SET last_login_at = now(), updated_at = now() WHERE id = ${user.id}`;
    return inserted;
  };
  const rows = transaction ? await insert(transaction) : await sql.begin(insert);
  const session: AuthSession = { id: rows[0].id, user, csrfToken, createdAt: now, expiresAt, absoluteExpiresAt };
  setSessionCookie(context, rawToken, maxAge);
  setCsrfCookie(context, csrfToken, maxAge);
  return session;
}

export async function readSession(context: Context): Promise<AuthSession | null> {
  const rawToken = getCookie(context, sessionCookie());
  if (!rawToken) return null;
  if (testing() && !dbClient.isConnected()) {
    const session = testSessions.get(rawToken) ?? null;
    if (!session || session.expiresAt <= Date.now()) return null;
    requestSessions.set(context, session);
    return session;
  }
  if (!dbClient.isConnected()) return null;

  const now = Date.now();
  const tokenHash = digest(rawToken);
  const rows = await dbClient.sql`
    SELECT s.id, s.token_hash, s.previous_token_hash, s.csrf_hash, s.user_id,
           u.username, u.role, s.created_at, s.last_seen_at, s.rotated_at,
           s.expires_at, s.absolute_expires_at
    FROM auth_sessions s JOIN users u ON u.id = s.user_id
    WHERE (s.token_hash = ${tokenHash} OR (s.previous_token_hash = ${tokenHash} AND s.previous_valid_until > now()))
      AND s.revoked_at IS NULL AND s.expires_at > now() AND s.absolute_expires_at > now()
      AND NOT u.disabled AND u.password_changed_at <= s.created_at
    LIMIT 1` as SessionRow[];
  if (!rows.length) { clearCookies(context); return null; }
  const row = rows[0]!;
  const absoluteExpiresAt = toMs(row.absolute_expires_at);
  let expiresAt = toMs(row.expires_at);
  let csrfToken = getCookie(context, csrfCookie()) || '';

  if (!csrfToken || !safeEqual(digest(csrfToken), row.csrf_hash)) {
    csrfToken = token();
    await dbClient.sql`UPDATE auth_sessions SET csrf_hash = ${digest(csrfToken)} WHERE id = ${row.id}::uuid`;
  }
  if (shouldTouch(toMs(row.last_seen_at), now)) {
    expiresAt = sessionDeadline(now, absoluteExpiresAt);
    await dbClient.sql`UPDATE auth_sessions SET last_seen_at = now(), expires_at = ${new Date(expiresAt)} WHERE id = ${row.id}::uuid`;
  }
  if (row.token_hash === tokenHash && shouldRotate(toMs(row.rotated_at), now)) {
    const nextToken = token();
    const rotated = await dbClient.sql`
      UPDATE auth_sessions SET previous_token_hash = token_hash, previous_valid_until = now() + interval '30 seconds',
        token_hash = ${digest(nextToken)}, rotated_at = now()
      WHERE id = ${row.id}::uuid AND token_hash = ${tokenHash} RETURNING id`;
    if (rotated.length) setSessionCookie(context, nextToken, Math.max(1, Math.floor((expiresAt - now) / 1000)));
  }
  setCsrfCookie(context, csrfToken, Math.max(1, Math.floor((expiresAt - now) / 1000)));
  const session: AuthSession = {
    id: row.id,
    user: { id: row.user_id, username: row.username, role: row.role },
    csrfToken, createdAt: toMs(row.created_at), expiresAt, absoluteExpiresAt,
  };
  requestSessions.set(context, session);
  return session;
}

export const currentSession = (context: Context) => requestSessions.get(context) ?? null;

export async function destroySession(context: Context) {
  const rawToken = getCookie(context, sessionCookie());
  if (rawToken) {
    if (testing() && !dbClient.isConnected()) testSessions.delete(rawToken);
    else if (dbClient.isConnected()) {
      const hash = digest(rawToken);
      await dbClient.sql.begin(async (tx: typeof dbClient.sql) => {
        await tx`SELECT id FROM users WHERE id IN (
          SELECT user_id FROM auth_sessions WHERE token_hash=${hash} OR previous_token_hash=${hash}
        ) ORDER BY id FOR UPDATE`;
        await tx`UPDATE auth_sessions SET revoked_at=clock_timestamp()
          WHERE token_hash=${hash} OR previous_token_hash=${hash}`;
      });
    }
  }
  clearCookies(context);
}

export function validCsrf(context: Context, session: AuthSession): boolean {
  const value = context.req.header('X-CSRF-Token');
  return Boolean(value && safeEqual(value, session.csrfToken));
}

export async function sessionMiddleware(context: Context, next: Next) {
  const session = await readSession(context);
  if (!session) return context.json({ success: false, error: 'Unauthorized' }, 401);
  if (!['GET', 'HEAD', 'OPTIONS'].includes(context.req.method)) {
    if (!validCsrf(context, session)) return context.json({ success: false, error: 'Invalid CSRF token' }, 403);
    const selfService = new RegExp('^/api/v1/auth/(logout$|change-password$|sessions/|logout-all$|line-bot-token$|line-connection(?:$|/)|notifications(?:$|/))').test(context.req.path);
    const candidateWithdrawal = context.req.method === 'DELETE' && new RegExp('^/api/v1/clothes/training-candidates/[0-9a-f-]{36}$', 'i').test(context.req.path);
    if (!selfService && !candidateWithdrawal && !mayMutate(session.user.role)) return context.json({ success: false, error: '權限不足' }, 403);
  }
  context.header('Cache-Control', 'no-store');
  await next();
}

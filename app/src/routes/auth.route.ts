import { Hono, type Context } from 'hono';
import { notificationsRoute } from './notifications.route';
import { lineBotRoute } from './line-bot.route';
import { lineConnectionsRoute } from './line-connections.route';
import { bodyLimit } from 'hono/body-limit';
import { dbClient } from '../db/client';
import { createSession, currentSession, destroySession, readSession } from '../services/auth/session.service';
import {
  audit, changeOwnPassword, clearLoginFailures, createUser, deleteUser, listSessions, listUsers,
  loginAllowed, recordLoginFailure, revokeAllSessions, revokeSession, updateUser, verifyCredentials,
} from '../db/repositories/auth.repo';
import { mayManageUsers, validPassword, validRole, validUsername, verifyPassword } from '../services/auth/security';

export const authRoute = new Hono();
authRoute.use('*', bodyLimit({ maxSize: 16384, onError: c => c.json({ success: false, error: 'Request body too large' }, 413) }));

authRoute.route('/line-bot-token', lineBotRoute);
authRoute.route('/line-connection', lineConnectionsRoute);
authRoute.route('/notifications', notificationsRoute);

const ipOf = (context: Context) => context.req.header('X-Real-IP') || 'unknown';
const jsonBody = async (context: Context) => await context.req.json().catch(() => null) as Record<string, unknown> | null;

function administrator(context: Context) {
  const session = currentSession(context);
  if (!session || !mayManageUsers(session.user.role)) return null;
  return session;
}

async function testCredential(username: string, password: string) {
  if (process.env.NODE_ENV !== 'test' || dbClient.isConnected()) return null;
  const expectedUsername = process.env.ADMIN_USERNAME || 'admin';
  const hash = process.env.ADMIN_PASSWORD_HASH || '';
  if (username !== expectedUsername || !hash || !await verifyPassword(password, hash)) return null;
  return { id: 1, username, role: 'administrator' as const };
}

authRoute.post('/login', bodyLimit({ maxSize: 4096, onError: c => c.json({ success: false, error: 'Request body too large' }, 413) }), async (context) => {
  context.header('Cache-Control', 'no-store');
  if (!context.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return context.json({ success: false, error: 'Content-Type must be application/json' }, 415);
  }
  if (Number(context.req.header('Content-Length') || 0) > 4096) {
    return context.json({ success: false, error: 'Request body too large' }, 413);
  }
  const body = await jsonBody(context);
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  if (!username || username.length > 64 || !password || password.length > 1024) {
    return context.json({ success: false, error: '帳號或密碼錯誤' }, 401);
  }
  const ip = ipOf(context);
  try {
    if (dbClient.isConnected()) {
      const throttle = await loginAllowed(ip, username);
      if (!throttle.allowed) {
        context.header('Retry-After', String(throttle.retryAfter));
        return context.json({ success: false, error: '登入嘗試過多，請稍後再試' }, 429);
      }
    }
    const testUser = await testCredential(username, password);
    const authenticated = testUser ? { user: testUser, session: await createSession(context, testUser) }
      : dbClient.isConnected() ? await dbClient.sql.begin(async (tx: typeof dbClient.sql) => {
        const user = await verifyCredentials(username, password, tx);
        return user ? { user, session: await createSession(context, user, tx) } : null;
      }) : null;
    if (!authenticated) {
      if (dbClient.isConnected()) {
        await recordLoginFailure(ip, username);
        await audit('login_failed', { username, ip });
      }
      return context.json({ success: false, error: '帳號或密碼錯誤' }, 401);
    }
    const { user, session } = authenticated;
    if (dbClient.isConnected()) {
      await clearLoginFailures(ip, username);
      await audit('login_success', { userId: user.id, username: user.username, ip });
    }
    return context.json({
      success: true, user, csrfToken: session.csrfToken,
      expiresAt: session.expiresAt, absoluteExpiresAt: session.absoluteExpiresAt,
    });
  } catch (error) {
    console.error('[Auth] Login unavailable:', (error as Error).message);
    return context.json({ success: false, error: '登入服務暫時無法使用' }, 503);
  }
});

authRoute.post('/logout', async (context) => {
  const session = currentSession(context);
  await destroySession(context);
  if (session && dbClient.isConnected()) await audit('logout', { userId: session.user.id, username: session.user.username, ip: ipOf(context) });
  return context.json({ success: true, message: 'Logged out' });
});

authRoute.get('/me', async (context) => {
  context.header('Cache-Control', 'no-store');
  const session = await readSession(context);
  if (!session) return context.json({ success: true, authenticated: false, user: null });
  return context.json({
    success: true, authenticated: true, user: session.user, csrfToken: session.csrfToken,
    expiresAt: session.expiresAt, absoluteExpiresAt: session.absoluteExpiresAt,
  });
});

authRoute.get('/users', async (context) => {
  if (!administrator(context)) return context.json({ success: false, error: '權限不足' }, 403);
  return context.json({ success: true, users: await listUsers() });
});

authRoute.post('/users', async (context) => {
  const actor = administrator(context);
  if (!actor) return context.json({ success: false, error: '權限不足' }, 403);
  const body = await jsonBody(context);
  if (!validUsername(body?.username) || !validPassword(body?.password) || !validRole(body?.role)) {
    return context.json({ success: false, error: '帳號需為 3–64 個英數字／._-，密碼至少 12 字元，並選擇有效角色' }, 400);
  }
  try {
    const user = await createUser(body.username, body.password, body.role);
    await audit('user_created', { userId: actor.user.id, username: actor.user.username, ip: ipOf(context), detail: `target=${user.id};role=${user.role}` });
    return context.json({ success: true, user }, 201);
  } catch (error) {
    if ((error as Error).message.includes('unique')) return context.json({ success: false, error: '帳號已存在' }, 409);
    throw error;
  }
});

authRoute.patch('/users/:id', async (context) => {
  const actor = administrator(context);
  if (!actor) return context.json({ success: false, error: '權限不足' }, 403);
  const id = Number(context.req.param('id'));
  const body = await jsonBody(context);
  if (!Number.isInteger(id) || id <= 0 || !body) return context.json({ success: false, error: '使用者資料格式錯誤' }, 400);
  const role = body.role === undefined ? undefined : body.role;
  const disabled = body.disabled === undefined ? undefined : body.disabled;
  const password = body.password === undefined || body.password === '' ? undefined : body.password;
  if ((role !== undefined && !validRole(role)) || (disabled !== undefined && typeof disabled !== 'boolean') || (password !== undefined && !validPassword(password))) {
    return context.json({ success: false, error: '角色、狀態或密碼格式錯誤' }, 400);
  }
  if (role === undefined && disabled === undefined && password === undefined) return context.json({ success: false, error: '沒有可更新的欄位' }, 400);
  try {
    const user = await updateUser(actor.user.id, id, { role, disabled, password });
    if (!user) return context.json({ success: false, error: '找不到使用者' }, 404);
    await audit('user_updated', { userId: actor.user.id, username: actor.user.username, ip: ipOf(context), detail: `target=${id}` });
    return context.json({ success: true, user });
  } catch (error) {
    console.warn('[Auth] User update rejected:', (error as Error).message);
    return context.json({ success: false, error: '無法更新使用者；請確認至少保留一位啟用中的 administrator' }, 409);
  }
});

authRoute.delete('/users/:id', async (context) => {
  const actor = administrator(context);
  if (!actor) return context.json({ success: false, error: '權限不足' }, 403);
  const id = Number(context.req.param('id'));
  if (!Number.isInteger(id) || id <= 0) return context.json({ success: false, error: '使用者 id 格式錯誤' }, 400);
  try {
    if (!await deleteUser(actor.user.id, id)) return context.json({ success: false, error: '找不到使用者' }, 404);
    await audit('user_deleted', { userId: actor.user.id, username: actor.user.username, ip: ipOf(context), detail: `target=${id}` });
    return context.json({ success: true });
  } catch (error) {
    console.warn('[Auth] User deletion rejected:', (error as Error).message);
    return context.json({ success: false, error: '無法刪除使用者；不能刪除自己或最後一位 administrator' }, 409);
  }
});

authRoute.post('/change-password', async (context) => {
  const session = currentSession(context);
  if (!session) return context.json({ success: false, error: 'Unauthorized' }, 401);
  const body = await jsonBody(context);
  if (typeof body?.current_password !== 'string' || !validPassword(body?.password)) {
    return context.json({ success: false, error: '目前密碼或新密碼格式錯誤；新密碼至少 12 字元' }, 400);
  }
  if (!await changeOwnPassword(session.user.id, body.current_password, body.password)) {
    return context.json({ success: false, error: '目前密碼錯誤' }, 403);
  }
  await audit('password_changed', { userId: session.user.id, username: session.user.username, ip: ipOf(context) });
  await destroySession(context);
  return context.json({ success: true, reauthenticate: true });
});

authRoute.get('/sessions', async (context) => {
  const session = currentSession(context);
  if (!session) return context.json({ success: false, error: 'Unauthorized' }, 401);
  return context.json({ success: true, sessions: await listSessions(session.user.id, session.id) });
});

authRoute.delete('/sessions/:id', async (context) => {
  const session = currentSession(context);
  if (!session) return context.json({ success: false, error: 'Unauthorized' }, 401);
  const id = context.req.param('id');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return context.json({ success: false, error: 'Session id 格式錯誤' }, 400);
  if (!await revokeSession(session.user.id, id)) return context.json({ success: false, error: '找不到 Session' }, 404);
  if (id === session.id) await destroySession(context);
  await audit('session_revoked', { userId: session.user.id, username: session.user.username, ip: ipOf(context), detail: `session=${id}` });
  return context.json({ success: true, reauthenticate: id === session.id });
});

authRoute.post('/logout-all', async (context) => {
  const session = currentSession(context);
  if (!session) return context.json({ success: false, error: 'Unauthorized' }, 401);
  await revokeAllSessions(session.user.id);
  await destroySession(context);
  await audit('sessions_revoked_all', { userId: session.user.id, username: session.user.username, ip: ipOf(context) });
  return context.json({ success: true, reauthenticate: true });
});

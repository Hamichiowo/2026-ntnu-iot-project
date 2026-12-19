import { afterAll, beforeAll, describe, expect, it, spyOn } from 'bun:test';
import { Hono } from 'hono';
import { dbClient } from '../src/db/client';
import { apiRouter } from '../src/routes';
import { ensureAuthSchema } from '../src/db/schema/auth.schema';
import { hashPassword, verifyPassword } from '../src/services/auth/security';
import { bootstrapAdministrator, changeOwnPassword, createUser } from '../src/db/repositories/auth.repo';

const integration = process.env.TEST_DATABASE_URL ? describe : describe.skip;
process.env.AUTH_COOKIE_SECURE = 'false';
const adminPassword = ['integration', 'admin', '2026'].join('-');
const viewerPassword = ['integration', 'viewer', '2026'].join('-');

function cookies(response: Response) {
  const value = response.headers.get('set-cookie') ?? '';
  const session = value.match(/maps6_session=([^;,]+)/)?.[1] ?? '';
  const csrf = value.match(/maps6_csrf=([^;,]+)/)?.[1] ?? '';
  return { session, csrf, header: `maps6_session=${session}; maps6_csrf=${csrf}` };
}

integration('Database-backed authentication', () => {
  const app = new Hono();
  app.route('/api/v1', apiRouter);
  let adminCookie = '';
  let adminCsrf = '';
  let viewerCookie = '';
  let viewerCsrf = '';

  beforeAll(async () => {
    if (!await dbClient.connect()) throw new Error('Test database unavailable');
    await dbClient.sql`
      CREATE TABLE IF NOT EXISTS users (
        id SERIAL PRIMARY KEY, username TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )`;
    await ensureAuthSchema(false);
    await bootstrapAdministrator('integration-admin', adminPassword);
  });

  afterAll(async () => { await dbClient.close(); });

  it('logs in using a database credential and stores only token hashes', async () => {
    const response = await app.request('/api/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Real-IP': '192.0.2.10' },
      body: JSON.stringify({ username: 'integration-admin', password: adminPassword }),
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { user: { role: string }; csrfToken: string };
    expect(body.user.role).toBe('administrator');
    adminCsrf = body.csrfToken;
    const parsed = cookies(response);
    adminCookie = parsed.header;
    expect(parsed.session).toHaveLength(43);
    const rows = await dbClient.sql`SELECT token_hash, csrf_hash FROM auth_sessions`;
    expect(rows[0].token_hash).toHaveLength(64);
    expect(rows[0].csrf_hash).toHaveLength(64);
    expect(rows[0].token_hash).not.toContain(parsed.session);
    expect(rows[0].csrf_hash).not.toContain(adminCsrf);
  });

  it('creates a viewer and enforces read-only access', async () => {
    const created = await app.request('/api/v1/auth/users', {
      method: 'POST', headers: { Cookie: adminCookie, 'X-CSRF-Token': adminCsrf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'integration-viewer', password: viewerPassword, role: 'viewer' }),
    });
    expect(created.status).toBe(201);
    const login = await app.request('/api/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Real-IP': '192.0.2.11' },
      body: JSON.stringify({ username: 'integration-viewer', password: viewerPassword }),
    });
    const body = await login.json() as { csrfToken: string };
    viewerCsrf = body.csrfToken;
    viewerCookie = cookies(login).header;
    expect((await app.request('/api/v1/system/health', { headers: { Cookie: viewerCookie } })).status).toBe(200);
    expect((await app.request('/api/v1/settings', {
      method: 'POST', headers: { Cookie: viewerCookie, 'X-CSRF-Token': viewerCsrf, 'Content-Type': 'application/json' }, body: '{}',
    })).status).toBe(403);
    expect((await app.request('/api/v1/auth/users', { headers: { Cookie: viewerCookie } })).status).toBe(403);
  });

  it('rotates an old cookie and revokes the current session', async () => {
    const sessionsResponse = await app.request('/api/v1/auth/sessions', { headers: { Cookie: viewerCookie } });
    const sessionsBody = await sessionsResponse.json() as { sessions: Array<{ id: string; current: boolean }> };
    const current = sessionsBody.sessions.find((session: { current: boolean }) => session.current);
    if (!current) throw new Error('Current session missing');
    await dbClient.sql`UPDATE auth_sessions SET rotated_at = now() - interval '20 minutes' WHERE id = ${current.id}::uuid`;
    const me = await app.request('/api/v1/auth/me', { headers: { Cookie: viewerCookie } });
    expect(me.status).toBe(200);
    expect(me.headers.get('set-cookie')).toContain('maps6_session=');

    const revoked = await app.request(`/api/v1/auth/sessions/${current.id}`, {
      method: 'DELETE', headers: { Cookie: viewerCookie, 'X-CSRF-Token': viewerCsrf },
    });
    expect(revoked.status).toBe(200);
    expect((await app.request('/api/v1/system/health', { headers: { Cookie: viewerCookie } })).status).toBe(401);
  });
  it('does not overwrite an administrator reset during password verification', async () => {
    const oldPassword = 'integration-race-original';
    const resetPassword = 'integration-race-admin-reset';
    const user = await createUser('integration-password-race', oldPassword, 'operator');
    const resetHash = await hashPassword(resetPassword);
    const original = Bun.password.verify;
    const verify = spyOn(Bun.password, 'verify').mockImplementation(async (password, hash, algorithm) => {
      const valid = await original(password, hash, algorithm);
      await dbClient.sql`UPDATE users SET password_hash = ${resetHash}, password_changed_at = now() WHERE id = ${user.id}`;
      return valid;
    });
    try {
      expect(await changeOwnPassword(user.id, oldPassword, 'integration-race-new-password')).toBe(false);
    } finally { verify.mockRestore(); }
    const rows = await dbClient.sql`SELECT password_hash FROM users WHERE id = ${user.id}`;
    expect(await verifyPassword(resetPassword, rows[0].password_hash)).toBe(true);
  });
  it('changes a role without a password reset and revokes existing sessions', async () => {
    const login = await app.request('/api/v1/auth/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'integration-viewer', password: viewerPassword }),
    });
    expect(login.status).toBe(200);
    const before = await dbClient.sql`SELECT id, password_hash FROM users WHERE username = 'integration-viewer'`;
    const updated = await app.request('/api/v1/auth/users/' + before[0].id, {
      method: 'PATCH', headers: { Cookie: adminCookie, 'X-CSRF-Token': adminCsrf, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'operator' }),
    });
    expect(updated.status).toBe(200);
    const after = await dbClient.sql`SELECT role, password_hash FROM users WHERE username = 'integration-viewer'`;
    expect(after[0].role).toBe('operator');
    expect(after[0].password_hash).toBe(before[0].password_hash);
    expect((await app.request('/api/v1/system/health', { headers: { Cookie: cookies(login).header } })).status).toBe(401);
  });
});

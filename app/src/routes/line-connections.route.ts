import { Hono } from 'hono';
import type { AppEnv } from '../middleware/error';
import { currentSession } from '../services/auth/session.service';
import { jsonBody, isObject, checkKeys } from '../lib/validation';
import { HttpError } from '../lib/errors';
import * as repo from '../db/repositories/line-connections.repo';
import { createBindingCode } from '../services/integrations/line-account.service';

export const lineConnectionsRoute = new Hono<AppEnv>();
lineConnectionsRoute.use('*', async (c, next) => {
  if (!currentSession(c)) return c.json({ success: false, error: 'Unauthorized' }, 401);
  c.header('Cache-Control', 'no-store');
  await next();
});
const uid = (c: Parameters<typeof currentSession>[0]) => currentSession(c)!.user.id;
lineConnectionsRoute.get('/', async c => c.json({ connection: await repo.lineConnectionMetadata(uid(c)) }));
lineConnectionsRoute.put('/', c => c.json({ error:'已改為共用 Bot，請由管理員設定' },410));
lineConnectionsRoute.post('/webhook', c => c.json({ error:'請由管理員驗證共用 Bot' },410));
lineConnectionsRoute.post('/binding-code', async c => c.json(await createBindingCode(uid(c))));
lineConnectionsRoute.put('/preferences', async c => {
  const body = await jsonBody(c);
  if (!isObject(body)) throw new HttpError(400, '通知設定格式錯誤');
  checkKeys(body, ['enabled','dry_enabled','weather_enabled']);
  if (typeof body.enabled !== 'boolean' || typeof body.dry_enabled !== 'boolean' || typeof body.weather_enabled !== 'boolean') {
    throw new HttpError(400, '通知偏好必須為布林值');
  }
  await repo.setLinePreferences(uid(c), body.enabled, body.dry_enabled, body.weather_enabled);
  return c.json({ connection: await repo.lineConnectionMetadata(uid(c)) });
});
lineConnectionsRoute.post('/test', async c => { await repo.enqueueLineTest(uid(c)); return c.json({ queued: true }, 202); });
lineConnectionsRoute.delete('/', async c => { await repo.disconnectLine(uid(c)); return c.json({ connection: await repo.lineConnectionMetadata(uid(c)) }); });

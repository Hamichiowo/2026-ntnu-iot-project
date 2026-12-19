import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { currentSession } from '../services/auth/session.service';
import { audit } from '../db/repositories/auth.repo';
import { unavailable, type AppEnv } from '../middleware/error';
import { deleteLineBotToken, lineBotMetadata, parseLineBotToken, saveLineBotToken } from '../services/integrations/line-bot.service';

export const lineBotRoute = new Hono<AppEnv>();
lineBotRoute.use('*', unavailable('LINE Bot 設定暫時無法使用，請稍後再試或聯絡管理員'));
lineBotRoute.get('/', async c => {
  const user = currentSession(c)?.user;
  if (!user) return c.json({ success: false, error: 'Unauthorized' }, 401);
  c.header('Cache-Control', 'no-store');
  return c.json({ success: true, settings: await lineBotMetadata(user.id) });
});
lineBotRoute.put('/', bodyLimit({ maxSize: 8192, onError: c => c.json({ success: false, error: '設定內容過大' }, 413) }), async c => {
  const user = currentSession(c)?.user;
  if (!user) return c.json({ success: false, error: 'Unauthorized' }, 401);
  if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return c.json({ success: false, error: '請使用 JSON 格式' }, 415);
  }
  const token = parseLineBotToken(await c.req.json().catch(() => null));
  const settings = await saveLineBotToken(user.id, token);
  await audit('line_bot_token_updated', { userId: user.id });
  c.header('Cache-Control', 'no-store');
  return c.json({ success: true, settings });
});
lineBotRoute.delete('/', async c => {
  const user = currentSession(c)?.user;
  if (!user) return c.json({ success: false, error: 'Unauthorized' }, 401);
  await deleteLineBotToken(user.id);
  await audit('line_bot_token_deleted', { userId: user.id });
  c.header('Cache-Control', 'no-store');
  return c.json({ success: true, settings: { configured: false, updated_at: null } });
});

import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { currentSession } from '../services/auth/session.service';
import { audit } from '../db/repositories/auth.repo';
import { unavailable, type AppEnv } from '../middleware/error';
import { jsonBody } from '../lib/validation';
import { sharedBotMetadata } from '../db/repositories/line-shared.repo';
import { setupSharedLineBot, configureLineWebhook } from '../services/integrations/line-account.service';

// Existing URL now manages the shared bot. Credentials are administrator-only.
export const lineBotRoute = new Hono<AppEnv>();
lineBotRoute.use('*', unavailable('LINE Bot 設定暫時無法使用，請稍後再試或聯絡管理員'));
lineBotRoute.use('*', async (c,next) => {
  const user=currentSession(c)?.user;
  if (!user) return c.json({error:'Unauthorized'},401);
  if (user.role!=='administrator') return c.json({error:'僅管理員可管理共用 LINE Bot'},403);
  c.header('Cache-Control','no-store');
  await next();
});
lineBotRoute.get('/', async c => c.json({bot:await sharedBotMetadata()}));
lineBotRoute.put('/', bodyLimit({maxSize:8192,onError:c=>c.json({error:'設定內容過大'},413)}), async c => {
  const bot=await setupSharedLineBot(await jsonBody(c));
  await audit('line_shared_bot_updated',{userId:currentSession(c)!.user.id});
  return c.json({bot});
});
lineBotRoute.post('/webhook', async c => c.json({bot:await configureLineWebhook()}));
lineBotRoute.delete('/', c=>c.json({error:'共用 Bot 不可從舊版個人 Token 介面刪除'},410));

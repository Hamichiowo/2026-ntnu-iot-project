import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { currentSession } from '../services/auth/session.service';
import { HttpError, DbUnavailableError } from '../lib/errors';
import { isUuid } from '../lib/validation';
import { encryptSecret } from '../lib/secret-storage';
import { notificationSettings, saveNotificationPreferences, registerPushDevice, removePushDevice, enqueueTest, listClipNotificationOwners, setClipNotificationOwner } from '../db/repositories/notifications.repo';
import { unavailable, type AppEnv } from '../middleware/error';
import { pushConfigured } from '../services/notifications/fcm';
import { dispatchNotificationsOnce } from '../services/notifications/dispatcher';

export const notificationsRoute = new Hono<AppEnv>();
notificationsRoute.use('*',unavailable('通知設定暫時無法使用，請稍後再試'));
notificationsRoute.use('*',bodyLimit({maxSize:8192,onError:c=>c.json({success:false,error:'通知設定內容過大'},413)}));
function actor(c: Context) { const value=currentSession(c);if(!value)throw new HTTPException(401);return value; }
async function body(c: Context, allowed: string[]) {
  if(!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json'))throw new HTTPException(415);
  const value: unknown=await c.req.json().catch(()=>null);
  if(!value || typeof value!=='object' || Array.isArray(value) || Object.keys(value).some(k=>!allowed.includes(k)))throw new HttpError(400,'通知設定格式錯誤');
  return value as Record<string,unknown>;
}
notificationsRoute.get('/', async c=>c.json({success:true,...await notificationSettings(actor(c).user.id),available:pushConfigured()}));
notificationsRoute.get('/clip-owners', async c => {
  const user = actor(c).user;
  return c.json({success:true,clips:await listClipNotificationOwners(user.id,user.role==='administrator')});
});
notificationsRoute.put('/clip-owners/:id', async c => {
  const user = actor(c).user;
  if (user.role !== 'administrator') throw new HTTPException(403);
  const clipId = c.req.param('id');
  const value = await body(c,['user_id']);
  if (!isUuid(clipId) || (value.user_id !== null && (typeof value.user_id !== 'number'
      || !Number.isSafeInteger(value.user_id) || value.user_id < 1 || value.user_id > 2147483647))) {
    throw new HttpError(400,'衣夾或帳號編號錯誤');
  }
  await setClipNotificationOwner(user.id,clipId,value.user_id as number | null);
  return c.json({success:true});
});
notificationsRoute.put('/preferences',async c=>{
  const user=actor(c).user;
  const value=await body(c,['enabled','dry_enabled','weather_enabled']);
  if(typeof value.enabled!=='boolean'||typeof value.dry_enabled!=='boolean'||typeof value.weather_enabled!=='boolean')throw new HttpError(400,'請提供完整通知偏好');
  if(value.enabled&&!pushConfigured())throw new DbUnavailableError('Push notifications');
  return c.json({success:true,...await saveNotificationPreferences(user.id,{enabled:value.enabled,dry_enabled:value.dry_enabled,weather_enabled:value.weather_enabled})});
});
notificationsRoute.put('/device',async c=>{
  const session=actor(c);const value=await body(c,['installation_id','token']);
  if(!isUuid(value.installation_id)||typeof value.token!=='string'||!/^[\x21-\x7e]{20,4096}$/.test(value.token))throw new HttpError(400,'裝置通知資料格式錯誤');
  if(!pushConfigured())throw new DbUnavailableError('Push notifications');
  const encrypted=encryptSecret(value.token,'FCM_TOKEN_ENCRYPTION_KEY',`fcm-device:${value.installation_id}:user:${session.user.id}`);
  const device=await registerPushDevice(session.user.id,session.id,value.installation_id,createHash('sha256').update(value.token).digest('hex'),encrypted);
  return c.json({success:true,...device});
});
notificationsRoute.delete('/devices/:id',async c=>{
  const user=actor(c).user;const id=c.req.param('id');if(!isUuid(id))throw new HttpError(400,'裝置編號錯誤');
  await removePushDevice(user.id,id);return c.json({success:true});
});
notificationsRoute.post('/test',async c=>{
  const user=actor(c).user;const value=await body(c,['device_id']);if(!isUuid(value.device_id))throw new HttpError(400,'裝置編號錯誤');
  if(!pushConfigured())throw new DbUnavailableError('Push notifications');
  await enqueueTest(user.id,value.device_id);
  void dispatchNotificationsOnce().catch(()=>console.warn('[Notifications] Test dispatch unavailable'));
  return c.json({success:true,queued:true},202);
});

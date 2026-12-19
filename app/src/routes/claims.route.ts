// /api/v1/clothes/claims: adding a clip with its QR sticker (services/clothes/claims.service.ts).
//   GET  /                  devices that reported but are not added yet
//   GET  /:deviceId         for /claim: added already? heard from?
//   GET  /:deviceId/code    the claim code, for printing the sticker
//   POST /                  { device_id, code, name? } → adds the clip
import { Hono } from 'hono';
import { jsonBody } from '../lib/validation';
import { unavailable, type AppEnv } from '../middleware/error';
import { claim, claimStatus, codeOf, listUnclaimed, parseClaim, parseDeviceId } from '../services/clothes/claims.service';

export const claimsRoute = new Hono<AppEnv>();

claimsRoute.get('/', unavailable('資料庫無法讀取，待新增的衣夾暫時不可用'), async (c) =>
  c.json({ success: true, unclaimed: await listUnclaimed() }));

claimsRoute.get('/:deviceId', unavailable('資料庫無法讀取，衣夾狀態暫時不可用'), async (c) =>
  c.json({ success: true, ...await claimStatus(parseDeviceId(c.req.param('deviceId'))) }));

claimsRoute.get('/:deviceId/code', unavailable('資料庫無法讀取，認領碼暫時不可用'), async (c) =>
  c.json({ success: true, ...await codeOf(parseDeviceId(c.req.param('deviceId'))) }));

claimsRoute.post('/', unavailable('資料庫無法寫入，衣夾沒有新增'), async (c) => {
  const input = parseClaim(await jsonBody(c));
  return c.json({ success: true, clip: await claim(input) }, 201);
});

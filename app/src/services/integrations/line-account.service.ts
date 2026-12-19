import { randomBytes, createHash } from 'node:crypto';
import { HttpError } from '../../lib/errors';
import { decryptSecret, encryptSecret } from '../../lib/secret-storage';
import * as repo from '../../db/repositories/line-connections.repo';
import { sharedBot, sharedBotMetadata, saveSharedBot } from '../../db/repositories/line-shared.repo';
import { parseLineBotToken } from './line-bot.service';
import { requireSql } from '../../db/client';
import { validLineSignature, createLineReplySender, lineReplies } from './line-webhook.service';

const KEY = 'LINE_BOT_TOKEN_ENCRYPTION_KEY';
const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');
export function decryptLineToken(userId: number, encrypted: Uint8Array) {
  return decryptSecret(encrypted, KEY, `line-bot-token:user:${userId}`);
}
export function decryptSharedLineToken(encrypted: Uint8Array) {
  return decryptSecret(encrypted, KEY, 'line-shared-bot:token');
}
async function lineApi(token: string, path: string, method = 'GET', body?: unknown) {
  try {
    const response = await fetch(`https://api.line.me/v2/bot/${path}`, {
      method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) { await response.body?.cancel(); throw new Error('LINE rejected request'); }
    const data = await response.json();
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid LINE response');
    return data as Record<string, unknown>;
  } catch { throw new HttpError(503, 'LINE 驗證或設定失敗，請確認 Channel Token 與權限'); }
}
export async function setupSharedLineBot(body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => !['secret','token'].includes(k))
    || !('secret' in body) || typeof body.secret !== 'string' || !/^[a-fA-F0-9]{32}$/.test(body.secret.trim())) {
    throw new HttpError(400, '請提供 32 碼 Channel secret');
  }
  const token=parseLineBotToken({token:'token' in body ? body.token : null});
  const bot = await lineApi(token, 'info');
  if (typeof bot.userId !== 'string' || !/^U[0-9a-f]{32}$/.test(bot.userId)) throw new HttpError(503, 'LINE Bot 資訊無效');
  await saveSharedBot({botId:bot.userId,name:String(bot.displayName).slice(0,100),basicId:String(bot.basicId ?? ''),
    token:encryptSecret(token,KEY,'line-shared-bot:token'),secret:encryptSecret(body.secret.trim(),KEY,'line-shared-bot:secret')});
  return sharedBotMetadata();
}
/** Explicit operator migration; never auto-select a user's credentials at startup. */
export async function migrateSharedLineBot(userId: number) {
  const rows=await requireSql()`SELECT c.*,t.token_encrypted FROM user_line_connections c
    JOIN user_line_bot_tokens t ON t.user_id=c.user_id JOIN users u ON u.id=c.user_id
    WHERE c.user_id=${userId} AND u.role='administrator' AND NOT u.disabled`;
  if (rows.length!==1) throw new HttpError(409,'找不到管理員原 LINE 設定');
  const old=rows[0],token=decryptLineToken(userId,old.token_encrypted);
  const bot=await lineApi(token,'info');
  if (bot.userId!==old.bot_id) throw new HttpError(409,'原 Token 與 Bot 不符');
  await saveSharedBot({botId:old.bot_id,name:String(bot.displayName).slice(0,100),basicId:String(bot.basicId ?? ''),
    token:encryptSecret(token,KEY,'line-shared-bot:token'),
    secret:encryptSecret(decryptSecret(old.secret_encrypted,KEY,`line-channel-secret:user:${userId}`),KEY,'line-shared-bot:secret')},
    {userId,connectionId:old.id,expectedToken:Buffer.from(old.token_encrypted)});
}
export async function createBindingCode(userId: number) {
  const code = randomBytes(16).toString('hex').toUpperCase();
  const expires_at = await repo.issueLineBinding(userId, hashCode(code));
  return { command: `綁定 ${code}`, expires_at };
}
export async function configureLineWebhook() {
  const metadata = await sharedBot();
  if (!metadata) throw new HttpError(409, '請先設定 Channel secret');
  const origin = process.env.LINE_PUBLIC_ORIGIN?.replace(/\/$/, '');
  if (!origin || !/^https:\/\/[a-z0-9.-]+(?::443)?$/i.test(origin)) throw new HttpError(503, '伺服器尚未設定 LINE HTTPS 網域');
  const token = decryptSharedLineToken(metadata.token_encrypted);
  const endpoint = `${origin}/api/v1/integrations/line/webhook/${metadata.id}`;
  await lineApi(token, 'channel/webhook/endpoint', 'PUT', { endpoint });
  const result = await lineApi(token, 'channel/webhook/test', 'POST', { endpoint });
  if (!result.success) throw new HttpError(409, 'Webhook 驗證未通過，請確認 Channel secret 與公開網域');
  // The signed verification request itself marks the connection verified, not this API response.
  const current = await sharedBotMetadata();
  if (current?.id !== metadata.id || !current.webhook_verified_at) throw new HttpError(409, '設定已變更或未收到合法驗證，請重試');
  return current;
}
const echo = createLineReplySender();
export async function accountLineWebhook(id: string, raw: Uint8Array, signature?: string) {
  const connection = await repo.lineWebhookConnection(id);
  if (!connection) throw new HttpError(404, '找不到 LINE webhook');
  const secret = decryptSecret(connection.secret_encrypted, KEY, 'line-shared-bot:secret');
  if (!validLineSignature(raw, signature, secret)) throw new HttpError(401, 'LINE webhook 簽章不符');
  lineReplies(raw); // Validate the complete signed batch before changing any binding.
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { throw new HttpError(400, 'LINE webhook JSON 格式錯誤'); }
  if (body?.destination !== connection.bot_id || !Array.isArray(body.events) || body.events.length > 100) {
    throw new HttpError(400, 'LINE webhook channel 或 events 不符');
  }
  if (!body.events.length) { await repo.verifyLineConnection(id); return; }
  const token = decryptSharedLineToken(connection.token_encrypted);
  for (const event of body.events) {
    // Binding is only permitted in a one-to-one chat, never in a group/room.
    if (event?.mode === 'standby' || event?.source?.type !== 'user'
      || !/^U[0-9a-f]{32}$/.test(event.source.userId ?? '')) continue;
    const recipient = event.source.userId;
    if (event.type === 'unfollow') { await repo.unbindLineRecipient(id, recipient); continue; }
    if (event.type !== 'message' || event.message?.type !== 'text' || typeof event.message.text !== 'string') continue;
    const text = event.message.text;
    if (!text || text.length > 5000 || typeof event.replyToken !== 'string' || !event.replyToken || event.replyToken.length > 256) continue;
    let response: string | null = null;
    const code = /^綁定\s+([0-9a-f]{32})$/i.exec(text.trim());
    if (code) {
      const bound = await repo.bindLineRecipient(id, hashCode(code[1]!.toUpperCase()), recipient);
      response = bound ? '綁定成功！之後會依你的設定傳送衣物已乾與晾衣天氣提醒。'
        : '無法綁定：綁定碼可能已到期或使用過，或此 LINE 已綁定其他帳號。請先解除舊綁定，再回網站產生新碼。';
    } else response = '歡迎使用智慧衣夾！請登入網站或 App，在設定 → LINE 通知產生綁定碼，再將完整指令傳到這裡。';
    if (response) await echo({ replyToken: event.replyToken, messages: [{ type: 'text', text: response }] }, { token, secret });
  }
}

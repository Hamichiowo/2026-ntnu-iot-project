import { randomBytes, createHash } from 'node:crypto';
import { HttpError } from '../../lib/errors';
import { decryptSecret, encryptSecret } from '../../lib/secret-storage';
import * as repo from '../../db/repositories/line-connections.repo';
import { validLineSignature, createLineReplySender, lineReplies } from './line-webhook.service';

const KEY = 'LINE_BOT_TOKEN_ENCRYPTION_KEY';
const hashCode = (code: string) => createHash('sha256').update(code).digest('hex');
export function decryptLineToken(userId: number, encrypted: Uint8Array) {
  return decryptSecret(encrypted, KEY, `line-bot-token:user:${userId}`);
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
export async function setupLineAccount(userId: number, body: unknown) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some(k => k !== 'secret')
    || !('secret' in body) || typeof body.secret !== 'string' || !/^[a-fA-F0-9]{32}$/.test(body.secret.trim())) {
    throw new HttpError(400, '請提供 32 碼 Channel secret');
  }
  const encryptedToken = await repo.lineAccountToken(userId);
  const bot = await lineApi(decryptLineToken(userId, encryptedToken), 'info');
  if (typeof bot.userId !== 'string' || !/^U[0-9a-f]{32}$/.test(bot.userId)) throw new HttpError(503, 'LINE Bot 資訊無效');
  await repo.saveLineConnection(userId, encryptedToken, bot.userId, String(bot.displayName).slice(0,100),
    encryptSecret(body.secret.trim(), KEY, `line-channel-secret:user:${userId}`));
  return repo.lineConnectionMetadata(userId);
}
export async function createBindingCode(userId: number) {
  const code = randomBytes(16).toString('hex').toUpperCase();
  const expires_at = await repo.issueLineBinding(userId, hashCode(code));
  return { command: `綁定 ${code}`, expires_at };
}
export async function configureLineWebhook(userId: number) {
  const metadata = await repo.lineConnectionMetadata(userId);
  if (!metadata) throw new HttpError(409, '請先設定 Channel secret');
  const origin = process.env.LINE_PUBLIC_ORIGIN?.replace(/\/$/, '');
  if (!origin || !/^https:\/\/[a-z0-9.-]+(?::443)?$/i.test(origin)) throw new HttpError(503, '伺服器尚未設定 LINE HTTPS 網域');
  const token = decryptLineToken(userId, await repo.lineAccountToken(userId));
  const endpoint = `${origin}/api/v1/integrations/line/webhook/${metadata.id}`;
  await lineApi(token, 'channel/webhook/endpoint', 'PUT', { endpoint });
  const result = await lineApi(token, 'channel/webhook/test', 'POST', { endpoint });
  if (!result.success) throw new HttpError(409, 'Webhook 驗證未通過，請確認 Channel secret 與公開網域');
  // The signed verification request itself marks the connection verified, not this API response.
  const current = await repo.lineConnectionMetadata(userId);
  if (current?.id !== metadata.id || !current.webhook_verified_at) throw new HttpError(409, '設定已變更或未收到合法驗證，請重試');
  return current;
}
const echo = createLineReplySender();
export async function accountLineWebhook(id: string, raw: Uint8Array, signature?: string) {
  const connection = await repo.lineWebhookConnection(id);
  if (!connection) throw new HttpError(404, '找不到 LINE webhook');
  const secret = decryptSecret(connection.secret_encrypted, KEY, `line-channel-secret:user:${connection.user_id}`);
  if (!validLineSignature(raw, signature, secret)) throw new HttpError(401, 'LINE webhook 簽章不符');
  lineReplies(raw); // Validate the complete signed batch before changing any binding.
  let body;
  try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)); }
  catch { throw new HttpError(400, 'LINE webhook JSON 格式錯誤'); }
  if (body?.destination !== connection.bot_id || !Array.isArray(body.events) || body.events.length > 100) {
    throw new HttpError(400, 'LINE webhook channel 或 events 不符');
  }
  if (!body.events.length) { await repo.verifyLineConnection(id); return; }
  const token = decryptLineToken(connection.user_id, connection.token_encrypted);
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
      response = bound ? '綁定成功！之後會依你的設定傳送衣物已乾與晾衣天氣提醒。' : '綁定碼已失效，請回網站產生新碼。';
    } else {
      const current = await repo.lineWebhookConnection(id);
      // Echo only to this account's bound recipient; never disclose another account's data.
      if (current?.recipient_id === recipient) response = text;
    }
    if (response) await echo({ replyToken: event.replyToken, messages: [{ type: 'text', text: response }] }, { token, secret });
  }
}

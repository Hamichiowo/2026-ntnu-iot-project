import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { HttpError } from '../../lib/errors';

export const LINE_WEBHOOK_PATH = '/api/v1/integrations/line/webhook';
export const MAX_LINE_BODY = 256 * 1024;
type Config = { token: string; secret: string };
type Reply = { replyToken: string; messages: { type: 'text'; text: string }[] };

// Verify the original bytes before parsing JSON; never log bodies, tokens or signatures.
export function validLineSignature(body: Uint8Array, signature: string | undefined, secret: string) {
  if (!signature || !/^[A-Za-z0-9+/]{43}=$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(body).digest();
  const received = Buffer.from(signature, 'base64');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function lineReplies(body: Uint8Array): Reply[] {
  let payload;
  try { payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body)); }
  catch { throw new HttpError(400, 'LINE webhook JSON 格式錯誤'); }
  if (!payload || !Array.isArray(payload.events) || payload.events.length > 100) {
    throw new HttpError(400, 'LINE webhook events 格式錯誤');
  }
  const replies: Reply[] = [];
  for (const event of payload.events) {
    if (!event || event.mode === 'standby' || event.type !== 'message' || event.message?.type !== 'text') continue;
    if (typeof event.replyToken !== 'string' || !event.replyToken || event.replyToken.length > 256
      || typeof event.message.text !== 'string' || !event.message.text || event.message.text.length > 5000) {
      throw new HttpError(400, 'LINE 文字事件格式錯誤');
    }
    replies.push({ replyToken: event.replyToken, messages: [{ type: 'text', text: event.message.text }] });
  }
  return replies;
}

// Best-effort bounded redelivery protection. LINE also enforces single-use reply tokens.
// This is not a durable queue and does not promise exactly-once across restarts.
export function createLineReplySender(send: (url: string, init: RequestInit) => Promise<Response> = (url, init) => fetch(url, init)) {
  const completed = new Map<string, number>();
  const pending = new Map<string, Promise<void>>();
  return async (reply: Reply, config: Config) => {
    const key = createHash('sha256').update(config.token).update('\0').update(reply.replyToken).digest('hex');
    const now = Date.now();
    for (const [id, expires] of completed) {
      if (expires > now) break;
      completed.delete(id);
    }
    if (completed.has(key)) return;
    if (pending.has(key)) return pending.get(key);
    if (pending.size >= 32) throw new HttpError(503, 'LINE 回覆忙碌，請稍後重試');
    const task = (async () => {
      await Promise.resolve(); // Register the in-flight entry before even a synchronous transport failure.
      try {
        const response = await send('https://api.line.me/v2/bot/message/reply', {
          method: 'POST',
          headers: { Authorization: `Bearer ${config.token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(reply),
          signal: AbortSignal.timeout(5000),
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error('reply rejected');
        completed.set(key, Date.now() + 60 * 60 * 1000);
        if (completed.size > 10000) completed.delete(completed.keys().next().value!);
      } catch {
        throw new HttpError(503, 'LINE 回覆服務暫時無法使用');
      } finally {
        pending.delete(key);
      }
    })();
    pending.set(key, task);
    return task;
  };
}

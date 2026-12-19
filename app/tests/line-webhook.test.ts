import { describe, expect, test } from 'bun:test';
import { createHmac } from 'node:crypto';
import { mount } from './helpers';
import { lineWebhookRoute } from '../src/routes/line-webhook.route';
import { createLineReplySender, lineReplies, MAX_LINE_BODY, validLineSignature } from '../src/services/integrations/line-webhook.service';

const secret = 'unit-test-channel-secret';
const bytes = (text: string) => new TextEncoder().encode(text);
const signature = (text: string) => createHmac('sha256', secret).update(text).digest('base64');
const event = (text: string) => ({ type: 'message', mode: 'active', replyToken: 'test-reply-token', message: { type: 'text', text } });
const config = { token: 'test-channel-token', secret };
const app = mount('/webhook', lineWebhookRoute);
const request = (body: string, sig?: string) => app.request('/webhook/11111111-1111-4111-8111-111111111111', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...(sig ? { 'x-line-signature': sig } : {}) }, body,
});

describe('LINE signed echo webhook', () => {
  test('authenticates exact raw bytes, including whitespace and Unicode', () => {
    const body = '{"events": [], "note":"衣夾"}';
    expect(validLineSignature(bytes(body), signature(body), secret)).toBe(true);
    expect(validLineSignature(bytes(body + ' '), signature(body), secret)).toBe(false);
    expect(validLineSignature(bytes(body), undefined, secret)).toBe(false);
    expect(validLineSignature(bytes(body), 'invalid', secret)).toBe(false);
  });
  test('empty verification payload has no replies; malformed payload fails', () => {
    expect(lineReplies(bytes('{"events":[]}'))).toEqual([]);
    expect(() => lineReplies(bytes('invalid'))).toThrow();
    expect(() => lineReplies(bytes('{}'))).toThrow();
  });
  test('oversized payloads are rejected before delivery', async () => {
    expect((await request('x'.repeat(MAX_LINE_BODY + 1))).status).toBe(413);
  });
  test('all text events are echoed, nontext and standby events are ignored', () => {
    const replies = lineReplies(bytes(JSON.stringify({ events: [
      event('你好'), { type: 'follow' }, { ...event('ignore'), mode: 'standby' },
      { ...event('ignore'), message: { type: 'image' } }, event('第二則'),
    ] })));
    expect(replies.map(reply => reply.messages[0].text)).toEqual(['你好', '第二則']);
    expect(() => lineReplies(bytes(JSON.stringify({ events: [event('x'.repeat(5001))] })))).toThrow();
  });
  test('concurrent redeliveries share one request; successful replay is skipped', async () => {
    const calls: { url: string; options: RequestInit }[] = [];
    const sender = createLineReplySender((async (url: string, options: RequestInit) => {
      calls.push({ url, options });
      return new Response('{}');
    }));
    const reply = lineReplies(bytes(JSON.stringify({ events: [event('照原文回覆')] })))[0];
    await Promise.all([sender(reply, config), sender(reply, config)]);
    await sender(reply, config);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe('https://api.line.me/v2/bot/message/reply');
    expect(JSON.parse(calls[0].options.body as string).messages[0].text).toBe('照原文回覆');
  });
  test('failed deliveries are retryable and never expose upstream error text', async () => {
    let calls = 0;
    const sender = createLineReplySender((async () => {
      calls++;
      return new Response('private upstream data', { status: calls === 1 ? 500 : 200 });
    }));
    const reply = lineReplies(bytes(JSON.stringify({ events: [event('test')] })))[0];
    await expect(sender(reply, config)).rejects.toThrow('LINE 回覆服務暫時無法使用');
    await sender(reply, config);
    expect(calls).toBe(2);
  });
});

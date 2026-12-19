import { afterEach, expect, it, spyOn } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { encryptSecret } from '../src/lib/secret-storage';
import { sendLineNotification, lineNotificationText } from '../src/services/notifications/line-dispatcher';
const prior = process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY;
let mocked: ReturnType<typeof spyOn> | undefined;
afterEach(() => {
  mocked?.mockRestore();
  if (prior === undefined) delete process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY;
  else process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = prior;
});
function fixture() {
  process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  return { userId: 42, encryptedToken: encryptSecret('synthetic-test-token', 'LINE_BOT_TOKEN_ENCRYPTION_KEY','line-shared-bot:token'),
    recipient:'U'+'a'.repeat(32),retryKey:crypto.randomUUID(),kind:'dry',label:'自己的衣夾' };
}
it('sends the shared bot token and account recipient with a stable LINE retry key', async () => {
  const job=fixture();
  mocked=spyOn(globalThis,'fetch').mockImplementation((async (url: string | Request | URL,options?: RequestInit) => {
    expect(String(url)).toBe('https://api.line.me/v2/bot/message/push');
    expect(new Headers(options?.headers).get('authorization')).toBe('Bearer synthetic-test-token');
    expect(new Headers(options?.headers).get('x-line-retry-key')).toBe(job.retryKey);
    expect(JSON.parse(options?.body as string).to).toBe(job.recipient);
    return new Response('{}');
  }) as typeof fetch);
  expect((await sendLineNotification(job)).accepted).toBe(true);
});
it('only treats 409 with LINE accepted-request header as accepted', async () => {
  const job=fixture();
  mocked=spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}',{status:409,headers:{'x-line-accepted-request-id':'prior-request'}}));
  expect((await sendLineNotification(job)).accepted).toBe(true);
  mocked.mockRestore();
  mocked=spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}',{status:409}));
  expect((await sendLineNotification(job)).accepted).toBe(false);
});
it('retries provider overload but disables rejected credentials', async () => {
  const job=fixture();
  mocked=spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}',{status:429}));
  expect((await sendLineNotification(job)).retry).toBe(true);
  mocked.mockRestore();
  mocked=spyOn(globalThis,'fetch').mockResolvedValue(new Response('{}',{status:401}));
  expect((await sendLineNotification(job)).disable).toBe(true);
  expect(lineNotificationText({kind:'unsuitable',label:null})).toContain('不適合');
});

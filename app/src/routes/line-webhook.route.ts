import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { AppEnv } from '../middleware/error';
import { MAX_LINE_BODY } from '../services/integrations/line-webhook.service';
import { accountLineWebhook } from '../services/integrations/line-account.service';
import { isUuid } from '../lib/validation';

export const lineWebhookRoute = new Hono<AppEnv>().post(
  '/:id',
  bodyLimit({ maxSize: MAX_LINE_BODY, onError: c => c.text('Payload too large', 413) }),
  async c => {
    if (!isUuid(c.req.param('id'))) return c.text('Not found', 404);
    const body = new Uint8Array(await c.req.arrayBuffer());
    if (body.byteLength > MAX_LINE_BODY) return c.text('Payload too large', 413);
    await accountLineWebhook(c.req.param('id'), body, c.req.header('x-line-signature'));
    return c.text('OK');
  },
);

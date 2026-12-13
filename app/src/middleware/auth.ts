// Who may call what.
//   apiAuth     every /api/v1 route needs a login session (and a CSRF token for writes), except:
//               - /auth/login and /auth/me
//               - an air box using its MQTT credentials (HTTP Basic) on backfill / date-summary
//               - a clip downloading its firmware: the token in its OTA command is the credential
//   deviceAuth  backfill / date-summary: a session, or HTTP Basic with MQTT_USERNAME:MQTT_PASSWORD
//   wsAuth      /ws needs a session
import type { Context, Next } from 'hono';
import { createMiddleware } from 'hono/factory';
import { readSession, sessionMiddleware } from '../services/auth/session.service';

const DEVICE_CREDENTIAL_PATH = /\/devices\/[^/]+\/(backfill(?:\/csv)?|date-summary)$/;
const FIRMWARE_IMAGE_PATH = /\/clothes\/firmware\/[0-9a-f-]{36}\/image$/;

export async function apiAuth(c: Context, next: Next) {
  const path = c.req.path;
  if (path.endsWith('/auth/login') || path.endsWith('/auth/me')) return next();
  if (DEVICE_CREDENTIAL_PATH.test(path) && c.req.header('Authorization')?.startsWith('Basic ')) return next();
  if (c.req.method === 'GET' && FIRMWARE_IMAGE_PATH.test(path)) return next();
  return sessionMiddleware(c, next);
}

export const deviceAuth = createMiddleware(async (c, next) => {
  if (await readSession(c)) return next();

  const authHeader = c.req.header('Authorization');
  if (!authHeader || !authHeader.startsWith('Basic ')) {
    return c.json({ success: false, error: 'Unauthorized: Basic auth required' }, 401);
  }
  const expectedUser = process.env.MQTT_USERNAME;
  const expectedPass = process.env.MQTT_PASSWORD;
  if (!expectedUser || !expectedPass) {
    return c.json({ success: false, error: 'Server MQTT credentials are not configured' }, 500);
  }
  try {
    const credentials = Buffer.from(authHeader.slice(6), 'base64').toString('utf-8');
    const [username, password] = credentials.split(':');
    if (username !== expectedUser || password !== expectedPass) {
      return c.json({ success: false, error: 'Unauthorized: Invalid credentials' }, 401);
    }
  } catch {
    return c.json({ success: false, error: 'Unauthorized: Malformed credentials' }, 401);
  }
  await next();
});

export async function wsAuth(c: Context, next: Next) {
  if (!await readSession(c)) return c.json({ success: false, error: 'Unauthorized' }, 401);
  await next();
}

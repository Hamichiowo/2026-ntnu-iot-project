import { expect, it } from 'bun:test';
import { randomBytes } from 'node:crypto';
import { request, type IncomingHttpHeaders } from 'node:http';
import { Hono } from 'hono';
import { setCookie } from 'hono/cookie';
import { upgradeWebSocket, websocket } from '../src/ws/broadcaster';

it('returns session rotation cookies in the actual WebSocket upgrade response', async () => {
  const app = new Hono();
  app.use('/ws', async (context, next) => {
    setCookie(context, 'qa_session', 'rotated-test-value', { httpOnly: true, sameSite: 'Strict' });
    setCookie(context, 'qa_csrf', 'csrf-test-value', { sameSite: 'Strict' });
    context.header('Cache-Control', 'no-store');
    await next();
  });
  app.get('/ws', upgradeWebSocket(() => ({})));
  const server = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch, websocket });
  try {
    const headers = await new Promise<IncomingHttpHeaders>((resolve, reject) => {
      const req = request({ hostname: '127.0.0.1', port: server.port, path: '/ws', headers: {
        Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
      } });
      req.on('upgrade', (response, socket) => { socket.destroy(); resolve(response.headers); });
      req.on('response', response => { response.resume(); reject(new Error('Expected a WebSocket upgrade')); });
      req.on('error', reject);
      req.setTimeout(3000, () => req.destroy(new Error('Handshake timed out')));
      req.end();
    });
    expect(headers['set-cookie']).toHaveLength(2);
    expect(headers['set-cookie']?.some(value => value.startsWith('qa_session=rotated-test-value'))).toBe(true);
    expect(headers['set-cookie']?.some(value => value.startsWith('qa_csrf=csrf-test-value'))).toBe(true);
    expect(headers['cache-control']).toBe('no-store');
  } finally { server.stop(true); }
});

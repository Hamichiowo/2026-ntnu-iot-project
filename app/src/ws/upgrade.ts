import type { Server, ServerWebSocket } from 'bun';
import { getBunServer } from 'hono/bun';
import { defineWebSocketHelper } from 'hono/ws';

// Bun completes the HTTP 101 response inside server.upgrade(), before Hono returns its Response.
// Forward middleware headers here so session/CSRF rotation cookies reach the browser on reconnect.
// Events/data retain Hono's Bun adapter shape, so the existing broadcaster stays unchanged.
export const upgradeWebSocket = defineWebSocketHelper<ServerWebSocket>((context, events) => {
  const server = getBunServer<Server<unknown>>(context);
  if (!server) throw new TypeError('The WebSocket route requires the Bun server environment');
  if (server.upgrade(context.req.raw, {
    headers: context.res.headers,
    data: {
      events,
      url: new URL(context.req.url),
      protocol: context.req.header('sec-websocket-protocol')?.split(',')[0]?.trim() ?? '',
    },
  })) return new Response(null);
});

// The Hono application: logging, the global error handler, /api/v1 and the /ws realtime stream.
import { Hono } from 'hono';
import { logger } from 'hono/logger';
import { errorHandler, type AppEnv } from './middleware/error';
import { wsAuth } from './middleware/auth';
import { apiRouter } from './routes';
import { lineWebhookRoute } from './routes/line-webhook.route';
import { LINE_WEBHOOK_PATH } from './services/integrations/line-webhook.service';
import { registerClient, unregisterClient, upgradeWebSocket } from './ws/broadcaster';

export function createApp() {
  const app = new Hono<AppEnv>();

  app.use('*', logger());
  app.onError(errorHandler);

  app.get('/', (c) => c.text('MAPS 6.0 Central Server API is running'));
  app.get('/health', (c) => c.json({ status: 'ok', timestamp: new Date().toISOString() }));

  // Only this POST endpoint uses LINE signatures instead of browser sessions/CSRF.
  app.route(LINE_WEBHOOK_PATH, lineWebhookRoute);
  app.route('/api/v1', apiRouter);

  // One WebSocket per browser tab; the broadcaster sends every event to all of them.
  app.get(
    '/ws',
    wsAuth,
    upgradeWebSocket(() => ({
      onOpen(_event, ws) {
        registerClient(ws);
        ws.send(JSON.stringify({ type: 'welcome', message: 'Connected to MAPS6 Realtime Stream' }));
      },
      onClose(_event, ws) {
        unregisterClient(ws);
      },
      onError(_event, ws) {
        unregisterClient(ws);
      },
    })),
  );

  return app;
}

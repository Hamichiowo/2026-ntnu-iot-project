// Disposable integration server: never connects MQTT, polls weather, or touches production DBs.
import { randomBytes } from 'node:crypto';
import { createApp } from '../src/app';
import { dbClient } from '../src/db/client';
import { ensureAllSchemas } from '../src/db/schema';
import { initWebSocketBroadcaster, websocket } from '../src/ws/broadcaster';
import { startNotificationDispatcher } from '../src/services/notifications/dispatcher';

async function main() {
  const database = new URL(process.env.DATABASE_URL ?? 'postgres://invalid/invalid');
  if (process.env.NOTIFICATION_QA_SERVER !== '1' || database.pathname !== '/qa'
      || database.hostname !== 'clothespin-notify-qa-db') {
    throw new Error('QA server requires the explicitly isolated notification QA database');
  }
  process.env.AUTH_COOKIE_SECURE = 'false';
  // Ephemeral QA keys are never used for production and never written to logs.
  process.env.FCM_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  process.env.LINE_BOT_TOKEN_ENCRYPTION_KEY = randomBytes(32).toString('base64');
  if (!await dbClient.connect(1)) throw new Error('QA database unavailable');
  await ensureAllSchemas();
  // A restarted QA server requires explicit device re-enrolment for its new encryption key.
  await dbClient.sql`DELETE FROM app_notification_devices`;
  initWebSocketBroadcaster();
  if (process.env.NOTIFICATION_QA_ALLOW_FCM === '1') startNotificationDispatcher();
  const app = createApp();
  Bun.serve({ port: Number(process.env.PORT ?? 3000), fetch: app.fetch, websocket });
  console.log('Isolated notification QA server ready; MQTT and weather ingestion are disabled.');
}
void main().catch(() => {
  console.error('Isolated notification QA server failed to initialize.');
  process.exitCode = 1;
});

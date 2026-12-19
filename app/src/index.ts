// ==============================================================================
// MAPS 6.0 Central Server Entrypoint: start the services, then serve the app (app.ts).
// ==============================================================================

import { startNotificationDispatcher } from './services/notifications/dispatcher';
import { startLineDispatcher } from './services/notifications/line-dispatcher';
import { startAuthMaintenance } from './services/auth/maintenance.service';
import { createApp } from './app';
import { dbClient } from './db/client';
import { ensureAllSchemas } from './db/schema';
import { globalEventBus } from './lib/event-bus';
import { pluginManager } from './plugins';
import { discordPlugin } from './plugins/discord';
import { mqttPublisher } from './services/mqtt/publisher';
import { mqttSubscriber } from './services/mqtt/subscriber';
import { startWeatherPoller } from './services/weather/poller';
import { startPredictionWatch } from './services/clothes/predictionWatch';
import { startDryWatch } from './services/clothes/dryWatch';
import { initWebSocketBroadcaster, websocket } from './ws/broadcaster';

const app = createApp();

async function bootstrap() {
  // MQTT and backfill auth share these credentials; there are no built-in defaults.
  const missing = ['MQTT_USERNAME', 'MQTT_PASSWORD'].filter((key) => !process.env[key]);
  if (missing.length > 0) {
    console.error(`[Config] Missing ${missing.join(', ')}: set them in .env (see docs/MQTT.md)`);
    process.exit(1);
  }

  console.log('----------------------------------------------------');
  console.log('🚀 Starting MAPS 6.0 Central Server...');
  console.log('----------------------------------------------------');

  // 1. Database, then every table the app owns (clothes_raw before the subscriber starts).
  await dbClient.connect();
  await ensureAllSchemas();
  startAuthMaintenance();

  // 2. WebSocket realtime broadcaster
  initWebSocketBroadcaster();

  // 3. MQTT clients (telemetry subscriber & command publisher)
  mqttSubscriber.connect();
  mqttPublisher.connect();

  // Store the configured CWA station every 5 minutes (skipped, with a warning, without CWA_API_KEY).
  startWeatherPoller();

  // The predictor writes to the database by itself; tell open pages when what they show changed.
  startPredictionWatch();
  // Automatic start, dry stages and end of drying sessions on every stored clip reading.
  startDryWatch();
  startNotificationDispatcher();
  startLineDispatcher();

  // 4. Plugins (e.g. Discord Bot)
  pluginManager.register(discordPlugin);
  await pluginManager.initAll(globalEventBus);

  console.log('✅ MAPS 6.0 Central Server services initialized');
}

bootstrap().catch((err) => {
  console.error('Fatal error during startup:', err);
  process.exit(1);
});

const port = Number(process.env.PORT) || 3000;

export default {
  port,
  fetch: app.fetch,
  websocket,
};

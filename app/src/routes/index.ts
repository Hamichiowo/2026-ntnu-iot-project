// ==============================================================================
// /api/v1: every sub-route mounted in one place.
//   /auth  /devices  /settings  /weather  /system/{health,stats}
//   /clothes            latest, history, export, airboxes
//   /clothes/claims     (adding a clip with its QR sticker)
//   /clothes/clips      /clothes/garments   /clothes/sessions   /clothes/demo   /clothes/firmware
//   /clothes/prediction (status and retrain requests of the predictor service)
//   /clothes/notices    (what the dryness detection tells the user)
// Errors are answered by the app's onError (middleware/error.ts).
// ==============================================================================

import { Hono } from 'hono';
import { dbClient } from '../db/client';
import { getSystemStats } from '../db/repositories/devices.repo';
import { apiAuth } from '../middleware/auth';
import type { AppEnv } from '../middleware/error';
import { mqttPublisher } from '../services/mqtt/publisher';
import { mqttSubscriber } from '../services/mqtt/subscriber';
import { trainingCandidatesRoute } from './training-candidates.route';
import { authRoute } from './auth.route';
import { claimsRoute } from './claims.route';
import { clipsRoute } from './clips.route';
import { clothesRoute } from './clothes.route';
import { devicesRoute } from './devices.route';
import { firmwareRoute } from './firmware.route';
import { garmentsRoute } from './garments.route';
import { noticesRoute } from './notices.route';
import { predictionRoute } from './prediction.route';
import { demoRoute, sessionsRoute } from './sessions.route';
import { settingsRoute } from './settings.route';
import { weatherRoute } from './weather.route';

// Everything under /clothes, also used on its own by the tests.
export const clothesApi = new Hono<AppEnv>()
  .route('/', clothesRoute)
  .route('/clips', clipsRoute)
  .route('/claims', claimsRoute)
  .route('/garments', garmentsRoute)
  .route('/sessions', sessionsRoute)
  .route('/demo', demoRoute)
  .route('/prediction', predictionRoute)
  .route('/notices', noticesRoute)
  .route('/training-candidates', trainingCandidatesRoute)
  .route('/firmware', firmwareRoute);

export const apiRouter = new Hono<AppEnv>();

apiRouter.use('*', apiAuth);

apiRouter.get('/system/health', (c) => c.json({
  status: 'ok',
  timestamp: new Date().toISOString(),
  services: {
    database: dbClient.isConnected() ? 'connected' : 'disconnected',
    mqtt_subscriber: mqttSubscriber.isConnected() ? 'connected' : 'disconnected',
    mqtt_publisher: mqttPublisher.isConnected() ? 'connected' : 'disconnected',
  },
}));

apiRouter.get('/system/stats', async (c) => c.json({ timestamp: new Date().toISOString(), stats: await getSystemStats() }));

apiRouter.route('/auth', authRoute);
apiRouter.route('/clothes', clothesApi);
apiRouter.route('/settings', settingsRoute);
apiRouter.route('/devices', devicesRoute);
apiRouter.route('/weather', weatherRoute);

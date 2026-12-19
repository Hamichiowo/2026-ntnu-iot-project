// Every table the app creates on startup (CREATE TABLE IF NOT EXISTS, so new and old databases both
// work). The MAPS tables (devices, sensor_data, device_configs) come from db/init.sql. A copy of each
// change also goes to db/migrations/.
import { ensureClaimsSchema } from './claims.schema';
import { ensureTrainingCandidateSchema } from './training-candidates.schema';
import { ensureNotificationsSchema, ensureNotificationOwnershipSchema } from './notifications.schema';
import { ensureLineBotSchema } from './line-bot.schema';
import { ensureAuthSchema } from './auth.schema';
import { ensureClothesSchema } from './clothes.schema';
import { ensureCalibrationSchema, ensureDetectionSchema, ensureDryingSchema } from './drying.schema';
import { ensureFirmwareSchema } from './firmware.schema';
import { ensurePredictionSchema } from './prediction.schema';
import { ensureSettingsSchema } from './settings.schema';
import { ensureWeatherSchema } from './weather.schema';

export { ensureClaimsSchema, ensureClothesSchema, ensureCalibrationSchema, ensureDetectionSchema, ensureDryingSchema, ensureFirmwareSchema, ensurePredictionSchema, ensureSettingsSchema, ensureWeatherSchema };

// In dependency order: clothes_raw must exist before the subscriber starts and before clips adds
// clothes_raw.clip_id; firmware and calibrations refer to clips; the predictor's tables refer to
// drying_sessions and add columns to garments and clips.
export async function ensureAllSchemas(): Promise<void> {
  await ensureAuthSchema();
  await ensureLineBotSchema();
  await ensureNotificationsSchema();
  await ensureClothesSchema();
  await ensureDryingSchema();
  // Unclaimed devices and the claim secret (new clips are added by scanning their QR sticker).
  await ensureClaimsSchema();
  await ensureNotificationOwnershipSchema();
  await ensureTrainingCandidateSchema();
  await ensureFirmwareSchema();
  await ensureCalibrationSchema();
  // Sessions without a garment, the two dry stages and the notices (automatic dryness detection).
  await ensureDetectionSchema();
  await ensureSettingsSchema();
  // Tables the predictor service writes (live predictions, labels, models) and the dry-weight columns.
  await ensurePredictionSchema();
  await ensureWeatherSchema();
}

-- Existing weather jobs retain "suitable"; unknown current conditions remain NULL until evaluated.
ALTER TABLE app_notification_outbox ADD COLUMN IF NOT EXISTS weather_verdict text NOT NULL DEFAULT 'suitable'
  CHECK (weather_verdict IN ('suitable','unsuitable'));
ALTER TABLE app_notification_weather ADD COLUMN IF NOT EXISTS verdict text
  CHECK (verdict IN ('suitable','unsuitable'));

-- Applied automatically by app/src/db/schema/claims.schema.ts (ensureClaimsSchema) at startup.
-- Renumbered after account notifications (021–023) when integrating upstream #44.
-- A new clip is listed in unclaimed_devices and stores nothing until it is added with the claim code
-- on its QR sticker: HMAC-SHA256(clip_claim_secret.secret, device id), see claims.service.ts.
CREATE TABLE IF NOT EXISTS clip_claim_secret (
  id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
  secret TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO clip_claim_secret (secret) VALUES (encode(sha256((random()::text || clock_timestamp()::text)::bytea), 'hex')) ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS unclaimed_devices (
  device_id TEXT PRIMARY KEY CHECK (device_id ~ '^[0-9A-F]{12}$'),
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- A removed real clip keeps its device id, readings and sessions (only hidden); claiming its device brings it back.
ALTER TABLE clips ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;

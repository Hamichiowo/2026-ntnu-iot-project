-- Applied automatically by app/src/db/schema/drying.schema.ts (ensureDetectionSchema) at startup.
-- A hang the clip saw whose 40 minutes (wet or dry?) have not passed yet: the overview shows 確認中.
-- Set and cleared by the dryness detection (dryWatch.ts); NULL when there is none.
ALTER TABLE clips ADD COLUMN IF NOT EXISTS pending_hang_at TIMESTAMPTZ;

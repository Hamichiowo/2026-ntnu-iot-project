-- Applied idempotently by ensureDryingSchema(). Existing styles and rows are preserved.
BEGIN;
ALTER TABLE garments DROP CONSTRAINT IF EXISTS garments_style_check;
ALTER TABLE garments ADD CONSTRAINT garments_style_check
  CHECK (style IN ('tee', 'shirt', 'tank', 'pants', 'towel', 'sweater', 'jacket', 'long_sleeve'));
COMMIT;

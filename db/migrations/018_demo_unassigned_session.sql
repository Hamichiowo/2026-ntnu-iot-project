-- Allow demo drying sessions to start without a garment (未指定衣物).
ALTER TABLE drying_sessions DROP CONSTRAINT IF EXISTS drying_sessions_garment_real_only;

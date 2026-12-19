-- Notification ownership is explicit. Do not assign existing clips to an arbitrary account.
BEGIN;
CREATE TABLE IF NOT EXISTS notification_clip_owners (
  clip_id uuid PRIMARY KEY,
  user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_at timestamptz NOT NULL DEFAULT now()
);
DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'notification_clip_owners_clip_fk'
      AND conrelid = 'notification_clip_owners'::regclass
  ) THEN
    ALTER TABLE notification_clip_owners
      ADD CONSTRAINT notification_clip_owners_clip_fk
      FOREIGN KEY (clip_id) REFERENCES clips(id) ON DELETE CASCADE;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS notification_clip_owners_user_idx ON notification_clip_owners(user_id);
COMMIT;

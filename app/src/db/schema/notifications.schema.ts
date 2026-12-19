import { requireSql } from '../client';
export async function ensureNotificationsSchema(): Promise<void> {
  const schema = await Bun.file(new URL('./notifications.sql', import.meta.url)).text();
  await requireSql().unsafe(schema).simple();
  await requireSql()`CREATE TABLE IF NOT EXISTS notification_clip_owners (
    clip_id uuid PRIMARY KEY,
    user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assigned_at timestamptz NOT NULL DEFAULT now()
  )`;
  await requireSql()`CREATE INDEX IF NOT EXISTS notification_clip_owners_user_idx ON notification_clip_owners(user_id)`;
}

export async function ensureNotificationOwnershipSchema(): Promise<void> {
  await requireSql()`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='notification_clip_owners_clip_fk'
      AND conrelid='notification_clip_owners'::regclass) THEN
      ALTER TABLE notification_clip_owners ADD CONSTRAINT notification_clip_owners_clip_fk
        FOREIGN KEY (clip_id) REFERENCES clips(id) ON DELETE CASCADE;
    END IF;
  END $$`;
}

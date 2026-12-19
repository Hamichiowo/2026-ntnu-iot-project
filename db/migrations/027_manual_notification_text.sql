-- Optional bounded text for the VM-only operator test tool. Automatic event text is shared in code.
ALTER TABLE app_notification_outbox ADD COLUMN IF NOT EXISTS message_text text
  CHECK (message_text IS NULL OR (kind='test' AND char_length(message_text) BETWEEN 1 AND 1000));
ALTER TABLE line_notification_outbox ADD COLUMN IF NOT EXISTS message_text text
  CHECK (message_text IS NULL OR (kind='test' AND char_length(message_text) BETWEEN 1 AND 1000));

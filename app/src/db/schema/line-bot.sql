-- Exactly one private LINE credential per website account; no plaintext token is stored.
CREATE TABLE IF NOT EXISTS user_line_bot_tokens (
  user_id integer PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  token_encrypted bytea NOT NULL CHECK (octet_length(token_encrypted) BETWEEN 49 AND 4125),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (get_byte(token_encrypted, 0) = 1)
);

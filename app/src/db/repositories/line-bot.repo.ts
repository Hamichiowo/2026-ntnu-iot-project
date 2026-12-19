import { requireSql } from '../client';

export async function lineBotMetadata(userId: number) {
  const rows = await requireSql()`SELECT updated_at FROM user_line_bot_tokens WHERE user_id=${userId}`;
  return { configured: rows.length === 1, updated_at: rows[0]?.updated_at ?? null };
}

export async function storeLineBotToken(userId: number, encrypted: Buffer) {
  const sql = requireSql();
  return sql.begin(async (tx: typeof sql) => {
  const rows = await tx`
    INSERT INTO user_line_bot_tokens (user_id, token_encrypted) VALUES (${userId}, ${encrypted})
    ON CONFLICT (user_id) DO UPDATE SET token_encrypted=EXCLUDED.token_encrypted, updated_at=now()
    RETURNING updated_at`;
  // A replacement credential is a new authorization generation.
  await tx`DELETE FROM user_line_connections WHERE user_id=${userId}`;
  return { configured: true, updated_at: rows[0].updated_at };
  });
}

export async function deleteLineBotToken(userId: number): Promise<void> {
  await requireSql()`DELETE FROM user_line_bot_tokens WHERE user_id=${userId}`;
}

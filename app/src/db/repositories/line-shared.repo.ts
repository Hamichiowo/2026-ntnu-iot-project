import { requireSql } from '../client';
import { HttpError } from '../../lib/errors';

export async function sharedBot() {
  const rows = await requireSql()`SELECT * FROM line_shared_bot WHERE singleton=1`;
  return rows[0] ?? null;
}
export async function sharedBotMetadata() {
  const rows = await requireSql()`SELECT id,bot_name,basic_id,webhook_verified_at,updated_at FROM line_shared_bot WHERE singleton=1`;
  return rows[0] ?? null;
}
export async function saveSharedBot(bot: { botId: string; name: string; basicId: string; token: Buffer; secret: Buffer },
  migration?: { userId: number; connectionId: string; expectedToken: Buffer }) {
  const sql = requireSql();
  await sql.begin(async (tx: typeof sql) => {
    // Serialize setup even before the singleton exists.
    await tx`SELECT pg_advisory_xact_lock(77120428)`;
    const previous = await tx`SELECT * FROM line_shared_bot WHERE singleton=1 FOR UPDATE`;
    if (migration && previous.length) throw new HttpError(409, '共用 Bot 已設定，不能再次遷移');
    if (migration) {
      const legacy = await tx`SELECT c.id FROM user_line_connections c JOIN user_line_bot_tokens t ON t.user_id=c.user_id
        WHERE c.id=${migration.connectionId}::uuid AND c.user_id=${migration.userId}
          AND t.token_encrypted=${migration.expectedToken} FOR UPDATE OF c,t`;
      if (!legacy.length) throw new HttpError(409, '原設定已變更，請重新遷移');
    }
    const id = migration?.connectionId ?? crypto.randomUUID();
    await tx`INSERT INTO line_shared_bot(singleton,id,bot_id,bot_name,basic_id,token_encrypted,secret_encrypted)
      VALUES(1,${id}::uuid,${bot.botId},${bot.name},${bot.basicId},${bot.token},${bot.secret})
      ON CONFLICT(singleton) DO UPDATE SET id=EXCLUDED.id,bot_id=EXCLUDED.bot_id,bot_name=EXCLUDED.bot_name,
        basic_id=EXCLUDED.basic_id,token_encrypted=EXCLUDED.token_encrypted,secret_encrypted=EXCLUDED.secret_encrypted,
        webhook_verified_at=NULL,updated_at=clock_timestamp()`;
    // LINE IDs are channel-specific. Preserve only bindings belonging to this bot.
    await tx`UPDATE user_line_connections SET recipient_id=NULL,bound_at=NULL,enabled=false
      WHERE bot_id<>${bot.botId}`;
    await tx`UPDATE user_line_connections SET binding_hash=NULL,binding_expires_at=NULL,binding_issued_at=NULL,
      bot_id=${bot.botId},bot_name=${bot.name},webhook_verified_at=NULL`;
    await tx`UPDATE line_notification_outbox SET status='cancelled' WHERE status='pending'`;
  });
}

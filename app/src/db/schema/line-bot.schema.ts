import { requireSql } from '../client';

export async function ensureLineBotSchema(): Promise<void> {
  const schema = await Bun.file(new URL('./line-bot.sql', import.meta.url)).text();
  await requireSql().unsafe(schema).simple(); // Trusted, shipped DDL only.
}

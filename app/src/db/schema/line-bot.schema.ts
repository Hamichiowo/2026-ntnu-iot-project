import { requireSql } from '../client';

export async function ensureLineBotSchema(): Promise<void> {
  const schema = await Bun.file(new URL('./line-bot.sql', import.meta.url)).text();
  await requireSql().unsafe(schema).simple(); // Trusted, shipped DDL only.
  await requireSql().unsafe(await Bun.file(new URL('./line-notifications.sql', import.meta.url)).text()).simple();
  await requireSql().unsafe(await Bun.file(new URL('./line-shared.sql', import.meta.url)).text()).simple();
}

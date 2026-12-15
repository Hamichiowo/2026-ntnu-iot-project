// Verify startup schema changes only on a restored, explicitly isolated production snapshot.
import { dbClient } from '../src/db/client';
import { ensureAllSchemas } from '../src/db/schema';

interface Snapshot { columns: string[]; count: number; fingerprint: string }
const identifier = (value: string) => '"' + value.replaceAll('"', '""') + '"';
async function snapshot(table: string, columns: string[]): Promise<Snapshot> {
  const sql = dbClient.sql;
  const rows: Array<{ count: number; fingerprint: string }> = await sql.unsafe(
    `SELECT count(*)::int AS count, md5(COALESCE(string_agg(md5(row_to_json(t)::text), '' ORDER BY md5(row_to_json(t)::text)), '')) AS fingerprint
     FROM (SELECT ${columns.map(identifier).join(',')} FROM public.${identifier(table)}) t`,
  );
  return { columns, count: rows[0]!.count, fingerprint: rows[0]!.fingerprint };
}
async function main() {
  const url = new URL(process.env.DATABASE_URL ?? 'postgres://invalid/invalid');
  if (process.env.VERIFY_NOTIFICATION_MIGRATION !== '1'
      || url.hostname !== 'clothespin-restore-qa-db' || url.pathname !== '/qa_restore') {
    throw new Error('Migration verification is restricted to the isolated restored snapshot');
  }
  if (!await dbClient.connect(1)) throw new Error('Snapshot database unavailable');
  const before = new Map<string, Snapshot>();
  const tables = ['clothes_raw', 'clips', 'drying_sessions', 'garments', 'predict_models',
    'users', 'auth_sessions', 'training_candidates', 'weather_obs', 'weather_stations'];
  for (const table of tables) {
    const columns: Array<{ column_name: string }> = await dbClient.sql`
      SELECT column_name FROM information_schema.columns WHERE table_schema='public' AND table_name=${table}
      ORDER BY ordinal_position`;
    if (columns.length) before.set(table, await snapshot(table, columns.map(column => column.column_name)));
  }
  await ensureAllSchemas();
  await ensureAllSchemas();
  const report: Array<{ table: string; rows: number; unchanged: boolean }> = [];
  for (const [table, original] of before) {
    const current = await snapshot(table, original.columns);
    const unchanged = current.count === original.count && current.fingerprint === original.fingerprint;
    report.push({ table, rows: current.count, unchanged });
    if (!unchanged) throw new Error(`Existing rows changed in ${table}`);
  }
  const owners = await dbClient.sql`SELECT count(*)::int AS count FROM notification_clip_owners`;
  console.log(JSON.stringify({ existingData: report, notificationOwners: owners[0].count,
    schemaInitializationRepeated: true, privateValuesPrinted: false }, null, 2));
  await dbClient.close();
}
void main().catch(error => {
  console.error(error instanceof Error && /^(Existing rows changed|Migration verification)/.test(error.message)
    ? error.message : 'Snapshot migration verification failed; production was not modified.');
  process.exitCode = 1;
  void dbClient.close();
});

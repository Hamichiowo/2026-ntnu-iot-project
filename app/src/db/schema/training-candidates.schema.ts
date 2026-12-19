import { requireSql } from '../client';

export async function ensureTrainingCandidateSchema() {
  const schema = await Bun.file(new URL('./training-candidates.sql', import.meta.url)).text();
  await requireSql().unsafe(schema).simple(); // Trusted, shipped SQL only; never user input.
}

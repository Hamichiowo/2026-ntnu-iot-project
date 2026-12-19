// Errors shared by every layer. The global error handler (middleware/error.ts) turns them into
// responses: HttpError keeps its status, anything else means the database (or another backing
// service) is not usable and becomes 503 — never a made-up success.

// Errors the caller caused (bad input, missing row, conflict); routes answer with this status.
export class HttpError extends Error {
  constructor(public status: 400 | 401 | 404 | 409 | 503, message: string) { super(message); }
}

// The database is not connected or its schema is not ready yet. Answered with 503.
export class DbUnavailableError extends Error {
  constructor(what = 'Database') { super(`${what} unavailable`); }
}

// Bun SQL puts the SQLSTATE in errno (code is a generic ERR_POSTGRES_* name).
export const sqlState = (error: unknown): string | undefined => (error as any)?.errno ?? (error as any)?.code;
export const isUniqueViolation = (error: unknown) => sqlState(error) === '23505';

export const MIXED_DEMO = '衣夾和衣物必須同為真實或同為示範';

// Turns a constraint violation into the caller's mistake: 23505 (unique) → 409, 23503 (foreign key) → 400.
// HttpError passes through; anything else is rethrown (and becomes 503).
export function mapConstraint(error: unknown, conflict: string): never {
  if (error instanceof HttpError) throw error;
  const state = sqlState(error);
  if (state === '23505') throw new HttpError(409, conflict);
  if (state === '23503') throw new HttpError(400, `參照的資料不存在，或${MIXED_DEMO}`);
  throw error;
}

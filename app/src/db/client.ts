// ==============================================================================
// Database connection (native Bun SQL) and the readiness of each group of tables.
// ==============================================================================

import { SQL } from 'bun';
import { DbUnavailableError } from '../lib/errors';

export type Sql = any;

export class DBClient {
  private sqlInstance: Sql = null;
  private connected = false;

  constructor(private connectionString?: string) {
    this.connectionString = connectionString || process.env.DATABASE_URL || 'postgres://maps6:maps6_secret@postgres:5432/maps6';
  }

  async connect(retries = 5, delayMs = 2000): Promise<boolean> {
    for (let i = 1; i <= retries; i++) {
      try {
        const client = new SQL(this.connectionString!);
        // Test query
        await client`SELECT 1`;
        this.sqlInstance = client;
        this.connected = true;
        console.log('[DBClient] Successfully connected to PostgreSQL via native Bun SQL');
        return true;
      } catch (err) {
        console.warn(`[DBClient] Connection attempt ${i}/${retries} failed: ${(err as Error).message}`);
        if (i < retries) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }
    }

    console.warn('[DBClient] Could not connect to PostgreSQL after retries');
    this.connected = false;
    return false;
  }

  get sql(): Sql {
    return this.sqlInstance;
  }

  isConnected(): boolean {
    return this.connected;
  }

  async close(): Promise<void> {
    if (this.sqlInstance) {
      await this.sqlInstance.close();
      this.sqlInstance = null;
      this.connected = false;
    }
  }
}

export const dbClient = new DBClient();

// Set by db/schema once each group's tables exist (CREATE TABLE IF NOT EXISTS on startup).
export const schemaReady = { clothes: false, drying: false, firmware: false, calibration: false, settings: false, weather: false, prediction: false, detection: false, claims: false };
export type SchemaPart = keyof typeof schemaReady;

const PART_NAMES: Record<SchemaPart, string> = {
  clothes: 'Clothes database', drying: 'Drying database', firmware: 'Firmware database',
  calibration: 'Calibration database', settings: 'Settings database', weather: 'Weather database',
  prediction: 'Prediction database', detection: 'Dry detection database', claims: 'Clip claim database',
};

// The connection for a repository; throws DbUnavailableError (→ 503) when there is no database, or
// when `part` is given and its tables are not ready yet.
export function requireSql(part?: SchemaPart): Sql {
  if (!dbClient.isConnected()) throw new DbUnavailableError(part ? PART_NAMES[part] : 'Database');
  if (part && !schemaReady[part]) throw new DbUnavailableError(PART_NAMES[part]);
  return dbClient.sql;
}

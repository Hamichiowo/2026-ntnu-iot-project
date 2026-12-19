// Clip claiming: a new clip (device id never seen before) is listed as unclaimed and stores nothing
// until someone adds it with the code on its QR sticker (services/clothes/claims.service.ts).
import { randomBytes } from 'node:crypto';
import { dbClient, schemaReady } from '../client';
import { DbUnavailableError } from '../../lib/errors';

export async function ensureClaimsSchema(): Promise<void> {
  if (!dbClient.isConnected()) throw new DbUnavailableError();
  const sql = dbClient.sql;
  // The site's secret the claim codes are made from (one row). A new database makes new codes,
  // so stickers printed for another database do not work there.
  await sql`
    CREATE TABLE IF NOT EXISTS clip_claim_secret (
      id BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (id),
      secret TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  await sql`INSERT INTO clip_claim_secret (secret) VALUES (${randomBytes(32).toString('hex')}) ON CONFLICT (id) DO NOTHING`;
  // Devices that reported but have not been added yet.
  await sql`
    CREATE TABLE IF NOT EXISTS unclaimed_devices (
      device_id TEXT PRIMARY KEY CHECK (device_id ~ '^[0-9A-F]{12}$'),
      first_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`;
  // A removed real clip keeps its device id, readings and sessions (only hidden): its device is
  // unclaimed again and scanning its QR brings the clip back.
  await sql`ALTER TABLE clips ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ`;
  schemaReady.claims = true;
}

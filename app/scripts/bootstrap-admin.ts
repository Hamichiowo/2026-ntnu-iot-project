import { dbClient } from '../src/db/client';
import { bootstrapAdministrator } from '../src/db/repositories/auth.repo';
import { validPassword, validUsername } from '../src/services/auth/security';

const username = process.env.BOOTSTRAP_ADMIN_USERNAME ?? '';
const password = process.env.BOOTSTRAP_ADMIN_PASSWORD ?? '';
if (!validUsername(username) || !validPassword(password)) {
  throw new Error('BOOTSTRAP_ADMIN_USERNAME or BOOTSTRAP_ADMIN_PASSWORD is invalid');
}
if (!await dbClient.connect()) throw new Error('Database unavailable');
await bootstrapAdministrator(username, password);
await dbClient.close();
console.log('Database administrator bootstrapped; all prior sessions were revoked.');

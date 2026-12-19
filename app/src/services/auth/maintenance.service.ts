import { cleanupAuthData } from '../../db/repositories/auth.repo';

export function startAuthMaintenance() {
  const timer = setInterval(() => cleanupAuthData().catch((error) => console.error('[Auth] Cleanup failed:', error.message)), 60 * 60 * 1000);
  timer.unref();
}

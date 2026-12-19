import { apiRequest } from './client';
export interface LineConnection {
  id: string; bot_name: string; bound: boolean; bound_at: string | null;
  webhook_verified_at: string | null; enabled: boolean; dry_enabled: boolean; weather_enabled: boolean;
  last_error: string | null;
}
type Result = { connection: LineConnection | null };
const path = '/auth/line-connection';
export const lineConnectionApi = {
  read: () => apiRequest<Result>(path),
  setup: (secret: string) => apiRequest<Result>(path, { method: 'PUT', body: { secret }, timeoutMs: 15000 }),
  webhook: () => apiRequest<Result>(path+'/webhook', { method: 'POST', timeoutMs: 25000 }),
  code: () => apiRequest<{ command: string; expires_at: string }>(path+'/binding-code', { method: 'POST' }),
  preferences: (body: Pick<LineConnection,'enabled'|'dry_enabled'|'weather_enabled'>) =>
    apiRequest<Result>(path+'/preferences', { method: 'PUT', body }),
  test: () => apiRequest<{ queued: boolean }>(path+'/test', { method: 'POST' }),
  disconnect: () => apiRequest<Result>(path, { method: 'DELETE' }),
};

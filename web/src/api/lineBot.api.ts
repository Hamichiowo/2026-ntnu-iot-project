import { apiRequest } from './client';

export interface LineBotSettings { configured: boolean; updated_at: string | null }
interface Response { success: boolean; settings: LineBotSettings }
const path = '/auth/line-bot-token';
export const lineBotApi = {
  read: () => apiRequest<Response>(path),
  save: (token: string) => apiRequest<Response>(path, { method: 'PUT', body: { token } }),
  remove: () => apiRequest<Response>(path, { method: 'DELETE' }),
};

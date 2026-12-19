import { apiRequest } from './client';
export interface SharedLineBot { id: string; bot_name: string; basic_id: string; webhook_verified_at: string | null; updated_at: string }
type Result = { bot: SharedLineBot | null };
const path='/auth/line-bot-token';
export const lineSharedApi = {
  read: () => apiRequest<Result>(path),
  save: (token: string, secret: string) => apiRequest<Result>(path,{method:'PUT',body:{token,secret},timeoutMs:15000}),
  verify: () => apiRequest<Result>(path+'/webhook',{method:'POST',timeoutMs:25000}),
};

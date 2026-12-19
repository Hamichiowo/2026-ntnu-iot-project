// /api/v1/clothes/claims: adding a clip by scanning its QR sticker.
import { apiRequest } from './client';

export interface UnclaimedDevice { device_id: string; first_seen_at: string; last_seen_at: string }
export interface ClaimStatus { device_id: string; clip: { id: string; name: string } | null; seen_at: string | null }

export const claimsApi = {
  unclaimed: () => apiRequest<{ unclaimed: UnclaimedDevice[] }>('/clothes/claims'),
  status: (deviceId: string) => apiRequest<ClaimStatus>(`/clothes/claims/${encodeURIComponent(deviceId)}`),
  code: (deviceId: string) => apiRequest<{ device_id: string; code: string }>(`/clothes/claims/${encodeURIComponent(deviceId)}/code`),
  claim: (deviceId: string, code: string, name: string | null) =>
    apiRequest<{ clip: { id: string; name: string } }>('/clothes/claims', { method: 'POST', body: { device_id: deviceId, code, name } }),
};

import { apiRequest } from './client';
import type { AuthUser } from '../composables/useAuth';

export interface NotificationPreferences {
  enabled: boolean;
  dry_enabled: boolean;
  weather_enabled: boolean;
}

export interface NotificationDevice {
  id: string;
  enabled: boolean;
  updated_at: string;
}

export interface NotificationSettingsResponse {
  success: boolean;
  available: boolean;
  preferences: NotificationPreferences;
  devices: NotificationDevice[];
}

export interface SaveNotificationPreferencesResponse {
  success: boolean;
  preferences: NotificationPreferences;
  devices: NotificationDevice[];
}

export interface RegisterNotificationDevicePayload {
  installation_id: string;
  token: string;
}

export interface RegisterNotificationDeviceResponse {
  success: boolean;
  device_id: string;
  user_id: number;
}

export interface TestNotificationResponse {
  success: boolean;
  queued: boolean;
}

export interface ClipNotificationOwner {
  clip_id: string;
  name: string;
  user_id: number | null;
  assigned_at: string | null;
}

export interface ClipNotificationOwnersResponse {
  success: boolean;
  clips: ClipNotificationOwner[];
}

export interface AdminUserItem extends AuthUser {
  disabled: boolean;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
}

const basePath = '/auth/notifications';

export const notificationsApi = {
  read: () => apiRequest<NotificationSettingsResponse>(basePath),

  updatePreferences: (preferences: NotificationPreferences) =>
    apiRequest<SaveNotificationPreferencesResponse>(`${basePath}/preferences`, {
      method: 'PUT',
      body: {
        enabled: Boolean(preferences.enabled),
        dry_enabled: Boolean(preferences.dry_enabled),
        weather_enabled: Boolean(preferences.weather_enabled),
      },
    }),

  registerDevice: (payload: RegisterNotificationDevicePayload) =>
    apiRequest<RegisterNotificationDeviceResponse>(`${basePath}/device`, {
      method: 'PUT',
      body: {
        installation_id: payload.installation_id,
        token: payload.token,
      },
    }),

  removeDevice: (deviceId: string) =>
    apiRequest<{ success: boolean }>(`${basePath}/devices/${encodeURIComponent(deviceId)}`, {
      method: 'DELETE',
    }),

  sendTest: (deviceId: string) =>
    apiRequest<TestNotificationResponse>(`${basePath}/test`, {
      method: 'POST',
      body: { device_id: deviceId },
    }),

  listClipOwners: () =>
    apiRequest<ClipNotificationOwnersResponse>(`${basePath}/clip-owners`),

  setClipOwner: (clipId: string, userId: number | null) =>
    apiRequest<{ success: boolean }>(`${basePath}/clip-owners/${encodeURIComponent(clipId)}`, {
      method: 'PUT',
      body: { user_id: userId === null ? null : Number(userId) },
    }),

  listUsers: () =>
    apiRequest<{ success: boolean; users: AdminUserItem[] }>('/auth/users'),
};

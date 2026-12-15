import { computed, onBeforeUnmount, onMounted, reactive } from 'vue';
import { notificationsApi, type NotificationDevice } from '../api/notifications.api';
import { onAuthStateTransition, useAuth, type AuthUser } from './useAuth';

export type NativeBridgeAction = 'status' | 'enable' | 'bind' | 'disable';

export interface NativeBridgeRequest {
  id: string;
  action: NativeBridgeAction;
  userId?: number;
  deviceId?: string;
}

export interface NativeBridgeResponse {
  id?: string;
  success: boolean;
  error?: string;
  permission?: boolean;
  enabled?: boolean;
  installationId?: string;
  token?: string;
  userId?: number;
  deviceId?: string;
}

export type NativeBridgeMessageHandler = ((event: unknown) => void) | null;

export interface ClothespinNotificationsBridge {
  postMessage: (message: string) => void;
  onmessage?: NativeBridgeMessageHandler;
}

export interface NativeNotificationState {
  bridgeAvailable: boolean;
  checked: boolean;
  permission: boolean;
  enabled: boolean;
  userId: number | null;
  deviceId: string | null;
  busy: boolean;
  error: string;
}

interface PendingBridgeRequest {
  resolve: (value: NativeBridgeResponse) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const MAX_PENDING_REQUESTS = 16;
const BRIDGE_TIMEOUT_MS = 10000;

const nativeState = reactive<NativeNotificationState>({
  bridgeAvailable: false,
  checked: false,
  permission: false,
  enabled: false,
  userId: null,
  deviceId: null,
  busy: false,
  error: '',
});

const pendingRequests = new Map<string, PendingBridgeRequest>();
let requestSequence = 0;
let subscriberCount = 0;
let attachedBridge: ClothespinNotificationsBridge | null = null;
let lastBoundNativeUserId: number | null = null;
let lastSyncedTokenMarker = '';
let stopAuthTransitionListener: (() => void) | null = null;
let inFlightSync: Promise<NotificationDevice | null> | null = null;
let nativeCycle: Promise<void> = Promise.resolve();
let bindingEpoch = 0;
let disabling: Promise<void> | null = null;

function serializeNativeCycle<T>(work: () => Promise<T>): Promise<T> {
  if (useAuth().transitioning.value || disabling) return Promise.reject(new Error('登入或通知狀態正在變更，請稍候'));
    const expectedEpoch = bindingEpoch;
  const result = nativeCycle.then(() => {
    if (expectedEpoch !== bindingEpoch || useAuth().transitioning.value || disabling) throw new Error('通知操作已因登入狀態變更而取消');
    return work();
  });
  nativeCycle = result.then(() => undefined, () => undefined);
  return result;
}

function tokenMarker(installationId: string, token: string): string {
  return `${installationId}:${token}`;
}

function getBridge(): ClothespinNotificationsBridge | null {
  if (typeof window === 'undefined') return null;
  const candidate = window.ClothespinNotifications;
  if (!candidate || typeof candidate.postMessage !== 'function') return null;
  return candidate;
}

export function refreshBridgeAvailability(): boolean {
  const available = getBridge() !== null;
  nativeState.bridgeAvailable = available;
  if (!available) {
    resetLocalNativeBinding();
  }
  return available;
}

function resetLocalNativeBinding() {
  nativeState.enabled = false;
  nativeState.userId = null;
  nativeState.deviceId = null;
  lastBoundNativeUserId = null;
  lastSyncedTokenMarker = '';
}

function parseBridgePayload(raw: unknown): NativeBridgeResponse | null {
  try {
    let payload: unknown = raw;
    if (payload && typeof payload === 'object' && 'data' in payload) {
      payload = (payload as { data: unknown }).data;
    }
    if (typeof payload === 'string') {
      payload = JSON.parse(payload);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }
    const record = payload as Record<string, unknown>;
    return {
      id: typeof record.id === 'string' ? record.id : undefined,
      success: Boolean(record.success),
      error: typeof record.error === 'string' ? record.error : undefined,
      permission: typeof record.permission === 'boolean' ? record.permission : undefined,
      enabled: typeof record.enabled === 'boolean' ? record.enabled : undefined,
      installationId: typeof record.installationId === 'string' ? record.installationId : undefined,
      token: typeof record.token === 'string' ? record.token : undefined,
      userId: typeof record.userId === 'number' && Number.isFinite(record.userId) ? record.userId : undefined,
      deviceId: typeof record.deviceId === 'string' ? record.deviceId : undefined,
    };
  } catch {
    return null;
  }
}

function handleIncomingBridgeEvent(raw: unknown) {
  const message = parseBridgePayload(raw);
  if (!message?.id) return;
  const entry = pendingRequests.get(message.id);
  if (!entry) return; // Ignore late replies to cancelled or previous-document operations.
  pendingRequests.delete(message.id);
  clearTimeout(entry.timer);
  maybeDetachBridgeListener();
  entry.resolve(message);
}

function ensureBridgeListener() {
  const bridge = getBridge();
  nativeState.bridgeAvailable = bridge !== null;
  if (!bridge) {
    attachedBridge = null;
    return;
  }
  if (attachedBridge && attachedBridge !== bridge) {
    attachedBridge.onmessage = null;
  }
  attachedBridge = bridge;
  if (bridge.onmessage !== handleIncomingBridgeEvent) {
    bridge.onmessage = handleIncomingBridgeEvent;
  }
}

function maybeDetachBridgeListener() {
  if (subscriberCount > 0 || pendingRequests.size > 0) return;
  if (attachedBridge && attachedBridge.onmessage === handleIncomingBridgeEvent) {
    attachedBridge.onmessage = null;
  }
  attachedBridge = null;
}

export function clearPendingBridgeRequests(reason = '通知橋接已重設') {
  for (const [id, entry] of pendingRequests.entries()) {
    clearTimeout(entry.timer);
    pendingRequests.delete(id);
    entry.reject(new Error(reason));
  }
  maybeDetachBridgeListener();
}

function nextRequestId(): string {
  requestSequence += 1;
  return `cpn-${Date.now()}-${requestSequence}`;
}

export function sendBridgeRequest(action: NativeBridgeAction, params: { userId?: number; deviceId?: string } = {}, ticketId?: string): Promise<NativeBridgeResponse> {
  const bridge = getBridge();
  nativeState.bridgeAvailable = bridge !== null;
  if (!bridge) {
    return Promise.reject(new Error('目前環境未提供 Android 通知橋接功能'));
  }

  if (pendingRequests.size >= MAX_PENDING_REQUESTS) {
    const oldestKey = pendingRequests.keys().next().value;
    if (typeof oldestKey === 'string') {
      const oldest = pendingRequests.get(oldestKey);
      pendingRequests.delete(oldestKey);
      if (oldest) {
        clearTimeout(oldest.timer);
        oldest.reject(new Error('通知橋接佇列已滿，舊請求已取消'));
      }
    }
  }

  ensureBridgeListener();
  if (action === 'bind' && !ticketId) return Promise.reject(new Error('缺少單次通知綁定憑證'));
    const id = ticketId ?? nextRequestId();
    if (pendingRequests.has(id)) return Promise.reject(new Error('通知綁定憑證仍在使用中'));
  const requestPayload: NativeBridgeRequest = {
    id,
    action,
    ...(params.userId !== undefined ? { userId: params.userId } : {}),
    ...(params.deviceId !== undefined ? { deviceId: params.deviceId } : {}),
  };

  return new Promise<NativeBridgeResponse>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingRequests.delete(id);
      maybeDetachBridgeListener();
      reject(new Error('Android 通知橋接回應逾時'));
    }, BRIDGE_TIMEOUT_MS);

    pendingRequests.set(id, { resolve, reject, timer });

    try {
      bridge.postMessage(JSON.stringify(requestPayload));
    } catch (error) {
      clearTimeout(timer);
      pendingRequests.delete(id);
      maybeDetachBridgeListener();
      reject(error instanceof Error ? error : new Error('無法傳送 Android 通知橋接指令'));
    }
  });
}

export async function disableNativeNotifications(): Promise<void> {
  if (disabling) return disabling;
  bindingEpoch++;
  resetLocalNativeBinding();
  for (const entry of pendingRequests.values()) {
    clearTimeout(entry.timer);
    entry.reject(new Error('通知操作已取消'));
  }
  pendingRequests.clear();
  const bridge = getBridge();
  nativeState.bridgeAvailable = bridge !== null;
  if (!bridge) return;
  disabling = (async () => {
    const reply = await sendBridgeRequest('disable');
    if (!reply.success) throw new Error('無法確認 Android 通知已停用');
  })();
  try {
    await disabling;
    nativeState.error = '';
  } catch (error) {
    nativeState.error = '無法確認 Android 通知已停用，請重試';
    throw error;
  } finally {
    disabling = null;
  }
}

async function registerAndBindNativeToken(expectedUserId: number, installationId: string, token: string, ticketId: string | undefined, expectedEpoch: number): Promise<NotificationDevice> {
  const { user } = useAuth();
  const current = () => bindingEpoch === expectedEpoch && user.value?.id === expectedUserId;
  if (!ticketId || !current()) throw new Error('通知綁定憑證已失效');
  const registered = await notificationsApi.registerDevice({installation_id:installationId, token});
  if (!current() || registered.user_id !== expectedUserId || !registered.device_id) {
    throw new Error('登入狀態已變更，取消通知綁定');
  }
  const reply = await sendBridgeRequest('bind', {userId:registered.user_id, deviceId:registered.device_id}, ticketId);
  if (!current() || !reply.success || reply.userId !== registered.user_id || reply.deviceId !== registered.device_id
      || !reply.permission || !reply.enabled) {
    throw new Error('Android 通知綁定未完成，請重試');
  }
  lastBoundNativeUserId = registered.user_id;
  lastSyncedTokenMarker = tokenMarker(installationId, token);
  nativeState.permission = true;
  nativeState.enabled = true;
  nativeState.userId = registered.user_id;
  nativeState.deviceId = registered.device_id;
  nativeState.error = '';
  return {id:registered.device_id, enabled:true, updated_at:new Date().toISOString()};
}

async function reconcileBridgeStatus(status: NativeBridgeResponse, serverDevices?: NotificationDevice[], expectedEpoch = bindingEpoch): Promise<NotificationDevice | null> {
  if (expectedEpoch !== bindingEpoch) return null;
  const {user} = useAuth();
  nativeState.checked = true;
  nativeState.permission = status.permission === true;
  if (!status.success || !user.value || !status.enabled || !status.permission
      || status.userId !== user.value.id || !status.deviceId
      || !serverDevices?.some(device => device.id === status.deviceId && device.enabled)) {
    if (status.enabled || status.userId !== undefined || status.deviceId !== undefined) await disableNativeNotifications();
    else resetLocalNativeBinding();
    return null;
  }
  if (status.installationId && status.token && tokenMarker(status.installationId,status.token) !== lastSyncedTokenMarker) {
    return registerAndBindNativeToken(user.value.id,status.installationId,status.token,status.id,expectedEpoch);
  }
  lastBoundNativeUserId = user.value.id;
  nativeState.enabled = true;
  nativeState.userId = user.value.id;
  nativeState.deviceId = status.deviceId;
  nativeState.error = '';
  return null;
}

export async function syncNativeNotificationStatus(serverDevices?: NotificationDevice[]): Promise<NotificationDevice | null> {
  if (!refreshBridgeAvailability() || useAuth().transitioning.value || disabling) return null;
  if (inFlightSync) return inFlightSync;
  const epoch = bindingEpoch;
  inFlightSync = serializeNativeCycle(async () => {
    const devices = serverDevices ?? (await notificationsApi.read()).devices;
    if (epoch !== bindingEpoch) return null;
    const status = await sendBridgeRequest('status');
    return reconcileBridgeStatus(status,devices,epoch);
  }).catch(async (error: unknown) => {
    if (epoch === bindingEpoch) {
      nativeState.error = error instanceof Error ? error.message : '通知狀態無法確認';
      try { await disableNativeNotifications(); }
      catch { nativeState.error = '無法確認 Android 通知已停用，請重試'; }
    }
    return null;
  }).finally(() => { inFlightSync = null; });
  return inFlightSync;
}

export async function enableNativeNotifications(): Promise<NotificationDevice> {
  const {user} = useAuth();
  const userId = user.value?.id;
  if (!userId) throw new Error('請先登入後再啟用通知');
  if (!refreshBridgeAvailability()) throw new Error('請在 Android App 內啟用此裝置推播');
  const epoch = bindingEpoch;
  return serializeNativeCycle(async () => {
    nativeState.busy = true;
    nativeState.error = '';
    try {
      const reply = await sendBridgeRequest('enable');
      if (epoch !== bindingEpoch || user.value?.id !== userId) throw new Error('登入狀態已變更，通知操作已取消');
      nativeState.permission = reply.permission === true;
      if (!reply.success || !reply.permission || !reply.enabled || !reply.installationId || !reply.token || !reply.id) {
        throw new Error('未取得系統通知權限或裝置 Token，請重試');
      }
      return await registerAndBindNativeToken(userId,reply.installationId,reply.token,reply.id,epoch);
    } catch (error) {
      if (epoch === bindingEpoch) {
        try { await disableNativeNotifications(); }
        catch { nativeState.error = '無法確認 Android 通知已停用，請重試'; }
      }
      throw error;
    } finally {
      nativeState.busy = false;
    }
  });
}

function handleAuthTransition(nextUser: AuthUser | null, prevUser: AuthUser | null) {
  if (!refreshBridgeAvailability() || useAuth().transitioning.value) return;
  void (async () => {
    if (!nextUser || (prevUser && prevUser.id !== nextUser.id)
        || (lastBoundNativeUserId !== null && lastBoundNativeUserId !== nextUser.id)) {
      await disableNativeNotifications();
    }
    if (nextUser) await syncNativeNotificationStatus();
  })().catch(() => { nativeState.error = '無法安全同步通知狀態，請重試'; });
}

function attachSubscriber() {
  subscriberCount++;
  ensureBridgeListener();
  if (!stopAuthTransitionListener) stopAuthTransitionListener = onAuthStateTransition(handleAuthTransition);
  const {user, checked} = useAuth();
  if (subscriberCount === 1 && checked.value) handleAuthTransition(user.value,null);
}

function detachSubscriber() {
  subscriberCount = Math.max(0, subscriberCount - 1);
  if (subscriberCount === 0) {
    if (stopAuthTransitionListener) {
      stopAuthTransitionListener();
      stopAuthTransitionListener = null;
    }
    clearPendingBridgeRequests('元件已卸載，取消等待中的通知橋接請求');
  }
  maybeDetachBridgeListener();
}

export function usePushNotifications() {
  const { user } = useAuth();

  onMounted(() => {
    attachSubscriber();
  });

  onBeforeUnmount(() => {
    detachSubscriber();
  });

  const isCurrentDeviceBound = computed(
    () =>
      nativeState.bridgeAvailable &&
      nativeState.enabled &&
      nativeState.permission &&
      Boolean(nativeState.deviceId) &&
      user.value !== null &&
      nativeState.userId === user.value.id,
  );

  return {
    nativeState,
    isCurrentDeviceBound,
    refreshBridgeAvailability,
    syncNativeNotificationStatus,
    enableNativeNotifications,
    disableNativeNotifications,
  };
}

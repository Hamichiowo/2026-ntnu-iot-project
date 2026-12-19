import { computed, ref } from 'vue';

export interface AuthUser {
  id: number;
  username: string;
  role: 'administrator' | 'operator' | 'viewer';
}

interface AuthResponse {
  success: boolean;
  user?: AuthUser;
  csrfToken?: string;
  expiresAt?: number;
  error?: string;
}

const user = ref<AuthUser | null>(null);
const csrfToken = ref('');
const checked = ref(false);
let checking: Promise<boolean> | null = null;
const transitioning = ref(false);
let authGeneration = 0;
const sessionVersion = ref(0);
function advanceAuthGeneration(): number {
  authGeneration += 1;
  sessionVersion.value = authGeneration;
  return authGeneration;
}

type AuthTransitionListener = (nextUser: AuthUser | null, prevUser: AuthUser | null) => void;
const authListeners = new Set<AuthTransitionListener>();

export function onAuthStateTransition(listener: AuthTransitionListener): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

function notifyAuthListeners(nextUser: AuthUser | null, prevUser: AuthUser | null) {
  for (const listener of authListeners) {
    try { listener(nextUser, prevUser); }
    catch { console.warn('Authentication state listener failed'); }
  }
}

function applyAuth(data: AuthResponse) {
  const prevUser = user.value;
  const nextUser = data.user ?? null;
  user.value = nextUser;
  csrfToken.value = data.csrfToken ?? '';
  notifyAuthListeners(nextUser, prevUser);
}

export function clearAuth() {
  advanceAuthGeneration();
  const prevUser = user.value;
  user.value = null;
  csrfToken.value = '';
  notifyAuthListeners(null, prevUser);
}

async function authRequest(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, { ...init, cache: 'no-store', credentials: 'same-origin' });
}

async function prepareAuthChange(): Promise<void> {
  const {disableNativeNotifications} = await import('./usePushNotifications');
  await disableNativeNotifications();
}

async function invalidateAuth(generation: number): Promise<boolean> {
  if (generation !== authGeneration || transitioning.value) return false;
  transitioning.value = true;
  advanceAuthGeneration();
  try {
    await prepareAuthChange();
  } catch {
    console.warn('Native notification disable could not be confirmed');
  } finally {
    clearAuth();
    checked.value = true;
    transitioning.value = false;
  }
  return true;
}

export async function checkSession(): Promise<boolean> {
  if (transitioning.value) return user.value !== null;
  if (checking) return checking;
  const generation = authGeneration;
  checking = (async () => {
    try {
      const response = await authRequest('/api/v1/auth/me');
      if (generation !== authGeneration || transitioning.value) return user.value !== null;
      if (!response.ok) { await invalidateAuth(generation); return false; }
      const data = await response.json() as AuthResponse;
      if (generation !== authGeneration || transitioning.value) return user.value !== null;
      applyAuth(data);
      return Boolean(data.user && data.csrfToken);
    } catch {
      if (generation === authGeneration) await invalidateAuth(generation);
      return user.value !== null;
    } finally {
      if (generation === authGeneration) checked.value = true;
      checking = null;
    }
  })();
  return checking;
}

export async function login(username: string, password: string): Promise<{ok:boolean; error:string}> {
  if (transitioning.value) return {ok:false,error:'登入狀態正在變更，請稍候再試'};
  transitioning.value = true;
  const generation = advanceAuthGeneration();
  try {
    await prepareAuthChange();
    const response = await authRequest('/api/v1/auth/login', {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({username,password}),
    });
    const data = await response.json().catch(() => null) as AuthResponse | null;
    if (generation !== authGeneration) return {ok:false,error:'登入操作已失效，請重新登入'};
    if (!response.ok || !data?.success || !data.user || !data.csrfToken) {
      clearAuth();
      return {ok:false,error:data?.error || '登入失敗，請稍後再試'};
    }
    applyAuth(data);
    checked.value = true;
    return {ok:true,error:''};
  } catch {
    if (generation === authGeneration) clearAuth();
        return {ok:false,error:'無法安全完成登入，請確認連線與通知狀態後重試'};
  } finally {
    transitioning.value = false;
  }
}

export async function endCurrentSession(operation: () => Promise<unknown>): Promise<{ nativeConfirmed: boolean }> {
  if (transitioning.value) throw new Error('登入狀態正在變更，請稍候再試');
  transitioning.value = true;
  advanceAuthGeneration();
  let nativeConfirmed = true;
  try {
    try { await prepareAuthChange(); }
    catch { nativeConfirmed = false; }
    try { await operation(); }
    catch (error) {
      if (!error || typeof error !== 'object' || !('status' in error) || error.status !== 401) throw error;
    }
    clearAuth();
    checked.value = true;
    return { nativeConfirmed };
  } finally {
    transitioning.value = false;
  }
}

export async function logout(): Promise<{ nativeConfirmed: boolean }> {
  return endCurrentSession(async () => {
    const response = await apiFetch('/api/v1/auth/logout', { method: 'POST' });
    if (!response.ok && response.status !== 401) throw new Error('伺服器尚未確認登出，請重試');
  });
}

export async function apiFetch(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const generation = authGeneration;
  const method = (init.method ?? 'GET').toUpperCase();
  const headers = new Headers(init.headers);
  if (!['GET','HEAD','OPTIONS'].includes(method) && csrfToken.value) headers.set('X-CSRF-Token',csrfToken.value);
  const response = await fetch(input,{...init,headers,credentials:'same-origin'});
  if (response.status === 401 && generation === authGeneration && !transitioning.value) {
    const invalidated = await invalidateAuth(generation);
    if (invalidated && location.pathname !== '/login') {
      const redirect = `${location.pathname}${location.search}${location.hash}`;
      location.assign(`/login?redirect=${encodeURIComponent(redirect)}`);
    }
  }
  return response;
}

export function useAuth() {
  return { user, checked, transitioning, sessionVersion, authenticated: computed(() => user.value !== null),
  isAdministrator: computed(() => user.value?.role === 'administrator'),
  mayMutate: computed(() => user.value?.role === 'administrator' || user.value?.role === 'operator'),
  checkSession,
  login,
  logout,
  clearAuth, };
}

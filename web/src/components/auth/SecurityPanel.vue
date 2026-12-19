<template>
  <section class="card security-card" aria-labelledby="security-title">
    <div class="panel-head">
      <div>
        <p class="eyebrow">SECURITY</p>
        <h3 id="security-title" class="section-title">密碼與登入工作階段</h3>
      </div>
      <span class="role-badge">{{ roleLabel }}</span>
    </div>

    <form class="password-form" @submit.prevent="changePassword">
      <label>目前密碼<input v-model="password.current" type="password" autocomplete="current-password" required maxlength="1024"></label>
      <label>新密碼<input v-model="password.next" type="password" autocomplete="new-password" required minlength="12" maxlength="1024"></label>
      <label>確認新密碼<input v-model="password.confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="1024"></label>
      <button class="ui-btn ui-btn--primary" type="submit" :disabled="busy">{{ busy ? '更新中…' : '更新密碼' }}</button>
    </form>
    <p class="hint">密碼至少 12 字元。更新後會撤銷所有裝置的登入，請重新登入。</p>
    <p v-if="message" :class="['ui-note', failed ? 'ui-note--error' : 'ui-note--info']" role="status">{{ message }}</p>

    <div class="session-head">
      <h4>已登入裝置</h4>
      <button type="button" class="ui-btn ui-btn--ghost" :disabled="busy" @click="logoutAll">全部登出</button>
    </div>
    <p v-if="loading" class="hint">讀取 Session…</p>
    <ul v-else class="sessions">
      <li v-for="session in sessions" :key="session.id">
        <div>
          <b>{{ session.current ? '目前裝置' : deviceName(session.user_agent) }}</b>
          <span>{{ formatTime(session.last_seen_at) }} 使用 · {{ formatTime(session.expires_at) }} 到期</span>
        </div>
        <button type="button" class="ui-btn ui-btn--ghost" :disabled="busy" @click="revoke(session)">
          {{ session.current ? '登出' : '撤銷' }}
        </button>
      </li>
      <li v-if="!sessions.length" class="empty">沒有有效 Session</li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { endCurrentSession, useAuth } from '../../composables/useAuth';
import { apiRequest } from '../../api/client';
import { formatTime } from '../../utils/format';

interface SessionInfo { id: string; current: boolean; created_at: string; last_seen_at: string; expires_at: string; absolute_expires_at: string; user_agent: string }
const { user } = useAuth();
const roleLabel = computed(() => ({ administrator: '系統管理員', operator: '操作員', viewer: '檢視者' }[user.value?.role ?? 'viewer']));
const sessions = ref<SessionInfo[]>([]);
const loading = ref(true);
const busy = ref(false);
const message = ref('');
const failed = ref(false);
const password = reactive({ current: '', next: '', confirm: '' });

async function loadSessions() {
  loading.value = true;
  try { sessions.value = (await apiRequest<{ sessions: SessionInfo[] }>('/auth/sessions')).sessions; }
  catch (error) { message.value = (error as Error).message; failed.value = true; }
  finally { loading.value = false; }
}
function deviceName(value: string) {
  if (!value) return '未知裝置';
  if (/mobile|android|iphone/i.test(value)) return '行動裝置';
  return '瀏覽器工作階段';
}
async function endAndLeave(operation: () => Promise<unknown>) {
  const result = await endCurrentSession(operation);
  if (!result.nativeConfirmed) alert('伺服器已撤銷登入，但無法確認本機通知已清除；請檢查系統通知設定。');
  location.assign('/login');
}
async function changePassword() {
  message.value = ''; failed.value = false;
  if (password.next !== password.confirm) { message.value = '兩次輸入的新密碼不一致'; failed.value = true; return; }
  busy.value = true;
  try {
    const body = { current_password: password.current, password: password.next };
    await endAndLeave(() => apiRequest('/auth/change-password', { method: 'POST', body }));
  } catch (error) { message.value = (error as Error).message; failed.value = true; }
  finally { busy.value = false; password.current = ''; password.next = ''; password.confirm = ''; }
}
async function revoke(session: SessionInfo) {
  busy.value = true; message.value = '';
  try {
    if (session.current) await endAndLeave(() => apiRequest(`/auth/sessions/${session.id}`, { method: 'DELETE' }));
    else {
      await apiRequest(`/auth/sessions/${session.id}`, { method: 'DELETE' });
      await loadSessions();
    }
  } catch (error) { message.value = (error as Error).message; failed.value = true; }
  finally { busy.value = false; }
}
async function logoutAll() {
  if (!confirm('要撤銷這個帳號的所有登入嗎？')) return;
  busy.value = true;
  try { await endAndLeave(() => apiRequest('/auth/logout-all', { method: 'POST' })); }
  catch (error) { message.value = (error as Error).message; failed.value = true; busy.value = false; }
}
onMounted(loadSessions);
</script>

<style scoped>
.security-card { grid-column: 1 / -1; }
.panel-head, .session-head { display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.eyebrow { margin: 0 0 4px; color: var(--ac); font: 700 .7rem var(--font-mono); letter-spacing: .14em; }
.section-title, .session-head h4 { margin: 0; }
.role-badge { padding: 5px 9px; border: 1px solid var(--bd2); color: var(--tx2); font-size: .75rem; }
.password-form { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) auto; align-items: end; gap: 12px; margin-top: 20px; }
label { display: grid; gap: 6px; color: var(--tx2); font-size: .78rem; }
input { min-width: 0; padding: 10px 12px; border: 1px solid var(--bd2); background: var(--bg); color: var(--tx); }
.hint { color: var(--mu); font-size: .78rem; line-height: 1.55; }
.session-head { margin-top: 24px; padding-top: 18px; border-top: 1px solid var(--bd); }
.sessions { display: grid; gap: 8px; margin: 12px 0 0; padding: 0; list-style: none; }
.sessions li { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px; border: 1px solid var(--bd); background: color-mix(in srgb, var(--sf) 80%, transparent); }
.sessions div { display: grid; gap: 3px; }
.sessions span { color: var(--mu); font-size: .75rem; }
.empty { color: var(--mu); }
@media (max-width: 900px) { .password-form { grid-template-columns: 1fr; } }
</style>

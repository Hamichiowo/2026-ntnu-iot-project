<template>
  <section class="line-connection" aria-labelledby="line-connection-title">
    <h4 id="line-connection-title">LINE 帳號綁定與通知</h4>
    <p>加入共用 Bot，再傳送你的綁定碼。你只會收到自己帳號的通知；衣物已乾提醒依管理員指定的衣夾歸屬發送。</p>
    <p v-if="loading" role="status">讀取中…</p>
    <template v-else-if="loaded">
      <p v-if="connection">Bot：{{ connection.bot_name }} · {{ connection.bound ? '已綁定收件人' : '尚未綁定收件人' }}</p>
      <p v-if="!connection">管理員尚未設定共用 LINE Bot，請稍後再試。</p>
      <template v-if="connection">
        <a v-if="friendUrl" class="ui-btn" :href="friendUrl" target="_blank" rel="noopener noreferrer">加入 LINE Bot 好友</a>
        <p v-if="!connection.webhook_verified_at">共用 Bot 尚未驗證，請聯絡管理員。</p>
        <button class="ui-btn" :disabled="busy || !connection.webhook_verified_at" @click="issueCode">產生 10 分鐘綁定碼</button>
        <p v-if="binding">先將共用 Bot 加為好友，再於一對一聊天傳送下列整行文字（勿分享）：<br />
          <code class="binding">{{ binding.command }}</code><br />到期：{{ formatTime(binding.expires_at) }}。傳送後按「重新整理 LINE 狀態」。</p>
        <form v-if="connection.bound" @submit.prevent="savePreferences">
          <label><input v-model="preferences.enabled" type="checkbox" :disabled="busy" /> 啟用 LINE 通知</label>
          <label><input v-model="preferences.dry_enabled" type="checkbox" :disabled="busy" /> 衣物已乾</label>
          <label><input v-model="preferences.weather_enabled" type="checkbox" :disabled="busy" /> 適合／不適合戶外晾衣（08:00–18:00，各類每日最多一次）</label>
          <div class="buttons">
            <button class="ui-btn ui-btn--primary" :disabled="busy">儲存 LINE 通知偏好</button>
            <button type="button" class="ui-btn" :disabled="busy || !connection.enabled" @click="sendTest">傳送 LINE 測試通知</button>
          </div>
        </form>
        <p v-if="connection.last_error" class="ui-note ui-note--error">最近發送未成功（{{ connection.last_error }}）；請檢查 Token、好友狀態與 LINE 訊息額度。</p>
        <button v-if="connection.id" class="ui-btn" :disabled="busy" @click="disconnect">解除 LINE 綁定</button>
      </template>
    </template>
    <button class="ui-btn ui-btn--ghost" :disabled="busy || loading" @click="load">重新整理 LINE 狀態</button>
    <p v-if="message" class="ui-note" :class="{ 'ui-note--error': failed }" role="status">{{ message }}</p>
    <p>一個 LINE 帳號只能綁定一個網站帳號，切換前請先解除舊綁定。LINE 與 App 通知開關獨立；不需保持網站登入。資料不足不發天氣判斷。</p>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { lineConnectionApi, type LineConnection } from '../../api/lineConnection.api';
import { formatTime } from '../../utils/format';
const connection = ref<LineConnection | null>(null);
const message = ref(''), failed = ref(false), busy = ref(false), loading = ref(false), loaded = ref(false);
const binding = ref<{ command: string; expires_at: string } | null>(null);
const preferences = ref({ enabled: false, dry_enabled: true, weather_enabled: true });
const friendUrl = computed(() => connection.value?.basic_id ? `https://line.me/R/ti/p/${encodeURIComponent(connection.value.basic_id)}` : '');
function apply(value: LineConnection | null) {
  connection.value = value;
  if (value) preferences.value = { enabled: value.enabled, dry_enabled: value.dry_enabled, weather_enabled: value.weather_enabled };
}
async function action(fn: () => Promise<void>) {
  if (busy.value) return;
  busy.value = true; failed.value = false; message.value = '';
  try { await fn(); } catch (error) { failed.value = true; message.value = (error as Error).message; }
  finally { busy.value = false; }
}
async function load() {
  if (busy.value) return;
  loading.value = true;
  await action(async () => {
    loaded.value = false;
    apply((await lineConnectionApi.read()).connection);
    loaded.value = true;
    if (connection.value?.bound) binding.value = null;
  });
  loading.value = false;
}
const issueCode = () => action(async () => { binding.value = await lineConnectionApi.code(); });
const savePreferences = () => action(async () => { apply((await lineConnectionApi.preferences({ ...preferences.value })).connection); message.value = 'LINE 通知偏好已儲存。'; });
const sendTest = () => action(async () => { await lineConnectionApi.test(); message.value = '已排入發送佇列，請到 LINE 確認實際收到。'; });
async function disconnect() {
  if (!confirm('解除你自己的 LINE 收件人綁定？其他帳號不受影響。')) return;
  await action(async () => { apply((await lineConnectionApi.disconnect()).connection); binding.value = null; message.value = '已解除 LINE 綁定。'; });
}
onMounted(load);
</script>
<style scoped>
.line-connection { display: flex; flex-direction: column; align-items: flex-start; gap: 1rem; border-top: 1px solid var(--bd); margin-top: 1.25rem; padding-top: 1.25rem; min-width: 0; }
h4, p { margin: 0; }
p { font-size: .85rem; line-height: 1.7; color: var(--mu); max-width: 100%; }
form { display: flex; flex-direction: column; align-items: flex-start; gap: .75rem; width: 100%; }
.ui-input { max-width: 36rem; width: 100%; }
code { overflow-wrap: anywhere; }
.binding { user-select: all; color: var(--tx); }
.buttons { display: flex; flex-wrap: wrap; gap: .75rem; }
</style>

<template>
  <section class="line-connection" aria-labelledby="line-connection-title">
    <h4 id="line-connection-title">LINE 帳號綁定與通知</h4>
    <p>使用上方這個帳號的 Token 發送通知。每個帳號使用自己的 LINE Bot；乾燥提醒只來自管理員指定給你的衣夾。</p>
    <p v-if="loading" role="status">讀取中…</p>
    <template v-else-if="loaded">
      <p v-if="connection">Bot：{{ connection.bot_name }} · {{ connection.bound ? '已綁定收件人' : '尚未綁定收件人' }}</p>
      <form @submit.prevent="setup">
        <label for="line-channel-secret">Channel secret（LINE Developers → Basic settings）</label>
        <input id="line-channel-secret" v-model="secret" class="ui-input" type="password" autocomplete="off"
          autocapitalize="none" :spellcheck="false" maxlength="32" :disabled="busy" placeholder="輸入這個 Bot 的 32 碼 Channel secret" />
        <button class="ui-btn" :disabled="busy || secret.trim().length !== 32">{{ connection ? '更新 Secret 並重設綁定' : '驗證 Token 並儲存 Secret' }}</button>
      </form>
      <template v-if="connection">
        <p>Webhook：<code>{{ webhookUrl }}</code></p>
        <button class="ui-btn" :disabled="busy" @click="verifyWebhook">設定並驗證 Webhook</button>
        <p>{{ connection.webhook_verified_at ? 'Webhook 簽章驗證已通過。' : 'Webhook 尚未驗證。' }}請在 LINE Developers 開啟「Use webhook」，並關閉官方帳號原本的自動回應，避免重複回覆。</p>
        <button class="ui-btn" :disabled="busy || !connection.webhook_verified_at" @click="issueCode">產生 10 分鐘綁定碼</button>
        <p v-if="binding">先將自己的 Bot 加為好友，再於一對一聊天傳送下列整行文字（勿分享）：<br />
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
        <button class="ui-btn" :disabled="busy" @click="disconnect">解除 LINE 綁定</button>
      </template>
    </template>
    <button class="ui-btn ui-btn--ghost" :disabled="busy || loading" @click="load">重新整理 LINE 狀態</button>
    <p v-if="message" class="ui-note" :class="{ 'ui-note--error': failed }" role="status">{{ message }}</p>
    <p>LINE 綁定持續有效至停用、解除、封鎖 Bot 或更換 Token；與 App 的登入期限不同。只使用最新有效觀測與預報，資料不足不發天氣判斷；已被 LINE 接受的訊息無法撤回。</p>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { lineConnectionApi, type LineConnection } from '../../api/lineConnection.api';
import { formatTime } from '../../utils/format';
const connection = ref<LineConnection | null>(null);
const secret = ref(''), message = ref(''), failed = ref(false), busy = ref(false), loading = ref(false), loaded = ref(false);
const binding = ref<{ command: string; expires_at: string } | null>(null);
const preferences = ref({ enabled: false, dry_enabled: true, weather_enabled: true });
const webhookUrl = computed(() => `${location.origin}/api/v1/integrations/line/webhook/${connection.value?.id}`);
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
async function setup() {
  if (connection.value && !confirm('更新 Secret 會清除目前收件人與通知綁定，確定繼續？')) return;
  const value = secret.value.trim(); secret.value = '';
  await action(async () => { apply((await lineConnectionApi.setup(value)).connection); binding.value = null; message.value = '已儲存，請設定並驗證 Webhook。'; });
}
const verifyWebhook = () => action(async () => { apply((await lineConnectionApi.webhook()).connection); message.value = 'Webhook 已設定並通過 LINE 簽章驗證。'; });
const issueCode = () => action(async () => { binding.value = await lineConnectionApi.code(); });
const savePreferences = () => action(async () => { apply((await lineConnectionApi.preferences({ ...preferences.value })).connection); message.value = 'LINE 通知偏好已儲存。'; });
const sendTest = () => action(async () => { await lineConnectionApi.test(); message.value = '已排入發送佇列，請到 LINE 確認實際收到。'; });
async function disconnect() {
  if (!confirm('解除 LINE 收件人與 Channel secret 設定？帳號 Token 仍會保留。')) return;
  await action(async () => { apply((await lineConnectionApi.disconnect()).connection); binding.value = null; message.value = '已解除 LINE 綁定。'; });
}
onMounted(load);
onBeforeUnmount(() => { secret.value = ''; binding.value = null; });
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

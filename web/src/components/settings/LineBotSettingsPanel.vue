<template>
  <section class="card line-bot-card" aria-labelledby="line-bot-heading">
    <div class="panel-head">
      <h3 id="line-bot-heading" class="section-title">LINE Bot</h3>
      <span class="muted" role="status">{{ loading ? '讀取中…' : settings ? (settings.configured ? '已設定' : '尚未設定') : '狀態暫時無法讀取' }}</span>
    </div>
    <p class="muted">每個帳號最多保存一個 Channel access token，Web 與 App 共用同一筆設定。重新儲存會取代舊值；已存的 Token 不會回傳到畫面。</p>
    <form @submit.prevent="save">
      <div class="ui-field">
        <label for="line-bot-token">Channel access token</label>
        <input id="line-bot-token" v-model="token" class="ui-input" type="password" name="line-channel-access-token"
          autocomplete="off" autocapitalize="none" :spellcheck="false" maxlength="4096" :disabled="busy"
          :placeholder="settings?.configured ? '輸入新 Token 以取代現有設定' : '貼上 Token，不含 Bearer 前綴'" />
      </div>
      <div class="actions">
        <button class="ui-btn ui-btn--primary" type="submit" :disabled="busy || !token.trim()">{{ busy ? '處理中…' : '儲存 Token' }}</button>
        <button v-if="settings?.configured" class="ui-btn" type="button" :disabled="busy" @click="remove">刪除 Token</button>
        <button class="ui-btn ui-btn--ghost" type="button" :disabled="busy || loading" @click="load">重新整理</button>
      </div>
    </form>
    <p v-if="settings?.updated_at" class="muted">更新時間：{{ formatTime(settings.updated_at) }}</p>
    <p class="muted">Token 以加密形式保存，不存到瀏覽器的 localStorage。更新或刪除 Token 會解除原 LINE 綁定；儲存後請完成下方收件人綁定，才會發送訊息。</p>
    <p v-if="message" class="ui-note" :class="{ 'ui-note--error': failed }" role="status">{{ message }}</p>
    <LineConnectionPanel v-if="settings?.configured && !busy" :key="connectionVersion" />
  </section>
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue';
import { lineBotApi, type LineBotSettings } from '../../api/lineBot.api';
import { formatTime } from '../../utils/format';
import LineConnectionPanel from './LineConnectionPanel.vue';
const settings = ref<LineBotSettings | null>(null);
const connectionVersion = ref(0);
const token = ref(''), message = ref(''), failed = ref(false), busy = ref(false), loading = ref(true);
async function load() {
  loading.value = true; message.value = '';
  try { settings.value = (await lineBotApi.read()).settings; }
  catch (error) { settings.value = null; failed.value = true; message.value = (error as Error).message; }
  finally { loading.value = false; }
}
async function save() {
  busy.value = true; failed.value = false; message.value = '';
  const value = token.value.trim(); token.value = '';
  try { settings.value = (await lineBotApi.save(value)).settings; connectionVersion.value++; message.value = 'Token 已加密儲存，請重新完成 LINE 綁定。'; }
  catch (error) { failed.value = true; message.value = (error as Error).message; }
  finally { busy.value = false; token.value = ''; }
}
async function remove() {
  if (!confirm('刪除此帳號儲存的 LINE Bot Token？此操作不會撤銷 LINE 平台上的 Token。')) return;
  busy.value = true; failed.value = false; message.value = '';
  try { settings.value = (await lineBotApi.remove()).settings; message.value = '本系統儲存的 Token 已刪除。'; }
  catch (error) { failed.value = true; message.value = (error as Error).message; }
  finally { busy.value = false; token.value = ''; }
}
onMounted(load);
onBeforeUnmount(() => { token.value = ''; });
</script>

<style scoped>
.line-bot-card { grid-column: 1 / -1; }
.panel-head, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.panel-head { justify-content: space-between; }
.section-title { margin: 0; }
.muted { color: var(--mu); font-size: .85rem; line-height: 1.7; }
.actions { margin-top: 16px; }
code { overflow-wrap: anywhere; }
</style>

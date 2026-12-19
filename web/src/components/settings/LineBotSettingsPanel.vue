<template>
  <section class="card line-bot-card" aria-labelledby="line-bot-heading">
    <h3 id="line-bot-heading">LINE 通知</h3>
    <p class="muted">所有使用者加入同一個「智慧衣夾」Bot，再綁定自己的帳號，各自接收自己的通知。</p>
    <LineConnectionPanel :key="version" />
    <details v-if="isAdministrator" class="admin">
      <summary>管理員：共用 LINE Bot 設定</summary>
      <p class="muted">{{ loading ? '讀取中…' : bot ? `目前 Bot：${bot.bot_name}` : '尚未設定共用 Bot' }}</p>
      <p class="muted">只有管理員需要設定 Token／Secret。更新同一 Bot 保留收件人；換成不同 Bot 時所有使用者需重新綁定。</p>
      <form @submit.prevent="save">
        <label for="shared-line-token">Channel access token</label>
        <input id="shared-line-token" v-model="token" class="ui-input" type="password" autocomplete="off"
          autocapitalize="none" :spellcheck="false" maxlength="4096" :disabled="busy" />
        <label for="shared-line-secret">Channel secret</label>
        <input id="shared-line-secret" v-model="secret" class="ui-input" type="password" autocomplete="off"
          autocapitalize="none" :spellcheck="false" maxlength="32" :disabled="busy" />
        <button class="ui-btn" :disabled="busy || !token.trim() || secret.trim().length!==32">儲存共用 Bot</button>
      </form>
      <template v-if="bot">
        <p class="muted">Webhook：<code>{{ webhookUrl }}</code></p>
        <button class="ui-btn" :disabled="busy" @click="verify">設定並驗證共用 Webhook</button>
        <p class="muted">{{ bot.webhook_verified_at ? 'Webhook 已通過驗證。' : 'Webhook 尚未驗證。' }}請在 LINE Developers 開啟 Use webhook。</p>
      </template>
      <button class="ui-btn ui-btn--ghost" :disabled="busy || loading" @click="load">重新整理 Bot 設定</button>
      <p v-if="message" class="ui-note" :class="{ 'ui-note--error':failed }" role="status">{{ message }}</p>
    </details>
  </section>
</template>
<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref } from 'vue';
import { useAuth } from '../../composables/useAuth';
import { lineSharedApi, type SharedLineBot } from '../../api/lineShared.api';
import LineConnectionPanel from './LineConnectionPanel.vue';
const { isAdministrator }=useAuth();
const bot=ref<SharedLineBot|null>(null),token=ref(''),secret=ref(''),message=ref('');
const loading=ref(false),busy=ref(false),failed=ref(false),version=ref(0);
const webhookUrl=computed(()=>`${location.origin}/api/v1/integrations/line/webhook/${bot.value?.id}`);
async function load() {
  if (!isAdministrator.value) return;
  loading.value=true;
  try { bot.value=(await lineSharedApi.read()).bot; }
  catch(error) { failed.value=true; message.value=(error as Error).message; }
  finally { loading.value=false; }
}
async function save() {
  if (bot.value && !confirm('更新會取消未發通知及綁定碼，並需重新驗證 Webhook；若更換 Bot，所有收件人需重新綁定。確定繼續？')) return;
  const t=token.value.trim(),s=secret.value.trim();token.value='';secret.value='';
  busy.value=true;failed.value=false;
  try { bot.value=(await lineSharedApi.save(t,s)).bot;version.value++;message.value='共用 Bot 已儲存，請設定並驗證 Webhook。'; }
  catch(error) {failed.value=true;message.value=(error as Error).message;}
  finally {busy.value=false;}
}
async function verify() {
  busy.value=true;failed.value=false;
  try {bot.value=(await lineSharedApi.verify()).bot;version.value++;message.value='共用 Webhook 已驗證。';}
  catch(error) {failed.value=true;message.value=(error as Error).message;}
  finally {busy.value=false;}
}
onMounted(load);
onBeforeUnmount(()=>{token.value='';secret.value='';});
</script>
<style scoped>
.line-bot-card { grid-column: 1 / -1; min-width: 0; }
.muted { color: var(--mu); font-size: .85rem; line-height: 1.7; }
.admin { margin-top: 1.5rem; }
form { display: flex; flex-direction: column; align-items: flex-start; gap: .75rem; margin: 1rem 0; }
code { overflow-wrap: anywhere; }
</style>

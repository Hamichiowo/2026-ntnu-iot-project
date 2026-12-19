<template>
  <section class="card ownership-card" aria-labelledby="notification-owner-heading">
    <h3 id="notification-owner-heading" class="section-title">衣夾通知歸屬</h3>
    <p class="muted">由管理員確認實體衣夾的擁有者。未指定帳號不發送乾燥提醒，不會把通知廣播給其他使用者。</p>
    <p class="muted">更改歸屬會取消尚未發送的舊乾燥通知，僅對指定時間之後開始的晾衣生效。這項設定只管理推播接收者，網站原有的共用資料權限不變。</p>
    <p v-if="loading" role="status">讀取中…</p>
    <p v-else-if="!loaded" class="muted">歸屬資料暫時無法讀取，請重新整理。</p>
    <ul v-else-if="clips.length" class="owner-list">
      <li v-for="clip in clips" :key="clip.clip_id">
        <div class="owner-title">
          <strong :id="`clip-name-${clip.clip_id}`">{{ clip.name }}</strong>
          <span class="muted">{{ clip.user_id === null ? '未認領・不通知' : `已指定：${ownerName(clip.user_id)}` }}</span>
        </div>
        <form class="owner-form" :aria-labelledby="`clip-name-${clip.clip_id}`" @submit.prevent="save(clip)">
          <label :for="`owner-${clip.clip_id}`" class="muted">通知接收帳號</label>
          <select :id="`owner-${clip.clip_id}`" v-model="selection[clip.clip_id]" class="ui-input" :aria-label="`${clip.name}的通知接收帳號`" :disabled="busy || loading || !isCurrent()">
            <option value="">未認領</option>
            <option v-for="account in users" :key="account.id" :value="String(account.id)" :disabled="account.disabled">{{ account.username }}{{ account.disabled ? '（已停用）' : '' }}</option>
          </select>
          <button type="submit" class="ui-btn" :aria-label="`確認${clip.name}的通知歸屬`" :disabled="busy || !isCurrent() || selection[clip.clip_id] === ownerValue(clip.user_id)">確認歸屬</button>
        </form>
        <p v-if="clip.assigned_at" class="muted">指定時間：{{ formatTime(clip.assigned_at) }}</p>
      </li>
    </ul>
    <p v-else class="muted">目前沒有實體衣夾可設定。示範衣夾不會發送推播。</p>
    <div><button class="ui-btn ui-btn--ghost" type="button" :disabled="busy || loading" @click="load">重新整理</button></div>
    <p v-if="message" class="ui-note" role="status">{{ message }}</p>
    <p v-if="error" class="ui-note ui-note--error" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { notificationsApi, type AdminUserItem, type ClipNotificationOwner } from '../../api/notifications.api';
import { formatTime } from '../../utils/format';
import { useAuth } from '../../composables/useAuth';
const { user, sessionVersion, transitioning } = useAuth();
const accountId = user.value?.id, accountVersion = sessionVersion.value;
const isCurrent = () => user.value?.id === accountId && sessionVersion.value === accountVersion && !transitioning.value;

const clips = ref<ClipNotificationOwner[]>([]), users = ref<AdminUserItem[]>([]);
const selection = reactive<Record<string, string>>({});
const loading = ref(true), busy = ref(false), loaded = ref(false), message = ref(''), error = ref('');
const ownerValue = (id: number | null) => id === null ? '' : String(id);
const ownerName = (id: number) => users.value.find(account => account.id === id)?.username ?? `帳號 ${id}`;
async function readOwnership() {
  const [ownership, accounts] = await Promise.all([notificationsApi.listClipOwners(), notificationsApi.listUsers()]);
  if (!isCurrent()) return;
  loaded.value = true;
  clips.value = ownership.clips;
  users.value = accounts.users;
  for (const key of Object.keys(selection)) delete selection[key];
  for (const clip of clips.value) selection[clip.clip_id] = ownerValue(clip.user_id);
}
async function load() {
  loading.value = true; loaded.value = false; error.value = '';
  try { await readOwnership(); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : '無法讀取通知歸屬'; }
  finally { loading.value = false; }
}
async function save(clip: ClipNotificationOwner) {
  if (busy.value || loading.value || !loaded.value || !isCurrent()) return;
  const value = selection[clip.clip_id];
  if (value === undefined) return;
  const userId = value === '' ? null : Number(value);
  const target = userId === null ? '未認領（不通知）' : ownerName(userId);
  if (!window.confirm(`將「${clip.name}」的通知歸屬改為「${target}」？\n尚未發送的舊通知會取消，從下一次晾衣起生效。`)) return;
  busy.value = true; message.value = ''; error.value = '';
  try {
    await notificationsApi.setClipOwner(clip.clip_id, userId);
    if (!isCurrent()) return;
    await readOwnership();
    if (isCurrent()) message.value = '通知歸屬已更新。';
  } catch (cause) { error.value = cause instanceof Error ? cause.message : '通知歸屬更新失敗'; }
  finally { busy.value = false; }
}
onMounted(load);
</script>

<style scoped>
.ownership-card { display: grid; gap: .9rem; }
p { margin: 0; }
.muted { font-size: .875rem; line-height: 1.6; overflow-wrap: anywhere; }
.owner-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 1rem; }
.owner-list li { border-top: 1px solid var(--border-color, #dce1e8); padding-top: 1rem; display: grid; gap: .6rem; }
.owner-title { display: flex; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
.owner-title strong { min-width: 0; max-width: 100%; overflow-wrap: anywhere; }
.owner-form { display: grid; gap: .5rem; grid-template-columns: minmax(0, 1fr) auto; align-items: end; }
.owner-form label { grid-column: 1 / -1; }
@media (max-width: 420px) { .owner-form { grid-template-columns: minmax(0, 1fr); } }
</style>

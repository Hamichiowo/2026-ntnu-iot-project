<template>
  <section class="card notification-card" aria-labelledby="notification-heading">
    <div class="panel-head">
      <h3 id="notification-heading" class="section-title">App 通知</h3>
      <span class="muted" role="status">{{ loading ? '讀取中…' : !loaded ? '狀態暫時無法讀取' : available ? '推播服務已設定' : '推播服務尚未設定' }}</span>
    </div>
    <p class="muted">帳號偏好在 Web 與 App 共用。每支 Android 裝置還需要個別允許系統通知。</p>
    <form @submit.prevent="savePreferences">
      <fieldset :disabled="blocked" class="preferences">
        <legend class="sr-only">帳號通知偏好</legend>
        <label class="switch-row" for="account-notifications">
          <span>啟用此帳號的通知</span>
          <input id="account-notifications" v-model="preferences.enabled" type="checkbox" role="switch" class="switch" />
        </label>
        <label class="switch-row" for="dry-notifications">
          <span>自己的衣物已乾</span>
          <input id="dry-notifications" v-model="preferences.dry_enabled" type="checkbox" :disabled="!preferences.enabled" />
        </label>
        <label class="switch-row" for="weather-notifications">
          <span>適合／不適合戶外晾衣</span>
          <input id="weather-notifications" v-model="preferences.weather_enabled" type="checkbox" :disabled="!preferences.enabled" />
        </label>
        <button class="ui-btn ui-btn--primary" type="submit" :disabled="!available && preferences.enabled">儲存通知偏好</button>
      </fieldset>
    </form>
    <p class="muted">乾燥提醒只送給經管理員確認的衣夾擁有者，未認領不通知。歸屬變更從下一次晾衣起生效，不補發歷史事件。</p>
    <p v-if="loaded" class="muted">本人已確認的衣夾：{{ ownedClips.length ? ownedClips.map(clip => clip.name).join('、') : '尚無' }}</p>
    <div class="device-section">
      <h4>這支裝置</h4>
      <p v-if="!nativeState.bridgeAvailable" class="muted">一般瀏覽器可管理偏好與已登記裝置；請在 Android App 內啟用手機推播。</p>
      <template v-else>
        <p role="status">{{ isCurrentDeviceBound ? '已綁定目前帳號' : '尚未完成裝置授權與綁定' }}</p>
        <p v-if="!savedEnabled" class="muted">請先儲存「啟用此帳號的通知」，再啟用這支裝置。</p>
        <div class="actions">
          <button type="button" class="ui-btn ui-btn--primary" :disabled="blocked || !available || !savedEnabled" @click="enableDevice">{{ isCurrentDeviceBound ? '重新確認裝置授權' : '啟用這支裝置' }}</button>
          <button type="button" class="ui-btn" :disabled="blocked || !isCurrentDeviceBound || !savedEnabled || !available" @click="sendTest">傳送測試通知</button>
          <button type="button" class="ui-btn" :disabled="blocked" @click="disableDevice">停用這支裝置</button>
        </div>
      </template>
      <p v-if="nativeState.error" class="ui-note ui-note--error" role="status">{{ nativeState.error }}</p>
    </div>
    <div class="device-section">
      <h4>此帳號的通知裝置</h4>
      <ul v-if="devices.length" class="device-list">
        <li v-for="device in devices" :key="device.id">
          <div>
            <strong>{{ device.id === nativeState.deviceId ? '這支裝置' : `裝置 ${device.id.slice(0, 8)}` }}</strong>
            <p class="muted">{{ device.enabled ? '已登記' : '已停用' }} · {{ formatTime(device.updated_at) }}</p>
          </div>
          <button type="button" class="ui-btn ui-btn--ghost" :disabled="blocked" :aria-label="device.id === nativeState.deviceId ? '移除這支裝置的通知登記' : `移除通知裝置 ${device.id.slice(0, 8)}`" @click="removeDevice(device.id)">移除</button>
        </li>
      </ul>
      <p v-else class="muted">{{ loaded ? '尚未登記通知裝置。' : '尚未取得裝置清單。' }}</p>
    </div>
    <div class="actions"><button type="button" class="ui-btn ui-btn--ghost" :disabled="busy || loading || transitioning" @click="refresh">重新整理</button></div>
    <p class="muted">通知須有有效登入，沿用閒置 8 小時／最長 24 小時的期限；到期後須重新登入並啟用。登出、停用或移除裝置會阻止後續發送；FCM 已接受的訊息無法召回。天氣提醒採共用測站，只在資料有效時判斷，同一筆裝置登記每天最多一次。Token 更新或授權失效後可能需要重新啟用裝置。</p>
    <p v-if="message" class="ui-note" role="status">{{ message }}</p>
    <p v-if="error" class="ui-note ui-note--error" role="alert">{{ error }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { notificationsApi, type ClipNotificationOwner, type NotificationDevice, type NotificationPreferences } from '../../api/notifications.api';
import { useAuth } from '../../composables/useAuth';
import { usePushNotifications } from '../../composables/usePushNotifications';
import { formatTime } from '../../utils/format';

const { user, transitioning, sessionVersion } = useAuth();
const accountVersion = sessionVersion.value, accountId = user.value?.id;
const isCurrent = () => sessionVersion.value === accountVersion && user.value?.id === accountId && !transitioning.value;
const { nativeState, isCurrentDeviceBound, enableNativeNotifications, disableNativeNotifications, syncNativeNotificationStatus } = usePushNotifications();
const preferences = ref<NotificationPreferences>({ enabled: false, dry_enabled: true, weather_enabled: true });
const devices = ref<NotificationDevice[]>([]);
const ownedClips = ref<ClipNotificationOwner[]>([]);
const available = ref(false), savedEnabled = ref(false), loading = ref(true), busy = ref(false), loaded = ref(false);
const pendingRemoval = ref<string | null>(null);
const message = ref(''), error = ref('');
const blocked = computed(() => !loaded.value || loading.value || busy.value || nativeState.busy || !isCurrent());
const errorMessage = (value: unknown) => value instanceof Error ? value.message : '通知設定無法完成，請稍後重試';

async function readSettings(syncNative = false) {
  const [settings, ownership] = await Promise.all([notificationsApi.read(), notificationsApi.listClipOwners()]);
  if (!isCurrent()) return;
  preferences.value = { ...settings.preferences };
  savedEnabled.value = settings.preferences.enabled;
  available.value = settings.available;
  devices.value = settings.devices;
  ownedClips.value = ownership.clips.filter(clip => clip.user_id === accountId);
  loaded.value = true;
  if (syncNative) await syncNativeNotificationStatus(settings.devices);
}
async function refresh() {
  loading.value = true;
  loaded.value = false;
  devices.value = [];
  error.value = '';
  try { await readSettings(true); }
  catch (cause) { error.value = errorMessage(cause); }
  finally { loading.value = false; }
}
async function action(work: () => Promise<void>, success: string) {
  if (blocked.value) return;
  busy.value = true;
  message.value = ''; error.value = '';
  try { await work(); if (isCurrent()) message.value = success; }
  catch (cause) { if (isCurrent()) error.value = errorMessage(cause); }
  finally { busy.value = false; }
}
function savePreferences() {
  return action(async () => {
    const settings = await notificationsApi.updatePreferences({ ...preferences.value });
    if (!isCurrent()) return;
    preferences.value = { ...settings.preferences };
    savedEnabled.value = settings.preferences.enabled;
    devices.value = settings.devices;
    if (!settings.preferences.enabled) await disableNativeNotifications();
  }, '通知偏好已儲存。');
}
function enableDevice() {
  return action(async () => {
    await enableNativeNotifications();
    if (isCurrent()) await readSettings();
  }, '這支裝置已完成授權與綁定，可傳送測試通知確認收訊。');
}
function sendTest() {
  return action(async () => {
    if (!nativeState.deviceId) throw new Error('請先啟用這支裝置');
    await notificationsApi.sendTest(nativeState.deviceId);
  }, '已排入測試通知佇列；是否送達請以手機實際顯示為準。');
}
async function revokeDevice(id: string | null, local: boolean) {
  const problems: string[] = [];
  if (local && id) pendingRemoval.value = id;
  if (local) {
    try { await disableNativeNotifications(); }
    catch { problems.push('本機停用未確認，請重試'); }
  }
  if (!isCurrent()) return;
  if (id) {
    try {
      await notificationsApi.removeDevice(id);
      if (pendingRemoval.value === id) pendingRemoval.value = null;
    } catch { problems.push('伺服器裝置移除失敗，請再次按停用或移除'); }
  }
  if (!isCurrent()) return;
  try { await readSettings(); }
  catch { loaded.value = false; problems.push('裝置清單更新失敗，請重新整理'); }
  if (problems.length) throw new Error(problems.join('；'));
}
function disableDevice() {
  const id = pendingRemoval.value ?? nativeState.deviceId;
  return action(() => revokeDevice(id, true), id
    ? '本機通知已停用，伺服器裝置登記已移除。'
    : '本機通知已停用；沒有可確認的伺服器綁定，請檢查裝置清單。');
}
function removeDevice(id: string) {
  return action(() => revokeDevice(id, id === nativeState.deviceId || id === pendingRemoval.value), '伺服器通知裝置已移除。');
}
onMounted(refresh);
</script>

<style scoped>
.notification-card { display: grid; gap: .9rem; }
.panel-head, .actions { display: flex; align-items: center; justify-content: space-between; gap: .75rem; flex-wrap: wrap; }
.actions { justify-content: flex-start; }
.preferences { border: 0; padding: 0; margin: 0; display: grid; gap: 1rem; }
.switch-row { display: flex; align-items: center; justify-content: space-between; gap: 1rem; min-height: 44px; cursor: pointer; }
.switch { appearance: none; flex: 0 0 auto; position: relative; width: 48px; height: 28px; margin: 0; border-radius: 14px; background: var(--bd2); cursor: pointer; }
.switch::after { content: ''; position: absolute; top: 3px; left: 3px; width: 22px; height: 22px; border-radius: 50%; background: var(--tx); transition: transform .2s; }
.switch:checked { background: var(--ac); }
.switch:checked::after { transform: translateX(20px); background: var(--bg); }
.switch:focus-visible { outline: 2px solid var(--ac); outline-offset: 2px; }
input:disabled { cursor: not-allowed; opacity: .6; }
.device-section { border-top: 1px solid var(--border-color, #dce1e8); padding-top: 1rem; display: grid; gap: .75rem; }
h4, p { margin: 0; }
.device-list { padding: 0; margin: 0; list-style: none; display: grid; gap: .8rem; }
.device-list li { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
.device-list p { margin-top: .3rem; }
.muted { line-height: 1.6; font-size: .875rem; overflow-wrap: anywhere; }
.sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
</style>

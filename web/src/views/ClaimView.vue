<template>
  <div class="page claim">
    <div class="page-head"><h1>新增衣夾</h1></div>

    <section class="panel card">
      <p v-if="loadError" class="ui-note ui-note--error" role="alert">{{ loadError }}</p>

      <!-- done -->
      <template v-if="added">
        <h2>已新增「{{ added.name }}」</h2>
        <p class="muted-2">{{ status?.seen_at ? '衣夾已經連上伺服器，接下來的資料會出現在總覽。' : '接著幫衣夾連上 Wi-Fi，連上後資料就會出現在總覽：' }}</p>
        <ol v-if="!status?.seen_at" class="steps">
          <li>按住衣夾上的 <b>BOOT</b> 鍵約 3 秒再放開。</li>
          <li>手機連上 <b>Clothes-Setup-xxxx</b>（密碼 <span class="mono">12345678</span>），再用瀏覽器打開 <span class="mono">http://192.168.4.1</span>。</li>
          <li>選家裡的 2.4 GHz Wi-Fi、輸入密碼，按「儲存並連線」。</li>
        </ol>
        <div class="btns">
          <router-link :to="`/clips/${added.id}`" class="ui-btn ui-btn--primary">查看衣夾</router-link>
          <router-link to="/" class="ui-btn">回到首頁</router-link>
        </div>
      </template>

      <!-- added before -->
      <template v-else-if="status?.clip">
        <h2>這支衣夾已經新增過了</h2>
        <p class="muted-2">它是「{{ status.clip.name }}」（{{ status.device_id }}）。</p>
        <div class="btns">
          <router-link :to="`/clips/${status.clip.id}`" class="ui-btn ui-btn--primary">查看衣夾</router-link>
          <router-link to="/" class="ui-btn">回到首頁</router-link>
        </div>
      </template>

      <!-- add -->
      <form v-else class="form" @submit.prevent="submit">
        <p class="muted-2">{{ fromQr ? '掃描衣夾上的 QR code 後，確認名稱就能新增。' : '用手機相機掃描衣夾上的 QR code；掃不到時，輸入貼紙上的編號和認領碼。' }}</p>
        <div v-if="!fromQr" class="row">
          <div class="ui-field">
            <label for="claim-id">衣夾編號</label>
            <input id="claim-id" v-model="deviceId" class="ui-input mono" placeholder="FC012CD245E0" autocomplete="off" required />
          </div>
          <div class="ui-field">
            <label for="claim-code">認領碼</label>
            <input id="claim-code" v-model="code" class="ui-input mono" placeholder="K7Q2-M9XD" autocomplete="off" required />
          </div>
        </div>
        <dl v-else class="facts">
          <div><dt>衣夾編號</dt><dd class="mono">{{ deviceId }}</dd></div>
          <div><dt>狀態</dt><dd>{{ status === null ? '確認中…' : status.seen_at ? `已連上，最後回報 ${agoText(Date.now() - Date.parse(status.seen_at))}` : '還沒連上 Wi-Fi（新增後再設定也可以）' }}</dd></div>
        </dl>
        <div class="ui-field">
          <label for="claim-name">名稱（可不填）</label>
          <input id="claim-name" v-model="name" class="ui-input" maxlength="40" placeholder="不填就自動取名，例如 衣夾-02" />
        </div>
        <p v-if="error" class="ui-note ui-note--error" role="alert">{{ error }}</p>
        <div class="btns">
          <button type="submit" class="ui-btn ui-btn--primary ui-btn--lg" :disabled="busy">{{ busy ? '新增中…' : '新增衣夾' }}</button>
          <router-link to="/" class="ui-btn ui-btn--ghost">取消</router-link>
        </div>
      </form>
    </section>
  </div>
</template>

<script setup lang="ts">
// /claim?d=<device id>&c=<claim code>: where a clip's QR sticker leads (log in first, then back here).
// Without the query, the id and code from the sticker can be typed in.
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { ApiError } from '../api';
import { claimsApi, type ClaimStatus } from '../api/claims.api';
import { agoText } from '../utils/format';

const route = useRoute();
const q = (key: string) => (typeof route.query[key] === 'string' ? (route.query[key] as string) : '');
const deviceId = ref(q('d').toUpperCase());
const code = ref(q('c'));
const fromQr = computed(() => Boolean(q('d') && q('c')));
const name = ref('');
const status = ref<ClaimStatus | null>(null);
const loadError = ref('');
const error = ref('');
const busy = ref(false);
const added = ref<{ id: string; name: string } | null>(null);

async function loadStatus() {
  if (!fromQr.value) return;
  try {
    status.value = await claimsApi.status(deviceId.value);
  } catch (e) {
    loadError.value = e instanceof ApiError ? e.message : '無法確認這支衣夾的狀態';
  }
}
onMounted(loadStatus);
// A new query on the same page (another scan while it is open): this view stays.
watch(() => route.fullPath, () => {
  deviceId.value = q('d').toUpperCase(); code.value = q('c');
  status.value = null; added.value = null; error.value = ''; loadError.value = '';
  void loadStatus();
});

async function submit() {
  busy.value = true;
  error.value = '';
  try {
    const id = deviceId.value.trim().toUpperCase().replace(/[:-]/g, '');
    added.value = (await claimsApi.claim(id, code.value, name.value.trim() || null)).clip;
    if (!status.value) status.value = await claimsApi.status(id).catch(() => null);
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : '新增失敗，請再試一次';
  } finally {
    busy.value = false;
  }
}
</script>

<style scoped>
.claim { max-width: 640px; }
.card { display: flex; flex-direction: column; gap: 20px; }
.card h2 { font-size: 1.5rem; }
.form { display: flex; flex-direction: column; gap: 20px; }
.row { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 16px; }
.facts { display: flex; flex-direction: column; gap: 10px; margin: 0; }
.facts div { display: flex; justify-content: space-between; gap: 16px; padding: 14px 16px; border-radius: 12px; background: var(--sf2); }
.facts dt { color: var(--mu); }
.facts dd { margin: 0; text-align: right; }
.steps { margin: 0; padding-left: 1.4em; display: flex; flex-direction: column; gap: 8px; line-height: 1.6; }
.btns { display: flex; flex-wrap: wrap; gap: 10px; }
.muted-2 { color: var(--tx2); }
.mono { font-family: ui-monospace, monospace; }
</style>

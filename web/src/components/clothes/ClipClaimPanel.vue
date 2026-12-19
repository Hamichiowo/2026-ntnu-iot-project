<template>
  <section aria-label="新增衣夾" class="section">
    <div class="row-head">
      <h2 class="section-title">新增衣夾</h2>
    </div>
    <div class="panel claim-panel">
      <p class="muted-2">新衣夾連上伺服器後不會直接出現，要用帳號掃描衣夾上的 QR code 才會新增，別人的衣夾不會跑進來。這裡替衣夾印貼紙：</p>
      <form class="make" @submit.prevent="show(typedId)">
        <input v-model="typedId" class="ui-input mono" aria-label="衣夾編號" placeholder="衣夾編號，例如 FC012CD245E0" autocomplete="off" />
        <button type="submit" class="ui-btn" :disabled="!typedId.trim()">產生 QR code</button>
      </form>
      <p class="hint">衣夾編號是 ESP32 的 Wi-Fi MAC（12 位英數字），開機時序列埠會印出；連上伺服器後也會列在下面。</p>
      <p v-if="error || listError" class="ui-note ui-note--error" role="alert">{{ error || listError }}</p>

      <div v-if="unclaimed.length" class="list">
        <span class="label">已連上、還沒新增的衣夾（印貼紙後掃描新增）</span>
        <div v-for="d in unclaimed" :key="d.device_id" class="item">
          <span class="item-text"><b class="mono">{{ d.device_id }}</b><small>最後回報 {{ agoText(Date.now() - Date.parse(d.last_seen_at)) }}</small></span>
          <button type="button" class="ui-btn" @click="show(d.device_id)">印 QR 貼紙</button>
        </div>
      </div>
      <p v-else-if="loaded" class="hint">目前沒有等待新增的衣夾。</p>
    </div>

    <dialog ref="dialog" class="qr-dialog" aria-labelledby="qr-title" @click="onBackdrop">
      <div v-if="qr" class="qr-body">
        <div class="qr-head">
          <h2 id="qr-title">衣夾 QR code</h2>
          <button type="button" class="ui-btn ui-btn--ghost" aria-label="關閉" @click="dialog?.close()">✕</button>
        </div>
        <!-- eslint-disable-next-line vue/no-v-html -- generated locally from the id and code -->
        <div class="qr" v-html="qrSvgOf(qr)"></div>
        <dl class="facts">
          <div><dt>衣夾編號</dt><dd class="mono">{{ qr.deviceId }}</dd></div>
          <div><dt>認領碼</dt><dd class="mono">{{ codeText(qr.code) }}</dd></div>
        </dl>
        <label class="origin">
          <span>QR 連到的網址</span>
          <input v-model="origin" class="ui-input mono" placeholder="http://10.152.16.78:8088" autocomplete="off" @change="saveOrigin" />
        </label>
        <p v-if="!validOrigin(origin)" class="ui-note ui-note--error" role="alert">網址要像 http://192.168.1.10:8088</p>
        <p v-else-if="isLocal" class="ui-note" role="status">localhost 只有這台電腦打得開，手機掃不到：改成電腦在區網的 IP（例如 http://10.152.16.78:8088）。</p>
        <p class="hint">手機要能打開這個網址（同一個 Wi-Fi，電腦防火牆放行），掃描就會打開新增頁。</p>
        <div class="btns">
          <button type="button" class="ui-btn ui-btn--primary" :disabled="!validOrigin(origin)" @click="print">列印貼紙</button>
          <button type="button" class="ui-btn ui-btn--ghost" @click="dialog?.close()">關閉</button>
        </div>
      </div>
    </dialog>
  </section>
</template>

<script setup lang="ts">
// Devices page: clips that reported but are not added yet, and the QR sticker of any clip id.
// The list is shared with the overview (composables/useUnclaimed.ts).
import { computed, ref } from 'vue';
import { ApiError } from '../../api';
import { claimsApi } from '../../api/claims.api';
import { useUnclaimed } from '../../composables/useUnclaimed';
import { agoText } from '../../utils/format';
import { claimUrl, codeText, printSticker, qrSvg, setStickerOrigin, stickerOrigin, validOrigin } from '../../utils/claimQr';

const origin = ref(stickerOrigin());
const isLocal = computed(() => /^https?:\/\/(localhost|127\.|\[::1\])/i.test(origin.value.trim()));
function saveOrigin() { if (validOrigin(origin.value)) setStickerOrigin(origin.value); }
const { unclaimed, loaded, error: listError } = useUnclaimed();
const error = ref('');
const typedId = ref('');
const dialog = ref<HTMLDialogElement>();
const qr = ref<{ deviceId: string; code: string } | null>(null);
// Redrawn as the address is edited; a bad address keeps the page's own.
const qrSvgOf = (q: { deviceId: string; code: string }) =>
  qrSvg(claimUrl(q.deviceId, q.code, validOrigin(origin.value) ? origin.value.trim().replace(/\/+$/, '') : window.location.origin));

const message = (e: unknown, fallback: string) => (e instanceof ApiError ? e.message : fallback);

async function codeFor(id: string) {
  const deviceId = id.trim().toUpperCase().replace(/[:-]/g, '');
  return claimsApi.code(deviceId);
}
async function show(id: string) {
  error.value = '';
  try {
    const { device_id, code } = await codeFor(id);
    qr.value = { deviceId: device_id, code };
    dialog.value?.showModal();
  } catch (e) {
    error.value = message(e, '無法產生 QR code');
  }
}
function print() {
  saveOrigin();
  if (qr.value && !printSticker(qr.value.deviceId, qr.value.code, origin.value.trim().replace(/\/+$/, ''))) error.value = '瀏覽器擋住了列印視窗，請允許彈出視窗後再試';
}
function onBackdrop(event: MouseEvent) {
  if (event.target instanceof HTMLDialogElement) event.target.close();
}

</script>

<style scoped>
.section { display: flex; flex-direction: column; gap: 16px; }
.row-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.section-title { font-size: 1.5rem; }
.claim-panel { display: flex; flex-direction: column; gap: 14px; }
.make { display: flex; flex-wrap: wrap; gap: 10px; }
.make .ui-input { flex: 1 1 260px; }
.hint { margin: 0; font-size: 0.875rem; color: var(--mu); }
.muted-2 { margin: 0; color: var(--tx2); }
.label { font-size: 0.875rem; color: var(--mu); }
.list { display: flex; flex-direction: column; gap: 8px; }
.item { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 12px 16px; border-radius: 12px; background: var(--sf2); }
.item-text { flex: 1 1 200px; display: flex; flex-direction: column; min-width: 0; }
.item-text small { color: var(--mu); }
.mono { font-family: ui-monospace, monospace; }
.qr-dialog { width: min(420px, calc(100vw - 32px)); margin: auto; padding: 0; border: 1px solid var(--bd2); border-radius: 20px; background: var(--sf); color: var(--tx); }
.qr-dialog::backdrop { background: rgb(0 0 0 / 0.6); }
.qr-body { display: flex; flex-direction: column; gap: 16px; padding: 24px; }
.qr-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.qr-head h2 { font-size: 1.375rem; }
.qr { align-self: center; width: min(240px, 70vw); padding: 12px; border-radius: 12px; background: #fff; }
.qr :deep(svg) { display: block; width: 100%; height: auto; }
.origin { display: flex; flex-direction: column; gap: 6px; font-size: 0.875rem; color: var(--mu); }
.facts { display: flex; flex-direction: column; gap: 8px; margin: 0; }
.facts div { display: flex; justify-content: space-between; gap: 16px; padding: 12px 14px; border-radius: 12px; background: var(--sf2); }
.facts dt { color: var(--mu); }
.facts dd { margin: 0; font-weight: 700; }
.btns { display: flex; gap: 10px; flex-wrap: wrap; }
</style>

// Clips that reported but have not been added yet (claims.api). Module-level shared state: loaded
// when the first page using it opens, reloaded on /ws drying_changed for clips (a new device is
// announced on its first message, a claim when it is added) and after the socket reconnects.
import { onMounted, onUnmounted, ref } from 'vue';
import { ApiError } from '../api';
import { claimsApi, type UnclaimedDevice } from '../api/claims.api';
import { onReconnect, subscribe } from '../realtime/wsClient';

const unclaimed = ref<UnclaimedDevice[]>([]);
const loaded = ref(false);
const error = ref('');
let users = 0;
let stop: Array<() => void> = [];

async function load() {
  try {
    unclaimed.value = (await claimsApi.unclaimed()).unclaimed;
    loaded.value = true;
    error.value = '';
  } catch (e) {
    error.value = e instanceof ApiError ? e.message : '無法讀取待新增的衣夾';
  }
}

export function useUnclaimed() {
  onMounted(() => {
    if (++users === 1) {
      stop = [subscribe('drying_changed', (m) => { if (m.entity === 'clip') void load(); }), onReconnect(() => { void load(); })];
      void load();
    }
  });
  onUnmounted(() => {
    if (--users === 0) { stop.forEach((s) => s()); stop = []; }
  });
  return { unclaimed, loaded, error, reload: load };
}

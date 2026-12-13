<template>
  <div class="page">
    <div class="page-head"><h1>訓練候選照片</h1><button class="ui-btn" @click="load">重新整理</button></div>
    <p class="muted">{{ isAdministrator ? '管理員可審核全站候選。' : '只顯示你提供的照片。' }} 使用者儲存的標籤優先於模型預測；核准只表示可供未來整理，不會自動訓練或發布模型。</p>
    <p class="muted">刪除衣物也會刪除相關候選。撤回會停止候選庫後續使用，但不能自動移除已訓練模型的影響。</p>
    <div class="controls">
      <label>狀態 <select v-model="status" class="ui-select" @change="offset = 0; load()"><option value="pending">待審核</option><option value="approved">已核准</option><option value="rejected">已退件</option><option value="all">全部</option></select></label>
      <button v-if="isAdministrator" class="ui-btn" @click="exportApproved">下載核准清單</button>
    </div>
    <p v-if="error" class="ui-note ui-note--error" role="alert">{{ error }}</p>
    <p v-if="message" class="ui-note" role="status">{{ message }}</p>
    <div v-if="stats.length" class="stats" aria-label="候選分布"><span v-for="row in stats" :key="row.status + row.label">{{ stateName(row.status) }} · {{ labelName(row.label) }}：{{ row.count }}</span></div>
    <p class="muted">候選數量不代表會全部用於訓練。需平衡類別、限制同件衣物占比，並依衣物分組驗證。同一圖片只可核准一份。</p>
    <p v-if="loading" role="status">讀取中…</p>
    <p v-else-if="!candidates.length" class="ui-note">目前沒有符合條件的候選照片。</p>
    <ul class="candidate-grid">
      <li v-for="item in candidates" :key="item.id" class="candidate-card">
        <img :src="`/api/v1/clothes/training-candidates/${item.id}/image?revision=${item.revision}`" :alt="`${item.garment_name}候選照片`" loading="lazy" width="240" height="240" />
        <h2>{{ item.garment_name }} <small v-if="item.is_demo">示範衣物</small></h2>
        <p><strong>使用者標籤（優先）：{{ SHAPES[item.user_style]?.label ?? item.user_style }}</strong></p>
        <p>訓練分類：{{ labelName(item.training_label ?? 'unmapped') }}</p>
        <p class="muted">模型原判：{{ item.model_label ? labelName(item.model_label) : '無辨識資料' }}{{ item.model_score === null ? '' : `（${Math.round(item.model_score * 100)}%）` }} · {{ item.model_version ?? '無版本' }}</p>
        <p>{{ stateName(item.status) }} · 版本 {{ item.revision }}</p>
        <p v-if="isAdministrator" class="muted">提供者：{{ item.submitter }}</p>
        <p class="muted">{{ formatTime(item.created_at) }} · {{ item.width }}×{{ item.height }} · {{ Math.ceil(item.image_bytes / 1024) }} KiB</p>
        <p v-if="item.review_note" class="ui-note">{{ item.review_note }}</p>
        <p v-if="item.training_label === null" class="ui-note">此樣式尚未明確對應目前模型分類，不能核准。若是長袖襯衫，可在衣物編輯頁明確選擇「長袖上衣」。</p>
        <router-link v-if="devMode" :to="`/garments/${item.garment_id}`">編輯衣物／修改標籤</router-link>
        <router-link v-else to="/settings">前往設定開啟開發者模式，再修改衣物標籤</router-link>
        <template v-if="isAdministrator">
          <label :for="`review-${item.id}`">審核備註</label><input :id="`review-${item.id}`" v-model="notes[item.id]" class="ui-input" maxlength="500" />
          <div class="actions"><button class="ui-btn" :disabled="working || item.training_label === null" @click="review(item, 'approve')">核准候選</button><button class="ui-btn" :disabled="working" @click="review(item, 'reject')">退件</button></div>
        </template>
        <button class="ui-btn ui-btn--ghost" :disabled="working" @click="withdraw(item)">撤回並刪除照片</button>
      </li>
    </ul>
    <div class="actions"><button class="ui-btn" :disabled="offset === 0 || loading" @click="offset -= 24; load()">上一頁</button><span>第 {{ offset / 24 + 1 }} 頁</span><button class="ui-btn" :disabled="!hasMore || loading" @click="offset += 24; load()">下一頁</button></div>
  </div>
</template>
<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useAuth } from '../composables/useAuth';
import { useDevMode } from "../composables/useDevMode";
import { SHAPES, type StyleKey } from '../constants/garments';
import { apiRequest } from '../api/client';
import { formatTime } from '../utils/format';
interface Candidate { id: string; garment_id: string; garment_name: string; is_demo: boolean; user_style: StyleKey; training_label: string | null; model_label: string | null; model_score: number | null; model_version: string | null; status: string; revision: number; review_note: string; submitter: string; created_at: string; width: number; height: number; image_bytes: number }
interface Stat { status: string; label: string; count: number }
const { isAdministrator } = useAuth();
const { devMode } = useDevMode();
const candidates = ref<Candidate[]>([]), stats = ref<Stat[]>([]), notes = ref<Record<string, string>>({});
const status = ref('pending'), offset = ref(0), hasMore = ref(false), loading = ref(false), working = ref(false), error = ref(''), message = ref('');
const API = '/clothes/training-candidates';
const stateName = (value: string) => ({ pending: '待審核', approved: '已核准', rejected: '已退件' }[value] ?? value);
const labelName = (value: string) => ({ sweater: '毛衣', tee: '短 T', face_towel: '洗臉毛巾', light_jacket: '薄外套', long_sleeve: '長袖上衣', other: '其他／拒絕樣本', unmapped: '待確認分類' }[value] ?? value);
let sequence = 0;
async function load() {
  const id = ++sequence; loading.value = true; error.value = '';
  try { const data = await apiRequest<{ candidates: Candidate[]; stats: Stat[]; has_more: boolean }>(`${API}?status=${status.value}&offset=${offset.value}`); if (id !== sequence) return; candidates.value = data.candidates; stats.value = data.stats; hasMore.value = data.has_more; }
  catch (err) { if (id === sequence) error.value = (err as Error).message; }
  finally { if (id === sequence) loading.value = false; }
}
async function review(item: Candidate, decision: 'approve' | 'reject') {
  working.value = true; error.value = ''; message.value = '';
  try { await apiRequest(`${API}/${item.id}/review`, { method: 'POST', body: { decision, revision: item.revision, note: notes.value[item.id] ?? '' } }); await load(); message.value = '審核狀態已儲存，正式模型沒有變動。'; }
  catch (err) { error.value = (err as Error).message; }
  finally { working.value = false; }
}
async function withdraw(item: Candidate) {
  if (!confirm('撤回並刪除這張候選照片？不會刪除衣物。')) return;
  working.value = true; error.value = '';
  try { await apiRequest(`${API}/${item.id}`, { method: 'DELETE' }); await load(); message.value = '候選照片已撤回並刪除。'; }
  catch (err) { error.value = (err as Error).message; }
  finally { working.value = false; }
}
async function exportApproved() {
  error.value = '';
  try {
    const data = await apiRequest(`${API}/export`);
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = 'approved-training-candidates.json'; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    message.value = '已下載核准清單；照片連結仍需登入，重訓前須重新核對版本與同意狀態。本操作沒有訓練或發布模型。';
  } catch (err) { error.value = (err as Error).message; }
}
onMounted(load);
</script>
<style scoped>
.page { width: min(1200px, 100%); margin: 0 auto; padding: 28px 24px; }
.page-head, .controls, .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.page-head { justify-content: space-between; }
.controls { margin: 20px 0; }
.stats { display: flex; flex-wrap: wrap; gap: 12px; }
.candidate-grid { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 18px; }
.candidate-card { border: 1px solid var(--bd2); border-radius: 12px; padding: 16px; display: flex; flex-direction: column; gap: 10px; }
.candidate-card img { width: 100%; height: 220px; object-fit: contain; background: #fff; border-radius: 8px; }
h2 { font-size: 1.1rem; margin: 0; }
p { line-height: 1.6; margin-block: 8px; }
small { font-weight: normal; font-size: .8rem; }
</style>

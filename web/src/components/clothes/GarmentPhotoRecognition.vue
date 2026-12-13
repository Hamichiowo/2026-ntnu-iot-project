<template>
  <section class="photo-recognition" aria-label="照片辨識衣物">
    <div class="ui-field">
      <label :for="`${idPrefix}-photo`">照片辨識（選用）</label>
      <input :id="`${idPrefix}-photo`" ref="input" class="ui-input" type="file" accept="image/jpeg,image/png,image/webp" @change="choosePhoto" />
      <p class="muted help">上傳單件衣物的清楚照片，可自動建議樣式。支援 JPEG、PNG、WebP，單張最多 8 MB。</p>
    </div>
    <div v-show="hasPreview" class="result-row">
      <canvas ref="preview" width="160" height="160" aria-label="照片預覽"></canvas>
      <div class="result-copy" aria-live="polite">
        <p v-if="busy" role="status">正在辨識照片…第一次使用需載入模型。</p>
        <template v-else-if="predictions.length">
          <strong>{{ predictions[0].label }}</strong>
          <p class="help">模型分數 {{ Math.round(predictions[0].score * 100) }}%，不是保證正確率。</p>
          <p v-if="manualChanged" class="help">目前保留你的手動選擇，辨識結果不會覆蓋它。</p>
          <p v-else-if="applied" class="help">已預填樣式，仍可在下方手動修改。</p>
          <p v-else class="help">結果不夠明確或不屬於支援類別，請手動選擇。</p>
          <div v-if="predictions[0].style !== null" class="suggestions">
            <button v-for="suggestion in suggestions" :key="suggestion.id" type="button" class="ui-btn" @click="apply(suggestion)">
              採用{{ suggestion.label }} · {{ Math.round(suggestion.score * 100) }}%
            </button>
          </div>
        </template>
        <button type="button" class="ui-btn ui-btn--ghost clear" @click="clearPhoto">移除照片</button>
      </div>
    </div>
    <label v-if="hasPreview && mayMutate" class="contribution">
      <input v-model="consent" type="checkbox" @change="publishPhoto" />
      <span>我有權提供這張照片，已確認衣物樣式，並同意在儲存衣物時上傳照片，供非商業模型訓練審核使用。</span>
    </label>
    <p v-if="hasPreview" class="muted help">請只提供單件衣物，避免人臉與私人背景。照片先安全處理再進候選庫，不會自動訓練；之後修改衣物樣式會更新候選標籤並重新待審。</p>
    <p v-if="error" class="ui-note ui-note--error" role="alert">{{ error }}</p>
    <p class="muted help privacy">辨識仍在瀏覽器內進行；未勾選同意時照片不會上傳。只有勾選同意並儲存衣物，才會送至受保護的候選庫。可在候選頁撤回；刪除衣物也會移除相關候選照片。</p>
  </section>
</template>
<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { StyleKey } from '../../constants/garments';
import { useAuth } from "../../composables/useAuth";
import type { TrainingPhotoDraft } from "../../composables/useTrainingCandidates";
import { recognizeGarment, GARMENT_MODEL_VERSION, type GarmentPrediction } from '../../utils/garmentRecognition';
const props = defineProps<{ idPrefix: string; manualRevision: number; photoActive: boolean }>();
const emit = defineEmits<{ suggest: [style: StyleKey]; photo: [photo: TrainingPhotoDraft | undefined] }>();
const { mayMutate } = useAuth();
const consent = ref(false);
let selectedFile: File | null = null;
function publishPhoto() {
  const prediction = predictions.value[0];
  const file = selectedFile, generation = request;
  emit('photo', file ? { file, get consent() { return generation === request && selectedFile === file && consent.value; }, modelLabel: prediction?.id ?? null, modelScore: prediction?.score ?? null, modelVersion: GARMENT_MODEL_VERSION } : undefined);
}
const input = ref<HTMLInputElement | null>(null), preview = ref<HTMLCanvasElement | null>(null);
const busy = ref(false), error = ref(''), hasPreview = ref(false), applied = ref(false);
const predictions = ref<GarmentPrediction[]>([]), predictionRevision = ref(0);
const manualChanged = computed(() => predictions.value.length > 0 && props.manualRevision !== predictionRevision.value);
const suggestions = computed(() => predictions.value.slice(0, 3).filter(item => item.style !== null && item.score >= .05));
let request = 0, activeBitmap: ImageBitmap | null = null;
watch(() => props.photoActive, active => { if (!active && selectedFile) clearPhoto(); });
function clearPhoto() {
  selectedFile = null; consent.value = false; publishPhoto();
  request++; activeBitmap?.close(); activeBitmap = null;
  busy.value = false; error.value = ''; hasPreview.value = false; predictions.value = []; applied.value = false;
  if (input.value) input.value.value = '';
  preview.value?.getContext('2d')?.clearRect(0, 0, 160, 160);
}
function apply(prediction: GarmentPrediction) {
  if (prediction.style === null) return;
  emit('suggest', prediction.style); predictionRevision.value = props.manualRevision; applied.value = true;
}
async function choosePhoto(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0];
  if (!file) return;
  const id = ++request, revision = props.manualRevision;
  selectedFile = null; consent.value = false; publishPhoto();
  activeBitmap?.close(); activeBitmap = null;
  error.value = ''; predictions.value = []; hasPreview.value = false; applied.value = false; busy.value = true;
  let bitmap: ImageBitmap | null = null;
  try {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('只支援 JPEG、PNG、WebP 照片，不接受 SVG 或其他檔案。');
    if (file.size === 0 || file.size > 8 * 1024 * 1024) throw new Error('照片不可為空，檔案大小最多 8 MB。');
    const header = new Uint8Array(await file.slice(0, 12).arrayBuffer());
    const jpeg = header[0] === 255 && header[1] === 216 && header[2] === 255;
    const png = [137, 80, 78, 71, 13, 10, 26, 10].every((value, i) => header[i] === value);
    const webp = String.fromCharCode(...header.slice(0, 4)) === "RIFF" && String.fromCharCode(...header.slice(8, 12)) === "WEBP";
    const actualType = jpeg ? "image/jpeg" : png ? "image/png" : webp ? "image/webp" : null;
    if (actualType !== file.type) throw new Error("檔案內容不是有效的 JPEG、PNG 或 WebP 照片，請重新選擇。");
    if (id !== request) return;
    bitmap = await createImageBitmap(file);
    if (id !== request) return;
    activeBitmap = bitmap;
    if (bitmap.width * bitmap.height > 24_000_000) throw new Error('照片解析度過高，請縮小至 2,400 萬畫素以下。');
    const ctx = preview.value?.getContext('2d');
    if (!ctx) throw new Error('此瀏覽器無法顯示照片預覽。');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 160, 160);
    const scale = Math.min(160 / bitmap.width, 160 / bitmap.height);
    ctx.drawImage(bitmap, (160 - bitmap.width * scale) / 2, (160 - bitmap.height * scale) / 2, bitmap.width * scale, bitmap.height * scale);
    hasPreview.value = true; selectedFile = file; publishPhoto();
    const result = await recognizeGarment(bitmap);
    if (id !== request) return;
    predictions.value = result; predictionRevision.value = revision; publishPhoto();
    const top = result[0], margin = top.score - (result[1]?.score ?? 0);
    if (top.style !== null && top.score >= .85 && margin >= .20 && revision === props.manualRevision) apply(top);
  } catch (err) {
    if (id === request) error.value = err instanceof Error && err.name !== 'InvalidStateError'
      ? err.message : '照片無法解碼，請換一張照片或手動選擇樣式。';
  } finally {
    bitmap?.close(); if (activeBitmap === bitmap) activeBitmap = null;
    if (id === request) busy.value = false;
  }
}
onBeforeUnmount(() => { request++; activeBitmap?.close(); });
</script>
<style scoped>
.photo-recognition { padding: 16px; border: 1px solid var(--bd2); border-radius: 12px; }
.help { margin: 6px 0 0; font-size: .8125rem; line-height: 1.6; }
.result-row { display: flex; gap: 16px; margin-top: 14px; align-items: flex-start; }
canvas { width: 120px; height: 120px; border-radius: 8px; flex: 0 0 120px; background: #fff; }
.result-copy { min-width: 0; }
.suggestions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.clear { margin-top: 10px; }
.contribution { display: flex; gap: 10px; align-items: flex-start; margin-top: 14px; font-size: .875rem; line-height: 1.6; }
.contribution input { flex: 0 0 auto; margin-top: 4px; }
.privacy { margin-top: 12px; }
@media (max-width: 480px) { .result-row { flex-direction: column; } }
</style>

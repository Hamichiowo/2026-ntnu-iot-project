<template>
  <section class="hero" aria-label="開始晾衣">
    <div class="inner">
      <div class="page-head">
        <h1>開始晾衣</h1>
        <router-link to="/" class="ui-btn ui-btn--ghost">取消</router-link>
      </div>

      <ol aria-label="步驟" class="steps">
        <li v-for="(label, i) in LABELS" :key="label" :aria-current="i + 1 === step ? 'step' : undefined" :class="{ reached: i + 1 <= step }">
          <span class="num">{{ i + 1 < step ? '✓' : i + 1 }}</span><span class="label">{{ label }}</span>
        </li>
      </ol>

      <div class="stage">
        <div class="preview">
          <svg class="line" aria-hidden="true" width="100%" height="60" viewBox="0 0 100 60" preserveAspectRatio="none"><path d="M0,15 Q50,30 100,15" fill="none" :stroke="palette.tx2" stroke-width="2.5" vector-effect="non-scaling-stroke" /></svg>
          <GarmentFigure uid="start" :rope="palette.tx2" :garment="chosen" :moist="clip?.demo && chosen ? 100 - dryness : undefined"
            :label="chosen ? `預覽：${chosen.name}` : '尚未選擇衣物'" />
          <p class="caption">{{ caption }}</p>
        </div>

        <div class="side">
          <!-- step 1 -->
          <div v-if="step === 1" class="card">
            <h2>要用哪個衣夾？</h2>
            <p class="muted">只列出目前沒有在用的衣夾，離線的衣夾無法使用。</p>
            <button v-for="o in clipOptions" :key="o.device.id" type="button" class="option" :class="{ on: clipId === o.device.id }"
              :disabled="!o.status.online" :aria-pressed="clipId === o.device.id" @click="clipId = o.device.id">
              <span class="option-text"><b>{{ o.device.name }} <DemoTag v-if="o.device.demo" /></b><small>{{ o.meta }}</small></span>
              <span class="status" :class="o.status.online ? 'status--on' : 'status--off'"><i></i>{{ o.status.online ? '在線' : '離線' }}</span>
            </button>
            <p v-if="!clipOptions.length" class="muted">所有衣夾都在使用中，先到總覽結束一次晾衣。</p>
          </div>

          <!-- step 2 -->
          <div v-show="step === 2" class="card">
            <h2>要晾哪件衣物？</h2>
            <template v-if="!creating">
              <div class="ui-field">
                <label for="garment-search" class="sr-only">搜尋衣物</label>
                <input id="garment-search" v-model="query" class="ui-input" type="search" placeholder="搜尋晾過的衣物" />
              </div>
              <div class="library">
                <button type="button" class="option" :class="{ on: unassigned }" :aria-pressed="unassigned"
                  @click="unassigned = true; garmentId = null">
                  <i class="swatch" :style="{ background: PLACEHOLDER.color }"></i>
                  <span class="option-text"><b>不指定衣物（通用估計）</b><small>衣夾掛上濕衣服也會自動開始，之後可以在總覽「更多 → 選擇衣物」歸類</small></span>
                </button>
                <button v-for="g in library" :key="g.id" type="button" class="option" :class="{ on: garmentId === g.id }"
                  :disabled="g.busy" :aria-pressed="garmentId === g.id" @click="pickGarment(g.id)">
                  <i class="swatch" :style="{ background: g.color }"></i>
                  <span class="option-text"><b>{{ g.name }} <DemoTag v-if="g.demo" /></b><small>{{ g.meta }}</small></span>
                  <span class="tag">{{ g.busy ? '晾衣中' : '' }}</span>
                </button>
                <p v-if="!library.length" class="muted">{{ sameKind.length ? '找不到符合的衣物' : '還沒有衣物，請先新增一件' }}</p>
              </div>
              <button type="button" class="ui-btn ui-btn--lg ui-btn--dashed" @click="creating = true">＋ 新增一件衣物</button>
              <div v-if="mode" class="mode" :class="`mode--${mode}`" role="status">
                <span class="mode-badge">{{ MODE_TEXT[mode].badge }}</span>
                <span class="mode-text">{{ MODE_TEXT[mode].detail }}<template v-if="mode === 'estimate'">。<router-link :to="`/garments/${garmentId}`">先量乾重</router-link></template></span>
              </div>
            </template>
            <template v-else>
              <GarmentForm v-model="draft" id-prefix="new-garment" placeholder="例如：白色班服" />
              <p v-if="draftTaken" class="ui-note ui-note--error" role="alert">已經有名為「{{ draft.name.trim() }}」的衣物，請換一個名稱，或改選晾過的衣物。</p>
              <p class="ui-note ui-note--info">第一次晾的衣物還不知道乾燥時間，會先用材質估算，晾衣時再由模型估算，預測可能較不準；收衣後會自動記住。<template v-if="!clip?.demo">想要更準，可以建立後到衣物詳細頁量乾重。</template></p>
              <button type="button" class="ui-btn ui-btn--ghost start" @click="creating = false">← 改選晾過的衣物</button>
            </template>
            <div v-if="clip?.demo" class="demo-dry">
              <div class="demo-dry-head">
                <label for="demo-dryness">這件衣服現在乾到幾 % <DemoTag /></label>
                <b class="num">{{ dryness }}%</b>
              </div>
              <input id="demo-dryness" v-model.number="dryness" type="range" min="0" max="95" step="5" />
              <p class="muted small">示範用：開始後會假裝衣服已經晾了一段時間、現在剛好乾到這個程度，所以馬上就有前面的感測曲線。每次產生的曲線都不太一樣。</p>
            </div>
          </div>

          <!-- step 3 -->
          <div v-if="step === 3" class="card">
            <h2>確認後開始</h2>
            <dl class="summary">
              <div><dt>衣夾</dt><dd>{{ clip?.name }}</dd></div>
              <div><dt>衣物</dt><dd>{{ chosen?.name }}</dd></div>
              <div><dt>{{ clip?.demo ? '預計乾燥' : '起始估計' }}</dt><dd>{{ predictedText }}</dd></div>
              <template v-if="clip?.demo">
                <div><dt>乾燥程度 <DemoTag /></dt><dd>{{ dryness }}%（剩餘水分 {{ 100 - dryness }}%）</dd></div>
                <div><dt>已晾時間 <DemoTag /></dt><dd>{{ demoElapsed ? `約 ${minutesText(demoElapsed)}` : '剛晾上去' }}</dd></div>
                <div><dt>預計還要</dt><dd>約 {{ minutesText(Math.max(0, predicted - demoElapsed)) }}</dd></div>
              </template>
            </dl>
            <p v-if="!clip?.demo" class="muted small">{{ settings.prediction_enabled
              ? '起始估計是依這件衣物過去的乾燥時間（沒有紀錄時用材質）。開始後約 10 分鐘，會改用感測資料即時更新預計乾燥時間。'
              : '即時預測已在設定關閉，整次晾衣都用這個起始估計。' }}</p>
            <div class="ui-field">
              <label for="start-airbox">室內環境來自</label>
              <AirboxSelect id="start-airbox" />
            </div>
          </div>

          <div class="actions">
            <button v-if="step > 1" type="button" class="ui-btn ui-btn--lg" @click="step--">上一步</button>
            <button v-if="step < 3" type="button" class="ui-btn ui-btn--primary ui-btn--lg push" :disabled="!canNext" @click="step++">下一步</button>
            <button v-else type="button" class="ui-btn ui-btn--primary ui-btn--lg push" :disabled="starting" @click="start">{{ starting ? '正在開始…' : '開始晾衣' }}</button>
          </div>
          <p v-if="mock.actionError.value" class="ui-note ui-note--error" role="alert">{{ mock.actionError.value }}</p>
        </div>
      </div>
      <p v-if="mock.demoEnabled.value" class="demo-note">衣物與晾衣紀錄存在伺服器。標了「示範」的衣夾與衣物是示範資料，只能互相搭配；衣夾-01 是實際的衣夾，只能選實際的衣物。可在設定關閉示範資料。</p>
      <p v-else class="demo-note">衣物與晾衣紀錄存在伺服器。起始估計依這件衣物過去的乾燥時間，第一次晾的衣物用材質預設值；開始後由預測服務依重量即時更新。</p>
    </div>
  </section>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import GarmentFigure from '../components/clothes/GarmentFigure.vue';
import GarmentForm from '../components/clothes/GarmentForm.vue';
import DemoTag from '../components/clothes/DemoTag.vue';
import { SHAPES, UNASSIGNED_GARMENT } from '../constants/garments';
import { useTheme } from '../composables/useTheme';
import AirboxSelect from '../components/clothes/AirboxSelect.vue';
import { useClothesLive } from '../composables/useClothesData';
import { useClothesMock, type GarmentDraft } from '../composables/useClothesMock';
import { agoText, minutesText } from '../utils/format';
import { roughMinutes } from '../utils/dryingDay';
import { MODE_TEXT, garmentMode } from '../composables/usePrediction';
import { useSettings } from '../composables/useSettings';
import { randomSeed, tauForDryness } from '../utils/demoSensor';

const router = useRouter();
const route = useRoute();
const { palette } = useTheme();
useClothesLive();
const mock = useClothesMock({ fullHistory: true });  // every record, not just the recent ones
const { settings } = useSettings();

const LABELS = ['選衣夾', '選衣物', '確認'];
const step = ref(1);
const clipId = ref<string | null>(null);
const garmentId = ref<string | null>(null);
// 不指定衣物: the first option and the default, for every clip (a real clip also starts sessions by itself).
const unassigned = ref(true);
// Clicking the chosen garment again un-chooses it: back to 不指定衣物.
function pickGarment(id: string) {
  if (garmentId.value === id) { garmentId.value = null; unassigned.value = true; return; }
  garmentId.value = id; unassigned.value = false;
}
const creating = ref(false);
const query = ref('');
const draft = ref<GarmentDraft>({ name: '', style: 'tee', color: '#F2F1EC', material: '棉' });
watch(creating, value => { if (!value) draft.value = { ...draft.value, trainingPhoto: undefined }; });

const clipOptions = computed(() => mock.devices.value
  .filter((d) => !mock.activeClipIds.value.has(d.id))
  .map((device) => {
    const status = mock.clipStatus(device);
    const meta = !status.online ? `最後回報 ${status.lastSeenMs == null ? '—' : agoText(status.lastSeenMs)}`
      : device.live ? '實體衣夾' : device.lastBox ? `上次搭配 ${device.lastBox}空氣盒子` : '待命中';
    return { device, status, meta };
  })
  .sort((a, b) => Number(b.status.online) - Number(a.status.online)));
const clip = computed(() => clipId.value ? mock.clipById(clipId.value) : undefined);
// From 確認中 on the overview (/start?clip=…): that clip is chosen, go straight to the garment.
const askedClip = typeof route.query.clip === 'string' ? route.query.clip : null;
if (askedClip) {
  // Once, as soon as the clip is in the list (it may still be loading); later list updates leave
  // the chosen clip and step alone.
  const pick = (options: typeof clipOptions.value) => {
    if (!options.some((o) => o.device.id === askedClip)) return false;
    clipId.value = askedClip; step.value = 2;
    return true;
  };
  if (!pick(clipOptions.value)) {
    const stop = watch(clipOptions, (options) => { if (pick(options)) stop(); });
  }
}

// A real clip only takes real garments and a demo clip only demo ones (the server enforces it too).
const sameKind = computed(() => mock.state.garments.filter((g) => g.demo === (clip.value?.demo ?? false)));
watch(clipId, () => {
  if (garmentId.value && !sameKind.value.some((g) => g.id === garmentId.value)) garmentId.value = null;
  if (!garmentId.value) unassigned.value = true;
});
const library = computed(() => {
  const q = query.value.trim();
  return sameKind.value
    .filter((g) => !q || g.name.includes(q) || g.material.includes(q))
    .map((g) => {
      const count = mock.dryCount(g.id);
      return { ...g, count, busy: mock.busyGarmentIds.value.has(g.id),
        meta: `${g.material} · ${SHAPES[g.style].label}${count ? ` · 晾過 ${count} 次` : ' · 新衣物'}` };
    })
    .sort((a, b) => Number(a.busy) - Number(b.busy) || b.count - a.count);
});

// Shown for 不指定衣物 (same look as the overview's).
const PLACEHOLDER = { id: '', name: UNASSIGNED_GARMENT, style: 'tee' as const, color: '#B8BCC2', material: '棉' as const };
const chosen = computed(() => {
  if (creating.value) return { ...draft.value, name: draft.value.name.trim() || '新衣物' };
  if (unassigned.value) return PLACEHOLDER;
  const g = garmentId.value ? mock.garmentById(garmentId.value) : undefined;
  return g ?? null;
});
// How the predictor will treat the chosen garment (real clips only; demo clips use demo curves).
const mode = computed(() => {
  if (clip.value?.demo || creating.value || !garmentId.value || !settings.prediction_enabled) return null;
  return garmentMode(mock.garmentById(garmentId.value));
});
const noGarment = computed(() => unassigned.value && !creating.value);
// Without a garment: the median of the real garments' dry records, nothing when there are too few.
const predictedText = computed(() => {
  if (noGarment.value && !clip.value?.demo) {
    const rough = roughMinutes(mock.state.records.filter((r) => !r.demo && r.outcome === 'dry' && r.actualMin != null).map((r) => r.actualMin!));
    return rough ? `約 ${minutesText(rough.mid)}` : '—';
  }
  return `約 ${minutesText(predicted.value)}`;
});
// A demo clip without a garment: the default material's estimate, the same the server stores for it.
const predicted = computed(() => noGarment.value && clip.value?.demo ? mock.predictMinutes({ ...PLACEHOLDER, id: undefined })
  : chosen.value && !noGarment.value ? mock.predictMinutes({ ...chosen.value, id: creating.value ? undefined : garmentId.value ?? undefined }) : 0);
const caption = computed(() => {
  const c = clip.value ? `${clip.value.name} · ` : '';
  if (!chosen.value) return clip.value ? `${clip.value.name} · 尚未選擇衣物` : '尚未選擇衣夾';
  return `${c}${chosen.value.name} · ${chosen.value.material} ${SHAPES[chosen.value.style].label}`;
});

// A new garment needs a name that no garment of the same kind (real or demo) already has.
const draftTaken = computed(() => creating.value && mock.garmentNameTaken(draft.value.name, clip.value?.demo ?? false));
const canNext = computed(() => (step.value === 1 && !!clip.value)
  || (step.value === 2 && (creating.value ? draft.value.name.trim().length > 0 && !draftTaken.value : unassigned.value || !!garmentId.value)));

// Demo clips: how dry the garment already is. The session gets a fresh seed for its simulated
// curves and starts as long ago as that seed's curve needs to reach this dryness.
const dryness = ref(0);
const demoSeed = ref(randomSeed());
const demoElapsed = computed(() => clip.value?.demo ? Math.round(tauForDryness(demoSeed.value, dryness.value) * predicted.value) : 0);

// Goes to the overview only once the server has stored the session; otherwise the error shows here.
const starting = ref(false);
async function start() {
  if (!clipId.value || starting.value) return;
  const target = creating.value ? { ...draft.value, name: draft.value.name.trim() }
    : garmentId.value ? { id: garmentId.value } : noGarment.value ? null : undefined;
  if (target === undefined) return;
  starting.value = true;
  const demo = clip.value?.demo ? { seed: demoSeed.value, elapsed_min: Math.min(demoElapsed.value, 7 * 1440) } : undefined;
  const session = await mock.startSession(clipId.value, target, demo);
  starting.value = false;
  if (session) void router.push('/');
}
</script>

<style scoped>
.hero { background: var(--sf); border-bottom: 1px solid var(--bd); flex: 1; }
.inner { max-width: 1320px; margin: 0 auto; padding: 36px 24px 40px; display: flex; flex-direction: column; gap: 28px; }
.inner h1 { font-size: 1.75rem; }
.steps { list-style: none; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.steps li { display: flex; align-items: center; gap: 12px; padding-bottom: 12px; border-bottom: 3px solid var(--bd); color: var(--mu); }
.steps li.reached { border-bottom-color: var(--ac); color: var(--tx); }
.steps .num { flex: 0 0 auto; width: 32px; height: 32px; border-radius: 50%; display: grid; place-items: center; font-weight: 700; background: var(--sf2); color: var(--mu); }
.steps li.reached .num { background: var(--ac); color: #0B0F14; }
.steps .label { font-size: 1.0625rem; font-weight: 700; }
.stage { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 40px 64px; }
.preview { flex: 1 1 460px; min-width: 0; position: relative; display: flex; flex-direction: column; align-items: center; gap: 12px; container-type: inline-size; }
/* A fifth of the garment width (60 of its 300 units), so the line always runs through the hanger hook. */
.line { position: absolute; left: 0; top: min(5.7px, 1.5cqw); height: min(76px, 20cqw); }  /* lowest point at ROPE_Y (27 of the garment's 300 wide) */
.preview :deep(.garment) { position: relative; }  /* paints over the (positioned) line; GarmentFigure draws the piece through the hook */  /* behind; GarmentFigure (rope) draws it through the hook */
.caption { color: var(--tx2); text-align: center; }
.side { flex: 1 1 440px; min-width: 0; display: flex; flex-direction: column; gap: 20px; }
.card { display: flex; flex-direction: column; gap: 16px; padding: 28px; border-radius: 20px; border: 1px solid var(--bd); background: var(--bg); }
.card h2 { font-size: 1.5rem; }
.option { display: flex; align-items: center; gap: 14px; min-height: 64px; padding: 10px 18px; border-radius: 12px; border: 1px solid var(--bd); background: var(--sf); text-align: left; cursor: pointer; }
.option:hover:not(:disabled) { background: var(--sf2); }
.option.on { border: 2px solid var(--ac); }
.option:disabled { opacity: 0.45; cursor: not-allowed; }
.option-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.option-text b { font-size: 1.125rem; }
.option-text small { font-size: 0.875rem; color: var(--mu); }
.option .status { font-size: 0.9375rem; font-weight: 400; }
.swatch { flex: 0 0 auto; width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--bd2); }
.tag { font-size: 0.875rem; color: var(--tx2); }
.library { display: flex; flex-direction: column; gap: 8px; max-height: 380px; overflow-y: auto; }
.library > * { flex-shrink: 0; }  /* the list scrolls; an option is never squeezed (its second line would spill out) */
.start { align-self: flex-start; }
.demo-dry { display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; border-radius: 12px; border: 1px dashed var(--bd2); background: var(--sf); }
.demo-dry-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.demo-dry-head label { font-weight: 700; display: inline-flex; align-items: center; gap: 8px; }
.demo-dry-head b { font-size: 1.5rem; }
.demo-dry input { width: 100%; accent-color: var(--ac); }
.small { font-size: 0.875rem; }
.mode { display: flex; align-items: center; gap: 12px; padding: 12px 16px; border-radius: 12px; background: var(--sf); border: 1px solid var(--bd); }
.mode-badge { flex: 0 0 auto; padding: 2px 10px; border-radius: 999px; font-size: 0.875rem; font-weight: 700; color: var(--ac); border: 1px solid var(--ac); }
.mode--estimate .mode-badge { color: var(--tx2); border-color: var(--bd2); }
.mode-text { font-size: 0.9375rem; color: var(--tx2); }
.mode-text a { color: var(--ac); }
.summary dt { display: inline-flex; align-items: center; gap: 6px; }
.summary { display: flex; flex-direction: column; gap: 10px; padding: 16px 18px; border-radius: 12px; background: var(--sf); }
.summary div { display: flex; justify-content: space-between; gap: 12px; }
.summary dt { color: var(--mu); }
.summary dd { font-weight: 700; text-align: right; }
.actions { display: flex; flex-wrap: wrap; gap: 10px; }
.push { margin-left: auto; }
@media (max-width: 640px) {
  .inner { padding: 28px 16px 32px; }
  .steps .label { font-size: 0.9375rem; }
  .card { padding: 20px; }
}
</style>

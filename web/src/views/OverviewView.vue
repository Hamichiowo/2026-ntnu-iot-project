<template>
  <div class="overview">
    <section class="hero" aria-label="晾衣狀態">
      <div class="hero-inner">
        <div class="page-head">
          <h1>{{ items.length ? `晾衣中 · ${items.length} 件` : pendingHangs.length ? '確認中' : '今天的晾衣狀況' }}</h1>
          <router-link v-if="items.length" to="/start" class="ui-btn ui-btn--primary">新增晾衣事件</router-link>
        </div>
        <p v-if="mock.actionError.value || mock.loadError.value" class="ui-note ui-note--error" role="alert">{{ mock.actionError.value || mock.loadError.value }}</p>

        <!-- ===== someone is drying ===== -->
        <div v-if="items.length && cur" class="stage">
          <div class="carousel">
            <div class="track-wrap">
              <svg class="line" aria-hidden="true" width="100%" height="60" viewBox="0 0 100 60" preserveAspectRatio="none"><path d="M0,15 Q50,30 100,15" fill="none" :stroke="palette.tx2" stroke-width="2.5" vector-effect="non-scaling-stroke" /></svg>
              <div class="track" :style="{ transform: `translateX(-${idx * 100}%)` }">
                <div v-for="(item, i) in items" :key="item.session.id" class="slide" :aria-hidden="i !== idx">
                  <GarmentFigure :uid="item.session.id" :garment="item.garment"
                    :moist="item.moist" :label="item.moist == null ? item.garment.name : `${item.garment.name}，剩餘水分 ${item.moist}%`" />
                </div>
              </div>
            </div>
            <template v-if="items.length > 1">
              <button type="button" class="nav-btn prev" aria-label="上一件" :disabled="idx === 0" @click="go(idx - 1)"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
              <button type="button" class="nav-btn next" aria-label="下一件" :disabled="idx === items.length - 1" @click="go(idx + 1)"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
            </template>
            <div class="dots">
              <button v-for="(item, i) in items" :key="item.session.id" type="button" :aria-label="`切換到${item.garment.name}`"
                :aria-current="i === idx" @click="go(i)"><span :class="{ on: i === idx }"></span></button>
            </div>
          </div>

          <div class="side">
            <!-- view -->
            <div v-if="panel === 'view'" class="view">
              <div class="name-row">
                <h2 class="name ellipsis" :title="cur.garment.name">{{ cur.garment.name }}</h2>
                <DemoTag v-if="cur.session.demo" />
              </div>
              <div class="tiles">
                <div class="tile tile--dry">
                  <span class="tile-main">
                    <span class="label label-row">預計乾燥時間<span v-if="!cur.session.demo" class="src" :class="`src--${cur.source}`">{{ cur.sourceText }}</span></span>
                    <span class="num big">{{ cur.dryText }}</span>
                  </span>
                  <button type="button" class="tile-more" aria-label="查看剩餘時間與已晾時間" title="剩餘時間、已晾時間" @click="timeDialog?.showModal()">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  </button>
                </div>
                <div class="tile">
                  <span class="label label-row">剩餘水分<span v-if="cur.estimated" class="src">估計</span></span>
                  <span v-if="cur.moist != null" class="num big">{{ cur.moist }}<small> %</small></span>
                  <span v-else-if="cur.collecting" class="big muted">收集資料中</span>
                  <span v-else class="num big muted">NONE</span>
                </div>
                <div v-for="t in airTiles" :key="t.label" class="tile">
                  <span class="label">{{ t.label }}</span>
                  <span v-if="t.value != null" class="num big">{{ formatAir(t.value) }}<small> {{ t.unit }}</small></span>
                  <span v-else class="big muted">無數據</span>
                </div>
              </div>
              <div class="actions">
                <div ref="moreEl" class="more" :class="{ open: moreOpen }">
                  <button type="button" class="ui-btn more-btn" aria-haspopup="menu" :aria-expanded="moreOpen" @click="moreOpen = !moreOpen">
                    更多<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  </button>
                  <div class="more-menu" role="menu" @click="moreOpen = false">
                    <button type="button" role="menuitem" @click="swapDialog?.showModal()">{{ cur.unassigned ? '選擇衣物' : '更換衣物' }}</button>
                    <router-link v-if="!cur.unassigned" role="menuitem" :to="`/garments/${cur.garment.id}`">衣物資訊</router-link>
                    <router-link role="menuitem" :to="`/clips/${cur.clip.id}`">衣夾狀況</router-link>
                    <button type="button" role="menuitem" @click="boxDialog?.showModal()">更換空氣盒子</button>
                  </div>
                </div>
                <button type="button" class="ui-btn ui-btn--primary" @click="panel = 'end'">結束晾衣</button>
              </div>
              <WeatherNow :now="mock.now.value" :eta="cur.dryTime" :forecast="false" />
              <div role="status" aria-live="polite" class="alert-slot">
                <component :is="alerts[0].notice ? 'button' : 'div'" v-if="alerts.length" :type="alerts[0].notice ? 'button' : undefined"
                  class="alert" :class="{ 'alert--notice': alerts[0].notice }" @click="alerts[0].notice && openNotice(alerts[0].notice)">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z" :stroke="palette.wa" stroke-width="2" stroke-linejoin="round" /><path d="M12 10v5M12 18h.01" :stroke="palette.wa" stroke-width="2" stroke-linecap="round" /></svg>
                  <span class="alert-text">{{ alerts[0].msg }}<strong class="wa-tx">{{ alerts[0].action }}</strong><span v-if="alerts.length > 1" class="more">（另有 {{ alerts.length - 1 }} 則提醒）</span></span>
                </component>
                <div v-else class="alert calm">
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="9" stroke="currentColor" stroke-width="2" /><path d="M8 12.5l2.6 2.6L16 9.6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  <span>目前沒有需要注意的狀況</span>
                </div>
              </div>
            </div>

            <!-- end -->
            <div v-else-if="panel === 'end'" class="card-panel">
              <h2 class="ellipsis" :title="cur.garment.name">結束晾衣：{{ cur.garment.name }}</h2>
              <button type="button" class="choice" @click="finish('dry')"><strong>已乾，收衣</strong><span>記錄結束時間，這次紀錄會用來改善之後的預測</span></button>
              <button type="button" class="choice" @click="finish('early')"><strong>還沒乾，先收起來</strong><span>例如要下雨。保留紀錄，但不列入預測準確度</span></button>
              <button type="button" class="choice warn" @click="finish('cancel')"><strong class="wa-tx">取消這次晾衣</strong><span>開錯了，刪除這筆紀錄</span></button>
              <button type="button" class="ui-btn ui-btn--ghost start" @click="closePanel">返回</button>
            </div>
          </div>
        </div>

        <!-- ===== nothing is drying (05) ===== -->
        <div v-else class="stage stage--idle">
          <div class="carousel">
            <div class="track-wrap">
              <svg class="line" aria-hidden="true" width="100%" height="60" viewBox="0 0 100 60" preserveAspectRatio="none"><path d="M0,15 Q50,30 100,15" fill="none" :stroke="palette.tx2" stroke-width="2.5" vector-effect="non-scaling-stroke" /></svg>
              <GarmentFigure uid="idle" :garment="null" />
            </div>
          </div>
          <div class="side view">
            <!-- A hang the clip saw in its first 40 minutes (clips.pending_hang_at): recording, not a session yet. -->
            <div v-if="pendingHangs.length" class="idle-intro">
              <h2 class="idle-title">偵測到掛上衣服，確認中</h2>
              <p class="muted-2">{{ pendingHangs[0].name }} 從 {{ clock(pendingHangs[0].pendingHangAt!) }} 開始記錄。前 40 分鐘在確認是不是濕衣服，確認後會自動開始晾衣，再選擇是哪件衣物就好（不選也可以）。</p>
            </div>
            <div v-else class="idle-intro">
              <h2 class="idle-title">目前沒有在晾的衣服</h2>
              <p class="muted-2">掛上濕衣服，衣夾就會自動開始記錄並判斷什麼時候乾；也可以手動選衣夾和衣物開始晾衣。</p>
              <router-link to="/start" class="ui-btn ui-btn--primary ui-btn--lg">開始晾衣</router-link>
            </div>
            <div class="tiles">
              <div v-for="t in airTiles" :key="t.label" class="tile">
                <span class="label">{{ t.label }}</span>
                <span v-if="t.value != null" class="num big">{{ formatAir(t.value) }}<small> {{ t.unit }}</small></span>
                <span v-else class="big muted">無數據</span>
              </div>
            </div>
            <WeatherNow :now="mock.now.value" show-problem />
            <!-- Drying notices (e.g. a record that ended by itself) also show while nothing is drying. -->
            <div v-if="noticeAlerts.length" role="status" aria-live="polite" class="alert-slot">
              <button type="button" class="alert alert--notice" @click="openNotice(noticeAlerts[0].notice)">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z" :stroke="palette.wa" stroke-width="2" stroke-linejoin="round" /><path d="M12 10v5M12 18h.01" :stroke="palette.wa" stroke-width="2" stroke-linecap="round" /></svg>
                <span class="alert-text">{{ noticeAlerts[0].msg }}<strong class="wa-tx">{{ noticeAlerts[0].action }}</strong><span v-if="noticeAlerts.length > 1" class="more">（另有 {{ noticeAlerts.length - 1 }} 則提醒）</span></span>
              </button>
            </div>
          </div>
        </div>

        <a href="#more" class="more-link">往下查看更多<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg></a>
      </div>
    </section>

    <div id="more" class="page">
      <section v-if="cur" class="panel">
        <div class="curve-head">
          <h2 class="ellipsis" :title="cur.garment.name">乾燥曲線 · {{ cur.garment.name }}</h2>
          <div class="legend" :style="{ visibility: cur.session.demo ? 'visible' : 'hidden' }" :aria-hidden="!cur.session.demo">
            <span><i class="sw solid"></i>實測</span>
            <span><i class="sw dash"></i>預測</span>
            <span><i class="sw thr"></i>乾燥門檻</span>
          </div>
        </div>
        <div v-if="cur.session.demo && cur.moist != null" class="curve-scroll">
          <DryingCurve :started-at="cur.session.startedAt" :now="mock.now.value" :moist-now="cur.moist" :dry-time="cur.dryTime"
            :moist-at="cur.session.demo ? moistureCurve(cur.session) : undefined" />
        </div>
        <div v-else class="no-curve">
          <p>{{ curveNote }}</p>
          <router-link :to="`/sessions/${cur.session.id}`" class="ui-btn">查看重量曲線與預測</router-link>
        </div>
      </section>

      <div class="lower">
        <section v-if="items.length" class="panel grow">
          <div class="row-head"><h2>晾衣中</h2><router-link to="/devices" class="ac-tx">全部設備</router-link></div>
          <button v-for="(item, i) in items" :key="item.session.id" type="button" class="drying-row" @click="go(i); scrollTop()">
            <span class="drying-top"><span>{{ item.garment.name }} <small class="muted">{{ item.clip.name }}</small> <DemoTag v-if="item.session.demo" /></span>
              <span :class="item.clip.issue ? 'wa-tx' : 'ac-tx'">{{ item.clip.issue ? '重量感測異常' : item.dryText }}</span></span>
            <span class="ui-bar"><span :style="{ width: item.moist == null ? '0%' : `${100 - item.moist}%`, background: item.clip.issue ? 'var(--wa)' : undefined }"></span></span>
          </button>
        </section>
        <section class="panel grow">
          <div class="row-head"><h2>上次晾衣</h2><router-link to="/sessions" class="ac-tx">全部紀錄</router-link></div>
          <div v-if="lastRecord" class="last">
            <div class="last-top"><span>{{ lastRecord.name }} <DemoTag v-if="lastRecord.demo" /></span><span>{{ lastRecord.duration }}</span></div>
            <span class="muted">{{ lastRecord.when }}</span>
          </div>
          <p v-else class="muted">還沒有晾衣紀錄</p>
          <div class="avail"><span>可用衣夾</span><strong class="ac-tx">{{ availableClips }} 個待命中</strong></div>
        </section>
      </div>

      <p v-if="mock.demoEnabled.value" class="demo-note">標了「示範」的衣物與晾衣是示範資料，剩餘水分、乾燥曲線與降雨時間為模擬；戶外溫濕度來自氣象署。實體衣夾的晾衣、衣物與紀錄是實際資料：{{ realNote }}空氣盒子溫濕度為實際資料。可在設定關閉示範資料。</p>
      <p v-else class="demo-note">衣物與晾衣紀錄存在伺服器。{{ realNote }}空氣盒子與氣象署戶外溫濕度為實際資料；降雨預測尚未實作。</p>
    </div>

    <dialog ref="timeDialog" class="ov-dialog" aria-labelledby="ov-time-title" @click="onBackdrop">
      <div v-if="cur" class="ov-dialog-body">
        <div class="ov-dialog-head">
          <h2 id="ov-time-title" class="ellipsis" :title="cur.garment.name">{{ cur.garment.name }}</h2>
          <button type="button" class="ui-btn ui-btn--ghost" aria-label="關閉" @click="timeDialog?.close()">✕</button>
        </div>
        <dl class="facts">
          <div><dt>預計乾燥時間</dt><dd class="num">{{ cur.dryText }}</dd></div>
          <div><dt>剩餘時間</dt><dd>{{ cur.remainText }}</dd></div>
          <div><dt>已晾時間</dt><dd>{{ cur.elapsedText }}</dd></div>
          <div><dt>開始晾衣時間</dt><dd class="num">{{ dayLabel(cur.session.startedAt, mock.now.value) }} {{ clock(cur.session.startedAt) }}</dd></div>
        </dl>
      </div>
    </dialog>

    <dialog ref="swapDialog" class="ov-dialog ov-dialog--wide" aria-labelledby="ov-swap-title" @click="onBackdrop">
      <div v-if="cur" class="ov-dialog-body">
        <div class="ov-dialog-head">
          <h2 id="ov-swap-title">{{ cur.unassigned ? '選擇衣物' : '更換衣物' }}</h2>
          <button type="button" class="ui-btn ui-btn--ghost" aria-label="關閉" @click="swapDialog?.close()">✕</button>
        </div>
        <p v-if="mock.actionError.value" class="ui-note ui-note--error" role="alert">{{ mock.actionError.value }}</p>
        <p v-if="cur.unassigned" class="muted-2">衣夾偵測到掛上濕衣服，自動開始了這次晾衣。選擇晾的是哪件衣物，就會加上預計乾燥時間；開始時間和感測資料都會保留。</p>
        <p v-else class="muted-2">這次晾的不是「{{ cur.garment.name }}」？選擇正確的衣物。開始時間和感測資料會保留，預測會依新衣物重新計算，兩件衣物的設定都不會被改動。</p>
        <div class="library">
          <button v-for="g in swapChoices" :key="g.id" type="button" class="lib-item"
            :class="{ on: g.id === cur.garment.id }" :disabled="g.id !== cur.garment.id && busyGarmentIds.has(g.id)"
            :aria-pressed="g.id === cur.garment.id" @click="swapTo(g.id)">
            <i :style="{ background: g.color }"></i>
            <span class="lib-text"><b class="ellipsis" :title="g.name">{{ g.name }}</b><small>{{ g.material }} · {{ SHAPES[g.style].label }}{{ dryCount(g.id) ? ` · 晾過 ${dryCount(g.id)} 次` : ' · 新衣物' }}</small></span>
            <span class="tag">{{ g.id === cur.garment.id ? '目前' : busyGarmentIds.has(g.id) ? '晾衣中' : '' }}</span>
          </button>
        </div>
        <div class="btns">
          <button type="button" class="ui-btn ui-btn--lg ui-btn--dashed" @click="addNew">＋ 新增衣物</button>
          <button type="button" class="ui-btn ui-btn--ghost push" @click="swapDialog?.close()">返回</button>
        </div>
      </div>
    </dialog>

    <dialog ref="boxDialog" class="ov-dialog" aria-labelledby="ov-box-title" @click="onBackdrop">
      <div class="ov-dialog-body">
        <div class="ov-dialog-head">
          <h2 id="ov-box-title">更換空氣盒子</h2>
          <button type="button" class="ui-btn ui-btn--ghost" aria-label="關閉" @click="boxDialog?.close()">✕</button>
        </div>
        <div class="ui-field">
          <label for="ov-airbox">室內溫濕度來自</label>
          <AirboxSelect id="ov-airbox" />
        </div>
      </div>
    </dialog>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import GarmentFigure from '../components/clothes/GarmentFigure.vue';
import DryingCurve from '../components/clothes/DryingCurve.vue';
import DemoTag from '../components/clothes/DemoTag.vue';
import AirboxSelect from '../components/clothes/AirboxSelect.vue';
import { SHAPES, UNASSIGNED_GARMENT } from '../constants/garments';
import { useTheme } from '../composables/useTheme';
import { dryingState } from '../composables/useDrying';
import { useClothesLive } from '../composables/useClothesData';
import { dryAt, moistureAt, moistureCurve, useClothesMock } from '../composables/useClothesMock';
import { liveView } from '../composables/usePrediction';
import { noticeLink, noticeText, useNotices, type Notice } from '../composables/useNotices';
import type { Garment } from '../composables/useDrying';
import { useSettings } from '../composables/useSettings';
import WeatherNow from '../components/home/WeatherNow.vue';
import { DAY_MS, clock, dayLabel, formatAir, minutesText, shortDuration } from '../utils/format';

const { palette } = useTheme();
const { air } = useClothesLive();
const mock = useClothesMock();
const { weather: demoWeather, busyGarmentIds, dryCount, garmentById, clipById } = mock;
const MIN = 60000;
const { settings } = useSettings();

// A session the clip started by itself has no garment yet: it is drawn as a plain shirt named 未指定衣物
// (same layout), and 更換衣物 becomes 選擇衣物.
const PLACEHOLDER: Garment = {
  id: '', name: UNASSIGNED_GARMENT, style: 'tee', color: '#B8BCC2', material: '棉', demo: false, dryCount: 0, sessionCount: 0, busy: true,
  dryWeightG: null, dryWeightSource: null, dryWeightAt: null, validRecords: 0,
};
const items = computed(() => mock.state.sessions.flatMap((session) => {
  const unassigned = session.garmentId === null;
  const garment = unassigned ? PLACEHOLDER : garmentById(session.garmentId);
  const clip = clipById(session.clipId);
  if (!garment || !clip) return [];
  const t = mock.now.value;
  // Demo sessions: simulated moisture and the stored estimate. Real sessions: the live prediction
  // (usePrediction.ts), or the starting estimate while the predictor has none; the automatic dryness
  // detection's stages (almost dry, dry through) win over both.
  let moist: number | null, dryTime: number | null, done: boolean, overdue: boolean, almost = false;
  let estimated = false, collecting = false, source = 'baseline', sourceText = '';
  if (session.demo) {
    moist = moistureAt(session, t);
    dryTime = dryAt(session);
    done = moist <= 5 || (dryTime !== null && dryTime <= t);
    overdue = false;
  } else {
    ({ moist, dryTime, done, almost, overdue, estimated, collecting, source, sourceText } = liveView(session, t, settings.prediction_enabled));
  }
  return [{
    session, garment, clip, unassigned, moist, dryTime, estimated, collecting, source, sourceText,
    dryText: done ? '已乾' : almost ? '差不多乾了' : dryTime === null ? '—' : clock(dryTime),
    remainText: done ? '已乾，可以收了' : almost ? '差不多乾了，夾子附近可能還有點濕' : dryTime === null ? '選擇衣物後才有預計時間'
      : overdue ? '已超過預計時間，請確認' : `約 ${minutesText((dryTime - t) / MIN)}`,
    elapsedText: minutesText((t - session.startedAt) / MIN),
  }];
}));

const idx = ref(0);
const cur = computed(() => items.value[Math.min(idx.value, items.value.length - 1)] ?? null);
watch(() => items.value.length, (n) => { if (idx.value >= n) idx.value = Math.max(0, n - 1); });
onMounted(() => {
  const focus = mock.state.focus;
  if (focus) {
    const i = items.value.findIndex((it) => it.session.id === focus);
    if (i >= 0) idx.value = i;
    mock.clearFocus();
  }
});

type Panel = 'view' | 'end';
const panel = ref<Panel>('view');
function go(i: number) {
  // Stops at the first and last garment instead of wrapping around.
  idx.value = Math.max(0, Math.min(items.value.length - 1, i));
  closePanel();
}
function closePanel() { panel.value = 'view'; }
const scrollTop = () => window.scrollTo({ top: 0, behavior: 'smooth' });

const router = useRouter();
// 更多: opens on hover (desktop) or tap (touch); a tap anywhere else closes it.
const moreOpen = ref(false);
const moreEl = ref<HTMLElement>();
function onDocClick(event: MouseEvent) {
  if (moreOpen.value && !moreEl.value?.contains(event.target as Node)) moreOpen.value = false;
}
onMounted(() => document.addEventListener('click', onDocClick));
onBeforeUnmount(() => document.removeEventListener('click', onDocClick));
watch(() => cur.value?.session.id, () => { moreOpen.value = false; });
const timeDialog = ref<HTMLDialogElement>();
const boxDialog = ref<HTMLDialogElement>();
const swapDialog = ref<HTMLDialogElement>();
// A click on the backdrop lands on the <dialog> element itself.
function onBackdrop(event: MouseEvent) {
  const el = event.target;
  if (el instanceof HTMLDialogElement) el.close();
}
// Only garments of the same kind (real or demo) as this session can be swapped in.
const swapChoices = computed(() => cur.value ? mock.state.garments.filter((g) => g.demo === cur.value!.session.demo) : []);
async function swapTo(garmentId: string) {
  if (!cur.value) return;
  if (garmentId !== cur.value.garment.id && !await mock.swapGarment(cur.value.session.id, garmentId)) return;
  swapDialog.value?.close();
}
async function addNew() {
  if (!cur.value) return;
  const { session } = cur.value;
  // Names must be unique, so pick 新衣物, 新衣物 2, … whichever is still free.
  let name = '新衣物';
  for (let n = 2; mock.garmentNameTaken(name, session.demo); n++) name = `新衣物 ${n}`;
  const g = await mock.addGarment({ name, style: 'tee', color: '#F2F1EC', material: '棉' }, session.demo);
  if (!g || !await mock.swapGarment(session.id, g.id)) return;
  void router.push(`/garments/${g.id}`);  // set its name and style there
}
async function finish(how: 'dry' | 'early' | 'cancel') {
  if (!cur.value) return;
  if (await mock.endSession(cur.value.session.id, how)) closePanel();
}

// Real sessions have no moisture curve here; the weight curve with the prediction is on the record page.
const curveNote = computed(() => {
  const c = cur.value;
  if (!c) return '';
  if (c.unassigned && c.source === 'baseline') return '衣夾偵測到掛上濕衣服，自動開始了這次晾衣。還沒選擇衣物，所以沒有預計乾燥時間；乾了的時候仍會自動判斷並提醒。';
  if (c.source === 'baseline') return c.collecting
    ? '剛開始晾，預測服務收集約 10 分鐘的重量資料後，預計乾燥時間和剩餘水分會改成依感測資料即時更新。'
    : settings.prediction_enabled
      ? '目前沒有即時預測（預測服務沒有在執行，或這支衣夾沒有重量校正），預計乾燥時間是依這件衣物過去的乾燥時間（沒有紀錄時用材質）的起始估計。'
      : '即時預測已在設定關閉，預計乾燥時間是依這件衣物過去的乾燥時間（沒有紀錄時用材質）的起始估計。';
  return c.estimated
    ? '這件衣物還沒有紀錄也沒量乾重，預計乾燥時間由模型估算，剩餘水分是依時間推算的估計值。到衣物詳細頁量乾重，之後會更準。'
    : '預計乾燥時間和剩餘水分由重量即時推算（EKF），每分鐘更新。';
});
const realNote = computed(() => settings.prediction_enabled
  ? '預計乾燥時間與剩餘水分由預測服務依重量即時更新，預測服務沒有資料時用這件衣物過去的乾燥時間估算。'
  : '即時預測已關閉，預計乾燥時間依這件衣物過去的乾燥時間估算（第一次晾用材質預設值）。');

// Drying notices (useNotices.ts) come first; a click opens what they are about and marks them read.
const { notices, markRead } = useNotices();
const noticeAlerts = computed(() => notices.value.map((n) => ({ ...noticeText(n), notice: n })));
function openNotice(n: Notice) {
  void markRead(n.id);
  void router.push(noticeLink(n));
}
const alerts = computed(() => {
  const c = cur.value;
  if (!c) return [];
  const out: { msg: string; action: string; notice?: Notice }[] = [...noticeAlerts.value];
  for (const h of pendingHangs.value) out.push({ msg: `${h.name} 偵測到掛上衣服，`, action: '確認中，40 分鐘內會自動開始晾衣' });
  // The weather is demo data, so it only warns about demo sessions.
  const w = c.session.demo ? demoWeather.value : null;
  if (w && c.dryTime && c.dryTime > w.rainAt && w.rainAt - mock.now.value < DAY_MS / 2)
    out.push({ msg: `${c.garment.name}預計 ${clock(c.dryTime)} 才乾，但 ${clock(w.rainAt)} 起降雨機率 ${w.rainChance}%，`, action: `建議 ${clock(w.rainAt - 30 * MIN)} 前收進室內` });
  const humi = shownAir.value?.humi;
  if (humi != null && humi > 75)
    out.push({ msg: `室內濕度 ${formatAir(humi)}%，乾燥速度變慢，`, action: '建議開除濕機或電風扇' });
  if (c.clip.issue) out.push({ msg: `${c.clip.name}${c.clip.issue}，`, action: '預測可能不準' });
  return out;
});

// Real clips that saw a hang not confirmed yet (the detection does not run on demo clips): 確認中.
const pendingHangs = computed(() => {
  const busy = new Set(mock.state.sessions.map((s) => s.clipId));
  return dryingState.clips.value.filter((c) => !c.demo && c.pendingHangAt !== null && !busy.has(c.id));
});

// Air box readings older than an hour are hidden instead of shown as if current.
const AIR_SHOW_MAX_MS = 60 * MIN;
const shownAir = computed(() => {
  const a = air.value;
  return a && a.age_ms != null && a.age_ms <= AIR_SHOW_MAX_MS ? a : null;
});
const airTiles = computed(() => [
  { label: '室內溫度', value: shownAir.value?.temp ?? null, unit: '°C' },
  { label: '室內濕度', value: shownAir.value?.humi ?? null, unit: '%' },
]);


// ----- idle state
// Same layout either way: without the demo there is no prediction yet, so each row shows NONE.

const lastRecord = computed(() => {
  const done = mock.state.records.filter((r) => r.outcome === 'dry' && r.actualMin != null).sort((a, b) => b.startedAt - a.startedAt)[0];
  if (!done) return null;
  const g = garmentById(done.garmentId);
  const end = done.startedAt + done.actualMin! * MIN;
  return { name: done.garmentId === null ? UNASSIGNED_GARMENT : g?.name ?? '已刪除的衣物', demo: done.demo, duration: shortDuration(done.actualMin!),
    when: `${dayLabel(done.startedAt)} ${clock(done.startedAt)} 晾出，${clock(end)} 收衣` };
});
const availableClips = computed(() => mock.devices.value.filter((d) => !mock.activeClipIds.value.has(d.id) && mock.clipStatus(d).online).length);
</script>

<style scoped>
.hero { background: var(--sf); border-bottom: 1px solid var(--bd); }
.hero-inner { max-width: 1320px; margin: 0 auto; padding: 36px 24px 24px; display: flex; flex-direction: column; gap: 24px; }
.hero h1 { font-size: 1.75rem; }
.stage { display: flex; flex-wrap: wrap; align-items: center; gap: 40px 64px; min-height: 620px; }
.carousel { flex: 1 1 520px; min-width: 0; position: relative; }
/* Scales with the garment (60 of its 370 units) so the line always runs through the hanger hook. */
.line { position: absolute; left: 0; top: 0; display: block; height: 16.216%; }
.track-wrap { position: relative; overflow: hidden; }
.track { position: relative; display: flex; transition: transform 0.55s cubic-bezier(0.22, 0.8, 0.24, 1); }  /* above the clothesline */
.slide { flex: 0 0 100%; display: flex; justify-content: center; }
.nav-btn { position: absolute; top: 50%; transform: translateY(-50%); width: 52px; height: 52px; border-radius: 50%; border: 1px solid var(--bd2); background: var(--sf); color: var(--tx); display: grid; place-items: center; cursor: pointer; }
.nav-btn.prev { left: 0; } .nav-btn.next { right: 0; }
.nav-btn:disabled { opacity: 0.3; cursor: default; }
.dots { display: flex; justify-content: center; gap: 2px; margin-top: 8px; }
.dots button { width: 44px; height: 44px; border: 0; background: transparent; display: grid; place-items: center; cursor: pointer; }
.dots span { display: block; width: 8px; height: 8px; border-radius: 4px; background: var(--bd2); transition: width 0.3s; }
.dots span.on { width: 28px; background: var(--ac); }

.side { flex: 1 1 420px; min-width: 0; align-self: flex-start; }  /* top-aligned, not centred */
.view { display: flex; flex-direction: column; gap: 32px; }
.actions { display: flex; align-items: center; gap: 12px; }
.more { position: relative; }
.more-btn { gap: 6px; }
.more-btn svg { transition: transform 0.2s; }
/* padding-top bridges the gap so the pointer can move onto the menu without it closing. */
.more-menu { position: absolute; top: 100%; left: 0; z-index: 20; min-width: 100%; padding-top: 6px; display: none; }
.more.open .more-menu { display: flex; flex-direction: column; }
.more.open .more-btn svg { transform: rotate(180deg); }
/* Touch screens keep :hover after a tap, so hover-to-open is only for a real pointer. */
@media (hover: hover) {
  .more:hover .more-menu { display: flex; flex-direction: column; }
  .more:hover .more-btn svg { transform: rotate(180deg); }
}
.more-menu > * { display: flex; align-items: center; min-height: 44px; padding: 0 18px; white-space: nowrap; font: inherit; color: var(--tx); text-align: left; text-decoration: none;
  background: var(--sf); border: 1px solid var(--bd2); border-top-width: 0; cursor: pointer; }
.more-menu > :first-child { border-top-width: 1px; border-radius: 10px 10px 0 0; }
.more-menu > :last-child { border-radius: 0 0 10px 10px; }
.more-menu > :hover, .more-menu > :focus-visible { background: var(--sf2); }
.name-row { display: flex; align-items: center; gap: 12px; min-width: 0; }
.ellipsis { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.btns { display: flex; flex-wrap: wrap; gap: 8px 10px; }
.push { margin-left: auto; }
.name { font-size: 3rem; font-weight: 900; line-height: 1.15; }
.label { display: block; font-size: 0.9375rem; color: var(--mu); }
.label-row { display: flex; align-items: center; gap: 8px; white-space: nowrap; overflow: hidden; }
/* Where the prediction comes from: a small fixed-height tag, so the tile never changes height. */
.src { flex: 0 0 auto; padding: 0 8px; border-radius: 999px; font-size: 0.75rem; line-height: 1.5; color: var(--tx2); border: 1px solid var(--bd2); }
.src--ekf { color: var(--ac); border-color: var(--ac); }
/* Every tile keeps one line and a fixed line height whatever the data is, so switching
   garments never moves the layout (NONE / 無數據 use the same size as real values). */
.tile--dry { display: flex; align-items: center; gap: 8px; }
.tile-main { flex: 1; min-width: 0; }
.tile-more { flex: 0 0 auto; width: 44px; height: 44px; margin-right: -8px; display: grid; place-items: center; border: 0; border-radius: 50%; background: transparent; color: var(--tx2); cursor: pointer; }
.tile-more:hover { background: var(--bg); color: var(--tx); }
.ov-dialog { width: min(440px, calc(100vw - 32px)); margin: auto; padding: 0; border: 1px solid var(--bd2); border-radius: 20px; background: var(--sf); color: var(--tx); }
.ov-dialog--wide { width: min(560px, calc(100vw - 32px)); max-height: calc(100dvh - 32px); }
.ov-dialog::backdrop { background: rgb(0 0 0 / 0.6); }
.ov-dialog-body { display: flex; flex-direction: column; gap: 20px; padding: 24px; }
.ov-dialog-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.ov-dialog-head h2 { font-size: 1.375rem; }
.facts { display: flex; flex-direction: column; gap: 12px; margin: 0; }
.facts div { display: flex; justify-content: space-between; align-items: baseline; gap: 16px; padding: 14px 16px; border-radius: 12px; background: var(--sf2); }
.facts dt { color: var(--mu); }
.facts dd { margin: 0; font-size: 1.25rem; font-weight: 700; text-align: right; }
.no-curve { height: 320px; box-sizing: border-box; overflow: hidden; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; padding: 24px; border-radius: 14px; border: 1px dashed var(--bd2); color: var(--tx2); }
.no-curve p { flex: 1 1 360px; }
.tiles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; }
.tile { padding: 22px 24px; border-radius: 14px; background: var(--sf2); }
.big { display: block; font-size: 2rem; font-weight: 700; line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.big small { font-size: 1.125rem; color: var(--mu); }
.alert-slot { height: 92px; }
.alert { height: 100%; display: flex; align-items: center; gap: 14px; padding: 0 20px; border-radius: 12px; line-height: 1.45; background: var(--wa-soft); border: 1px solid var(--wa-bd); }
.alert svg { flex: 0 0 auto; }
.alert-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.alert.calm { background: transparent; border: 1px dashed var(--bd2); color: var(--mu); }
.alert--notice { width: 100%; font: inherit; color: inherit; text-align: left; cursor: pointer; }
.alert--notice:hover { border-color: var(--wa); }
.more { color: var(--tx2); }

.card-panel { display: flex; flex-direction: column; gap: 20px; padding: 28px; border-radius: 20px; border: 1px solid var(--bd); background: var(--bg); }
.card-panel h2 { font-size: 1.5rem; }
.muted-2 { color: var(--tx2); }
.library { display: flex; flex-direction: column; gap: 8px; max-height: 360px; overflow-y: auto; }
.lib-item { flex: 0 0 auto; display: flex; align-items: center; gap: 14px; min-height: 60px; padding: 8px 16px; border-radius: 12px; border: 1px solid var(--bd); background: var(--sf); text-align: left; cursor: pointer; }
.lib-item.on { border: 2px solid var(--ac); }
.lib-item:disabled { opacity: 0.45; cursor: not-allowed; }
.lib-item i { flex: 0 0 auto; width: 20px; height: 20px; border-radius: 50%; border: 1px solid var(--bd2); }
.lib-text { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.lib-text b { font-size: 1.0625rem; }
.lib-text small { font-size: 0.875rem; color: var(--mu); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag { font-size: 0.875rem; color: var(--tx2); }
.choice { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: 16px 18px; border-radius: 12px; border: 1px solid var(--bd2); background: var(--sf); text-align: left; cursor: pointer; }
.choice:hover { background: var(--sf2); }
.choice strong { font-size: 1.125rem; }
.choice span { font-size: 0.9375rem; color: var(--tx2); }
.choice.warn { border-color: var(--wa-bd); background: transparent; }
.start { align-self: flex-start; }

.idle-intro { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
.idle-title { font-size: 2.25rem; font-weight: 900; line-height: 1.2; }

.more-link { align-self: center; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; font-size: 0.9375rem; color: var(--mu); text-decoration: none; }

.curve-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; }
.curve-head h2 { flex: 1 1 240px; }
.legend { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 24px; font-size: 0.9375rem; color: var(--tx2); }
.legend span { display: inline-flex; align-items: center; gap: 8px; }
.sw { display: inline-block; width: 22px; height: 0; }
.sw.solid { border-top: 3px solid var(--ac); }
.sw.dash { border-top: 3px dashed var(--wa); }
.sw.thr { border-top: 2px dashed var(--mu); }
.curve-scroll { overflow-x: auto; }

.lower { display: flex; flex-wrap: wrap; gap: 24px; }
.grow { flex: 1 1 380px; }
.row-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.row-head a { font-size: 0.9375rem; }
.drying-row { display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: 14px; background: var(--sf2); border: 0; text-align: left; cursor: pointer; }
.drying-row:hover { background: var(--grid); }
.drying-top { display: flex; justify-content: space-between; gap: 12px; font-size: 1.0625rem; font-weight: 700; }
.drying-top small { font-weight: 400; font-size: 0.875rem; }
.last { display: flex; flex-direction: column; gap: 4px; padding: 16px; border-radius: 14px; background: var(--sf2); }
.last-top { display: flex; justify-content: space-between; gap: 12px; font-size: 1.0625rem; font-weight: 700; }
.avail { display: flex; justify-content: space-between; gap: 12px; padding: 16px; border-radius: 14px; border: 1px solid var(--bd); }

/* Desktop: everything above 往下查看更多 fits in one screen. The two columns keep fixed
   positions, the garment scales with the height, and tall panels scroll inside the side. */
@media (min-width: 901px) and (min-height: 600px) {
  .hero-inner {
    height: calc(100dvh - 65px);  /* NavBar: 64px bar + 1px border */
    padding: clamp(12px, 3vh, 36px) 24px 0;
    gap: clamp(6px, 1.6vh, 20px);
  }
  .hero h1 { font-size: clamp(1.375rem, 3.2vh, 1.75rem); }
  .page-head { flex: 0 0 auto; }
  .stage {
    flex: 1 1 auto; min-height: 0;
    display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); align-items: stretch;
    gap: 0 clamp(32px, 4vw, 64px);
  }
  /* Clothesline, garment and dots stay together and are centred in the column. */
  .carousel { display: flex; flex-direction: column; justify-content: center; min-height: 0; container-type: inline-size; }
  /* Never taller than the column can show at 300:370, so the garment is not squeezed sideways. */
  .track-wrap { flex: 0 1 min(600px, 123.33cqw); min-height: 0; }
  .track, .slide { height: 100%; }
  .slide { align-items: flex-start; }
  .track-wrap :deep(.garment) { width: auto; max-width: 100%; height: 100%; aspect-ratio: 300 / 370; }
  .dots { flex: 0 0 auto; margin-top: 0; }
  .dots button { height: 36px; }
  .side { align-self: stretch; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }  /* full height so tall panels scroll inside */
  .view { gap: clamp(12px, 3vh, 36px); }
  .actions .ui-btn { min-height: clamp(36px, 5vh, 44px); }
  .name { font-size: clamp(1.75rem, 4.6vh, 3rem); }
  .tiles { gap: clamp(10px, 1.8vh, 16px); }
  .tile { padding: clamp(10px, 2vh, 22px) 24px; }
  .big { font-size: clamp(1.375rem, 3.4vh, 2rem); }
  .alert-slot { height: clamp(56px, 7vh, 92px); }
  .alert { padding: 6px 20px; }
  .card-panel { padding: clamp(16px, 2.6vh, 28px); gap: clamp(10px, 2vh, 20px); }
  .idle-title { font-size: clamp(1.625rem, 4.4vh, 2.25rem); }
  .more-link { flex: 0 0 auto; min-height: 36px; }
}

/* Short laptop screens: tighter still, so a two-line alert fits too. */
@media (min-width: 901px) and (min-height: 600px) and (max-height: 780px) {
  .view { gap: clamp(10px, 2vh, 16px); }
  .tile { padding: clamp(8px, 1.4vh, 12px) 20px; }
  .alert { font-size: 0.9375rem; line-height: 1.35; }
}

/* Phones scroll naturally, so the 往下查看更多 hint is only for desktop. */
@media (max-width: 900px) {
  .more-link { display: none; }
}

/* Phones: one column, the status and its numbers within the first screen. The garment shrinks
   (the clothesline scales with it), tiles and type get tighter, buttons share the width. */
@media (max-width: 640px) {
  .hero-inner { padding: 20px 16px 16px; gap: 16px; }
  .hero h1 { font-size: 1.25rem; }
  .stage { min-height: 0; gap: 16px; }
  .track-wrap :deep(.garment) { max-width: min(220px, 58vw); }
  .stage--idle .track-wrap :deep(.garment) { max-width: 150px; }
  .dots { margin-top: 0; }
  .nav-btn { width: 44px; height: 44px; }
  .view { gap: 20px; }
  .name { font-size: 1.75rem; }
  .idle-intro { gap: 10px; }
  .idle-title { font-size: 1.5rem; }
  .idle-intro .ui-btn { align-self: stretch; justify-content: center; }
  .tiles { gap: 10px; }
  .tile { padding: 14px 16px; }
  .label { font-size: 0.8125rem; }
  .big { font-size: 1.5rem; }
  .big small { font-size: 0.875rem; }
  .actions > * { flex: 1 1 0; }
  .actions .ui-btn { width: 100%; justify-content: center; }
  .alert-slot { height: auto; min-height: 64px; }
  .alert { padding: 12px 16px; font-size: 0.9375rem; }
  .card-panel { padding: 20px; }
  .card-panel h2 { font-size: 1.25rem; }
}
</style>

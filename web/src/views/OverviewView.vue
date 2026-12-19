<template>
  <div class="overview">
    <section class="hero" aria-label="晾衣狀態" :style="{ '--ink': sky.ink, '--ink-glow': sky.glow, '--chip': sky.chip, '--chip-hover': sky.chipHover, '--chip-bd': sky.chipBd }">
      <div class="hero-inner">
        <div class="page-head">
          <div class="title-row">
            <h1>{{ items.length ? `晾衣中 · ${items.length} 件` : pendingHangs.length ? '確認中' : '今天的晾衣狀況' }}</h1>
            <router-link v-if="items.length" to="/start" class="ui-btn head-btn add-btn" title="新增晾衣事件">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" /></svg>
              <span>新增</span>
            </router-link>
            <router-link to="/claim" class="ui-btn head-btn add-btn" title="掃描衣夾上的 QR code 新增衣夾">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 5v14M5 12h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" /></svg>
              <span>新增衣夾</span>
            </router-link>
          </div>
          <!-- 開發者模式: look at the sky in other weather / times of day (only this view; nothing is saved) -->
          <div v-if="devMode" class="sky-preview" aria-label="預覽天空背景">
            <select v-model="skyWeatherPick" aria-label="預覽天氣"><option :value="null">天氣：自動</option><option value="sun">晴</option><option value="cloud">陰</option><option value="rain">雨</option></select>
            <select v-model="skyPartPick" aria-label="預覽時段"><option :value="null">時段：自動</option><option value="dawn">清晨</option><option value="day">白天</option><option value="dusk">傍晚</option><option value="night">晚上</option></select>
          </div>
        </div>
        <p v-if="mock.actionError.value || mock.loadError.value" class="ui-note ui-note--error" role="alert">{{ mock.actionError.value || mock.loadError.value }}</p>

        <!-- ===== someone is drying ===== -->
        <div v-if="items.length && cur" class="stage">
          <div class="garment-col">
          <div class="carousel">
            <HomeSky class="carousel-sky" backdrop :part="part" :weather="skyWeather" :dryness="null" uid="overview" />
            <div class="ground" aria-hidden="true" :style="{ background: SKY[part].grass }"></div>
            <div class="track-wrap">
              <svg class="line" aria-hidden="true" width="100%" height="60" viewBox="0 0 100 60" preserveAspectRatio="none"><path d="M0,15 Q50,30 100,15" fill="none" stroke="rgb(0 0 0 / 0.35)" stroke-width="5" vector-effect="non-scaling-stroke" /><path d="M0,15 Q50,30 100,15" fill="none" stroke="#FFFFFF" stroke-width="2.5" vector-effect="non-scaling-stroke" /></svg>
              <div class="track-clip">
                <div class="track" :style="{ transform: `translateX(-${idx * 100}%)` }">
                  <div v-for="(item, i) in items" :key="item.session.id" class="slide" :aria-hidden="i !== idx">
                    <GarmentFigure :uid="item.session.id" rope="#FFFFFF" :garment="item.garment"
                      :moist="item.moist" :label="item.moist == null ? item.garment.name : `${item.garment.name}，剩餘水分 ${item.moist}%`" />
                  </div>
                </div>
              </div>
            </div>
            <template v-if="items.length > 1">
              <button type="button" class="nav-btn prev" aria-label="上一件" :disabled="idx === 0" @click="go(idx - 1)"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M15 5l-7 7 7 7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
              <button type="button" class="nav-btn next" aria-label="下一件" :disabled="idx === items.length - 1" @click="go(idx + 1)"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" /></svg></button>
            </template>
          </div>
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
                <div class="head-actions">
                  <router-link :to="`/sessions/${cur.session.id}`" class="ui-btn head-btn">查看紀錄</router-link>
                  <div ref="moreEl" class="more" :class="{ open: moreOpen }">
                    <button type="button" class="ui-btn head-btn more-btn" aria-label="更多" title="更多" aria-haspopup="menu" :aria-expanded="moreOpen" @click="moreOpen = !moreOpen">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="5" cy="12" r="1.8" fill="currentColor" /><circle cx="12" cy="12" r="1.8" fill="currentColor" /><circle cx="19" cy="12" r="1.8" fill="currentColor" /></svg>
                    </button>
                    <div class="more-menu" role="menu" @click="moreOpen = false">
                      <button type="button" role="menuitem" @click="swapDialog?.showModal()">{{ cur.unassigned ? '選擇衣物' : '更換衣物' }}</button>
                      <router-link v-if="!cur.unassigned" role="menuitem" :to="`/garments/${cur.garment.id}`">衣物資訊</router-link>
                      <router-link role="menuitem" :to="`/clips/${cur.clip.id}`">衣夾狀況</router-link>
                      <button type="button" role="menuitem" @click="boxDialog?.showModal()">更換空氣盒子</button>
                      <button type="button" role="menuitem" class="menu-end" @click="panel = 'end'">結束晾衣</button>
                    </div>
                  </div>
                </div>
              </div>
              <!-- The three things that matter: when it will be dry, how far it is, and what needs attention. -->
              <div class="eta-card">
                <div class="eta-top">
                  <span class="tile-main">
                    <span class="label label-row">預計乾燥時間<span v-if="!cur.session.demo" class="src" :class="`src--${cur.source}`">{{ cur.sourceText }}</span></span>
                    <span class="num eta">{{ cur.dryText }}</span>
                  </span>
                  <button type="button" class="tile-more" aria-label="查看剩餘時間與已晾時間" title="剩餘時間、已晾時間" @click="timeDialog?.showModal()">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M9 5l7 7-7 7" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" /></svg>
                  </button>
                </div>
                <DryBlocks :percent="cur.dryness ?? 0" :label="cur.blockLabel" :right="cur.blockRemain" />
              </div>
              <div class="air-card" aria-label="室內環境（空氣盒子）">
                <div v-for="t in airTiles" :key="t.label" class="air-cell">
                  <span class="label">{{ t.label }}</span>
                  <b v-if="t.value != null" class="num">{{ formatAir(t.value) }}<small> {{ t.unit }}</small></b><b v-else class="air-none">無數據</b>
                </div>
              </div>
              <div v-if="alerts.length" role="status" aria-live="polite" class="alert-slot">
                <component :is="alerts[0].open ? 'button' : 'div'" v-if="alerts.length" :type="alerts[0].open ? 'button' : undefined"
                  class="alert" :class="{ 'alert--notice': alerts[0].open }" @click="alerts[0].open?.()">
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z" :stroke="palette.wa" stroke-width="2" stroke-linejoin="round" /><path d="M12 10v5M12 18h.01" :stroke="palette.wa" stroke-width="2" stroke-linecap="round" /></svg>
                  <span class="alert-text">{{ alerts[0].msg }}<strong class="wa-tx">{{ alerts[0].action }}</strong><span v-if="alerts.length > 1" class="more">（另有 {{ alerts.length - 1 }} 則提醒）</span></span>
                </component>
              </div>
              <WeatherNow :now="mock.now.value" :eta="cur.dryTime" :latest="cur.high" :forecast="false" />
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
            <HomeSky class="carousel-sky" backdrop :part="part" :weather="skyWeather" :dryness="null" uid="overview" />
            <div class="ground" aria-hidden="true" :style="{ background: SKY[part].grass }"></div>
            <div class="track-wrap">
              <svg class="line" aria-hidden="true" width="100%" height="60" viewBox="0 0 100 60" preserveAspectRatio="none"><path d="M0,15 Q50,30 100,15" fill="none" stroke="rgb(0 0 0 / 0.35)" stroke-width="5" vector-effect="non-scaling-stroke" /><path d="M0,15 Q50,30 100,15" fill="none" stroke="#FFFFFF" stroke-width="2.5" vector-effect="non-scaling-stroke" /></svg>
              <GarmentFigure uid="idle" rope="#FFFFFF" :garment="null" />
            </div>
          </div>
          <div class="side view">
            <!-- A hang the clip saw in its first 40 minutes (clips.pending_hang_at): recording, not a session yet. -->
            <div v-if="pendingHangs.length" class="idle-intro">
              <h2 class="idle-title">偵測到掛上衣服，確認中</h2>
              <p class="muted-2">{{ pendingHangs[0].name }} 從 {{ clock(pendingHangs[0].pendingHangAt!) }} 開始記錄。前 40 分鐘在確認是不是濕衣服，確認後會自動開始晾衣；知道是哪件衣物的話，現在選好就直接開始（從 {{ clock(pendingHangs[0].pendingHangAt!) }} 算起）。</p>
              <router-link :to="{ path: '/start', query: { clip: pendingHangs[0].id } }" class="ui-btn ui-btn--primary ui-btn--lg">選擇衣物並開始</router-link>
            </div>
            <div v-else class="idle-intro">
              <h2 class="idle-title">目前沒有在晾的衣服</h2>
              <p class="muted-2">掛上濕衣服，衣夾就會自動開始記錄並判斷什麼時候乾；也可以手動選衣夾和衣物開始晾衣。</p>
              <router-link to="/start" class="ui-btn ui-btn--primary ui-btn--lg">開始晾衣</router-link>
            </div>
            <div class="air-card" aria-label="室內環境（空氣盒子）">
              <div v-for="t in airTiles" :key="t.label" class="air-cell">
                <span class="label">{{ t.label }}</span>
                <b v-if="t.value != null" class="num">{{ formatAir(t.value) }}<small> {{ t.unit }}</small></b><b v-else class="air-none">無數據</b>
              </div>
            </div>
            <WeatherNow :now="mock.now.value" show-problem />
            <!-- Drying notices (e.g. a record that ended by itself) also show while nothing is drying. -->
            <div v-if="idleAlerts.length" role="status" aria-live="polite" class="alert-slot">
              <button type="button" class="alert alert--notice" @click="idleAlerts[0].open()">
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M12 3 2 21h20L12 3Z" :stroke="palette.wa" stroke-width="2" stroke-linejoin="round" /><path d="M12 10v5M12 18h.01" :stroke="palette.wa" stroke-width="2" stroke-linecap="round" /></svg>
                <span class="alert-text">{{ idleAlerts[0].msg }}<strong class="wa-tx">{{ idleAlerts[0].action }}</strong><span v-if="idleAlerts.length > 1" class="more">（另有 {{ idleAlerts.length - 1 }} 則提醒）</span></span>
              </button>
            </div>
          </div>
        </div>

        <a href="#more" class="more-link">往下查看更多<svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true"><path d="M6 9l6 6 6-6" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" /></svg></a>
      </div>
    </section>

    <div id="more" class="page">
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

      <p v-if="mock.demoEnabled.value" class="demo-note">標了「示範」的衣物與晾衣是示範資料，剩餘水分與降雨時間為模擬；戶外溫濕度來自氣象署。實體衣夾的晾衣、衣物與紀錄是實際資料：{{ realNote }}空氣盒子溫濕度為實際資料。可在設定關閉示範資料。</p>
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
          <div v-if="cur.low != null && cur.high != null"><dt>最早／最晚</dt><dd class="num">{{ clock(cur.low) }} ～ {{ clock(cur.high) }}</dd></div>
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
        <p v-if="cur.unassigned" class="muted-2">這次晾衣還沒指定衣物。選擇晾的是哪件衣物，就會依這件衣物更新預計乾燥時間；開始時間和感測資料都會保留。</p>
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
import DemoTag from '../components/clothes/DemoTag.vue';
import AirboxSelect from '../components/clothes/AirboxSelect.vue';
import { SHAPES, UNASSIGNED_GARMENT } from '../constants/garments';
import { useTheme } from '../composables/useTheme';
import { dryingState } from '../composables/useDrying';
import { useClothesLive } from '../composables/useClothesData';
import { dryAt, moistureAt, useClothesMock } from '../composables/useClothesMock';
import { liveView } from '../composables/usePrediction';
import { noticeLink, noticeText, useNotices, type Notice } from '../composables/useNotices';
import type { Garment } from '../composables/useDrying';
import { useSettings } from '../composables/useSettings';
import WeatherNow from '../components/home/WeatherNow.vue';
import HomeSky, { type SkyWeather } from '../components/home/HomeSky.vue';
import { SKY } from '../components/home/sky';
import DryBlocks from '../components/home/DryBlocks.vue';
import { useWeatherNow } from '../composables/useWeatherNow';
import { observedCategory } from '../utils/weatherIcon';
import { dayPart, errorRatios, etaRange, roughMinutes, type DayPart } from '../utils/dryingDay';
import { useDevMode } from '../composables/useDevMode';

// 開發者模式 only: preview the sky in another weather / time of day. Module level, so it stays while you move
// between pages, and is gone after a reload.
const skyWeatherPick = ref<SkyWeather | null>(null);
const skyPartPick = ref<DayPart | null>(null);
import { DAY_MS, clock, dayLabel, formatAir, minutesText, shortDuration } from '../utils/format';

const { palette } = useTheme();
const { air } = useClothesLive();
const mock = useClothesMock();
const { weather: demoWeather, busyGarmentIds, dryCount, garmentById, clipById } = mock;
const MIN = 60000;
const { settings } = useSettings();

// The sky behind the page follows the time of day and the weather (the same data as the weather card).
const { outdoor, nowSlot, rainingNow } = useWeatherNow(computed(() => mock.now.value));
const { devMode } = useDevMode();
const part = computed(() => skyPartPick.value ?? dayPart(mock.now.value));
// The controls drawn on the sky card (‹ › and the dots) follow the sky, not the page theme: a soft slate on the
// light dawn / day sky, a soft pale grey-blue on dusk / night. The clothesline is always white, the hanger and
// the garment's outline always near-black.
const sky = computed(() => part.value === 'dawn' || part.value === 'day'
  ? { ink: '#22384C', glow: 'rgb(255 255 255 / 0.4)',
      chip: 'rgb(255 255 255 / 0.4)', chipHover: 'rgb(255 255 255 / 0.62)', chipBd: 'rgb(34 56 76 / 0.22)' }
  : { ink: '#DCE4EE', glow: 'rgb(0 0 0 / 0.35)',
      chip: 'rgb(24 34 50 / 0.45)', chipHover: 'rgb(44 58 80 / 0.62)', chipBd: 'rgb(220 228 238 / 0.22)' });
const skyWeather = computed<SkyWeather>(() => {
  if (skyWeatherPick.value) return skyWeatherPick.value;
  if (rainingNow.value) return 'rain';
  const c = observedCategory(outdoor.value?.weather, nowSlot.value);
  return c === 'rain' || c === 'thunder' ? 'rain' : c === 'sunny' ? 'sun' : c ? 'cloud' : 'sun';
});

// How far past estimates were off, and how long past clothes took (same kind: real or demo), for the
// earliest / latest range and for sessions without a garment (no estimate of their own).
function ratiosFor(demo: boolean) {
  return errorRatios(mock.state.records.filter((r) => r.demo === demo && r.outcome === 'dry' && r.actualMin != null && r.predictedMin != null)
    .map((r) => ({ estimated: r.predictedMin!, actual: r.actualMin! })));
}
function roughFor(demo: boolean) {
  return roughMinutes(mock.state.records.filter((r) => r.demo === demo && r.outcome === 'dry' && r.actualMin != null).map((r) => r.actualMin!));
}
function remainShort(eta: number) {
  const min = Math.round((eta - mock.now.value) / MIN);
  if (min <= 0) return '快乾了';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `還要 ${h} 小時 ${m} 分` : `還要 ${m} 分`;
}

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
  // Earliest / latest around the drying time; with no estimate at all (no garment picked) a rough time
  // from how long past clothes took.
  let low: number | null = null, high: number | null = null, rough = false;
  if (!done) {
    if (dryTime !== null) {
      const ratios = ratiosFor(session.demo);
      const range = ratios && etaRange(dryTime, t, ratios);
      if (range) ({ low, high } = range);
    } else {
      const r = roughFor(session.demo);
      if (r) {
        dryTime = session.startedAt + r.mid * MIN; low = session.startedAt + r.low * MIN; high = session.startedAt + r.high * MIN;
        rough = true; source = 'rough'; sourceText = '通用估計';
        overdue = !almost && dryTime <= t;
      }
    }
  }
  // Dryness for the ten blocks: the prediction's remaining moisture, else the share of the expected time passed.
  const byTime = !done && moist == null && dryTime !== null && dryTime > session.startedAt;
  const dryness = done ? 100 : moist != null ? 100 - moist
    : byTime ? Math.min(99, Math.max(0, Math.round(((t - session.startedAt) / (dryTime! - session.startedAt)) * 100))) : null;
  const blockLabel = done ? '已乾' : almost ? '差不多乾了' : dryness === null ? (collecting ? '收集資料中…' : '還不知道幾點會乾')
    : byTime || estimated || rough ? '乾燥中（估計）' : '乾燥中…';
  // The bar is also the remaining moisture (it used to be a tile of its own); an estimate says so.
  const blockRemain = done || dryTime === null ? '' : overdue ? '已超過預計時間'
    : `${remainShort(dryTime)}${byTime || estimated || rough ? '（估計）' : ''}`;
  return [{
    session, garment, clip, unassigned, moist, dryTime, estimated, collecting, source, sourceText, low, high, dryness, blockLabel, blockRemain,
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

const realNote = computed(() => settings.prediction_enabled
  ? '預計乾燥時間與剩餘水分由預測服務依重量即時更新，預測服務沒有資料時用這件衣物過去的乾燥時間估算。'
  : '即時預測已關閉，預計乾燥時間依這件衣物過去的乾燥時間估算（第一次晾用材質預設值）。');

// Drying notices (useNotices.ts) come first; a click opens what they are about and marks them read.
const { notices, markRead } = useNotices();
const noticeAlerts = computed(() => notices.value.map((n) => ({ ...noticeText(n), open: () => openNotice(n) })));
const idleAlerts = noticeAlerts;
function openNotice(n: Notice) {
  void markRead(n.id);
  void router.push(noticeLink(n));
}
const alerts = computed(() => {
  const c = cur.value;
  if (!c) return [];
  const out: { msg: string; action: string; open?: () => void }[] = [...noticeAlerts.value];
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
  { label: '室內溫度', short: '溫度', value: shownAir.value?.temp ?? null, unit: '°C' },
  { label: '室內濕度', short: '濕度', value: shownAir.value?.humi ?? null, unit: '%' },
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
/* The sky (HomeSky, backdrop) is only the background of the garment card (.carousel); the heading and the
   information column sit on the plain page colour. */
.hero { position: relative; background: var(--bg); overflow: hidden; overflow: clip; }
.hero-inner { max-width: 1320px; margin: 0 auto; padding: 36px 24px 24px; display: flex; flex-direction: column; gap: 24px; }
.hero h1 { font-size: 1.75rem; }
.title-row { display: flex; align-items: center; gap: 12px; min-width: 0; }
/* 新增: the same small outlined button as 查看紀錄 (head-btn), an icon and a short word. */
.add-btn { flex: 0 0 auto; gap: 6px; padding: 0 14px 0 10px; }
.sky-preview { display: flex; gap: 8px; }
.sky-preview select { min-height: 36px; padding: 0 10px; border-radius: 10px; font: inherit; font-size: 0.875rem; cursor: pointer;
  border: 1px solid color-mix(in srgb, var(--tx) 28%, var(--sf)); color: var(--tx); background: transparent; }
.sky-preview option { color: var(--tx); background: var(--sf); }
.title-row h1 { margin: 0; }  /* centred on the button beside it */
.stage { display: flex; flex-wrap: wrap; align-items: center; gap: 40px 64px; min-height: 620px; }
/* The garment card: the sky behind (z-index -1 in its own stacking context), clipped to rounded corners. */
.carousel { flex: 1 1 520px; min-width: 0; position: relative; isolation: isolate; border-radius: 24px; overflow: hidden; overflow: clip;
  padding: 28px 16px 8px; }
.carousel-sky { z-index: -1; will-change: transform; }  /* its own layer: the sky repaints every frame */
/* Green ground along the bottom of the card, like the simple home page had (colour from the time of day). */
.ground { position: absolute; z-index: -1; left: -15%; right: -15%; bottom: 0; height: 20%; border-radius: 50% 50% 0 0 / 36px 36px 0 0;
  transition: background-color 0.6s ease; pointer-events: none; }
/* Lines that must read on any sky: dark lines (hanger, garment outline) get a thin pale halo outside them, the
   white clothesline sits on a soft dark casing. The usual double-outline ("halo" / "casing") way. */
/* Scales with the garment (60 of its 370 units) so the line always runs through the hanger hook. */
/* The clothesline runs across the whole screen (the hero clips it): 100vw past each side of the garment
   column, so its lowest point, where the hanger hook is, stays at the column's centre. */
/* Behind the garment; GarmentFigure draws the piece inside the hook itself (rope), between the hook's back
   and front halves, so the garment hangs on the line instead of sitting on it. */
.line { position: absolute; left: -100vw; top: 1.216%;  /* lowest point at ROPE_Y: (27 − 22.5) / 370 of the garment */ display: block; width: calc(100% + 200vw); height: 16.216%; pointer-events: none; }
.track-wrap { position: relative; }
.track-clip { overflow: hidden; }
.track { position: relative; display: flex; transition: transform 0.55s cubic-bezier(0.22, 0.8, 0.24, 1); }
.slide { flex: 0 0 100%; display: flex; justify-content: center; }
.nav-btn { position: absolute; top: 50%; transform: translateY(-50%); width: 52px; height: 52px; border-radius: 50%; border: 1px solid var(--chip-bd); background: var(--chip); color: var(--ink); display: grid; place-items: center; cursor: pointer;
  transition: background-color 0.2s ease, opacity 0.2s ease; }
.nav-btn.prev { left: 16px; } .nav-btn.next { right: 16px; }
.nav-btn:disabled { opacity: 0.3; cursor: default; }
.nav-btn:not(:disabled):hover { background: var(--chip-hover); }
/* The garment card and, under it (outside the sky), the dots. */
.garment-col { flex: 1 1 520px; min-width: 0; display: flex; flex-direction: column; }
.garment-col > .carousel { flex: 0 0 auto; }
.dots { display: flex; justify-content: center; gap: 2px; margin-top: 4px; }
.dots button { width: 44px; height: 44px; border: 0; background: transparent; display: grid; place-items: center; cursor: pointer; }
.dots span { display: block; width: 8px; height: 8px; border-radius: 4px; background: var(--bd2); transition: width 0.3s; }
.dots span.on { width: 28px; background: var(--water); }
.lower .ui-bar > span { background: var(--water); }  /* the same water blue as the blocks above */

.side { position: relative; z-index: 1; flex: 1 1 420px; min-width: 0; align-self: flex-start; }  /* plain column on the page colour, top-aligned */
.view { display: flex; flex-direction: column; gap: 32px; }
/* Compact actions beside the name: 查看紀錄 and a ⋯ menu (結束晾衣 is its last item; drying also ends by itself). */
.head-actions { flex: 0 0 auto; margin-left: auto; display: flex; align-items: center; gap: 8px; }
.head-btn { min-height: 36px; padding: 0 14px; font-size: 0.9375rem; border-color: color-mix(in srgb, var(--tx) 28%, var(--sf)); }
.more-btn.head-btn { width: 36px; padding: 0; justify-content: center; }
/* Hover tint as a layer that only fades its opacity, so the browser never repaints the button (a repainting
   background-color fade made Brave show stray one-frame flashes of the old colour, seen in a screen recording). */
.head-btn { position: relative; isolation: isolate; background: none !important; transition: border-color 0.2s ease; }
.head-btn::before { content: ''; position: absolute; inset: 0; z-index: -1; border-radius: inherit; pointer-events: none;
  background: color-mix(in srgb, var(--tx) 10%, transparent); opacity: 0; transition: opacity 0.2s ease; will-change: opacity; }
.head-btn:hover::before, .more.open .head-btn::before { opacity: 1; }
@media (prefers-reduced-motion: reduce) { .head-btn::before { transition: none; } }
.menu-end { color: var(--wa-tx) !important; }
.more { position: relative; }
/* padding-top bridges the gap so the pointer can move onto the menu without it closing. */
.more-menu { position: absolute; top: 100%; right: 0; z-index: 20; min-width: 168px; padding-top: 6px; display: flex; flex-direction: column;
  opacity: 0; visibility: hidden; transform: translateY(-6px); pointer-events: none;
  transition: opacity 0.18s ease, transform 0.18s ease, visibility 0s linear 0.18s; }
.more.open .more-menu { opacity: 1; visibility: visible; transform: none; pointer-events: auto; transition: opacity 0.18s ease, transform 0.18s ease, visibility 0s; }
/* Touch screens keep :hover after a tap, so hover-to-open is only for a real pointer. */
@media (hover: hover) {
  .more:hover .more-menu { opacity: 1; visibility: visible; transform: none; pointer-events: auto; transition: opacity 0.18s ease, transform 0.18s ease, visibility 0s; }
}
.more-menu > * { display: flex; align-items: center; min-height: 44px; padding: 0 18px; white-space: nowrap; font: inherit; color: var(--tx); text-align: left; text-decoration: none;
  background: var(--sf); border: 1px solid var(--bd2); border-top-width: 0; cursor: pointer; }
.more-menu > :first-child { border-top-width: 1px; border-radius: 10px 10px 0 0; }
.more-menu > :last-child { border-radius: 0 0 10px 10px; }
.more-menu > * { transition: background-color 0.2s ease; }
.more-menu > :hover, .more-menu > :focus-visible { background: var(--sf2); }
@media (prefers-reduced-motion: reduce) { .more-menu, .more-menu > * { transition: none !important; } }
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
.eta-top { display: flex; align-items: center; gap: 8px; }
.tile-main { flex: 1; min-width: 0; container-type: inline-size; }
/* No room for the source tag next to the label: leave it out rather than cut it in half. */
@container (max-width: 175px) { .src { display: none; } }
.tile-more { flex: 0 0 auto; width: 44px; height: 44px; margin-right: -8px; display: grid; place-items: center; border: 0; border-radius: 50%; background: var(--bg-clear); color: var(--tx2); cursor: pointer; }
.tile-more { transition: background-color 0.2s ease, color 0.2s ease; }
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
/* The main card: the drying time large, and the ten blocks (dryness = 100 − remaining moisture) under it. */
.eta-card, .air-card { background: var(--sf2); box-shadow: inset 0 0 0 1px var(--card-line); }
.hero { --card-line: var(--bd2); }  /* the same quiet outline as the rest of the page, not a bright line */
.eta-card { display: flex; flex-direction: column; gap: 16px; padding: 20px 24px; border-radius: 16px; }
.eta { display: block; font-size: 3rem; font-weight: 800; line-height: 1.1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
/* Indoor air (the air box beside the clothes): one small card, two cells. Same height with or without data. */
.air-card { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 12px 20px; border-radius: 14px; }
.air-cell { display: flex; align-items: baseline; justify-content: space-between; gap: 12px; min-width: 0; white-space: nowrap; }
.air-cell + .air-cell { margin-left: 20px; padding-left: 20px; border-left: 1px solid var(--bd); }
.air-cell b { font-size: 1.25rem; line-height: 1.3; }
.air-cell small { font-size: 0.8125rem; font-weight: 400; color: var(--mu); }
.air-cell .air-none { font-size: 1rem; font-weight: 400; color: var(--mu); }
.alert-slot { height: 92px; }
.alert { height: 100%; display: flex; align-items: center; gap: 14px; padding: 0 20px; border-radius: 12px; line-height: 1.45; background: var(--wa-soft); border: 1px solid var(--wa-bd); }
.alert svg { flex: 0 0 auto; }
.alert-text { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
.alert--notice { width: 100%; font: inherit; color: inherit; text-align: left; cursor: pointer; }
.alert--notice { transition: border-color 0.2s ease; }
.alert--notice:hover { border-color: var(--wa); }
.alert-text .more { color: var(--tx2); }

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
.choice { transition: background-color 0.2s ease; }
.choice:hover { background: var(--sf2); }
.choice strong { font-size: 1.125rem; }
.choice span { font-size: 0.9375rem; color: var(--tx2); }
.choice.warn { border-color: var(--wa-bd); background: transparent; }
.start { align-self: flex-start; }

.idle-intro { display: flex; flex-direction: column; align-items: flex-start; gap: 14px; }
.idle-title { font-size: 2.25rem; font-weight: 900; line-height: 1.2; }

.more-link { align-self: center; display: inline-flex; align-items: center; gap: 8px; min-height: 44px; padding: 0 16px; font-size: 0.9375rem; color: var(--tx2); text-decoration: none; }

.lower { display: flex; flex-wrap: wrap; gap: 24px; }
.grow { flex: 1 1 380px; }
.row-head { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
.row-head a { font-size: 0.9375rem; }
.drying-row { display: flex; flex-direction: column; gap: 10px; padding: 16px; border-radius: 14px; background: var(--sf2); border: 0; text-align: left; cursor: pointer; }
.drying-row { transition: background-color 0.2s ease; }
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
    height: calc(100dvh - 64px);  /* NavBar: 64px bar (the hero's own top padding lies under it) */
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
  .track-wrap { flex: 0 1 min(600px, 123.33cqw); min-height: 0; }  /* the garment keeps its usual size, centred in the card */
  .track-clip, .track, .slide { height: 100%; }
  .slide { align-items: flex-start; }
  .track-wrap :deep(.garment) { width: auto; max-width: 100%; height: 100%; aspect-ratio: 300 / 370; }
  .dots { flex: 0 0 auto; margin-top: clamp(8px, 1.4vh, 14px); }
  .dots button { height: 32px; }
  .carousel { padding-bottom: 0; margin-bottom: clamp(12px, 2.4vh, 24px); }
  .garment-col { min-height: 0; margin-bottom: clamp(4px, 1vh, 12px); }
  .garment-col > .carousel { flex: 1 1 auto; min-height: 0; margin-bottom: 0; }
  .side { scrollbar-width: thin; align-self: stretch; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; padding: 0 4px 0 0; margin-bottom: clamp(12px, 2.4vh, 24px); }  /* full height so tall panels scroll inside */
  .view { gap: clamp(10px, 2.1vh, 32px); }
  .name { font-size: clamp(1.75rem, 4.6vh, 3rem); }
  .eta-card { padding: clamp(12px, 2.2vh, 22px) 24px; gap: clamp(10px, 1.8vh, 16px); }
  .eta { font-size: clamp(2.25rem, 5.6vh, 3.25rem); }
  .alert-slot { height: clamp(56px, 7vh, 92px); }
  .alert { padding: 6px 20px; }
  .card-panel { padding: clamp(16px, 2.6vh, 28px); gap: clamp(10px, 2vh, 20px); }
  .idle-title { font-size: clamp(1.625rem, 4.4vh, 2.25rem); }
  .more-link { flex: 0 0 auto; min-height: 36px; }
}

/* Short laptop screens: tighter still, so a two-line alert fits too. */
@media (min-width: 901px) and (min-height: 600px) and (max-height: 780px) {
  .view { gap: clamp(10px, 2vh, 16px); }
  .eta-card { padding: 12px 20px; }
  .alert { font-size: 0.9375rem; line-height: 1.35; }
}

/* Tablets and phones scroll naturally (no 往下查看更多 hint): the sky is a picture at the top of the page with
   the garment on it, and the information sheet starts at its bottom edge and runs to the full width. */
@media (max-width: 900px) {
  .hero { --pad: 24px; --top: 36px; --gap: 24px; }
  .more-link { display: none; }
  /* One grid column: heading, (error note), the garment card, then the information. */
  /* At least one screen tall (the 晾衣中 section never shows in the first screen); the garment row takes what
     is left and the garment is sized by the screen height, so the information fits below it. */
  .hero-inner { display: grid; grid-template-columns: minmax(0, 1fr); grid-template-rows: auto auto minmax(0, 1fr) auto; gap: 0;
    padding: var(--top) var(--pad) 0; min-height: calc(100dvh - 64px); }  /* border-box: includes its top padding */
  .stage { display: contents; }
  .page-head { grid-row: 1; grid-column: 1; margin-bottom: var(--gap); }
  .hero-inner > .ui-note { grid-row: 2; grid-column: 1; margin-bottom: var(--gap); }
  /* The card takes whatever height the first screen has left (the grid row is 1fr inside a screen-tall hero)
     and the garment fills it, down into the ground. */
  .carousel, .garment-col { grid-row: 3; grid-column: 1; margin-bottom: var(--gap); }
  .garment-col > .carousel { margin-bottom: 0; }
  .garment-col > .carousel { flex: 1 1 auto; }
  /* contain: size, so the garment does not push the card taller than the space left: the card sizes the garment. */
  .carousel { contain: size; min-height: 200px; max-height: 520px; padding: 12px 8px 0; border-radius: 20px; display: flex; flex-direction: column; }
  .track-wrap { flex: 1 1 auto; min-height: 0; }
  .track-clip, .track, .slide { height: 100%; }
  .slide { align-items: flex-start; }
  .track-wrap :deep(.garment) { width: auto; max-width: 100%; height: 100%; aspect-ratio: 300 / 370; }
  .stage--idle .carousel { max-height: 360px; }
  .side { grid-row: 4; grid-column: 1; align-self: stretch; margin: 0; padding: 0 0 28px; }
}

/* Phones: one column, the status and its numbers within the first screen. The garment shrinks
   (the clothesline scales with it), tiles and type get tighter, buttons share the width. */
@media (max-width: 640px) {
  .hero { --pad: 16px; --top: 16px; --gap: 12px; }
  .hero h1 { font-size: 1.25rem; }
  .dots { margin-top: 10px; }
  .dots button { height: 28px; }
  .nav-btn { width: 44px; height: 44px; }
  .view { gap: 14px; }
  .name { font-size: 1.5rem; }
  .side { padding-bottom: 20px; }
  .idle-intro { gap: 10px; }
  .idle-title { font-size: 1.5rem; }
  .idle-intro .ui-btn { align-self: stretch; justify-content: center; }
  .eta-card { padding: 16px; gap: 12px; }
  .eta { font-size: 2.25rem; }
  .label { font-size: 0.8125rem; }
  .air-card { padding: 10px 16px; }
  .air-cell + .air-cell { margin-left: 12px; padding-left: 12px; }
  .head-btn { padding: 0 10px; }
  .alert-slot { height: auto; min-height: 64px; }
  .alert { padding: 12px 16px; font-size: 0.9375rem; }
  .card-panel { padding: 20px; }
  .card-panel h2 { font-size: 1.25rem; }
}

/* Short phones (e.g. 375×667): tighter still, so the drying time, the bar and the warnings fit in the first screen. */
@media (max-width: 640px) and (max-height: 720px) {
  .hero { --top: 10px; --gap: 8px; }
  .page-head .ui-btn { min-height: 36px; }
  .dots { margin-top: 6px; }
  .dots button { height: 24px; }
  .carousel { padding-top: 8px; min-height: 170px; }
  .view { gap: 10px; }
  .eta-card { padding: 12px 14px; gap: 8px; }
  .eta { font-size: 1.875rem; }
  .air-card { padding: 8px 14px; }
  .view :deep(.wx-card) { padding: 12px; }
  .side { padding-bottom: 12px; }
}
</style>

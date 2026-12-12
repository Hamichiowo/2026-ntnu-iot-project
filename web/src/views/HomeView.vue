<template>
  <div class="home">
    <div class="phone">
      <HomeSky :part="part" :weather="skyWeather" :dryness="card?.kind === 'drying' ? (card.dryness ?? 0) : card?.kind === 'done' ? card.dryness : card?.kind === 'confirm' ? 0 : null"
        :show-percent="card?.kind === 'drying' ? card.dryness != null : card?.kind === 'done'" />

      <section class="sheet" aria-live="polite">
        <p v-if="mock.loadError.value" class="ui-note ui-note--error" role="alert">{{ mock.loadError.value }}</p>

        <!-- ===== nothing hanging ===== -->
        <template v-if="!card">
          <div class="center">
            <span class="muted">現在沒有晾衣服</span>
            <span v-if="emptyMoodNow" class="kao" aria-hidden="true">{{ KAOMOJI[emptyMoodNow] }}</span>
            <span class="headline">{{ emptyMoodNow ? MOOD_LINE[emptyMoodNow] : weatherProblem }}</span>
            <span class="hint">掛上濕衣服，就會自動開始記錄</span>
          </div>
          <WeatherCard v-if="rain" tone="info" :title="rainTitle(rain)" :detail="rain.now ? undefined : untilText(rain)" :temp="outdoor?.temp ?? null" :hum="outdoor?.hum ?? null" />
          <WeatherCard v-else-if="fineCard" v-bind="fineCard" />
          <div v-if="slots.length" class="slots" aria-label="接下來的天氣預報">
            <div v-for="(s, i) in slots" :key="s.start" class="slot" :class="{ now: i === 0 }">
              <span class="slot-time">{{ i === 0 ? '現在' : clock(s.start) }}</span>
              <WeatherIcon :category="s.category" :size="28" />
              <span class="slot-temp">{{ s.temp == null ? '—' : `${Math.round(s.temp)}°` }}</span>
              <span class="slot-pop" :class="{ wet: (s.chance ?? 0) >= RAIN_CHANCE }">{{ s.chance == null ? '—' : `${s.chance}%` }}</span>
            </div>
          </div>
        </template>

        <!-- ===== just hung: the first 40 minutes ===== -->
        <template v-else-if="card.kind === 'confirm'">
          <div v-if="card.rough" class="center">
            <span class="muted">預計乾燥時間</span>
            <span class="eta num">{{ clock(card.rough.mid) }}</span>
            <div class="range num">
              <span>{{ clock(card.rough.low) }} <small>最早</small></span>
              <span>{{ clock(card.rough.high) }} <small>最晚</small></span>
            </div>
            <span class="hint">已開始記錄，前 40 分鐘在確認是不是濕衣服，<br>之後時間會越來越準</span>
          </div>
          <div v-else class="center">
            <span class="headline">已開始記錄 {{ KAOMOJI.good }}</span>
            <span class="hint">前 40 分鐘在確認是不是濕衣服。<br>晾乾 3 次以上，就能預估幾點會乾</span>
          </div>
          <DryBlocks :percent="0" label="確認中…" />
          <WeatherCard v-if="cardRain ?? fineCard" v-bind="(cardRain ?? fineCard)!" />
        </template>

        <!-- ===== drying ===== -->
        <template v-else-if="card.kind === 'drying'">
          <div class="center">
            <span class="muted">{{ card.eta == null ? '晾衣中' : '預計乾燥時間' }}<DemoTag v-if="card.demo" /></span>
            <span v-if="card.eta != null" class="eta num">{{ clock(card.eta) }}</span>
            <span v-else class="headline">還不知道幾點會乾</span>
            <div v-if="card.low != null && card.high != null" class="range num">
              <span>{{ clock(card.low) }} <small>最早</small></span>
              <span>{{ clock(card.high) }} <small>最晚</small></span>
            </div>
            <span v-if="card.eta == null" class="hint">已經晾了 {{ card.elapsed }}。<br>晾乾 3 次以上，就能預估幾點會乾</span>
          </div>
          <DryBlocks v-if="card.dryness != null" :percent="card.dryness" :label="card.label" :right="card.remain" />
          <WeatherCard v-if="cardRain ?? fineCard" v-bind="(cardRain ?? fineCard)!" />
        </template>

        <!-- ===== dry ===== -->
        <template v-else>
          <div class="center">
            <span class="muted">衣服曬乾了<DemoTag v-if="card.demo" /></span>
            <span class="kao" aria-hidden="true">{{ KAOMOJI.good }}</span>
            <span class="headline big">可以收衣服了！</span>
            <span class="sub muted">{{ card.doneText }}</span>
          </div>
          <WeatherCard v-if="rain" tone="warn" :title="rain.now ? `${rainTitle(rain)}，記得收進來` : `${hourText(rain.at)}前記得收進來`"
            :detail="rain.now ? undefined : rainTitle(rain)" />
        </template>

        <div v-if="cards.length > 1" class="dots" role="group" aria-label="切換衣夾">
          <button v-for="(c, i) in cards" :key="c.key" type="button" :aria-label="`第 ${i + 1} 件`" :aria-current="i === idx" @click="idx = i"><span :class="{ on: i === idx }"></span></button>
        </div>
        <p v-if="mock.demoEnabled.value && cards.some((c) => c.demo)" class="demo-note">標了「示範」的是示範資料，可在設定關閉。</p>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
// The home page everyone sees: one thing first for each moment.
//   nothing hanging → is today good for drying (kaomoji), when it may rain, the next 5 forecast slots;
//   just hung (確認中, clips.pending_hang_at) → recording has started, a drying time and range from past records;
//   drying → when it will be dry, and a warning only when the rain comes before that;
//   dry → 可以收了.
// Rain counts wherever the clothes hang. Developer pages (manual start, records, charts) are in 開發者模式.
import { computed, ref, watch } from 'vue';
import HomeSky, { type SkyWeather } from '../components/home/HomeSky.vue';
import DryBlocks from '../components/home/DryBlocks.vue';
import WeatherCard from '../components/home/WeatherCard.vue';
import WeatherIcon from '../components/weather/WeatherIcon.vue';
import DemoTag from '../components/clothes/DemoTag.vue';
import { useClothesMock } from '../composables/useClothesMock';
import { dryingState } from '../composables/useDrying';
import { liveView } from '../composables/usePrediction';
import { useSettings } from '../composables/useSettings';
import { useOutdoorWeather } from '../composables/useOutdoorWeather';
import { useDevMode } from '../composables/useDevMode';
import { forecastCategory, observedCategory, type WeatherCategory } from '../utils/weatherIcon';
import { clock } from '../utils/format';
import {
  KAOMOJI, MOOD_LINE, RAIN_CHANCE, dayPart, emptyMood, errorRatios, etaRange, hourText, rainTitle, rainToday, roughMinutes, type Rain,
} from '../utils/dryingDay';

const MIN = 60_000;
const mock = useClothesMock();
const { settings } = useSettings();
// Demo clips and sessions only show in 開發者模式.
const { devMode } = useDevMode();
const { current: outdoor, forecast, loaded: weatherLoaded, error: weatherError, station } = useOutdoorWeather();
const now = computed(() => mock.now.value);

// ----- weather
const nowSlot = computed(() => forecast.value.find((s) => Date.parse(s.start) <= now.value && now.value < Date.parse(s.end)) ?? null);
const rainingNow = computed(() => (outdoor.value?.rain_1h_mm ?? 0) > 0);
const rain = computed<Rain | null>(() => rainToday(
  forecast.value.map((s) => ({ start: Date.parse(s.start), end: Date.parse(s.end), chance: s.rain_probability })), now.value, rainingNow.value));
const part = computed(() => dayPart(now.value));
const skyWeather = computed<SkyWeather>(() => {
  if (rainingNow.value) return 'rain';
  const c = observedCategory(outdoor.value?.weather, nowSlot.value);
  return c === 'rain' || c === 'thunder' ? 'rain' : c === 'sunny' ? 'sun' : c ? 'cloud' : 'sun';
});
const slots = computed(() => forecast.value.filter((s) => Date.parse(s.end) > now.value).slice(0, 5).map((s) => ({
  start: Date.parse(s.start), temp: s.temp, chance: s.rain_probability, category: forecastCategory(s.weather_code, s.weather),
})));
const weatherProblem = computed(() => {
  if (!weatherLoaded.value) return '正在取得天氣';
  if (!station.value) return '還沒設定氣象測站';
  return weatherError.value ? '天氣資料暫時無法取得' : '天氣資料不足';
});
// Nothing hanging: the outdoor air, and rain now or in the slot running now / the next one.
const emptyMoodNow = computed(() => {
  const o = outdoor.value;
  const soon = rainingNow.value || (rain.value !== null && rain.value.at - now.value <= 3 * 60 * MIN);
  return emptyMood(o?.temp ?? null, o?.hum ?? null, soon);
});

/** 約 3 小時後 / 約 40 分後 */
function untilText(r: Rain) {
  const min = Math.round((r.at - now.value) / MIN);
  return min >= 60 ? `約 ${Math.round(min / 60)} 小時後` : `約 ${Math.max(1, min)} 分後`;
}
function remainText(eta: number) {
  const min = Math.round((eta - now.value) / MIN);
  if (min <= 0) return '快乾了';
  const h = Math.floor(min / 60), m = min % 60;
  return h ? `還要 ${h} 小時 ${m} 分` : `還要 ${m} 分`;
}
/**
 * The rain card under a drying time: yellow when the rain may come before the clothes are dry (at the
 * latest time), gray when it comes later today, nothing without rain today. etaText: how the drying
 * time is said (a clock time, or 傍晚 while it is still rough).
 */
function rainCardFor(eta: number | null, latest: number | null, etaText = eta === null ? '' : clock(eta)) {
  const r = rain.value;
  if (!r) return null;
  const last = latest ?? eta;
  if (last !== null && r.at <= last) {
    return {
      tone: 'warn' as const,
      title: r.now ? `${rainTitle(r)}，記得收進來` : `${hourText(r.at)}前記得收進來`,
      detail: eta === null ? undefined : r.now ? `衣服${etaText}才會乾` : `${rainTitle(r)}，衣服${etaText}才會乾`,
    };
  }
  return { tone: 'info' as const, title: rainTitle(r), detail: r.now ? '衣服會先乾' : `${untilText(r)}，衣服會先乾`, temp: outdoor.value?.temp ?? null, hum: outdoor.value?.hum ?? null };
}

// ----- what is hanging
// A rough drying time from past records of the same kind (real or demo), for clothes without a prediction.
// How far the starting estimates of past dry records were off (actual ÷ estimated), same kind.
function ratiosFor(demo: boolean) {
  return errorRatios(mock.state.records.filter((r) => r.demo === demo && r.outcome === 'dry' && r.actualMin != null && r.predictedMin != null)
    .map((r) => ({ estimated: r.predictedMin!, actual: r.actualMin! })));
}
function roughFor(demo: boolean) {
  return roughMinutes(mock.state.records.filter((r) => r.demo === demo && r.outcome === 'dry' && r.actualMin != null).map((r) => r.actualMin!));
}
type Card =
  | { kind: 'confirm'; key: string; demo: boolean; rough: { low: number; mid: number; high: number } | null }
  | { kind: 'drying'; key: string; demo: boolean; dryness: number | null; eta: number | null; low: number | null; high: number | null; label: string; remain: string; elapsed: string }
  | { kind: 'done'; key: string; demo: boolean; dryness: number; doneText: string };

const cards = computed<Card[]>(() => {
  const t = now.value;
  const busy = new Set(mock.state.sessions.map((s) => s.clipId));
  const out: Card[] = [];
  // Hung but not confirmed yet (real clips only: the detection does not run on demo clips).
  for (const c of dryingState.clips.value) {
    if (c.demo || c.pendingHangAt === null || busy.has(c.id)) continue;
    const r = roughFor(false);
    out.push({ kind: 'confirm', key: `hang-${c.id}`, demo: false,
      rough: r && { low: c.pendingHangAt + r.low * MIN, mid: c.pendingHangAt + r.mid * MIN, high: c.pendingHangAt + r.high * MIN } });
  }
  const sessions = mock.state.sessions.filter((s) => devMode.value || !s.demo).sort((a, b) => Number(a.demo) - Number(b.demo) || a.startedAt - b.startedAt);
  for (const s of sessions) {
    const v = liveView(s, t, settings.prediction_enabled);
    if (v.done) {
      const at = s.stage2At ?? v.dryTime;
      out.push({ kind: 'done', key: s.id, demo: s.demo, dryness: 100,
        doneText: at ? `${clock(at)} 乾的，總共晾了 ${hoursText(at - s.startedAt)}` : `已經晾了 ${hoursText(t - s.startedAt)}` });
      continue;
    }
    // No prediction and no starting estimate (no garment picked): a rough range from past records.
    let eta = v.dryTime, low: number | null = null, high: number | null = null;
    // A prediction or starting estimate: earliest / latest from how far past estimates were off.
    if (eta !== null) {
      const ratios = ratiosFor(s.demo);
      const range = ratios && etaRange(eta, t, ratios);
      if (range) ({ low, high } = range);
    }
    if (eta === null) {
      const r = roughFor(s.demo);
      if (r) { eta = s.startedAt + r.mid * MIN; low = s.startedAt + r.low * MIN; high = s.startedAt + r.high * MIN; }
    }
    // Dryness: from the prediction (remaining moisture), else from the time passed of the expected total.
    let dryness: number | null = v.moist == null ? null : 100 - v.moist;
    let estimated = v.estimated;
    if (dryness === null && eta !== null && eta > s.startedAt) {
      dryness = Math.min(99, Math.max(0, Math.round(((t - s.startedAt) / (eta - s.startedAt)) * 100)));
      estimated = true;
    }
    out.push({ kind: 'drying', key: s.id, demo: s.demo, dryness, eta, low, high,
      label: v.almost ? '差不多乾了' : estimated ? '乾燥中（估計）' : '乾燥中…',
      remain: eta === null ? '' : v.overdue ? '已超過預計時間' : remainText(eta), elapsed: hoursText(t - s.startedAt) });
  }
  return out;
});
const idx = ref(0);
watch(() => cards.value.length, (n) => { if (idx.value >= n) idx.value = Math.max(0, n - 1); });
const card = computed(() => cards.value[idx.value] ?? null);

// No rain expected today: the weather now with the outdoor temperature and humidity (nothing without weather data).
const FINE_TITLE: Record<WeatherCategory, string> = {
  sunny: '天氣晴朗', 'partly-cloudy': '晴時多雲', cloudy: '多雲', overcast: '陰天', fog: '有霧', rain: '天氣不穩', thunder: '天氣不穩',
};
const fineCard = computed(() => {
  const o = outdoor.value;
  const category = observedCategory(o?.weather, nowSlot.value);
  if (rain.value || !o || !category) return null;
  return { tone: 'info' as const, category, title: FINE_TITLE[category], detail: category === 'sunny' ? '今天天氣都很好' : '今天不會下雨',
    temp: o.temp, hum: o.hum };
});

const cardRain = computed(() => {
  const c = card.value;
  if (c?.kind === 'confirm') return rainCardFor(c.rough?.mid ?? null, c.rough?.high ?? null, c.rough ? ` ${clock(c.rough.mid)} ` : '');
  if (c?.kind === 'drying') return rainCardFor(c.eta, c.high, c.eta === null ? '' : ` ${clock(c.eta)} `);
  return null;
});

function hoursText(ms: number) {
  const min = Math.max(0, Math.round(ms / MIN)), h = Math.floor(min / 60), m = min % 60;
  return h ? `${h} 小時 ${m} 分` : `${m} 分`;
}
</script>

<style scoped>
/* Phone: the sheet's colour runs to the bottom of the screen (no gray band under it). */
.home { display: flex; justify-content: center; min-height: calc(100dvh - 65px); background: var(--sf); }
.phone { width: 100%; max-width: 430px; display: flex; flex-direction: column; }
.sheet { flex-grow: 1; }
.sheet { position: relative; margin-top: -16px; padding: 24px 20px 20px; border-radius: 24px 24px 0 0; background: var(--sf);
  display: flex; flex-direction: column; gap: 16px; color: var(--tx); }
@media (min-width: 431px) {
  .home { min-height: 0; padding-bottom: 32px; background: transparent; }
  .phone { margin-top: 24px; border-radius: 28px; overflow: hidden; border: 1px solid var(--bd); }
  .sheet { border-radius: 24px 24px 0 0; }
}
.center { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; }
.muted { display: inline-flex; align-items: center; gap: 8px; font-size: 0.875rem; color: var(--mu); }
.kao { font-size: 3.5rem; line-height: 1.1; white-space: nowrap; }
.headline { font-size: 1.25rem; font-weight: 700; }
.headline.big { font-size: 1.75rem; }
.sub { font-size: 1rem; }
.hint { font-size: 0.75rem; color: var(--mu); line-height: 1.6; }
.eta { font-size: 3.5rem; font-weight: 700; line-height: 1; }
.range { display: flex; justify-content: center; gap: 24px; font-size: 0.875rem; color: var(--mu); }
.range small { font-size: 0.5rem; }
.slots { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
.slot { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 0; border-radius: 12px; }
.slot.now { background: var(--sf2); }
.slot-time { font-size: 0.75rem; font-weight: 700; }
.slot-temp { font-size: 0.875rem; font-weight: 700; }
.slot-pop { font-size: 0.75rem; color: var(--mu); }
.slot-pop.wet { color: var(--wa); font-weight: 700; }
.dots { display: flex; justify-content: center; gap: 2px; }
.dots button { width: 44px; height: 44px; border: 0; background: transparent; display: grid; place-items: center; cursor: pointer; }
.dots span { display: block; width: 8px; height: 8px; border-radius: 4px; background: var(--bd2); transition: width 0.3s; }
.dots span.on { width: 28px; background: var(--ac); }
.demo-note { font-size: 0.75rem; color: var(--mu); text-align: center; }
</style>

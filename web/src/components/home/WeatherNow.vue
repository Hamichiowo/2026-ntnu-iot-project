<template>
  <div class="wx-now">
    <WeatherCard v-if="card" v-bind="card" />
    <p v-else-if="showProblem" class="problem">{{ problem }}</p>
    <div v-if="forecast && slots.length" class="slots" aria-label="接下來的天氣預報">
      <div v-for="(s, i) in slots" :key="s.start" class="slot" :class="{ now: i === 0 }">
        <span class="slot-time">{{ i === 0 ? '現在' : clock(s.start) }}</span>
        <WeatherIcon :category="s.category" :size="28" />
        <span class="slot-temp">{{ s.temp == null ? '—' : `${Math.round(s.temp)}°` }}</span>
        <span class="slot-pop" :class="{ wet: (s.chance ?? 0) >= RAIN_CHANCE }">{{ s.chance == null ? '—' : `${s.chance}%` }}</span>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
// The weather card and the next five forecast slots (composables/useWeatherNow.ts).
// eta / latest: something is drying — the card warns when the rain may come before it is dry.
// forecast: also the five forecast slots (off where there is no room for them).
// showProblem: say why there is no weather (no station, still loading) instead of showing nothing.
import { computed, toRef } from 'vue';
import WeatherCard from './WeatherCard.vue';
import WeatherIcon from '../weather/WeatherIcon.vue';
import { useWeatherNow } from '../../composables/useWeatherNow';
import { clock } from '../../utils/format';
import { RAIN_CHANCE } from '../../utils/dryingDay';

const props = withDefaults(defineProps<{ now: number; eta?: number | null; latest?: number | null; forecast?: boolean; showProblem?: boolean }>(),
  { eta: undefined, latest: null, forecast: true, showProblem: false });
const { slots, problem, idleCard, dryingCard } = useWeatherNow(toRef(props, 'now'));
const card = computed(() => props.eta === undefined ? idleCard.value : dryingCard(props.eta, props.latest));
</script>

<style scoped>
.wx-now { display: flex; flex-direction: column; gap: 16px; }
.problem { margin: 0; font-size: 0.875rem; color: var(--mu); }
.slots { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 4px; }
.slot { display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 8px 0; border-radius: 12px; }
.slot.now { background: var(--sf2); }
.slot-time { font-size: 0.75rem; font-weight: 700; }
.slot-temp { font-size: 0.875rem; font-weight: 700; }
.slot-pop { font-size: 0.75rem; color: var(--mu); }
.slot-pop.wet { color: var(--wa); font-weight: 700; }
</style>

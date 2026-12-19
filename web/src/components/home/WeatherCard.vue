<template>
  <div class="wx-card" :class="tone" :role="tone === 'warn' ? 'alert' : undefined">
    <WeatherIcon v-if="category && !darkCloud" class="icon" :category="category" :size="44" />
    <!-- rain (no category), or 多雲／陰天 as one dark cloud -->
    <svg v-else class="icon" width="48" height="48" viewBox="0 0 26 26" aria-hidden="true">
      <path d="M7 17a4.5 4.5 0 0 1 .6-9 5.5 5.5 0 0 1 10.6 1.6A3.8 3.8 0 0 1 18 17Z" fill="#9FB3C4" />
      <path v-if="!darkCloud" d="M9 20l-1 3M13 20l-1 3M17 20l-1 3" style="stroke: var(--water)" stroke-width="1.6" stroke-linecap="round" />
    </svg>
    <div class="text">
      <span class="title">{{ title }}</span>
      <span v-if="detail" class="detail">{{ detail }}</span>
    </div>
    <div v-if="temp != null || hum != null" class="air num">
      <span v-if="temp != null">T - {{ Math.round(temp) }}<small>°C</small></span>
      <span v-if="hum != null">H - {{ Math.round(hum) }}<small>%</small></span>
    </div>
  </div>
</template>

<script setup lang="ts">
// The card under the main text. warn (yellow): the rain may come before the clothes are dry.
// info: rain later today (the rain icon), or with `category` the weather now when no rain is expected today.
// temp / hum: the outdoor values, shown on the right.
import { computed } from 'vue';
import WeatherIcon from '../weather/WeatherIcon.vue';
import type { WeatherCategory } from '../../utils/weatherIcon';

const props = defineProps<{ tone: 'warn' | 'info'; title: string; detail?: string; category?: WeatherCategory | null; temp?: number | null; hum?: number | null }>();
// 多雲 and 陰天: one dark cloud, like the rain icon without the drops.
const darkCloud = computed(() => props.category === 'cloudy' || props.category === 'overcast');
</script>

<style scoped>
.wx-card { display: flex; align-items: center; gap: 12px; padding: 16px; border-radius: 16px; }
/* Same fill and outline as the overview's other cards. */
.wx-card.info { background: var(--sf2); box-shadow: inset 0 0 0 1px var(--bd2); }
/* A warning keeps the card's own colour; a greyish warm outline and a muted warm title mark it
   (no solid brown block, no bright yellow line). */
.wx-card.warn { background: var(--sf2); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--wa) 30%, var(--bd2)); }
.warn .title { color: color-mix(in srgb, var(--wa) 72%, var(--tx)); }
.warn .detail { color: var(--tx2); }
.icon { flex-shrink: 0; }
.text { display: flex; flex-direction: column; gap: 4px; flex-grow: 1; min-width: 0; }
.title { font-size: 1.25rem; font-weight: 700; }
.detail { font-size: 0.875rem; }
.info .detail { color: var(--mu); }
.air { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; font-size: 0.875rem; color: var(--mu); }
.air small { font-size: 0.5rem; }
</style>

<template>
  <svg class="sky" :class="{ 'sky--bg': backdrop }" viewBox="0 0 390 300" :preserveAspectRatio="backdrop ? 'xMidYMin slice' : 'xMidYMid slice'"
    :role="backdrop ? undefined : 'img'" :aria-label="backdrop ? undefined : label" :aria-hidden="backdrop ? 'true' : undefined">
    <defs>
      <linearGradient :id="`sky-${uid}`" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" :stop-color="colors.top" />
        <stop offset="1" :stop-color="colors.bottom" />
      </linearGradient>
    </defs>
    <rect width="390" height="300" :fill="`url(#sky-${uid})`" />

    <!-- sun, or the moon and stars at night (hidden by rain) -->
    <template v-if="weather !== 'rain'">
      <template v-if="part !== 'night'">
        <circle :cx="sun.x" :cy="sun.y" r="40" :fill="sun.color" fill-opacity="0.25" />
        <circle :cx="sun.x" :cy="sun.y" r="26" :fill="sun.color" />
      </template>
      <template v-else>
        <circle cx="322" cy="40" r="20" fill="#F4EBC8" />
        <circle cx="331" cy="34" r="17" :fill="colors.top" />
        <circle cx="60" cy="24" r="2" fill="#FFFFFF" class="twinkle" />
        <circle cx="140" cy="52" r="1.6" fill="#FFFFFF" class="twinkle" />
        <circle cx="230" cy="20" r="1.8" fill="#FFFFFF" class="twinkle slow" />
      </template>
    </template>

    <!-- behind a page the first cloud moves right, off the heading in the top-left corner -->
    <g :transform="backdrop ? 'translate(150 10)' : undefined"><g class="drift"><ellipse cx="70" cy="40" rx="42" ry="14" :fill="colors.cloud" /><ellipse cx="100" cy="32" rx="26" ry="14" :fill="colors.cloud" /></g></g>
    <g v-if="weather !== 'sun'" class="drift slow">
      <ellipse cx="300" cy="50" rx="58" ry="19" :fill="colors.cloud" /><ellipse cx="282" cy="36" rx="32" ry="18" :fill="colors.cloud" />
      <ellipse cx="190" cy="36" rx="34" ry="12" :fill="colors.cloud" />
    </g>
    <g v-if="weather === 'rain'">
      <line v-for="d in DROPS" :key="d.x" :x1="d.x" y1="0" :x2="d.x - 4" y2="14" stroke="#8FA6BC" stroke-width="2" stroke-linecap="round"
        class="drop" :style="{ animationDuration: `${d.dur}s`, animationDelay: `${d.delay}s` }" />
    </g>

    <!-- the clothesline (not in the backdrop: the page draws its own) -->
    <template v-if="!backdrop">
    <rect x="0" y="270" width="390" height="30" :fill="colors.grass" />
    <line x1="20" y1="82" x2="20" y2="270" stroke="#6B7F8E" stroke-width="5" />
    <line x1="370" y1="82" x2="370" y2="270" stroke="#6B7F8E" stroke-width="5" />
    <path d="M20 86 Q195 116 370 86" fill="none" stroke="#45596A" stroke-width="2" />

    <!-- nothing hanging: empty pegs -->
    <template v-if="dryness === null">
      <rect v-for="(p, i) in PEGS" :key="p.x" :x="p.x" :y="p.y" width="8" height="18" rx="2" fill="#E8833A" class="sway"
        :style="{ transformOrigin: `${p.x + 4}px ${p.y}px`, animationDuration: `${5 + i * 0.7}s` }" />
    </template>

    <!-- the shirt: darker blue while wet, its face and the dryness on it -->
    <g v-else transform="translate(195 172) scale(1.2) translate(-195 -177)">
      <g class="sway" style="transform-origin: 195px 112px">
        <path d="M160 118 L128 140 L142 162 L156 154 L156 236 L234 236 L234 154 L248 162 L262 140 L230 118 Q195 134 160 118 Z"
          :fill="shirt.fill" stroke="#0E2233" stroke-width="2" stroke-linejoin="round" />
        <rect x="168" y="110" width="8" height="16" rx="2" fill="#E8833A" />
        <rect x="214" y="110" width="8" height="16" rx="2" fill="#E8833A" />
        <template v-if="shirt.face === 'happy'">
          <path d="M179 169 l5 -5 l5 5 M201 169 l5 -5 l5 5" fill="none" :stroke="shirt.ink" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
          <path d="M187 176 q8 10 16 0 Z" :fill="shirt.ink" />
        </template>
        <template v-else-if="shirt.face === 'soggy'">
          <path d="M178 166 q5 4 10 0 M202 166 q5 4 10 0" fill="none" :stroke="shirt.ink" stroke-width="2.2" stroke-linecap="round" />
          <path d="M187 182 q4 -3 8 0 q4 3 8 0" fill="none" :stroke="shirt.ink" stroke-width="2" stroke-linecap="round" />
        </template>
        <template v-else>
          <circle cx="184" cy="167" r="3.2" :fill="shirt.ink" /><circle cx="206" cy="167" r="3.2" :fill="shirt.ink" />
          <path d="M189 178 q6 5 12 0" fill="none" :stroke="shirt.ink" stroke-width="2.2" stroke-linecap="round" />
        </template>
        <ellipse cx="174" cy="176" rx="5" ry="3" fill="#FF8FB1" fill-opacity="0.6" />
        <ellipse cx="216" cy="176" rx="5" ry="3" fill="#FF8FB1" fill-opacity="0.6" />
        <template v-if="dryness != null && showPercent">
          <text x="195" y="202" text-anchor="middle" font-size="8" :fill="shirt.ink">乾燥度</text>
          <text x="195" y="226" text-anchor="middle" font-size="21" font-weight="700" :fill="shirt.ink">{{ dryness }}%</text>
        </template>
        <template v-if="(dryness ?? 0) < 20">
          <circle cx="176" cy="250" r="3.5" fill="#3E6E9E" class="drip" />
          <circle cx="204" cy="256" r="2.8" fill="#3E6E9E" class="drip slow" />
          <circle cx="220" cy="246" r="3" fill="#3E6E9E" class="drip" />
        </template>
        <template v-if="(dryness ?? 0) >= 100">
          <path d="M262 116 l3 8 l8 3 l-8 3 l-3 8 l-3 -8 l-8 -3 l8 -3 Z" fill="#FFC940" class="twinkle" />
          <path d="M124 200 l2 6 l6 2 l-6 2 l-2 6 l-2 -6 l-6 -2 l6 -2 Z" fill="#FFC940" class="twinkle slow" />
        </template>
      </g>
    </g>
    </template>
  </svg>
</template>

<script setup lang="ts">
// The home page's picture: the sky follows the time of day and the weather; on the line hangs the
// shirt (its colour and face follow how dry it is) or, with nothing hanging, the empty pegs.
import { computed } from 'vue';
import type { DayPart } from '../../utils/dryingDay';
import { SKY } from './sky';

export type SkyWeather = 'sun' | 'cloud' | 'rain';
const props = withDefaults(defineProps<{
  part: DayPart; weather: SkyWeather;
  /** 0–100, or null when nothing hangs */
  dryness: number | null;
  showPercent?: boolean;
  uid?: string;
  /** Only the sky (sun or moon, clouds, rain) to sit behind a page; no clothesline or shirt. */
  backdrop?: boolean;
}>(), { showPercent: true, uid: 'home', backdrop: false });

const SUN: Record<Exclude<DayPart, 'night'>, { x: number; y: number; color: string }> = {
  dawn: { x: 70, y: 236, color: '#FFC48A' },
  day: { x: 326, y: 44, color: '#FFD27A' },
  dusk: { x: 320, y: 236, color: '#FF8A5C' },
};
// Behind a page the sun stays inside the top of the picture (a wide screen crops the bottom) and left of the
// right-hand column, which covers the right.
const SUN_BG: typeof SUN = {
  dawn: { x: 120, y: 105, color: '#FFC48A' },
  day: { x: 150, y: 56, color: '#FFD27A' },
  dusk: { x: 130, y: 105, color: '#FF8A5C' },
};
const DROPS = Array.from({ length: 14 }, (_, i) => ({ x: 14 + i * 27 + (i % 3) * 6, dur: +(2.2 + (i % 4) * 0.3).toFixed(2), delay: +((i * 0.61) % 2.4).toFixed(2) }));
const PEGS = [60, 110, 160, 230, 280, 330].map((x) => ({ x, y: Math.round(86 + 15 * (1 - ((x - 195) / 175) ** 2) - 4) }));

function blend(a: string, b: string, k: number) {
  const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const A = rgb(a), B = rgb(b);
  return `#${A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}
const colors = computed(() => {
  const s = SKY[props.part], night = props.part === 'night';
  const gray = night ? '#2A3140' : '#9AA6B2';
  const k = props.weather === 'rain' ? 0.6 : props.weather === 'cloud' ? 0.3 : 0;
  return {
    top: blend(s.top, gray, k), bottom: blend(s.bottom, gray, k), grass: s.grass,
    cloud: night ? '#46557A' : props.weather === 'rain' ? '#DDE3E9' : '#F4FAFE',
  };
});
const sun = computed(() => (props.backdrop ? SUN_BG : SUN)[props.part as Exclude<DayPart, 'night'>]);
const shirt = computed(() => {
  const p = Math.max(0, Math.min(100, props.dryness ?? 0)), t = p / 100;
  const mix = (a: number, b: number) => Math.round(a + (b - a) * t);
  return {
    fill: `rgb(${mix(62, 236)}, ${mix(110, 243)}, ${mix(158, 248)})`,
    ink: t > 0.5 ? '#0E2233' : '#FFFFFF',
    face: p >= 70 ? 'happy' : p < 30 ? 'soggy' : 'calm',
  };
});
const label = computed(() => (props.dryness === null ? '空的曬衣繩' : `晾著的衣服，乾燥度 ${props.dryness}%`));
</script>

<style scoped>
.sky { display: block; width: 100%; height: auto; aspect-ratio: 390 / 300; }
.sky--bg { position: absolute; inset: 0; height: 100%; aspect-ratio: auto; pointer-events: none; }
.sway { animation: sway 6s ease-in-out infinite; }
.drift { animation: drift 18s ease-in-out infinite; }
.drift.slow { animation-duration: 24s; }
.twinkle { animation: twinkle 3.5s ease-in-out infinite; }
.twinkle.slow { animation-duration: 5s; }
.drop { animation: rain 2.4s linear infinite; }
.drip { animation: drip 2.6s ease-in infinite; }
.drip.slow { animation-duration: 3.4s; }
@keyframes sway { 0%, 100% { transform: rotate(-1.5deg); } 50% { transform: rotate(1.5deg); } }
@keyframes drift { 0%, 100% { transform: translateX(0); } 50% { transform: translateX(14px); } }
@keyframes twinkle { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
@keyframes rain { from { transform: translateY(-40px); } to { transform: translateY(320px); } }
@keyframes drip { 0% { transform: translateY(0); opacity: 1; } 100% { transform: translateY(18px); opacity: 0; } }
@media (prefers-reduced-motion: reduce) {
  .sway, .drift, .twinkle, .drop, .drip { animation: none; }
}
</style>

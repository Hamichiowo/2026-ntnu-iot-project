<template>
  <div class="blocks" role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100" :aria-label="label">
    <div class="row">
      <span class="label">{{ right || label }}</span>
      <span class="pct num">{{ percent }}%</span>
    </div>
    <div class="cells">
      <span v-for="i in 10" :key="i" class="cell" :class="cellClass(i - 1)" :style="i - 1 < full ? { animationDelay: `${(i - 1) * 0.35}s` } : undefined"></span>
    </div>
  </div>
</template>

<script setup lang="ts">
// Ten blocks that fill with the dryness; the filled ones wave one after another, the next one breathes.
import { computed } from 'vue';

const props = defineProps<{ percent: number; label: string; right?: string }>();
const full = computed(() => Math.floor(Math.max(0, Math.min(100, props.percent)) / 10));
const cellClass = (i: number) => (i < full.value ? 'on' : i === full.value && props.percent < 100 ? 'next' : '');
</script>

<style scoped>
.blocks { display: flex; flex-direction: column; gap: 8px; }
.row { display: flex; justify-content: space-between; align-items: baseline; }
.label { font-size: 0.875rem; color: var(--mu); }
.pct { font-size: 1rem; font-weight: 700; }
.cells { display: flex; gap: 4px; }
.cell { flex: 1; height: 16px; border-radius: 4px; background: var(--sf2); }
.cell.on { background: #2E7FC1; animation: wave 3s ease-in-out infinite; }
.cell.next { background: #2E7FC1; animation: breath 2.4s ease-in-out infinite; }
@keyframes wave { 0%, 60%, 100% { transform: translateY(0); filter: brightness(1); } 30% { transform: translateY(-4px); filter: brightness(1.3); } }
@keyframes breath { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.7; } }
@media (prefers-reduced-motion: reduce) {
  .cell.on, .cell.next { animation: none; }
  .cell.next { opacity: 0.4; }
}
</style>

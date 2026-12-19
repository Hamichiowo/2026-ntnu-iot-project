<template>
  <div class="blocks" role="progressbar" :aria-valuenow="percent" aria-valuemin="0" aria-valuemax="100" :aria-label="label">
    <div class="row">
      <span class="label">{{ right || label }}</span>
      <span class="pct num">{{ percent }}%</span>
    </div>
    <div class="cells">
      <span v-for="i in 10" :key="i" class="cell" :class="cellClass(i - 1)"></span>
    </div>
  </div>
</template>

<script setup lang="ts">
// Ten blocks that fill with the dryness; the filled ones stay still, only the next one slowly changes colour.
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
.cell { flex: 1; height: 16px; border-radius: 4px; background: color-mix(in srgb, var(--tx) 12%, transparent); }  /* visible on a see-through panel too */
.cell.on { background: var(--water); }  /* filled blocks stay still */
.cell.next { background: var(--water); animation: breath 2.4s ease-in-out infinite; }  /* only the next block changes colour */
@keyframes breath { 0%, 100% { opacity: 0.25; } 50% { opacity: 0.7; } }
@media (prefers-reduced-motion: reduce) {
  .cell.next { animation: none; }
  .cell.next { opacity: 0.4; }
}
</style>

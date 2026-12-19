import { computed, ref } from 'vue';

export type ThemeMode = 'dark' | 'light';

const KEY = 'clothes_theme';

// Concrete colors for places CSS variables can't reach (SVG presentation
// attributes, Chart.js canvas). Keep in sync with styles/main.css.
// Chart.js's own defaults follow the theme in utils/chartTheme.ts, which only the chart components
// import, so Chart.js is not part of the first page load.
export const PALETTE = {
  dark: {
    bg: '#0B0F14', sf: '#10161E', sf2: '#161D27', bd: '#1E2733', bd2: '#2A3646',
    tx: '#E6EDF3', tx2: '#C3CDD8', mu: '#8B98A8', grid: '#1C2530',
    ac: '#4AA6D4', acTx: '#9FD0EC', water: '#4AA6D4', wa: '#FFB347', waTx: '#FFD08A',
    band: '#3A2E1A', future: '#121318', m1: '#7FD9C4', m3: '#B9A6FF',
    temp: '#FF8A73', humi: '#7FB5FF', tooltip: '#161D27',
  },
  light: {
    bg: '#F3F5F8', sf: '#FFFFFF', sf2: '#F1F4F7', bd: '#DDE3EA', bd2: '#C5CEDA',
    tx: '#0E141B', tx2: '#3A4553', mu: '#5B6675', grid: '#E6EAF0',
    ac: '#2A8FBE', acTx: '#1B6E94', water: '#2A8FBE', wa: '#E08600', waTx: '#8F5200',
    band: '#FBE6C6', future: '#FAF8F4', m1: '#1B8A73', m3: '#6A4FD0',
    temp: '#C9573C', humi: '#3C7FC9', tooltip: '#0E141B',
  },
} as const;

export type Palette = (typeof PALETTE)[ThemeMode];

const mode = ref<ThemeMode>(document.documentElement.dataset.theme === 'light' ? 'light' : 'dark');
export const themeMode = mode;

function setMode(next: ThemeMode) {
  mode.value = next;
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem(KEY, next); } catch { /* the choice just lasts for this visit */ }
}

export function useTheme() {
  return {
    mode,
    palette: computed<Palette>(() => PALETTE[mode.value]),
    isLight: computed(() => mode.value === 'light'),
    toggle: () => setMode(mode.value === 'dark' ? 'light' : 'dark'),
  };
}

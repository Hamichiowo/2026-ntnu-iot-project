// 開發者模式: everyone sees the home page (and 設定); with it on, the nav shows every page again —
// the overview with manual start, devices, garments and records, weather, air history — and the
// home page also shows demo data. Kept per browser (localStorage), like the theme: it is a view
// preference, not data, so it is not a server setting.
import { ref, watch } from 'vue';

const KEY = 'clothes_dev_mode';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

const devMode = ref(read());
watch(devMode, (on) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode: only this tab */ } });

/** Pages an ordinary user can open; everything else needs 開發者模式. */
export const OPEN_ROUTES = new Set(['Home', 'Settings', 'Login', 'TrainingCandidates']);

export function useDevMode() {
  return { devMode };
}

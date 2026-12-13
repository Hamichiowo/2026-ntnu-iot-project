// 開發者模式: everyone sees the home page (the overview), the pages it links to, and 設定; with it on,
// the nav shows every page — devices, garments and records, weather, air history, the simple home
// page — and demo data shows too. Kept per browser (localStorage), like the theme: it is a view
// preference, not data, so it is not a server setting.
import { ref, watch } from 'vue';

const KEY = 'clothes_dev_mode';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

const devMode = ref(read());
watch(devMode, (on) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode: only this tab */ } });

/** Pages an ordinary user can open; everything else needs 開發者模式. */
export const OPEN_ROUTES = new Set([
  'Home', 'Settings', 'Login',
  // linked from the overview: manual start, choosing / adding a garment, the record, the clip, all records and devices, the weather
  'StartFlow', 'GarmentDetail', 'SessionDetail', 'Sessions', 'ClipDetail', 'Devices', 'Weather',
]);

export function useDevMode() {
  return { devMode };
}

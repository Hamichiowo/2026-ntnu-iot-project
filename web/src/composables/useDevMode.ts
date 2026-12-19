// 開發者模式: everyone sees the home page (the overview), 衣物管理, 戶外天氣, the pages the overview links to,
// and 設定; with it on, the nav also shows 設備狀況 and 空氣歷史, the developer-only pages open, and demo
// data shows too. Kept per browser (localStorage), like the theme: it is a view
// preference, not data, so it is not a server setting.
import { ref, watch } from 'vue';

const KEY = 'clothes_dev_mode';
const read = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };

const devMode = ref(read());
watch(devMode, (on) => { try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* private mode: only this tab */ } });

/** Pages an ordinary user can open; everything else needs 開發者模式. */
export const OPEN_ROUTES = new Set([
  'Home', 'Settings', 'Login',
  // in the nav for everyone: garments (with their records) and the outdoor weather
  'Garments', 'GarmentDetail', 'Sessions', 'SessionDetail', 'Weather',
  // linked from the overview: manual start, the clip, devices
  'StartFlow', 'ClipDetail', 'Devices',
  // where a clip's QR sticker leads
  'Claim',
]);

export function useDevMode() {
  return { devMode };
}

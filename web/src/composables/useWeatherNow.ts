// The weather the overview (and the old home page) shows: rain today (now or in a forecast slot), the
// weather now when no rain is expected, and the next five 3-hour forecast slots. From the site's fixed
// CWA station (useOutdoorWeather); `now` is the page clock. The cards carry no outdoor temperature or
// humidity: the overview's tiles show the indoor air next to the clothes, and two sets would be confusing.
import { computed, type Ref } from 'vue';
import { useOutdoorWeather } from './useOutdoorWeather';
import { forecastCategory, observedCategory, type WeatherCategory } from '../utils/weatherIcon';
import { clock } from '../utils/format';
import { hourText, rainTitle, rainToday, type Rain } from '../utils/dryingDay';

const MIN = 60_000;

// No rain expected today: the card's title for the weather now.
const FINE_TITLE: Record<WeatherCategory, string> = {
  sunny: '天氣晴朗', 'partly-cloudy': '晴時多雲', cloudy: '多雲', overcast: '陰天', fog: '有霧', rain: '天氣不穩', thunder: '天氣不穩',
};

export interface WeatherCardProps { tone: 'warn' | 'info'; title: string; detail?: string; category?: WeatherCategory }

export function useWeatherNow(now: Ref<number>) {
  const { current: outdoor, forecast, loaded, error, station } = useOutdoorWeather();

  const nowSlot = computed(() => forecast.value.find((s) => Date.parse(s.start) <= now.value && now.value < Date.parse(s.end)) ?? null);
  const rainingNow = computed(() => (outdoor.value?.rain_1h_mm ?? 0) > 0);
  const rain = computed<Rain | null>(() => rainToday(
    forecast.value.map((s) => ({ start: Date.parse(s.start), end: Date.parse(s.end), chance: s.rain_probability })), now.value, rainingNow.value));
  const slots = computed(() => forecast.value.filter((s) => Date.parse(s.end) > now.value).slice(0, 5).map((s) => ({
    start: Date.parse(s.start), temp: s.temp, chance: s.rain_probability, category: forecastCategory(s.weather_code, s.weather),
  })));
  // Why there is nothing to show.
  const problem = computed(() => {
    if (!loaded.value) return '正在取得天氣';
    if (!station.value) return '還沒設定氣象測站';
    return error.value ? '天氣資料暫時無法取得' : '天氣資料不足';
  });
  // No rain today: the weather now (null without weather data).
  const fineCard = computed<WeatherCardProps | null>(() => {
    const category = observedCategory(outdoor.value?.weather, nowSlot.value);
    if (rain.value || !outdoor.value || !category) return null;
    return { tone: 'info', category, title: FINE_TITLE[category], detail: category === 'sunny' ? '今天天氣都很好' : '今天不會下雨' };
  });
  // Nothing drying: when it may rain today, else the weather now.
  const idleCard = computed<WeatherCardProps | null>(() => {
    const r = rain.value;
    return r ? { tone: 'info', title: rainTitle(r), detail: r.now ? undefined : untilText(r) } : fineCard.value;
  });

  /** 約 3 小時後 / 約 40 分後 */
  function untilText(r: Rain) {
    const min = Math.round((r.at - now.value) / MIN);
    return min >= 60 ? `約 ${Math.round(min / 60)} 小時後` : `約 ${Math.max(1, min)} 分後`;
  }

  /**
   * The card under a drying time: yellow when the rain may come before the clothes are dry (at the
   * latest time), gray when it comes later today, the weather now without rain today. etaText: how the
   * drying time is said (defaults to the clock time).
   */
  function dryingCard(eta: number | null, latest: number | null = null, etaText = eta === null ? '' : ` ${clock(eta)} `): WeatherCardProps | null {
    const r = rain.value;
    if (!r) return fineCard.value;
    const last = latest ?? eta;
    if (last !== null && r.at <= last) {
      return {
        tone: 'warn',
        title: r.now ? `${rainTitle(r)}，記得收進來` : `${hourText(r.at)}前記得收進來`,
        detail: eta === null ? undefined : r.now ? `衣服${etaText}才會乾` : `${rainTitle(r)}，衣服${etaText}才會乾`,
      };
    }
    return { tone: 'info', title: rainTitle(r), detail: eta === null ? (r.now ? undefined : untilText(r)) : r.now ? '衣服會先乾' : `${untilText(r)}，衣服會先乾` };
  }

  return { outdoor, nowSlot, rainingNow, rain, slots, problem, fineCard, idleCard, dryingCard, untilText };
}

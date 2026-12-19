import { describe, expect, it } from 'bun:test';
import { suitableWeather, lineWeatherVerdict } from '../src/services/notifications/weather';
import type { WeatherRow } from '../src/db/repositories/weather.repo';
import type { ForecastSlot } from '../src/services/weather/forecast.client';

const now = Date.parse('2026-12-15T10:00:00+08:00');
const minute = 60000;
const air = (patch: Partial<WeatherRow> = {}): WeatherRow => ({
  dataset: 'O-A0001-001', station_id: 'QA', station_name: 'QA',
  observed_at: new Date(now - 5 * minute), temp: 30, hum: 40, weather: '晴', ...patch,
});
const rain = (patch: Partial<WeatherRow> = {}): WeatherRow => ({
  dataset: 'O-A0002-001', station_id: 'QA', station_name: 'QA',
  observed_at: new Date(now - 5 * minute), rain_1h_mm: 0, ...patch,
});
const forecast = (patch: Partial<ForecastSlot> = {}): ForecastSlot => ({
  start: new Date(now).toISOString(), end: new Date(now + 180 * minute).toISOString(),
  rain_probability: 10, weather: '晴', weather_code: 1, temp: 30, comfort: null, ...patch,
});

describe('suitable weather notification boundary', () => {
  it('distinguishes unsuitable conditions from missing or stale data for LINE', () => {
    expect(lineWeatherVerdict([air(), rain()], [forecast()], now)).toBe('suitable');
    expect(lineWeatherVerdict([air(), rain({ rain_1h_mm: 0.1 })], [forecast()], now)).toBe('unsuitable');
    expect(lineWeatherVerdict([air({ hum: 95 }), rain()], [forecast()], now)).toBe('unsuitable');
    expect(lineWeatherVerdict([air(), rain()], [forecast({ rain_probability: 50 })], now)).toBe('unsuitable');
    expect(lineWeatherVerdict([], [forecast()], now)).toBeNull();
    expect(lineWeatherVerdict([air(), rain()], [], now)).toBeNull();
    expect(lineWeatherVerdict([air(), rain({ observed_at: new Date(now-21*minute) })], [forecast()], now)).toBeNull();
    expect(lineWeatherVerdict([air(), rain()], [forecast({ rain_probability: null })], now)).toBeNull();
    expect(lineWeatherVerdict([air(), rain()], [forecast()], Date.parse('2026-12-15T19:00:00+08:00'))).toBeNull();
  });
  it('requires daytime, fresh dry observations and continuous three-hour low-rain coverage', () => {
    expect(suitableWeather([air(), rain()], [forecast()], now)).toBe(true);
    expect(suitableWeather([air(), rain()], [forecast()], Date.parse('2026-12-15T19:00:00+08:00'))).toBe(false);
    expect(suitableWeather([], [forecast()], now)).toBe(false);
    expect(suitableWeather([air(), rain()], [], now)).toBe(false);
  });
  it('does not infer dryness from rain, invalid measurements or humid air', () => {
    for (const patch of [{ hum: 100 }, { hum: -99 }, { temp: NaN }, { temp: 90 }, { weather: '雷雨' }]) {
      expect(suitableWeather([air(patch), rain()], [forecast()], now)).toBe(false);
    }
    expect(suitableWeather([air(), rain({ rain_1h_mm: 0.1 })], [forecast()], now)).toBe(false);
    expect(suitableWeather([air(), rain({ rain_1h_mm: null })], [forecast()], now)).toBe(false);
  });
  it('rejects stale rain even when hourly air observations remain usable', () => {
    expect(suitableWeather([air({ observed_at: new Date(now - 60 * minute) }), rain()], [forecast()], now)).toBe(true);
    expect(suitableWeather([air(), rain({ observed_at: new Date(now - 21 * minute) })], [forecast()], now)).toBe(false);
    expect(suitableWeather([air({ observed_at: new Date(now - 60 * minute), rain_1h_mm: 0 })], [forecast()], now)).toBe(false);
    expect(suitableWeather([air({ observed_at: new Date(now + 2 * minute) }), rain()], [forecast()], now)).toBe(false);
  });
  it('rejects unknown rain risk, high risk, gaps and incomplete coverage', () => {
    for (const probability of [null, NaN, -1, 50, 100]) {
      expect(suitableWeather([air(), rain()], [forecast({ rain_probability: probability })], now)).toBe(false);
    }
    expect(suitableWeather([air(), rain()], [forecast({ start: new Date(now + minute).toISOString() })], now)).toBe(false);
    expect(suitableWeather([air(), rain()], [forecast({ end: new Date(now + 179 * minute).toISOString() })], now)).toBe(false);
  });
});

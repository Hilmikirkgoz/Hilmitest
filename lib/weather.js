// Hava servisi katmanı. Şimdilik Open-Meteo (ücretsiz, anahtarsız, çoklu konum destekli).
// Başka bir servis (Apple WeatherKit, AccuWeather) eklemek için fetchForecasts ile aynı biçimde
// {lat, lng, hourly:{time, ...}, daily:{sunrise, sunset}} dizisi döndüren bir fonksiyon yazmak yeterli.
import { CONFIG } from './config.js';

export class WeatherError extends Error {
  constructor(message) {
    super(message);
    this.name = 'WeatherError';
  }
}

export const HOURLY_VARS = [
  'temperature_2m',
  'apparent_temperature',
  'relative_humidity_2m',
  'precipitation_probability',
  'precipitation',
  'weather_code',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'visibility',
  'is_day',
];

export function buildUrl(base, points, forecastDays) {
  const lat = points.map((p) => p.lat.toFixed(3)).join(',');
  const lng = points.map((p) => p.lng.toFixed(3)).join(',');
  return (
    `${base}?latitude=${lat}&longitude=${lng}` +
    `&hourly=${HOURLY_VARS.join(',')}&daily=sunrise,sunset` +
    `&timezone=auto&timeformat=unixtime&wind_speed_unit=kmh&forecast_days=${forecastDays}`
  );
}

function normalize(j) {
  return {
    lat: j.latitude,
    lng: j.longitude,
    utcOffset: j.utc_offset_seconds || 0,
    hourly: j.hourly,
    daily: j.daily || { sunrise: [], sunset: [] },
  };
}

/** Her nokta için saatlik tahmin getirir. Çok nokta varsa parçalar halinde paralel ister. */
export async function fetchForecasts(points, opts = {}) {
  const {
    days = 3,
    fetchImpl = globalThis.fetch,
    base = CONFIG.weather.url,
    chunk = CONFIG.weather.maxLocationsPerRequest,
  } = opts;
  const slices = [];
  for (let i = 0; i < points.length; i += chunk) slices.push(points.slice(i, i + chunk));

  const parts = await Promise.all(
    slices.map(async (slice) => {
      let res;
      try {
        res = await fetchImpl(buildUrl(base, slice, Math.max(1, Math.min(16, days))));
      } catch {
        throw new WeatherError('Hava servisine ulaşılamadı. İnternet bağlantını kontrol et.');
      }
      if (!res.ok) {
        let reason = '';
        try {
          reason = (await res.json()).reason || '';
        } catch {
          /* gövde yok */
        }
        throw new WeatherError(`Hava servisi hata döndürdü (${res.status}). ${reason}`.trim());
      }
      const json = await res.json();
      const arr = Array.isArray(json) ? json : [json]; // tek konumda dizi değil nesne gelir
      if (arr.length !== slice.length || arr.some((a) => !a.hourly?.time)) {
        throw new WeatherError('Hava servisinden beklenmeyen bir yanıt geldi.');
      }
      return arr.map(normalize);
    })
  );
  return parts.flat();
}

/** tMs'ye en yakın saatin değerleri. inRange=false: tahmin aralığının dışında (en yakın uç döner). */
export function pickHour(fc, tMs) {
  const times = fc.hourly.time;
  const ts = tMs / 1000;
  let lo = 0;
  let hi = times.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (times[mid] < ts) lo = mid + 1;
    else hi = mid;
  }
  let i = lo;
  if (i > 0 && Math.abs(times[i - 1] - ts) <= Math.abs(times[i] - ts)) i--;
  const h = fc.hourly;
  return {
    t: times[i] * 1000,
    inRange: ts >= times[0] - 5400 && ts <= times[times.length - 1] + 5400,
    temp: h.temperature_2m[i],
    feels: h.apparent_temperature[i],
    humidity: h.relative_humidity_2m[i],
    pop: h.precipitation_probability ? h.precipitation_probability[i] : null,
    precip: h.precipitation[i],
    code: h.weather_code[i],
    wind: h.wind_speed_10m[i],
    dir: h.wind_direction_10m[i],
    gust: h.wind_gusts_10m[i],
    vis: h.visibility ? h.visibility[i] : null,
    isDay: h.is_day[i],
  };
}

/** tMs'ye en yakın gün batımı (ms) ya da null. */
export function sunsetNear(fc, tMs) {
  const list = fc.daily?.sunset || [];
  let best = null;
  for (const s of list) {
    if (s == null) continue;
    if (best == null || Math.abs(s * 1000 - tMs) < Math.abs(best - tMs)) best = s * 1000;
  }
  return best;
}

/* ---- Önbellek: en son sonucu saklar; ağ yoksa eski veriyi göstermek için ---- */

export function cacheKey(points, days) {
  return `${days}|` + points.map((p) => `${p.lat.toFixed(2)},${p.lng.toFixed(2)}`).join(';');
}

export function readCache(storage, key, maxAgeMs, now = Date.now()) {
  try {
    const raw = JSON.parse(storage.getItem('mh.forecast') || 'null');
    if (!raw || raw.key !== key) return null;
    const age = now - raw.at;
    return { data: raw.data, at: raw.at, fresh: age <= maxAgeMs };
  } catch {
    return null;
  }
}

export function writeCache(storage, key, data, now = Date.now()) {
  try {
    storage.setItem('mh.forecast', JSON.stringify({ key, at: now, data }));
  } catch {
    /* depolama dolu ya da kapalı: önbellek olmadan devam */
  }
}

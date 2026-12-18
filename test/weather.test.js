import test from 'node:test';
import assert from 'node:assert/strict';
import { buildUrl, fetchForecasts, pickHour, sunsetNear, cacheKey, readCache, writeCache, WeatherError } from '../lib/weather.js';

const T0 = 1_800_000_000; // saat başına yakın bir unix zamanı (sn)
const hours = 48;
const series = (f) => Array.from({ length: hours }, (_, i) => f(i));

function apiLocation(lat, lng) {
  return {
    latitude: lat,
    longitude: lng,
    utc_offset_seconds: 10800,
    hourly: {
      time: series((i) => T0 + i * 3600),
      temperature_2m: series((i) => 10 + i),
      apparent_temperature: series((i) => 8 + i),
      relative_humidity_2m: series(() => 60),
      precipitation_probability: series(() => 10),
      precipitation: series((i) => (i === 5 ? 2.4 : 0)),
      weather_code: series((i) => (i === 5 ? 63 : 1)),
      wind_speed_10m: series(() => 20),
      wind_direction_10m: series(() => 270),
      wind_gusts_10m: series(() => 30),
      visibility: series(() => 24000),
      is_day: series((i) => (i < 8 ? 1 : 0)),
    },
    daily: { sunrise: [T0 - 7200, T0 + 80000], sunset: [T0 + 30000, T0 + 116000] },
  };
}

// URL'deki enlem listesine göre cevap veren sahte fetch; kaç kez çağrıldığını sayar
function mockFetch(opts = {}) {
  const calls = [];
  const fn = async (url) => {
    calls.push(url);
    if (opts.status) return { ok: false, status: opts.status, json: async () => ({ error: true, reason: opts.reason }) };
    const lats = new URL(url).searchParams.get('latitude').split(',').map(Number);
    const lngs = new URL(url).searchParams.get('longitude').split(',').map(Number);
    const out = lats.map((la, i) => apiLocation(la, lngs[i]));
    return { ok: true, status: 200, json: async () => (out.length === 1 ? out[0] : out) };
  };
  fn.calls = calls;
  return fn;
}

const pts = (n) => Array.from({ length: n }, (_, i) => ({ lat: 40 + i * 0.1, lng: 30 + i * 0.1 }));

test('istek adresi: konumlar, saatlik değişkenler, unix zaman ve km/s', () => {
  const u = new URL(buildUrl('https://x.test/v1/forecast', pts(3), 2));
  assert.equal(u.searchParams.get('latitude'), '40.000,40.100,40.200');
  assert.equal(u.searchParams.get('timeformat'), 'unixtime');
  assert.equal(u.searchParams.get('wind_speed_unit'), 'kmh');
  assert.equal(u.searchParams.get('forecast_days'), '2');
  assert.match(u.searchParams.get('hourly'), /wind_gusts_10m/);
  assert.match(u.searchParams.get('hourly'), /precipitation_probability/);
  assert.match(u.searchParams.get('daily'), /sunset/);
});

test('çoklu konum yanıtı diziyle, tek konum nesneyle gelse de çözülür', async () => {
  const many = await fetchForecasts(pts(3), { fetchImpl: mockFetch(), base: 'https://x.test' });
  assert.equal(many.length, 3);
  const one = await fetchForecasts(pts(1), { fetchImpl: mockFetch(), base: 'https://x.test' });
  assert.equal(one.length, 1);
  assert.equal(one[0].utcOffset, 10800);
});

test('çok nokta parçalara bölünür ve sıra korunur', async () => {
  const f = mockFetch();
  const out = await fetchForecasts(pts(5), { fetchImpl: f, base: 'https://x.test', chunk: 2 });
  assert.equal(f.calls.length, 3);
  assert.deepEqual(out.map((o) => o.lat), [40, 40.1, 40.2, 40.3, 40.4]);
});

test('servis hatası sebebiyle birlikte bildirilir; ağ hatası da anlaşılır', async () => {
  await assert.rejects(
    fetchForecasts(pts(2), { fetchImpl: mockFetch({ status: 429, reason: 'Çok fazla istek' }), base: 'https://x.test' }),
    (e) => e instanceof WeatherError && /429/.test(e.message) && /Çok fazla/.test(e.message)
  );
  await assert.rejects(
    fetchForecasts(pts(2), { fetchImpl: async () => { throw new TypeError('Failed to fetch'); }, base: 'https://x.test' }),
    (e) => e instanceof WeatherError && /İnternet/.test(e.message)
  );
});

test('beklenmeyen yanıt biçimi hata verir', async () => {
  const bad = async () => ({ ok: true, status: 200, json: async () => ({ latitude: 1 }) });
  await assert.rejects(fetchForecasts(pts(1), { fetchImpl: bad, base: 'https://x.test' }), WeatherError);
});

test('saat seçimi: en yakın saat, aralık dışı işaretlenir', async () => {
  const [fc] = await fetchForecasts(pts(1), { fetchImpl: mockFetch(), base: 'https://x.test' });
  const at = (sec) => pickHour(fc, (T0 + sec) * 1000);
  assert.equal(at(5 * 3600 + 600).precip, 2.4); // 5. saatten 10 dk sonra → 5. saat
  assert.equal(at(4 * 3600 + 2000).precip, 2.4); // 4 saat 33 dk → 5. saate daha yakın
  assert.equal(at(4 * 3600 + 1000).precip, 0); // 4 saat 17 dk → 4. saat
  assert.equal(at(3600).temp, 11);
  assert.equal(at(0).inRange, true);
  assert.equal(at(-3 * 3600).inRange, false);
  assert.equal(at(100 * 3600).inRange, false);
  assert.equal(at(100 * 3600).temp, 10 + 47); // aralık dışında en yakın uç
  assert.equal(at(9 * 3600).isDay, 0);
});

test('gün batımı: zamana en yakın olanı verir', async () => {
  const [fc] = await fetchForecasts(pts(1), { fetchImpl: mockFetch(), base: 'https://x.test' });
  assert.equal(sunsetNear(fc, (T0 + 29000) * 1000), (T0 + 30000) * 1000);
  assert.equal(sunsetNear(fc, (T0 + 110000) * 1000), (T0 + 116000) * 1000);
});

test('önbellek: aynı anahtarda taze, süresi geçince eski ama okunabilir, farklı anahtarda yok', () => {
  const store = new Map();
  const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const key = cacheKey(pts(3), 3);
  writeCache(storage, key, [{ a: 1 }], 1000);
  assert.equal(readCache(storage, key, 60000, 5000).fresh, true);
  const stale = readCache(storage, key, 60000, 1000 + 61000);
  assert.equal(stale.fresh, false);
  assert.deepEqual(stale.data, [{ a: 1 }]);
  assert.equal(readCache(storage, cacheKey(pts(4), 3), 60000, 5000), null);
});

test('depolama hata verirse önbellek sessizce atlanır', () => {
  const broken = { getItem: () => { throw new Error('kapalı'); }, setItem: () => { throw new Error('dolu'); } };
  assert.doesNotThrow(() => writeCache(broken, 'k', []));
  assert.equal(readCache(broken, 'k', 1), null);
});

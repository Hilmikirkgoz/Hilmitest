import test from 'node:test';
import assert from 'node:assert/strict';
import { computePlan, tripScore, departureCandidates, pickBest, summarize, firstAlert } from '../lib/plan.js';

const BASE = 1_800_000_000 - (1_800_000_000 % 3600); // saat başı (sn)
const N = 72;

// Her konum için saatlik sentetik tahmin; rainHours ve o konumda yağmur yağan saatler (BASE'e göre)
function forecast(rainHours = []) {
  const h = (f) => Array.from({ length: N }, (_, i) => f(i));
  return {
    hourly: {
      time: h((i) => BASE + i * 3600),
      temperature_2m: h(() => 16),
      apparent_temperature: h(() => 16),
      relative_humidity_2m: h(() => 60),
      precipitation_probability: h((i) => (rainHours.includes(i) ? 90 : 5)),
      precipitation: h((i) => (rainHours.includes(i) ? 2.5 : 0)),
      weather_code: h((i) => (rainHours.includes(i) ? 63 : 1)),
      wind_speed_10m: h(() => 12),
      wind_direction_10m: h(() => 180),
      wind_gusts_10m: h(() => 18),
      visibility: h(() => 20000),
      is_day: h(() => 1),
    },
    daily: { sunrise: [], sunset: [BASE + 40000] },
  };
}

const samples = [0, 100, 200].map((km) => ({ km, lat: 40, lng: 30 + km / 100, bearing: 90 }));
const nowMs = (BASE + 600) * 1000; // saat başından 10 dk sonra
const H = 3600 * 1000;
// orta nokta (km 100) 1-3. saatlerde yağmurlu
const forecasts = [forecast(), forecast([1, 2, 3]), forecast()];

test('varış saatleri hıza göre dağılır ve her durağa o saatin havası eşlenir', () => {
  const stops = computePlan({ samples, forecasts, departMs: nowMs, speedKmh: 100 });
  assert.equal(stops.length, 3);
  assert.equal(stops[1].etaMs - stops[0].etaMs, H);
  assert.equal(stops[1].w.code, 63); // km 100'e varış ≈ 1. saat → yağmur
  assert.equal(stops[1].risk.level, 'bad');
  assert.equal(stops[0].risk.level, 'ok');
  assert.equal(stops[2].risk.level, 'ok');
});

test('etaFn verilirse (canlı takip) varış saatleri onunla hesaplanır', () => {
  const stops = computePlan({ samples, forecasts, departMs: 0, speedKmh: 100, etaFn: (km) => nowMs + 5 * H + (km / 100) * H });
  assert.equal(stops[1].w.code, 1); // artık 6. saatte varıyor → kuru
});

test('yolculuk skoru en kötü noktaya duyarlı', () => {
  const dry = computePlan({ samples, forecasts: [forecast(), forecast(), forecast()], departMs: nowMs, speedKmh: 100 });
  const wet = computePlan({ samples, forecasts, departMs: nowMs, speedKmh: 100 });
  assert.ok(tripScore(wet) > tripScore(dry) + 20);
});

test('kalkış adayları: şimdi + saat başları, aralığa sığanlar', () => {
  const c = departureCandidates({ samples, forecasts, nowMs, speedKmh: 100, horizonHours: 12 });
  assert.equal(c[0].departMs, nowMs);
  assert.equal(c[1].departMs, (BASE + 3600) * 1000);
  assert.ok(c.length >= 12 && c.length <= 14);
});

test('tahmin aralığına sığmayan kalkışlar atlanır', () => {
  const c = departureCandidates({ samples, forecasts, nowMs, speedKmh: 100, horizonHours: 200 });
  assert.ok(c.every((x) => x.departMs + 2 * H <= (BASE + N * 3600) * 1000 + 1.5 * H));
  assert.ok(c.length < 200);
});

test('öneri: yağmuru atlatan en erken kalkış seçilir', () => {
  const c = departureCandidates({ samples, forecasts, nowMs, speedKmh: 100, horizonHours: 12 });
  const best = pickBest(c);
  // km 100'e varış 4. saatte (kuru) olsun diye 3. saatte çıkmak gerekir
  assert.equal(best.departMs, (BASE + 3 * 3600) * 1000);
  assert.ok(c[0].score > best.score + 15);
  assert.equal(c[0].level, 'bad');
  assert.equal(best.level, 'ok');
});

test('her saat kuruysa öneri şimdi', () => {
  const dry = [forecast(), forecast(), forecast()];
  const c = departureCandidates({ samples, forecasts: dry, nowMs, speedKmh: 100, horizonHours: 12 });
  assert.equal(pickBest(c).departMs, nowMs);
});

test('özet ve ilk uyarı', () => {
  const stops = computePlan({ samples, forecasts, departMs: nowMs, speedKmh: 100 });
  const s = summarize(stops);
  assert.equal(s.level, 'bad');
  assert.equal(s.counts.bad, 1);
  assert.equal(s.worst.km, 100);
  assert.equal(s.arrivalDark, false);
  assert.equal(firstAlert(stops).km, 100);
  assert.equal(firstAlert(stops, 100), null); // 100 km'yi geçtikten sonra uyarı yok
  assert.equal(firstAlert(stops, -1, 50), null); // 50 km içinde yok
});

test('boş aday listesinde öneri null', () => {
  assert.equal(pickBest([]), null);
});

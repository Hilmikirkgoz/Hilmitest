import test from 'node:test';
import assert from 'node:assert/strict';
import { assess, windComponents, ridingFeel, levelOf, iconFor, describeCode, compass } from '../lib/risk.js';

const base = { temp: 20, feels: 20, humidity: 50, pop: 0, precip: 0, code: 1, wind: 10, dir: 0, gust: 15, vis: 20000, isDay: 1 };
const ctx = { bearing: 90, speedKmh: 80 };
const keys = (r) => r.reasons.map((x) => x.key);
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= tol, `beklenen ${b} ±${tol}, gelen ${a}`);

test('güzel hava: rahat, sebep yok', () => {
  const r = assess(base, ctx);
  assert.equal(r.level, 'ok');
  assert.equal(r.reasons.length, 0);
});

test('seviye eşikleri', () => {
  assert.equal(levelOf(29), 'ok');
  assert.equal(levelOf(30), 'warn');
  assert.equal(levelOf(59), 'warn');
  assert.equal(levelOf(60), 'bad');
});

test('yağmur şiddeti seviyeyi belirler', () => {
  assert.equal(assess({ ...base, precip: 0.5, code: 61 }, ctx).level, 'warn');
  assert.equal(assess({ ...base, precip: 2, code: 63 }, ctx).level, 'bad');
  assert.equal(assess({ ...base, precip: 0, pop: 80 }, ctx).level, 'warn');
  assert.equal(assess({ ...base, pop: 45 }, ctx).level, 'ok'); // düşük ihtimal: bilgi, uyarı değil
});

test('fırtına, buzlu yağış ve kar riskli', () => {
  for (const code of [95, 96, 99, 66, 75]) assert.equal(assess({ ...base, code }, ctx).level, 'bad', `kod ${code}`);
});

test('rüzgâr bileşenleri: karşıdan, arkadan, yandan', () => {
  const head = windComponents(30, 40, 90, 90); // doğuya giderken doğudan esiyor
  near(head.head, 30, 0.01);
  assert.equal(head.from, 'head');
  const tail = windComponents(30, 40, 270, 90);
  near(tail.head, -30, 0.01);
  assert.equal(tail.from, 'tail');
  const side = windComponents(30, 40, 0, 90);
  near(side.head, 0, 0.01);
  near(side.crossGust, 40, 0.01);
  assert.equal(side.from, 'side');
});

test('aynı rüzgâr yandan eserse karşıdandan daha tehlikeli', () => {
  const gusty = { ...base, wind: 35, gust: 50 };
  const side = assess({ ...gusty, dir: 0 }, ctx); // kuzeyden, doğuya giderken yan rüzgâr
  const head = assess({ ...gusty, dir: 90 }, ctx);
  assert.ok(side.score > head.score);
  assert.ok(keys(side).includes('cross'));
  assert.ok(!keys(head).includes('cross'));
});

test('sert hamle ve yan rüzgâr birleşince riskli', () => {
  const r = assess({ ...base, wind: 40, gust: 62, dir: 0 }, ctx);
  assert.equal(r.level, 'bad');
});

test('sürüş hissi: 5 °C ve 90 km/s → rüzgâr soğuması uygulanır (standart formül)', () => {
  // 5 °C'de standart rüzgâr soğuması geçerli (≤10°C)
  // vRel=90, wind10m=15 → extraWind=75 → vEff=75
  // WC = 13.12 + 0.6215*5 - 11.37*75^0.16 + 0.3965*5*75^0.16 ≈ -2.5°C
  near(ridingFeel(5, 5, 90, 15), -2.5, 0.5);
});

test('sürüş hissi: 10 °C ve 90 km/s → rüzgâr soğuması uygulanır', () => {
  // 10 °C sınırda, hala formül geçerli
  // WC ≈ 4.6°C
  near(ridingFeel(10, 10, 90, 15), 4.6, 0.5);
});

test('sürüş hissi: 15 °C ve 90 km/s → hafif konvektif soğuma (apparent korur)', () => {
  // 10-20°C arası: hafif soğuma ama apparent'tan düşük olmaz
  // extraWind=75 → cooling=0.65°C → temp-cooling=14.35, base=15 → max=15
  const result = ridingFeel(15, 15, 90, 15);
  assert.equal(result, 15);
});

test('sürüş hissi: 15 °C ve 90 km/s, apparent 12 → soğuma uygulanır', () => {
  // apparent temp'ten düşükse soğuma etkisi görünür
  // temp=15, apparent=12, vRel=90, wind10m=15
  // cooling=0.65 → temp-cooling=14.35, base=12 → max=14.35
  const result = ridingFeel(15, 12, 90, 15);
  near(result, 14.35, 0.1);
});

test('20 °C üstünde sürüş hissi hava servisinin hissedilen değerini kullanır', () => {
  assert.equal(ridingFeel(28, 31, 90), 31);
});

test('nemli ve 1 °C: buzlanma ve soğuk birlikte uyarılır', () => {
  const r = assess({ ...base, temp: 1, feels: 0, humidity: 92 }, ctx);
  assert.notEqual(r.level, 'ok');
  assert.ok(keys(r).includes('ice'));
  assert.ok(keys(r).includes('chill'));
});

test('kuru ve -3 °C: buzlanma ile soğuk aynı aile, birleşip riskliye sıçramaz', () => {
  const r = assess({ ...base, temp: -3, feels: -6, humidity: 50 }, ctx);
  // Yeni formül: -3°C, vRel≈80, wind10m=10 → extraWind=70 → vEff=70
  // WC = 13.12 + 0.6215*(-3) - 11.37*70^0.16 + 0.3965*(-3)*70^0.16 ≈ -15°C
  assert.ok(r.feel < -10 && r.feel > -18, `sürüş hissi ${r.feel}`);
  assert.equal(r.level, 'warn');
  assert.ok(r.score < 60);
});

test('aynı hamle hem rüzgâr hem yan rüzgâr sayılsa da tek etken olarak puanlanır ve tek sebep gösterilir', () => {
  const r = assess({ ...base, wind: 40, gust: 50, dir: 0 }, ctx); // yan rüzgâr hamlesi 50 km/s
  assert.equal(r.score, 80);
  assert.ok(keys(r).includes('cross'));
  assert.ok(!keys(r).includes('wind'));
});

test('farklı ailelerden iki ciddi etken birleşince bonus eklenir', () => {
  const r = assess({ ...base, precip: 0.5, code: 61, wind: 40, gust: 50, dir: 90 }, ctx); // hafif yağmur 38 + rüzgâr 48
  assert.equal(r.score, 56);
});

test('0 °C altı ve ıslak: buzlanma riskli', () => {
  const r = assess({ ...base, temp: -2, feels: -6, humidity: 90 }, ctx);
  assert.equal(r.level, 'bad');
});

test('sıcak uyarısı', () => {
  assert.equal(assess({ ...base, temp: 38, feels: 41 }, ctx).level, 'bad');
  assert.equal(assess({ ...base, temp: 33, feels: 34 }, ctx).level, 'ok');
});

test('görüş: yoğun sis riskli, hafif düşük görüş dikkat', () => {
  assert.equal(assess({ ...base, vis: 300, code: 45 }, ctx).level, 'bad');
  assert.equal(assess({ ...base, vis: 2000 }, ctx).level, 'warn');
});

test('karanlık tek başına seviyeyi değiştirmez ama işaretlenir', () => {
  const r = assess({ ...base, isDay: 0 }, ctx);
  assert.equal(r.night, true);
  assert.equal(r.level, 'ok');
  assert.equal(r.score, 12);
});

test('eksik veri (null) hata vermez', () => {
  const r = assess({ temp: null, feels: null, humidity: null, pop: null, precip: null, code: 0, wind: null, dir: null, gust: null, vis: null, isDay: 1 }, ctx);
  assert.equal(r.level, 'ok');
});

test('simge, ad ve pusula', () => {
  assert.equal(iconFor(0, 1), 'sun');
  assert.equal(iconFor(0, 0), 'moon');
  assert.equal(iconFor(2, 0), 'partly-night');
  assert.equal(iconFor(95, 1), 'storm');
  assert.equal(describeCode(63), 'Yağmur');
  assert.equal(compass(315), 'KB');
  assert.equal(compass(359), 'K');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  haversineKm,
  bearingDeg,
  decimate,
  buildRoute,
  pointAt,
  samplePoints,
  sliceRoute,
  snapToRoute,
  etaMs,
} from '../lib/geo.js';

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} beklenen ${b} ±${tol}, gelen ${a}`);
const line = (n, lngEnd) => Array.from({ length: n }, (_, i) => ({ lat: 0, lng: (lngEnd * i) / (n - 1) }));

test('İstanbul-Ankara kuş uçuşu yaklaşık 350 km', () => {
  const d = haversineKm({ lat: 41.0082, lng: 28.9784 }, { lat: 39.9334, lng: 32.8597 });
  near(d, 351, 4);
});

test('yön açıları: kuzey 0, doğu 90, güney 180, batı 270', () => {
  const o = { lat: 0, lng: 0 };
  near(bearingDeg(o, { lat: 1, lng: 0 }), 0, 0.01);
  near(bearingDeg(o, { lat: 0, lng: 1 }), 90, 0.01);
  near(bearingDeg(o, { lat: -1, lng: 0 }), 180, 0.01);
  near(bearingDeg(o, { lat: 0, lng: -1 }), 270, 0.01);
});

test('rota uzunluğu ve noktaların konumu', () => {
  const r = buildRoute(line(11, 1)); // ekvatorda 1 derece ≈ 111,2 km
  near(r.total, 111.2, 0.2);
  const mid = pointAt(r, r.total / 2);
  near(mid.lng, 0.5, 0.001);
  assert.deepEqual(pointAt(r, -5), { lat: 0, lng: 0 });
  near(pointAt(r, 9999).lng, 1, 1e-9);
});

test('50 km örnekleme: başlangıç ve bitiş her zaman var', () => {
  const r = buildRoute(line(11, 1));
  const s = samplePoints(r, 50).map((p) => Math.round(p.km));
  assert.deepEqual(s, [0, 50, 100, 111]);
});

test('bitişe aralığın %20\'sinden yakın örnek bitişle birleşir', () => {
  const r = buildRoute(line(3, 0.917)); // ≈ 102 km
  const s = samplePoints(r, 50).map((p) => Math.round(p.km));
  assert.deepEqual(s, [0, 50, 102]);
});

test('örneklerde gidiş yönü doğuya bakar', () => {
  const r = buildRoute(line(11, 1));
  for (const p of samplePoints(r, 50)) near(p.bearing, 90, 0.5);
});

test('rotaya oturtma: yakın nokta doğru km verir, uzak nokta sapmayı bildirir', () => {
  const r = buildRoute(line(11, 1));
  const a = snapToRoute(r, { lat: 0.002, lng: 0.5 });
  near(a.km, 55.6, 0.3);
  assert.ok(a.distKm < 0.3);
  const b = snapToRoute(r, { lat: 0.5, lng: 0.5 });
  assert.ok(b.distKm > 50);
});

test('ipucu verilince yerel arama, sapma büyükse genel aramaya döner', () => {
  const r = buildRoute(line(11, 1));
  const a = snapToRoute(r, { lat: 0, lng: 0.3 }, { hintKm: 30, windowKm: 10 });
  near(a.km, 33.4, 0.3);
  // ipucu yanlış (90 km) ama konum 33 km'de: yerel pencerede bulunamaz, genel arama düzeltir
  const b = snapToRoute(r, { lat: 0, lng: 0.3 }, { hintKm: 90, windowKm: 5 });
  near(b.km, 33.4, 0.3);
});

test('çizim parçası: uçlar tam km noktasında, arada köşe noktaları var', () => {
  const r = buildRoute(line(11, 1));
  const seg = sliceRoute(r, 10, 30);
  near(seg[0][1], 10 / 111.195, 1e-3);
  near(seg[seg.length - 1][1], 30 / 111.195, 1e-3);
  assert.ok(seg.length >= 3);
});

test('seyreltme: en az 40 m aralıklı nokta bırakır, uçları korur', () => {
  const pts = Array.from({ length: 1000 }, (_, i) => ({ lat: 0, lng: (i * 10) / 111195 })); // 10 m aralık
  const out = decimate(pts, 40);
  assert.ok(out.length < 300 && out.length > 200);
  assert.deepEqual(out[0], pts[0]);
  assert.deepEqual(out[out.length - 1], pts[999]);
});

test('varış saati: 160 km, 80 km/s → 2 saat', () => {
  assert.equal(etaMs(1000, 160, 80), 1000 + 2 * 3600000);
});

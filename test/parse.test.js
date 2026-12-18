import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { DOMParser } from '@xmldom/xmldom';
import { parseGPX, parseKML, parseRouteBytes, parseMapLink, parseDurationMinutes, unzipEntry, RouteError } from '../lib/parse.js';

const DP = DOMParser;

const GPX_TRK = `<?xml version="1.0"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><name>Meta adı</name></metadata>
<trk><name>Bolu turu</name><trkseg>
<trkpt lat="40.74" lon="31.61"><ele>700</ele></trkpt>
<trkpt lat="40.80" lon="32.19"></trkpt>
<trkpt lat="39.93" lon="32.86"></trkpt>
</trkseg></trk></gpx>`;

const GPX_RTE_SPARSE = `<gpx version="1.1"><rte><name>Seyrek</name>
<rtept lat="41.0" lon="29.0"/><rtept lat="40.7" lon="31.6"/><rtept lat="39.9" lon="32.8"/></rte></gpx>`;

const GPX_RTE_DENSE = `<gpx version="1.1"><rte>${Array.from({ length: 20 }, (_, i) => `<rtept lat="40" lon="${30 + i * 0.01}"/>`).join('')}</rte></gpx>`;

const GPX_WPT = `<gpx version="1.1"><wpt lat="41.0" lon="29.0"><name>A</name></wpt><wpt lat="39.9" lon="32.8"><name>B</name></wpt></gpx>`;

const KML = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Haritam</name>
<Placemark><name>A</name><Point><coordinates>29.0,41.0,0</coordinates></Point></Placemark>
<Placemark><name>Yol tarifi</name><LineString><tessellate>1</tessellate><coordinates>
29.0,41.0,0 29.5,40.9,0 30.0,40.8,0
</coordinates></LineString></Placemark>
<Placemark><name>Devam</name><LineString><coordinates>30.0,40.8,0 31.0,40.7,0 32.0,40.0,0</coordinates></LineString></Placemark>
<Placemark><name>Başka bir çizgi</name><LineString><coordinates>10.0,10.0,0 10.1,10.1,0</coordinates></LineString></Placemark>
</Document></kml>`;

function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n);
  return b;
}
function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
// Testler için küçük zip yazıcı (CRC doğrulanmadığı için 0 yazılır).
function makeZip(name, content, deflate = true) {
  const raw = Buffer.from(content);
  const data = deflate ? zlib.deflateRawSync(raw) : raw;
  const method = deflate ? 8 : 0;
  const nameB = Buffer.from(name);
  const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0), u16(method), u16(0), u16(0), u32(0), u32(data.length), u32(raw.length), u16(nameB.length), u16(0), nameB, data]);
  const central = Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0), u16(method), u16(0), u16(0), u32(0), u32(data.length), u32(raw.length), u16(nameB.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(0), nameB]);
  const eocd = Buffer.concat([u32(0x06054b50), u16(0), u16(0), u16(1), u16(1), u32(central.length), u32(local.length), u16(0)]);
  return new Uint8Array(Buffer.concat([local, central, eocd]));
}

test('GPX iz: noktalar ve iz adı (metadata adı değil)', () => {
  const r = parseGPX(GPX_TRK, DP);
  assert.equal(r.name, 'Bolu turu');
  assert.equal(r.points.length, 3);
  assert.deepEqual(r.points[0], { lat: 40.74, lng: 31.61 });
  assert.equal(r.needsRouting, false);
});

test('GPX rota: seyrek noktalar yol ağıyla birleştirilmek üzere durak olur, sık noktalar iz olur', () => {
  const sparse = parseGPX(GPX_RTE_SPARSE, DP);
  assert.equal(sparse.needsRouting, true);
  assert.equal(sparse.waypoints.length, 3);
  const dense = parseGPX(GPX_RTE_DENSE, DP);
  assert.equal(dense.needsRouting, false);
  assert.equal(dense.points.length, 20);
});

test('GPX yalnızca yer işareti: durak listesi', () => {
  const r = parseGPX(GPX_WPT, DP);
  assert.equal(r.needsRouting, true);
  assert.equal(r.waypoints.length, 2);
});

test('GPX boşsa anlaşılır hata', () => {
  assert.throws(() => parseGPX('<gpx></gpx>', DP), (e) => e instanceof RouteError && e.code === 'empty');
});

test('KML: uç uca çizgiler birleşir, kopuk çizgi dışarıda kalır; boylam,enlem sırası doğru okunur', () => {
  const r = parseKML(KML, DP);
  assert.equal(r.points.length, 6);
  assert.deepEqual(r.points[0], { lat: 41.0, lng: 29.0 });
  assert.deepEqual(r.points[5], { lat: 40.0, lng: 32.0 });
  assert.match(r.note, /3 çizgi/);
  assert.equal(r.name, 'Haritam');
});

test('KML yalnızca noktalar: durak listesi', () => {
  const kml = `<kml><Document><Placemark><Point><coordinates>29,41</coordinates></Point></Placemark><Placemark><Point><coordinates>32,40</coordinates></Point></Placemark></Document></kml>`;
  const r = parseKML(kml, DP);
  assert.equal(r.needsRouting, true);
  assert.deepEqual(r.waypoints[1], { lat: 40, lng: 32 });
});

test('KMZ: sıkıştırılmış ve sıkıştırılmamış zip açılır', async () => {
  for (const deflate of [true, false]) {
    const zip = makeZip('doc.kml', KML, deflate);
    const r = await parseRouteBytes(zip, DP);
    assert.equal(r.points.length, 6, `deflate=${deflate}`);
  }
});

test('KMZ içinde kml yoksa hata', async () => {
  const zip = makeZip('resim.png', 'xx');
  await assert.rejects(unzipEntry(zip, /\.kml$/i), (e) => e instanceof RouteError);
});

test('dosya türü içeriğe göre anlaşılır; tanınmayan dosya hata verir', async () => {
  const gpx = await parseRouteBytes(new TextEncoder().encode(GPX_TRK), DP);
  assert.equal(gpx.points.length, 3);
  await assert.rejects(parseRouteBytes(new TextEncoder().encode('merhaba'), DP), (e) => e.code === 'parse');
});

test('süre ayrıştırma: farklı yazımlar dakikaya çevrilir', () => {
  assert.equal(parseDurationMinutes('4:30'), 270);
  assert.equal(parseDurationMinutes('4 sa 30 dk'), 270);
  assert.equal(parseDurationMinutes('4 saat'), 240);
  assert.equal(parseDurationMinutes('45 dk'), 45);
  assert.equal(parseDurationMinutes('1sa5dk'), 65);
  assert.equal(parseDurationMinutes('270'), 270);
  assert.equal(parseDurationMinutes('  3:05 '), 185);
  assert.equal(parseDurationMinutes('abc'), null);
  assert.equal(parseDurationMinutes(''), null);
});

/* ---------------- Linkler ---------------- */

test('Google dir: yer adları', () => {
  const r = parseMapLink('https://www.google.com/maps/dir/Istanbul,+T%C3%BCrkiye/Bolu/Ankara/@40.5,31,8z/data=!4m2!4m1!3e0');
  assert.equal(r.source, 'google');
  assert.deepEqual(r.waypoints, [{ query: 'Istanbul, Türkiye' }, { query: 'Bolu' }, { query: 'Ankara' }]);
});

test('Google dir: data içindeki kesin koordinatlar adlara tercih edilir', () => {
  const url =
    'https://www.google.com/maps/dir/Kadikoy/Ankara/@40.5,31,8z/data=!4m10!4m9!1m3!2m2!1d29.0289!2d40.9906!1m3!2m2!1d32.8597!2d39.9334!3e0';
  const r = parseMapLink(url);
  assert.deepEqual(r.waypoints, [
    { lat: 40.9906, lng: 29.0289 },
    { lat: 39.9334, lng: 32.8597 },
  ]);
});

test('Google dir: yol üstünde koordinat', () => {
  const r = parseMapLink('https://www.google.com/maps/dir/41.0082,28.9784/39.9334,32.8597/');
  assert.deepEqual(r.waypoints, [
    { lat: 41.0082, lng: 28.9784 },
    { lat: 39.9334, lng: 32.8597 },
  ]);
});

test('Google api=1 biçimi: başlangıç, ara noktalar, varış', () => {
  const r = parseMapLink('https://www.google.com/maps/dir/?api=1&origin=Istanbul&destination=Ankara&waypoints=Bolu%7C40.8,32.2&travelmode=driving');
  assert.deepEqual(r.waypoints, [{ query: 'Istanbul' }, { query: 'Bolu' }, { lat: 40.8, lng: 32.2 }, { query: 'Ankara' }]);
});

test('Google: başlangıç yoksa mevcut konum', () => {
  const r = parseMapLink('https://www.google.com/maps/dir/?api=1&destination=Ankara');
  assert.deepEqual(r.waypoints[0], { here: true });
});

test('Google: "Konumunuz" durağı mevcut konuma çevrilir', () => {
  const r = parseMapLink('https://www.google.com/maps/dir/Konumunuz/Ankara/');
  assert.deepEqual(r.waypoints[0], { here: true });
});

test('Apple Maps: saddr ve daddr zinciri', () => {
  const r = parseMapLink('https://maps.apple.com/?saddr=41.0,29.0&daddr=Bolu+to:Ankara&dirflg=d');
  assert.equal(r.source, 'apple');
  assert.deepEqual(r.waypoints, [{ lat: 41, lng: 29 }, { query: 'Bolu' }, { query: 'Ankara' }]);
});

test('Yandex Haritalar: rtext enlem,boylam sırasıyla', () => {
  const r = parseMapLink('https://yandex.com.tr/maps/?rtext=41.0082,28.9784~40.7395,31.6116~39.9334,32.8597&rtt=auto');
  assert.equal(r.source, 'yandex');
  assert.deepEqual(r.waypoints[1], { lat: 40.7395, lng: 31.6116 });
  assert.equal(r.waypoints.length, 3);
});

test('paylaşım metni içindeki link ayıklanır', () => {
  const r = parseMapLink('Rotam:\nhttps://www.google.com/maps/dir/Bolu/Ankara/ \nİyi yolculuklar');
  assert.equal(r.waypoints.length, 2);
});

test('kısa linkler ve desteklenmeyen siteler anlaşılır hata verir', () => {
  assert.throws(() => parseMapLink('https://maps.app.goo.gl/abc123'), (e) => e.code === 'short-link' && /Safari/.test(e.message));
  assert.throws(() => parseMapLink('https://example.com/rota'), (e) => e.code === 'bad-link');
  assert.throws(() => parseMapLink('https://www.google.com/maps/place/Bolu'), (e) => e.code === 'no-waypoints');
  assert.throws(() => parseMapLink('bu bir link değil'), (e) => e instanceof RouteError);
});

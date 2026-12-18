// Rota içe aktarma: GPX, KML, KMZ dosyaları ve Google / Apple / Yandex harita linkleri.
import { RouteError } from './errors.js';
import { haversineKm } from './geo.js';

export { RouteError };

/* ------------------------------------------------------------------ XML yardımcıları */

function parseXml(text, DP) {
  const Parser = DP || globalThis.DOMParser;
  const doc = new Parser().parseFromString(text, 'text/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new RouteError('Dosya okunamadı: geçerli bir GPX ya da KML değil.', 'parse');
  }
  return doc;
}

const tags = (node, name) => Array.from(node.getElementsByTagName(name));

function childText(el, name) {
  for (const c of Array.from(el.childNodes || [])) {
    if (c.nodeName === name) return (c.textContent || '').trim();
  }
  return '';
}

function routeLengthKm(pts) {
  let s = 0;
  for (let i = 1; i < pts.length; i++) s += haversineKm(pts[i - 1], pts[i]);
  return s;
}

/* ------------------------------------------------------------------ GPX */

function gpxPoint(el) {
  const lat = parseFloat(el.getAttribute('lat'));
  const lng = parseFloat(el.getAttribute('lon'));
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/**
 * Dönen nesne: { name, points, waypoints, needsRouting }
 *  - points: çizilecek gerçek iz (varsa)
 *  - waypoints: sadece birkaç ara nokta varsa; yol ağıyla birleştirilmesi gerekir
 */
export function parseGPX(text, DP) {
  const doc = parseXml(text, DP);
  const trk = tags(doc, 'trk')[0];
  const rte = tags(doc, 'rte')[0];
  const meta = tags(doc, 'metadata')[0];
  const name =
    (trk && childText(trk, 'name')) || (rte && childText(rte, 'name')) || (meta && childText(meta, 'name')) || '';

  const trkpts = tags(doc, 'trkpt').map(gpxPoint).filter(Boolean);
  if (trkpts.length >= 2) return { name, points: trkpts, waypoints: null, needsRouting: false };

  const rtepts = tags(doc, 'rtept').map(gpxPoint).filter(Boolean);
  if (rtepts.length >= 2) {
    const avgSpacing = routeLengthKm(rtepts) / (rtepts.length - 1);
    if (avgSpacing <= 2) return { name, points: rtepts, waypoints: null, needsRouting: false };
    return { name, points: null, waypoints: rtepts, needsRouting: true };
  }

  const wpts = tags(doc, 'wpt').map(gpxPoint).filter(Boolean);
  if (wpts.length >= 2) return { name, points: null, waypoints: wpts, needsRouting: true };

  throw new RouteError('GPX dosyasında rota ya da iz bulunamadı.', 'empty');
}

/* ------------------------------------------------------------------ KML */

function parseCoordString(s) {
  return s
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const [lng, lat] = tok.split(',').map(parseFloat);
      return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
    })
    .filter(Boolean);
}

// Birbirine uç uca eklenen çizgileri (ör. Google'ın bacak bacak dışa aktardığı rota) tek iz yapar.
function chainLines(lines) {
  const chains = [];
  let cur = null;
  for (const line of lines) {
    if (cur && haversineKm(cur[cur.length - 1], line[0]) < 2) {
      for (const p of line) cur.push(p);
    } else {
      cur = line.slice();
      chains.push(cur);
    }
  }
  let best = null;
  let bestLen = -1;
  for (const c of chains) {
    const len = routeLengthKm(c);
    if (len > bestLen) {
      best = c;
      bestLen = len;
    }
  }
  return best;
}

export function parseKML(text, DP) {
  const doc = parseXml(text, DP);
  const name = (tags(doc, 'name')[0]?.textContent || '').trim();
  const lines = [];
  const points = [];

  for (const pm of tags(doc, 'Placemark')) {
    for (const ls of tags(pm, 'LineString')) {
      const c = tags(ls, 'coordinates')[0];
      if (!c) continue;
      const p = parseCoordString(c.textContent || '');
      if (p.length >= 2) lines.push(p);
    }
    for (const tr of tags(pm, 'gx:Track')) {
      const p = tags(tr, 'gx:coord')
        .map((e) => {
          const [lng, lat] = (e.textContent || '').trim().split(/\s+/).map(parseFloat);
          return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
        })
        .filter(Boolean);
      if (p.length >= 2) lines.push(p);
    }
    for (const pt of tags(pm, 'Point')) {
      const c = tags(pt, 'coordinates')[0];
      const p = c ? parseCoordString(c.textContent || '')[0] : null;
      if (p) points.push(p);
    }
  }

  const chain = chainLines(lines);
  if (chain) {
    return {
      name,
      points: chain,
      waypoints: null,
      needsRouting: false,
      note: lines.length > 1 ? `${lines.length} çizgi bulundu, en uzun bağlantılı iz kullanıldı.` : '',
    };
  }
  if (points.length >= 2) return { name, points: null, waypoints: points, needsRouting: true };
  throw new RouteError('KML içinde rota çizgisi bulunamadı. My Maps\'te rotayı "Yol tarifi" katmanıyla oluşturup dışa aktar.', 'empty');
}

/* ------------------------------------------------------------------ KMZ (zip) */

/** Zip içinden, adı matcher'a uyan ilk dosyayı açar. KMZ için yeterli, genel amaçlı değildir. */
export async function unzipEntry(input, matcher) {
  const u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new RouteError('KMZ dosyası bozuk görünüyor.', 'parse');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  let found = null;
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const compSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen));
    if (matcher.test(name) && (!found || /(^|\/)doc\.kml$/i.test(name))) {
      found = { method, compSize, localOffset };
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (!found) throw new RouteError('KMZ içinde .kml dosyası bulunamadı.', 'empty');
  const lo = found.localOffset;
  const start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
  const data = u8.subarray(start, start + found.compSize);
  if (found.method === 0) return data;
  if (found.method !== 8) throw new RouteError('KMZ sıkıştırma yöntemi desteklenmiyor.', 'parse');
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Dosya baytlarından rota çıkarır (GPX, KML ya da KMZ; uzantıya değil içeriğe bakar). */
export async function parseRouteBytes(input, DP) {
  let u8 = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (u8[0] === 0x50 && u8[1] === 0x4b) u8 = await unzipEntry(u8, /\.kml$/i);
  const text = new TextDecoder('utf-8').decode(u8);
  if (/<gpx[\s>]/i.test(text)) return parseGPX(text, DP);
  if (/<kml[\s>]/i.test(text)) return parseKML(text, DP);
  throw new RouteError('Bu dosya GPX, KML ya da KMZ gibi görünmüyor.', 'parse');
}

/* ------------------------------------------------------------------ Süre */

/** "4:30", "4 sa 30 dk", "4 saat", "45 dk" ya da düz dakika ("270") → dakika; anlaşılmazsa null. */
export function parseDurationMinutes(text) {
  const t = String(text).trim().toLowerCase();
  let m = t.match(/^(\d{1,2})\s*:\s*(\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  m = t.match(/^(?:(\d+)\s*(?:saat|sa|h))?\s*(?:(\d+)\s*(?:dakika|dk|min|m))?$/);
  if (m && (m[1] || m[2])) return (Number(m[1]) || 0) * 60 + (Number(m[2]) || 0);
  if (/^\d+$/.test(t)) return Number(t);
  return null;
}

/* ------------------------------------------------------------------ Harita linkleri */

const COORD = /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/;
const HERE = /^(your location|konumunuz|konumun|konumum|current location|mevcut konum|my location)$/i;

function decode(s) {
  const plus = s.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(plus);
  } catch {
    return plus;
  }
}

/** Metni {lat,lng} | {here:true} | {query} noktasına çevirir. */
export function toWaypoint(str) {
  const s = (str || '').trim();
  if (!s) return null;
  const m = s.match(COORD);
  if (m) {
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) return { lat, lng };
  }
  if (HERE.test(s)) return { here: true };
  return { query: s };
}

function chainParam(value) {
  // "A to:B to:C" biçimi (Apple ve eski Google)
  return decode(value).split(/\s+to:\s*/i).map(toWaypoint).filter(Boolean);
}

function parseGoogle(u) {
  const path = u.pathname;
  const dirAt = path.indexOf('/dir/');
  if (dirAt >= 0) {
    const segs = [];
    for (const seg of path.slice(dirAt + 5).split('/')) {
      if (seg.startsWith('@') || seg.startsWith('data=')) break;
      if (seg) segs.push(decode(seg));
    }
    const wps = segs.map(toWaypoint).filter(Boolean);
    if (wps.length >= 2) {
      // Google, her durağın kesin koordinatını data parametresine !1d(boylam)!2d(enlem) olarak yazar.
      const coords = [...(path + u.search).matchAll(/!1d(-?\d+(?:\.\d+)?)!2d(-?\d+(?:\.\d+)?)/g)].map((m) => ({
        lat: Number(m[2]),
        lng: Number(m[1]),
      }));
      if (coords.length === wps.length && !wps.some((w) => w.here)) return coords;
      return wps;
    }
  }
  const q = u.searchParams;
  if (q.get('destination') || q.get('origin')) {
    const wps = [];
    wps.push(q.get('origin') ? toWaypoint(q.get('origin')) : { here: true });
    for (const w of (q.get('waypoints') || '').split('|')) {
      const wp = toWaypoint(w);
      if (wp) wps.push(wp);
    }
    wps.push(toWaypoint(q.get('destination')));
    return wps.filter(Boolean);
  }
  if (q.get('daddr')) {
    const wps = [];
    wps.push(q.get('saddr') ? toWaypoint(decode(q.get('saddr'))) : { here: true });
    wps.push(...chainParam(q.get('daddr')));
    return wps.filter(Boolean);
  }
  return [];
}

function parseApple(u) {
  const q = u.searchParams;
  if (!q.get('daddr')) return [];
  const wps = [];
  wps.push(q.get('saddr') ? toWaypoint(q.get('saddr')) : { here: true });
  wps.push(...chainParam(q.get('daddr')));
  return wps.filter(Boolean);
}

function parseYandex(u) {
  const rtext = u.searchParams.get('rtext');
  if (!rtext) return [];
  // Yandex: "enlem,boylam~enlem,boylam"; boş parça "konumum" demektir.
  return rtext.split('~').map((s) => (s.trim() ? toWaypoint(s) : { here: true })).filter(Boolean);
}

export function extractUrl(text) {
  const m = String(text).match(/https?:\/\/[^\s<>"']+/i);
  return m ? m[0] : null;
}

const SHORT_LINK_HELP =
  'Bu kısa bir paylaşım linki ve tarayıcıdan çözülemiyor. Linki Safari\'de aç, adres çubuğundaki uzun linki (…/maps/dir/…) kopyalayıp yapıştır. Olmazsa rotayı My Maps\'ten KML olarak dışa aktar.';

/**
 * Harita linkinden durak listesi çıkarır.
 * Döner: { source, waypoints: [{lat,lng} | {query} | {here:true}] }
 */
export function parseMapLink(input) {
  const raw = extractUrl(input) || String(input).trim();
  let u;
  try {
    u = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`);
  } catch {
    throw new RouteError('Bu geçerli bir link değil.', 'bad-link');
  }
  const host = u.hostname.toLowerCase();

  if (host === 'goo.gl' || host.endsWith('.goo.gl') || host === 'maps.apple' || /(^|\.)yandex\.[a-z.]+$/.test(host) && /\/maps\/-\//.test(u.pathname)) {
    throw new RouteError(SHORT_LINK_HELP, 'short-link');
  }

  let source;
  let waypoints;
  if (/(^|\.)google\.[a-z.]+$/.test(host)) {
    source = 'google';
    waypoints = parseGoogle(u);
  } else if (host === 'maps.apple.com') {
    source = 'apple';
    waypoints = parseApple(u);
  } else if (/(^|\.)yandex\.[a-z.]+$/.test(host)) {
    source = 'yandex';
    waypoints = parseYandex(u);
  } else {
    throw new RouteError('Yalnızca Google, Apple ve Yandex harita linkleri destekleniyor.', 'bad-link');
  }

  if (waypoints.length < 2) {
    throw new RouteError(
      'Linkte başlangıç ve varış noktası bulunamadı. Haritada önce bir yol tarifi oluştur, sonra o ekranın linkini kopyala.',
      'no-waypoints'
    );
  }
  return { source, waypoints };
}

// Ağ yardımcıları: adres arama, rota oluşturma, yer adı bulma, konum alma.
import { CONFIG } from './config.js';
import { RouteError } from './errors.js';

async function getJSON(url, { fetchImpl = globalThis.fetch, timeoutMs = 15000, tolerate = false } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ctrl.signal });
    let body = null;
    try {
      body = await res.json();
    } catch {
      /* gövde JSON değil */
    }
    if (!res.ok && !(tolerate && body)) throw new RouteError(`Servis hata döndürdü (${res.status}). Biraz sonra tekrar dene.`, 'http');
    if (body == null) throw new RouteError('Servisten beklenmeyen bir yanıt geldi.', 'http');
    return body;
  } catch (e) {
    if (e instanceof RouteError) throw e;
    if (e?.name === 'AbortError') throw new RouteError('Servis zamanında yanıt vermedi. Tekrar dene.', 'timeout');
    throw new RouteError('Ağ hatası: internet bağlantını kontrol et.', 'network');
  } finally {
    clearTimeout(timer);
  }
}

/** Metin adresi → {lat, lng, name} */
export async function geocode(query, opts) {
  const url = `${CONFIG.geocode.search}?format=jsonv2&limit=1&accept-language=tr&q=${encodeURIComponent(query)}`;
  const list = await getJSON(url, opts);
  if (!Array.isArray(list) || !list.length) {
    throw new RouteError(`"${query}" bulunamadı. Daha açık yaz (ör. "Bolu, Türkiye").`, 'not-found');
  }
  return {
    lat: Number(list[0].lat),
    lng: Number(list[0].lon),
    name: String(list[0].display_name || query).split(',')[0],
  };
}

/** Durak listesinden yol ağı üzerinde rota üretir (OSRM). */
export async function routeVia(waypoints, opts) {
  const coords = waypoints.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const url = `${CONFIG.routing.url}/${coords}?overview=full&geometries=geojson&steps=false`;
  const j = await getJSON(url, { ...opts, tolerate: true, timeoutMs: 30000 });
  if (j.code !== 'Ok' || !j.routes?.length) {
    const msg =
      j.code === 'NoRoute'
        ? 'Bu noktalar arasında karayolu bulunamadı. Noktalardan biri deniz ya da yol dışı bir yerde olabilir.'
        : `Rota oluşturulamadı${j.message ? `: ${j.message}` : '.'}`;
    throw new RouteError(msg, 'no-route');
  }
  const r = j.routes[0];
  return {
    points: r.geometry.coordinates.map(([lng, lat]) => ({ lat, lng })),
    distanceKm: r.distance / 1000,
    durationMin: r.duration / 60,
  };
}

/** Koordinat → kısa yer adı (ilçe/şehir). Bulunamazsa boş metin. */
export async function reverseName(lat, lng, opts) {
  const url = `${CONFIG.geocode.reverse}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&localityLanguage=tr`;
  const j = await getJSON(url, opts);
  const name = j.locality || j.city || j.principalSubdivision || '';
  return name.length > 30 ? name.slice(0, 30) : name;
}

/** Koordinat → tam adres bileşenleri (MGM için il/ilçe ayrıştırma). */
export async function reverseAddressComponents(lat, lng, opts) {
  const url = `${CONFIG.geocode.reverse}?latitude=${lat.toFixed(4)}&longitude=${lng.toFixed(4)}&localityLanguage=tr`;
  const j = await getJSON(url, opts);
  return {
    locality: j.locality || '',           // ilçe/belde
    city: j.city || '',                   // ilçe/şehir
    principalSubdivision: j.principalSubdivision || '', // il
    countryName: j.countryName || '',
    administrative: j.localityInfo?.administrative || [],
  };
}

export function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new RouteError('Bu tarayıcı konum özelliğini desteklemiyor.', 'geo'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      (e) =>
        reject(
          new RouteError(
            e.code === 1
              ? 'Konum izni verilmedi. Safari ayarlarından bu site için konuma izin ver.'
              : 'Konum alınamadı. Açık havada tekrar dene.',
            'geo'
          )
        ),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    );
  });
}

/**
 * Durakları koordinata çevirir: {lat,lng} aynen kalır, {query} adres aranır, {here} konumdan alınır.
 * Nominatim saniyede 1 istek şartı koyduğu için adres aramaları aralıklı yapılır.
 */
export async function resolveWaypoints(waypoints, opts = {}) {
  const out = [];
  let searched = 0;
  for (const wp of waypoints) {
    if (wp.here) {
      out.push(await currentPosition());
    } else if (wp.query) {
      if (searched++ > 0) await new Promise((r) => setTimeout(r, 1100));
      out.push(await geocode(wp.query, opts));
    } else {
      out.push(wp);
    }
  }
  return out;
}

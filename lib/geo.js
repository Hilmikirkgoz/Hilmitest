// Coğrafi hesaplar: mesafe, yön, rotayı belirli aralıkla örnekleme, rotaya oturtma.
// Tarayıcıdan bağımsız; Node testlerinde de çalışır.

const R_KM = 6371.0088;
const KM_PER_DEG = 111.195;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

export function haversineKm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** a'dan b'ye ilk yön açısı (0 = kuzey, 90 = doğu). */
export function bearingDeg(a, b) {
  const p1 = rad(a.lat);
  const p2 = rad(b.lat);
  const dl = rad(b.lng - a.lng);
  const y = Math.sin(dl) * Math.cos(p2);
  const x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** GPS gürültüsünü ve gereksiz yoğunluğu azaltır: son tutulan noktadan en az minMeters uzaktakileri korur. */
export function decimate(points, minMeters = 40) {
  if (points.length <= 2) return points.slice();
  const out = [points[0]];
  let last = points[0];
  for (let i = 1; i < points.length - 1; i++) {
    if (haversineKm(last, points[i]) * 1000 >= minMeters) {
      out.push(points[i]);
      last = points[i];
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

export function buildRoute(points) {
  const n = points.length;
  const cum = new Float64Array(n);
  for (let i = 1; i < n; i++) cum[i] = cum[i - 1] + haversineKm(points[i - 1], points[i]);
  return { pts: points, cum, total: cum[n - 1] };
}

// cum[i] <= km olan en büyük i
function locate(cum, km) {
  let lo = 0;
  let hi = cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cum[mid] <= km) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function pointAt(route, km) {
  const { pts, cum, total } = route;
  const k = Math.max(0, Math.min(total, km));
  const i = locate(cum, k);
  if (i >= pts.length - 1) return { lat: pts[pts.length - 1].lat, lng: pts[pts.length - 1].lng };
  const seg = cum[i + 1] - cum[i];
  const f = seg > 0 ? (k - cum[i]) / seg : 0;
  return {
    lat: pts[i].lat + (pts[i + 1].lat - pts[i].lat) * f,
    lng: pts[i].lng + (pts[i + 1].lng - pts[i].lng) * f,
  };
}

/** Rotanın km noktasındaki gidiş yönü; ±windowKm'lik pencereyle yumuşatılır. */
export function bearingAt(route, km, windowKm = 2) {
  const a = pointAt(route, Math.max(0, km - windowKm));
  const b = pointAt(route, Math.min(route.total, km + windowKm));
  if (a.lat === b.lat && a.lng === b.lng) return 0;
  return bearingDeg(a, b);
}

/** Her intervalKm'de bir nokta; başlangıç ve bitiş her zaman dahildir. */
export function samplePoints(route, intervalKm) {
  const out = [];
  const { total } = route;
  for (let km = 0; km < total - 1e-6; km += intervalKm) {
    // bitişe çok yakın (aralığın %20'sinden az) son örneği bitişle birleştir
    if (km > 0 && total - km < intervalKm * 0.2) break;
    out.push(km);
  }
  out.push(total);
  return out.map((km) => ({ km, ...pointAt(route, km), bearing: bearingAt(route, km) }));
}

/** Çizim için [fromKm, toKm] arasındaki rota parçası: [[lat,lng], ...] */
export function sliceRoute(route, fromKm, toKm) {
  const { pts, cum } = route;
  const out = [];
  const a = pointAt(route, fromKm);
  out.push([a.lat, a.lng]);
  for (let i = locate(cum, fromKm) + 1; i < pts.length && cum[i] < toKm; i++) {
    out.push([pts[i].lat, pts[i].lng]);
  }
  const b = pointAt(route, toKm);
  out.push([b.lat, b.lng]);
  return out;
}

/**
 * Bir GPS konumunu rotaya oturtur. {km, distKm} döner (distKm = rotadan sapma).
 * hintKm verilirse önce o çevresinde aranır; sapma büyükse tüm rotada aranır.
 */
export function snapToRoute(route, pos, opts = {}) {
  const { pts, cum } = route;
  const kx = KM_PER_DEG * Math.cos(rad(pos.lat));
  const ky = KM_PER_DEG;
  const scan = (i0, i1) => {
    let best = { distKm: Infinity, km: 0 };
    for (let i = i0; i < i1; i++) {
      const A = pts[i];
      const B = pts[i + 1];
      const ax = (A.lng - pos.lng) * kx;
      const ay = (A.lat - pos.lat) * ky;
      const dx = (B.lng - pos.lng) * kx - ax;
      const dy = (B.lat - pos.lat) * ky - ay;
      const len2 = dx * dx + dy * dy;
      let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(ax + t * dx, ay + t * dy);
      if (d < best.distKm) best = { distKm: d, km: cum[i] + t * (cum[i + 1] - cum[i]) };
    }
    return best;
  };
  if (opts.hintKm != null) {
    const w = opts.windowKm ?? 40;
    const i0 = locate(cum, Math.max(0, opts.hintKm - w));
    const i1 = Math.min(pts.length - 1, locate(cum, opts.hintKm + w) + 1);
    const local = scan(i0, i1);
    if (local.distKm <= 2) return local;
  }
  return scan(0, pts.length - 1);
}

export function etaMs(departMs, km, speedKmh) {
  return departMs + (km / speedKmh) * 3600000;
}

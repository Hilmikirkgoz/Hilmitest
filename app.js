// Hilmitest arayüzü: rota ekleme, harita, durak listesi, kalkış saati şeridi, canlı takip.
import { CONFIG } from './lib/config.js';
import { buildRoute, samplePoints, sliceRoute, snapToRoute, decimate } from './lib/geo.js';
import { parseRouteBytes, parseMapLink, parseDurationMinutes, toWaypoint, RouteError } from './lib/parse.js';
import { resolveWaypoints, routeVia, reverseName, reverseAddressComponents, currentPosition } from './lib/net.js';
import { fetchForecasts, cacheKey, readCache, writeCache } from './lib/weather.js';
import { computePlan, tripScore, departureCandidates, pickBest, summarize, firstAlert } from './lib/plan.js';
import { describeCode, iconFor, compass, LEVELS } from './lib/risk.js';
import { icon } from './icons.js';
import { SAMPLE_ROUTE } from './sample.js';

/* ------------------------------------------------------------------ yardımcılar */

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const cssVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const rank = { ok: 0, warn: 1, bad: 2 };
const worse = (a, b) => (rank[a] >= rank[b] ? a : b);
const isDark = () => matchMedia('(prefers-color-scheme: dark)').matches;
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

const store = {
  get(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v == null ? fallback : JSON.parse(v);
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* depolama kapalı ya da dolu: uygulama yine de çalışır */
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
    } catch {
      /* yoksay */
    }
  },
};

const timeFmt = new Intl.DateTimeFormat('tr-TR', { hour: '2-digit', minute: '2-digit' });
const weekdayFmt = new Intl.DateTimeFormat('tr-TR', { weekday: 'short' });
const fmtTime = (ms) => timeFmt.format(ms);
const num = (x, d = 0) => (x == null || Number.isNaN(x) ? '–' : x.toLocaleString('tr-TR', { maximumFractionDigits: d, minimumFractionDigits: d }));
const deg = (x) => (x == null || Number.isNaN(x) ? '–' : `${Math.round(x)}°`);

/** Hava servisi seçenekleri: her biri lat/lng ile çalışan web URL'si üretir. */
const WEATHER_SERVICES = [
  {
    id: 'accuweather',
    name: 'AccuWeather',
    icon: 'cloud-sun',
    // AccuWeather lokasyon arama sayfası - kullanıcı koordinatlarıyla arama yapabilir
    url: (lat, lng) => `https://www.accuweather.com/en/search-locations?query=${lat.toFixed(4)}%2C%20${lng.toFixed(4)}`,
    desc: 'Detailed hourly, 15-day forecasts, radar',
  },
  {
    id: 'mgm',
    name: 'MGM (Meteo Türkiye)',
    icon: 'cloud',
    // MGM: il/ilçe parametreli doğrudan tahmin sayfası.
    // reverse geocoding ile il/ilçe bulunur, sonra MGM sayfası açılır.
    url: null, // özel işlem gerektirir
    desc: 'Milli Hava Durumu, Türkiye için resmi tahmin',
  },
];

/** Seçili servisin URL'sini üretir. MGM için null döner (özel işlem gerektirir). */
function weatherServiceUrl(lat, lng, serviceId = 'accuweather') {
  const svc = WEATHER_SERVICES.find((s) => s.id === serviceId) || WEATHER_SERVICES[0];
  return svc.url ? svc.url(lat, lng) : null;
}

/** Servis seçici dropdown HTML'i üretir. */
function weatherServicePicker(lat, lng, selectedId = 'accuweather') {
  const options = WEATHER_SERVICES.map((s) => {
    // MGM için url null, data-url attribute olarak boş bırak
    const url = s.url ? s.url(lat, lng) : '';
    const sel = s.id === selectedId ? ' aria-selected="true"' : '';
    return `<button type="button" class="ws-opt" data-svc="${s.id}" data-url="${esc(url)}"${sel} tabindex="-1">
      <span class="ic">${icon(s.icon, 18)}</span>
      <span>${esc(s.name)}</span>
      <span class="ws-desc">${esc(s.desc)}</span>
    </button>`;
  }).join('');
  const defaultSvc = WEATHER_SERVICES.find(s => s.id === selectedId) || WEATHER_SERVICES[0];
  return `<div class="ws-picker" role="menu">
    <button type="button" class="btn outline ws-trigger" aria-haspopup="true" aria-expanded="false" aria-label="Hava servisi seç">
      ${icon(defaultSvc.icon, 16)} <span class="ws-label">${esc(defaultSvc.name)}</span> <span class="ic chev">${icon('chevron-down', 14)}</span>
    </button>
    <div class="ws-dropdown" role="menu" hidden>${options}</div>
  </div>`;
}

function dayTag(ms, refMs = Date.now()) {
  const a = new Date(ms);
  const b = new Date(refMs);
  const diff = Math.round((Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) - Date.UTC(b.getFullYear(), b.getMonth(), b.getDate())) / 864e5);
  if (diff <= 0) return '';
  return diff === 1 ? 'yarın' : weekdayFmt.format(ms);
}

function fmtDuration(minutes) {
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h} sa ${m} dk` : `${m} dk`;
}

let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), 3500);
}

/** MGM için koordinatlardan il/ilçe bulup MGM tahmin sayfasını açar. */
async function openMGMForCoordinates(lat, lng, trigger, dropdown) {
  // Trigger butonunu loading yap
  const originalHtml = trigger.innerHTML;
  const spinnerIcon = icon('spinner', 16);
  trigger.innerHTML = `${spinnerIcon} <span>Yükleniyor...</span>`;
  trigger.querySelector('.ic').classList.add('ic-spin');
  trigger.disabled = true;

  try {
    // BigDataCloud reverse geocoding ile yapılandırılmış adres bileşenlerini al
    const addr = await reverseAddressComponents(lat, lng);
    // addr: { locality, city, principalSubdivision, administrative[] }
    // Öncelik: administrative array (en detaylı), sonra city/locality/principalSubdivision
    let il = '';
    let ilce = '';

    // 1. administrative array'den il (adminLevel 4) ve ilçe (adminLevel 6) al
    for (const adm of addr.administrative || []) {
      if (adm.adminLevel === 4 && !il) il = adm.name;      // il
      if (adm.adminLevel === 6 && !ilce) ilce = adm.name;   // ilçe
    }

    // 2. Fallback: principalSubdivision (il) ve city/locality (ilçe)
    if (!il) il = addr.principalSubdivision || '';
    if (!ilce) ilce = addr.city || addr.locality || '';

    // 3. Son çare: ilçe hala boşsa ve il doluysa, ilçe = il (MGM il bazlı sayfa açar)
    //    Ama bu durumda ilçe parametresini GÖNDERMEYİZ, sadece il ile MGM anasayfasını açar.

    // MGM güncel URL formatı: il parametresi zorunlu, ilce opsiyonel
    // MGM siteleri bazen Türkçe karakterleri (ü, ç, ş, ı, ğ, ö) URL'de kabul etmez.
    // Güvenli olmak için Türkçe karakterleri ASCII'ye çevir (transliterasyon):
    //  ü→u, ç→c, ş→s, ı→i, ğ→g, ö→o (büyük harfler de aynı)
    function toAscii(str) {
      return str
        .replace(/[üÜ]/g, 'u')
        .replace(/[çÇ]/g, 'c')
        .replace(/[şŞ]/g, 's')
        .replace(/[ıİ]/g, 'i')
        .replace(/[ğĞ]/g, 'g')
        .replace(/[öÖ]/g, 'o');
    }

    // Eğer ilçe bulunamadıysa veya ilçe == ilse, sadece il parametresi gönder (il bazlı sayfa)
    const params = new URLSearchParams();
    if (il) params.set('il', toAscii(il));
    if (ilce && ilce !== il) params.set('ilce', toAscii(ilce));

    const mgmUrl = `https://www.mgm.gov.tr/tahmin/il-ve-ilceler.aspx?${params.toString()}`;
    console.log('[MGM] Reverse geocode:', addr, '-> il:', il, 'ilce:', ilce, '-> URL:', mgmUrl);
    window.open(mgmUrl, '_blank', 'noopener');
  } catch (e) {
    console.error('MGM reverse geocoding failed:', e);
    // Hata durumunda MGM arama sayfasına fallback (koordinat bazlı)
    const searchUrl = `https://www.mgm.gov.tr/arama/sonuc?q=${encodeURIComponent(lat.toFixed(4) + ',' + lng.toFixed(4))}`;
    window.open(searchUrl, '_blank', 'noopener');
  } finally {
    trigger.innerHTML = originalHtml;
    trigger.disabled = false;
    dropdown.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
  }
}

/* ------------------------------------------------------------------ durum */

const settings = { speedKmh: CONFIG.defaults.speedKmh, intervalKm: CONFIG.defaults.intervalKm, ...store.get('mh.settings', {}) };

const state = {
  route: null, // {name, points, autoName}
  rt: null, // geo.buildRoute çıktısı
  samples: [],
  forecasts: null,
  fetchedAt: 0,
  stale: false,
  status: 'idle', // idle | loading | error | ok
  error: '',
  departMs: Date.now(),
  stops: [],
  candidates: [],
  best: null,
  selected: -1,
  names: store.get('mh.names', {}),
  live: null,
  token: 0, // rota değişince eski asenkron işleri ayıklamak için
};

const nameKey = (s) => `${s.lat.toFixed(2)},${s.lng.toFixed(2)}`;
const nameOf = (s) => state.names[nameKey(s)] || '';

/* ------------------------------------------------------------------ harita */

let map;
let routeLayer;
let markLayer;
let liveLayer;
let tileLayer;

function initMap() {
  map = L.map('map', { zoomControl: false, attributionControl: false, zoomSnap: 0.25, zoomDelta: 0.5 }).setView([39.2, 35.2], 6);
  L.control.attribution({ prefix: false }).addAttribution(CONFIG.tiles.attribution).addTo(map);
  routeLayer = L.layerGroup().addTo(map);
  markLayer = L.layerGroup().addTo(map);
  liveLayer = L.layerGroup().addTo(map);
  const setTiles = () => {
    if (tileLayer) tileLayer.remove();
    // OSM tile sunucuları {s} subdomain (a/b/c) destekler, retina (@2x) yok
    tileLayer = L.tileLayer(isDark() ? CONFIG.tiles.dark : CONFIG.tiles.light, { subdomains: 'abc', maxZoom: 19 }).addTo(map);
    tileLayer.bringToBack();
    drawRoute();
  };
  setTiles();
  // OSM tiles light/dark aynı; dark mode için ayrı style yok, CSS filter ile koyulaştırılır
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', setTiles);
}

function drawRoute() {
  if (!map) return;
  routeLayer.clearLayers();
  if (!state.rt) {
    markLayer.clearLayers();
    return;
  }
  const all = state.rt.pts.map((p) => [p.lat, p.lng]);
  const common = { lineCap: 'round', lineJoin: 'round', interactive: false };
  L.polyline(all, { ...common, color: isDark() ? '#0B1117' : '#FFFFFF', weight: 11, opacity: 0.95 }).addTo(routeLayer);
  if (state.stops.length) {
    for (let i = 0; i < state.stops.length - 1; i++) {
      const a = state.stops[i];
      const b = state.stops[i + 1];
      const passed = state.live && !state.live.waiting && b.km <= state.live.km;
      L.polyline(sliceRoute(state.rt, a.km, b.km), {
        ...common,
        color: cssVar(`--${worse(a.risk.level, b.risk.level)}`),
        weight: 6,
        opacity: passed ? 0.35 : 1,
      }).addTo(routeLayer);
    }
  } else {
    L.polyline(all, { ...common, color: cssVar('--ink2'), weight: 6 }).addTo(routeLayer);
  }
  drawMarkers();
}

function drawMarkers() {
  if (!map) return;
  markLayer.clearLayers();
  const items = state.stops.length ? state.stops : state.samples;
  const ring = isDark() ? '#141E28' : '#FFFFFF';
  items.forEach((s, i) => {
    const level = s.risk ? s.risk.level : null;
    const m = L.circleMarker([s.lat, s.lng], {
      radius: i === state.selected ? 12 : 8,
      weight: 3,
      color: ring,
      fillColor: level ? cssVar(`--${level}`) : cssVar('--ink2'),
      fillOpacity: 1,
    });
    // Etiketler üst üste binmesin: yalnızca başlangıç, varış ve seçili durakta saat göster
    const showTip = i === 0 || i === items.length - 1 || i === state.selected;
    if (s.etaMs && showTip) m.bindTooltip(fmtTime(s.etaMs), { permanent: true, direction: 'top', offset: [0, -10], className: 'maptip' });
    m.on('click', () => selectStop(i, { fromMap: true }));
    m.addTo(markLayer);
  });
}

function drawLive(lat, lng) {
  liveLayer.clearLayers();
  if (lat == null) return;
  L.circleMarker([lat, lng], { radius: 18, weight: 0, fillColor: cssVar('--focus'), fillOpacity: 0.25, interactive: false }).addTo(liveLayer);
  L.circleMarker([lat, lng], { radius: 9, weight: 4, color: '#FFFFFF', fillColor: cssVar('--focus'), fillOpacity: 1, interactive: false }).addTo(liveLayer);
}

function fitRoute() {
  if (!map || !state.rt) return;
  map.invalidateSize();
  const bounds = L.latLngBounds(state.rt.pts.map((p) => [p.lat, p.lng]));
  map.fitBounds(bounds, { padding: [34, 34], animate: false });
}

/* ------------------------------------------------------------------ rota kurma */

function setRoute(route, { save = true } = {}) {
  const points = decimate(route.points, 40);
  if (points.length < 2) throw new RouteError('Rotada yeterli nokta yok.');
  const rt = buildRoute(points);
  if (rt.total < 5) throw new RouteError('Rota çok kısa (5 km altı). Başlangıç ve varış noktasını kontrol et.');

  stopLive();
  state.token++;
  state.route = { name: route.name || '', points, autoName: !route.name, source: route.source || 'file' };
  state.rt = rt;
  state.forecasts = null;
  state.stops = [];
  state.candidates = [];
  state.best = null;
  state.selected = -1;
  state.error = '';
  state.departMs = Date.now();
  resample();
  if (save) saveRecent();
  showContent();
  fitRoute();
  drawRoute();
  renderAll();
  resolveNames();
  loadForecast();
}

function resample() {
  state.samples = samplePoints(state.rt, settings.intervalKm);
}

function saveRecent() {
  const km = Math.round(state.rt.total);
  const entry = { id: Date.now(), name: state.route.name || 'Adsız rota', km, points: state.route.points, source: state.route.source };
  const list = store.get('mh.routes', []).filter((r) => !(r.name === entry.name && r.km === entry.km));
  list.unshift(entry);
  store.set('mh.routes', list.slice(0, 6));
}

function showContent() {
  $('#empty').hidden = true;
  $('#content').hidden = false;
}

/* ------------------------------------------------------------------ hava ve planlama */

function forecastDays() {
  const durationH = state.rt.total / settings.speedKmh;
  return Math.min(16, Math.max(2, Math.ceil((CONFIG.defaults.horizonHours + durationH) / 24) + 1));
}

async function loadForecast(force = false) {
  if (!state.rt) return;
  const token = state.token;
  const days = forecastDays();
  const key = cacheKey(state.samples, days);
  const maxAge = CONFIG.weather.cacheMinutes * 60000;
  const cached = readCache(localStorage, key, maxAge);
  if (cached && cached.fresh && !force) {
    state.forecasts = cached.data;
    state.fetchedAt = cached.at;
    state.stale = false;
    state.status = 'ok';
    recompute();
    return;
  }
  state.status = 'loading';
  state.error = '';
  renderAll();
  try {
    const data = await fetchForecasts(state.samples, { days });
    if (token !== state.token) return;
    state.forecasts = data;
    state.fetchedAt = Date.now();
    state.stale = false;
    state.status = 'ok';
    writeCache(localStorage, key, data);
    recompute();
  } catch (e) {
    if (token !== state.token) return;
    if (cached) {
      // Ağ yok ya da servis hata verdi: eski veriyi, eski olduğunu belirterek göster
      state.forecasts = cached.data;
      state.fetchedAt = cached.at;
      state.stale = true;
      state.status = 'ok';
      state.error = e.message;
      recompute();
    } else {
      state.status = 'error';
      state.error = e.message || 'Hava verisi alınamadı.';
      renderAll();
    }
  }
}

function liveEtaFn() {
  if (!state.live || state.live.waiting) return undefined;
  const { km, speedKmh } = state.live;
  const speed = speedKmh && speedKmh >= 25 ? speedKmh : settings.speedKmh;
  const now = Date.now();
  return (stopKm) => now + (Math.max(0, stopKm - km) / speed) * 3600000;
}

function recompute() {
  if (!state.forecasts || !state.rt) {
    renderAll();
    return;
  }
  const now = Date.now();
  if (!state.live && state.departMs < now - 30 * 60000) state.departMs = now;
  const common = { samples: state.samples, forecasts: state.forecasts, speedKmh: settings.speedKmh };
  const live = state.live && !state.live.waiting;
  state.stops = computePlan({ ...common, departMs: live ? now : state.departMs, etaFn: liveEtaFn() });
  state.candidates = departureCandidates({ ...common, nowMs: now, horizonHours: CONFIG.defaults.horizonHours });
  state.best = pickBest(state.candidates);
  renderAll();
  drawRoute();
}

/* ------------------------------------------------------------------ çizim: özet */

function reasonsText(stop, max = 2) {
  return stop.risk.reasons
    .slice(0, max)
    .map((r) => r.text)
    .join(', ');
}

function placeLabel(stop, i, total) {
  const n = nameOf(stop);
  if (n) return n;
  return i === 0 ? 'Başlangıç' : i === total - 1 ? 'Varış' : 'Rota üzerinde';
}

// Link ya da adresle kurulan rotayı biz yol ağından yeniden hesaplarız; harita uygulamasının rotasından
// farklı çıkabilir. Kullanıcıya bunu ve çaresini söyleriz.
function sourceNote() {
  if (state.route?.source !== 'osrm') return '';
  return '<p class="night">Bu rota yol ağından yeniden hesaplandı; mesafe ve süre harita uygulamandakinden farklı çıkabilir. Birebir sonuç için KML ya da GPX dosyası kullan, süreyi ise Ayarlar\'dan haritadaki süreye göre eşitle.</p>';
}

function renderSummary() {
  const el = $('#summary');
  const rt = state.rt;
  if (!rt) return;
  const title = state.route.name ? `<div class="rname">${esc(state.route.name)}</div>` : '';
  const durationMin = (rt.total / settings.speedKmh) * 60;
  const arrival = state.stops.length ? state.stops[state.stops.length - 1].etaMs : state.departMs + durationMin * 60000;
  const stats = `
    <div class="stats">
      <div><b>${num(rt.total)}</b><span>km</span></div>
      <div><b>${fmtDuration(durationMin)}</b><span>yolda</span></div>
      <div><b>${fmtTime(arrival)}</b><span>varış${dayTag(arrival) ? `, ${dayTag(arrival)}` : ''}</span></div>
    </div>`;

  if (state.status === 'error') {
    el.style.removeProperty('--lv');
    el.className = 'verdict';
    el.innerHTML = `${title}<h2>Hava verisi alınamadı</h2>
      <div class="err-box"><p>${esc(state.error)}</p><button class="btn solid" data-act="retry" type="button">Tekrar dene</button></div>${stats}`;
    return;
  }
  if (!state.stops.length) {
    el.className = 'verdict';
    el.innerHTML = `${title}<h2>Hava durumu alınıyor</h2><p class="why">${state.samples.length} noktanın tahmini yükleniyor.</p>${stats}`;
    return;
  }

  const sm = summarize(state.stops);
  let headline;
  if (sm.level === 'ok') headline = 'Rota boyunca belirgin risk yok';
  else if (sm.level === 'warn') headline = `${sm.counts.warn} noktada dikkat gerekiyor`;
  else headline = `${sm.counts.bad} noktada riskli hava${sm.counts.warn ? `, ${sm.counts.warn} noktada dikkat` : ''}`;

  let why;
  if (sm.level === 'ok') {
    why = 'Yağış, rüzgâr, sis ve buzlanma açısından rotada öne çıkan bir sorun görünmüyor.';
  } else {
    const w = sm.worst;
    const where = nameOf(w) ? `km ${Math.round(w.km)}, ${nameOf(w)}` : `km ${Math.round(w.km)}`;
    why = `En zor nokta ${where}, saat ${fmtTime(w.etaMs)}: ${reasonsText(w)}.`;
  }
  let night = '';
  if (sm.firstDark) {
    night = sm.firstDark.km === 0 ? 'Yolculuk karanlıkta başlıyor.' : `Karanlık km ${Math.round(sm.firstDark.km)} civarında başlıyor.`;
  }
  const stale = state.stale ? `<p class="night">Bağlantı yok: eski tahmin gösteriliyor (${fmtTime(state.fetchedAt)}).</p>` : '';

  el.className = `verdict lv-${sm.level}`;
  el.innerHTML = `${title}<h2>${esc(headline)}</h2><p class="why">${esc(why)}</p>${night ? `<p class="night">${esc(night)}</p>` : ''}${stale}${stats}${sourceNote()}`;
}

/* ------------------------------------------------------------------ çizim: kalkış şeridi */

function renderDepart() {
  const el = $('#depart');
  if (!state.rt) return;
  const live = state.live && !state.live.waiting;
  if (live) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  if (!state.stops.length) {
    el.innerHTML = state.status === 'error' ? '' : '<p class="dep-hint" style="margin-top:0">Kalkış önerisi için hava verisi bekleniyor.</p>';
    return;
  }

  const dep = state.departMs;
  const dTag = dayTag(dep);
  const cands = state.candidates;
  let selectedIdx = -1;
  let bestGap = 31 * 60000;
  cands.forEach((c, i) => {
    const gap = Math.abs(c.departMs - dep);
    if (gap < bestGap) {
      bestGap = gap;
      selectedIdx = i;
    }
  });

  let prevDay = dayTag(cands[0]?.departMs ?? dep);
  const cells = cands
    .map((c, i) => {
      const d = new Date(c.departMs);
      const tag = dayTag(c.departMs);
      const dayStart = i > 0 && tag !== prevDay;
      prevDay = tag;
      const label = i === 0 ? 'Şimdi' : dayStart ? tag : String(d.getHours()).padStart(2, '0');
      const height = Math.round(Math.max(14, Math.min(100, 14 + c.score * 1.1)) * 0.52);
      const isBest = state.best && c.departMs === state.best.departMs;
      return `<button type="button" class="cell lv-${c.level}${isBest ? ' best' : ''}${dayStart ? ' daystart' : ''}" data-act="depart" data-t="${c.departMs}" aria-selected="${i === selectedIdx}" aria-label="${esc(fmtTime(c.departMs))} kalkış, ${LEVELS[c.level]}${isBest ? ', en uygun' : ''}">
        <span class="bar" style="height:${height}px"></span><span class="h">${label}</span></button>`;
    })
    .join('');

  // öneri cümlesi
  const cur = tripScore(state.stops);
  let hint = '';
  const best = state.best;
  if (best) {
    const bestTag = dayTag(best.departMs);
    if (selectedIdx >= 0 && cands[selectedIdx].departMs === best.departMs) {
      hint = '<p class="dep-hint">İşaretli saat, önümüzdeki 36 saatin en uygun kalkış zamanı.</p>';
    } else if (best.score + 8 < cur) {
      const w = best.worst;
      const detail = w.risk.level === 'ok' ? 'rota boyunca belirgin risk görünmüyor' : `en zor nokta km ${Math.round(w.km)}: ${reasonsText(w)}`;
      hint = `<p class="dep-hint"><b>${fmtTime(best.departMs)}${bestTag ? ` (${bestTag})` : ''}</b> çıkarsan daha rahat gidersin: ${esc(detail)}.
        <br><button class="btn solid" type="button" data-act="pick" data-t="${best.departMs}">Bu saati seç</button></p>`;
    } else {
      hint = '<p class="dep-hint">Önümüzdeki 36 saatte bundan belirgin biçimde daha iyi bir kalkış saati görünmüyor.</p>';
    }
  }

  const fetched = state.fetchedAt ? `Hava verisi ${fmtTime(state.fetchedAt)}${state.stale ? ' (eski)' : ''}` : '';
  el.innerHTML = `
    <div class="dep-head">
      <div class="dep-time"><span class="lbl">Kalkış</span><span class="t">${fmtTime(dep)}</span><span class="day">${dTag}</span></div>
      <div class="dep-ctrl">
        <button class="btn" type="button" data-act="shift" data-min="-15" aria-label="15 dakika erken">−15 dk</button>
        <button class="btn" type="button" data-act="shift" data-min="15" aria-label="15 dakika geç">+15 dk</button>
        <button class="btn" type="button" data-act="now">Şimdi</button>
      </div>
    </div>
    <div class="strip" role="group" aria-label="Kalkış saatine göre yolculuk riski. Çubuk ne kadar yüksekse risk o kadar fazla.">${cells}</div>
    ${hint}
    <div class="dep-meta"><span>${fetched}</span><button class="btn" type="button" data-act="refresh">Yenile</button></div>`;
}

/* ------------------------------------------------------------------ çizim: canlı çubuk */

function renderBanner() {
  const el = $('#banner');
  if (!state.live) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const l = state.live;
  if (l.waiting) {
    el.innerHTML = '<div class="l1"><b>Konum bekleniyor</b><small>Telefonun konum izni isteyebilir.</small></div>';
    return;
  }
  const remaining = Math.max(0, state.rt.total - l.km);
  const speed = l.speedKmh != null ? `${Math.round(l.speedKmh)} km/s` : 'hız bekleniyor';
  let alertHtml = '';
  if (l.offRoute) {
    alertHtml = `<div class="alert"><strong>Rotadan ayrıldın</strong> (${num(l.distKm, 1)} km uzakta). Süreler rotadaki son konumuna göre.</div>`;
  } else {
    const a = state.stops.length ? firstAlert(state.stops, l.km, 100) : null;
    alertHtml = a
      ? `<div class="alert lv-${a.risk.level}"><strong>Önümüzdeki 100 km: km ${Math.round(a.km)}${nameOf(a) ? `, ${esc(nameOf(a))}` : ''}, saat ${fmtTime(a.etaMs)}</strong><br>${esc(reasonsText(a))}</div>`
      : '<div class="alert"><strong>Önümüzdeki 100 km temiz görünüyor.</strong></div>';
  }
  el.innerHTML = `
    <div class="l1"><b>km ${num(l.km)}</b><small>${speed}, kalan ${num(remaining)} km</small></div>
    ${alertHtml}`;
}

/* ------------------------------------------------------------------ çizim: duraklar */

function windHtml(w, risk) {
  if (w.wind == null) return '';
  const rotation = ((w.dir ?? 0) + 180) % 360; // rüzgârın estiği yönün tersi: gittiği yön
  const rel = risk.windFrom === 'head' ? 'karşıdan' : risk.windFrom === 'tail' ? 'arkadan' : 'yandan';
  return `<span class="m" title="${compass(w.dir ?? 0)} rüzgârı, ${rel}">${icon('arrow', 20, `style="transform:rotate(${rotation}deg)"`)}<span class="num">${Math.round(w.wind)}${w.gust != null ? ` / ${Math.round(w.gust)}` : ''}</span><span class="unit">km/s</span></span>`;
}

function stopHTML(s, i, total, nextLevel) {
  const level = s.risk ? s.risk.level : null;
  const live = state.live && !state.live.waiting;
  const passed = live && s.km < state.live.km - 1;
  const segLevel = level && nextLevel ? worse(level, nextLevel) : null;
  const seg = segLevel ? `--seg:var(--${segLevel});` : '';
  const sel = i === state.selected;
  const name = nameOf(s);
  const place = `<span class="place${name ? '' : ' dim'}" data-name="${i}">${esc(placeLabel(s, i, total))}</span>`;

  let right = '';
  let middle = '<div class="loading-line">Hava durumu alınıyor…</div>';
  let reasons = '';
  let more = '';
  if (s.w) {
    const w = s.w;
    const tag = dayTag(s.etaMs);
    const picker = weatherServicePicker(s.lat, s.lng, 'accuweather');
    right = `<div class="eta"><b>${fmtTime(s.etaMs)}</b>${tag ? `<small>${tag}</small>` : ''}<div class="lvword"><i></i>${LEVELS[level]}</div></div>${picker}`;
    // "hissedilen": hava servisinin durağan değeri (harita ve hava uygulamalarındakiyle karşılaştırılabilir).
    // "sürüşte": aynı havanın motosiklet hızında rüzgâr soğumasıyla hissedilen değeri; yalnızca belirgin farkta gösterilir.
    const feelStatic = w.feels ?? w.temp;
    const ride = s.risk.feel;
    const rideHtml = ride != null && ride <= feelStatic - 3 ? `<small class="ride">sürüşte ${deg(ride)}</small>` : '';
    const rain = w.precip > 0.05 || (w.pop ?? 0) >= 30;
    middle = `<div class="wx">
      <span class="m" role="img" aria-label="${esc(describeCode(w.code))}">${icon(iconFor(w.code, w.isDay), 28)}<span class="temp">${deg(w.temp)}<small>hissedilen ${deg(feelStatic)}</small>${rideHtml}</span></span>
      ${rain ? `<span class="m" title="Yağış ihtimali ve miktarı">${icon('drop', 20)}<span class="num">${w.pop != null ? `%${Math.round(w.pop)}` : ''}</span>${w.precip > 0.05 ? `<span class="unit">${num(w.precip, 1)} mm/s</span>` : ''}</span>` : ''}
      ${windHtml(w, s.risk)}
    </div>`;
    reasons = s.risk.reasons.length
      ? `<ul class="reasons">${s.risk.reasons.map((r) => `<li class="r-${r.score >= 60 ? 'bad' : r.score >= 30 ? 'warn' : 'ok'}">${esc(r.text)}</li>`).join('')}</ul>`
      : '';
    if (sel) {
      const sunset = s.sunset ? fmtTime(s.sunset) : '–';
      const vis = w.vis == null ? '–' : w.vis >= 1000 ? `${num(w.vis / 1000, 1)} km` : `${Math.round(w.vis)} m`;
      const windRel = s.risk.windFrom === 'head' ? 'karşıdan' : s.risk.windFrom === 'tail' ? 'arkadan' : 'yandan';
      const serviceLinks = WEATHER_SERVICES.map((svc) => {
        let url;
        if (svc.id === 'mgm') {
          // MGM expanded details: search fallback (async il/ilce not feasible here)
          url = `https://www.mgm.gov.tr/arama/sonuc?q=${s.lat.toFixed(4)}%2C${s.lng.toFixed(4)}`;
        } else if (svc.url) {
          url = svc.url(s.lat, s.lng);
        } else {
          url = '#';
        }
        return `<a href="${esc(url)}" target="_blank" rel="noopener">${esc(svc.name)}</a>`;
      }).join(' · ');
      more = `<dl class="more">
        <div><dt>Durum</dt><dd>${esc(describeCode(w.code))}</dd></div>
        <div><dt>Hissedilen (hava servisi)</dt><dd>${deg(feelStatic)}</dd></div>
        <div><dt>Sürüşte hissedilen (${Math.round(settings.speedKmh)} km/s)</dt><dd>${deg(ride)}</dd></div>
        <div><dt>Rüzgâr</dt><dd>${compass(w.dir ?? 0)} ${Math.round(w.wind)} km/s, ${windRel}</dd></div>
        <div><dt>Yan rüzgâr hamlesi</dt><dd>${Math.round(s.risk.crossGust)} km/s</dd></div>
        <div><dt>Yağış ihtimali</dt><dd>${w.pop != null ? `%${Math.round(w.pop)}` : '–'}</dd></div>
        <div><dt>Nem</dt><dd>${w.humidity != null ? `%${Math.round(w.humidity)}` : '–'}</dd></div>
        <div><dt>Görüş</dt><dd>${vis}</dd></div>
        <div><dt>Gün batımı</dt><dd>${sunset}</dd></div>
        <div><dt>Yol yönü</dt><dd>${compass(s.bearing)}</dd></div>
        <div><dt>Koordinatlar</dt><dd>${s.lat.toFixed(4)}, ${s.lng.toFixed(4)}</dd></div>
        <div><dt>Diğer servisler</dt><dd>${serviceLinks}</dd></div>
      </dl>`;
    }
  }

  return `<li class="stop${level ? ` lv-${level}` : ''}${sel ? ' sel' : ''}${passed ? ' passed' : ''}" data-i="${i}" style="${seg}">
    <div class="road"><span class="post"><b>${Math.round(s.km)}</b><small>km</small></span></div>
    <div class="body" role="button" tabindex="0" aria-expanded="${sel}">
      <div class="head"><div>${place}</div>${right}</div>
      ${middle}${reasons}${more}
    </div>
  </li>`;
}

function liveRowHTML() {
  const l = state.live;
  return `<li class="stop liverow" data-live="1">
    <div class="road"><span class="you" aria-hidden="true"></span></div>
    <div class="body"><span class="place">Buradasın, km ${num(l.km)}</span></div>
  </li>`;
}

function renderStops() {
  const ol = $('#stops');
  const items = state.stops.length ? state.stops : state.samples;
  const total = items.length;
  const live = state.live && !state.live.waiting;
  const parts = [];
  let liveInserted = false;
  items.forEach((s, i) => {
    if (live && !liveInserted && s.km >= state.live.km) {
      parts.push(liveRowHTML());
      liveInserted = true;
    }
    parts.push(stopHTML(s, i, total, items[i + 1]?.risk?.level));
  });
  if (live && !liveInserted) parts.push(liveRowHTML());
  ol.innerHTML = parts.join('');
}

function renderAll() {
  if (!state.rt) return;
  renderSummary();
  renderBanner();
  renderDepart();
  renderStops();
}

/* ------------------------------------------------------------------ seçim */

function selectStop(i, { fromMap = false } = {}) {
  const items = state.stops.length ? state.stops : state.samples;
  if (!items[i]) return;
  state.selected = state.selected === i && !fromMap ? -1 : i;
  renderStops();
  drawMarkers();
  if (state.selected >= 0) {
    const s = items[i];
    map.setView([s.lat, s.lng], Math.max(map.getZoom(), 9), { animate: !reducedMotion() });
    const row = $(`.stop[data-i="${i}"]`);
    if (row) row.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }
}

/* ------------------------------------------------------------------ yer adları */

async function resolveNames() {
  const token = state.token;
  const todo = state.samples.map((s, i) => ({ s, i })).filter(({ s }) => !nameOf(s));
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const { s, i } = todo[next++];
      if (token !== state.token) return;
      try {
        const n = await reverseName(s.lat, s.lng);
        if (!n || token !== state.token) continue;
        state.names[nameKey(s)] = n;
        $$(`[data-name="${i}"]`).forEach((el) => {
          el.textContent = n;
          el.classList.remove('dim');
        });
      } catch {
        /* ad bulunamazsa km yeterli */
      }
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  if (token !== state.token) return;
  store.set('mh.names', state.names);
  if (state.route.autoName && state.samples.length > 1) {
    const a = nameOf(state.samples[0]);
    const b = nameOf(state.samples[state.samples.length - 1]);
    if (a && b) {
      state.route.name = `${a} - ${b}`;
      const list = store.get('mh.routes', []);
      if (list[0] && !list[0].name.includes(' - ')) {
        list[0].name = state.route.name;
        store.set('mh.routes', list);
      }
      renderSummary();
    }
  }
  // Yer adı gelince özetteki "en zor nokta" ifadesi de güncellensin
  if (state.stops.length) renderSummary();
}

/* ------------------------------------------------------------------ canlı takip */

let watchId = null;
let wakeLock = null;
let lastLiveRender = 0;
let prevFix = null;

async function requestWake() {
  try {
    if ('wakeLock' in navigator) wakeLock = await navigator.wakeLock.request('screen');
  } catch {
    /* desteklenmiyor ya da reddedildi */
  }
}

function startLive() {
  if (!state.rt) {
    toast('Önce bir rota ekle.');
    return;
  }
  if (!navigator.geolocation) {
    toast('Bu tarayıcı konum özelliğini desteklemiyor.');
    return;
  }
  state.live = { km: 0, distKm: 0, speedKmh: null, waiting: true, offRoute: false };
  prevFix = null;
  $('#btnLive').setAttribute('aria-pressed', 'true');
  $('#btnLive').setAttribute('aria-label', 'Canlı takibi durdur');
  $('#btnLive').textContent = 'Durdur';
  watchId = navigator.geolocation.watchPosition(onFix, onFixError, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  requestWake();
  renderAll();
}

function stopLive() {
  if (watchId != null) navigator.geolocation.clearWatch(watchId);
  watchId = null;
  prevFix = null;
  if (wakeLock) {
    wakeLock.release().catch(() => {});
    wakeLock = null;
  }
  if (state.live) {
    state.live = null;
    if (liveLayer) drawLive(null);
    $('#btnLive').setAttribute('aria-pressed', 'false');
    $('#btnLive').setAttribute('aria-label', 'Canlı takip');
    $('#btnLive').textContent = 'Takip';
    if (state.rt) {
      state.departMs = Date.now();
      recompute();
    }
  }
}

function onFix(pos) {
  if (!state.live || !state.rt) return;
  const c = pos.coords;
  if (c.accuracy > 300) return;
  const here = { lat: c.latitude, lng: c.longitude };
  const snap = snapToRoute(state.rt, here, { hintKm: state.live.waiting ? null : state.live.km });

  // hız: önce GPS'in kendi değeri, yoksa iki konum arasından
  let v = c.speed != null && c.speed >= 0 ? c.speed * 3.6 : null;
  const now = Date.now();
  if (v == null && prevFix) {
    const dt = (now - prevFix.t) / 3600000;
    if (dt > 0) v = Math.abs(snap.km - prevFix.km) / dt;
  }
  prevFix = { t: now, km: snap.km };
  const old = state.live.speedKmh;
  const speedKmh = v == null || v < 10 ? old : old == null ? v : 0.8 * old + 0.2 * v;

  state.live = { km: snap.km, distKm: snap.distKm, speedKmh, waiting: false, offRoute: snap.distKm > 1.5 };
  drawLive(here.lat, here.lng);
  if (now - lastLiveRender > 4000) {
    lastLiveRender = now;
    recompute();
    const row = $('.liverow');
    if (row) row.scrollIntoView({ block: 'center', behavior: 'auto' });
  }
}

function onFixError(err) {
  if (err.code === 1) {
    toast('Konum izni verilmedi. Safari ayarlarından bu site için konuma izin ver.');
    stopLive();
  } else {
    toast('Konum alınamadı. Açık havada tekrar dene.');
  }
}

/* ------------------------------------------------------------------ rota penceresi */

const routeDialog = $('#routeDialog');
const settingsDialog = $('#settingsDialog');

function setMsg(text, kind = '') {
  const el = $('#routeMsg');
  el.hidden = !text;
  el.textContent = text;
  el.className = `msg${kind ? ` ${kind}` : ''}`;
}

function setBusy(busy, text = 'Rota hazırlanıyor…') {
  $$('#routeDialog .btn, #routeDialog .seg button').forEach((b) => (b.disabled = busy && !b.matches('#routeClose')));
  if (busy) setMsg(text, 'busy');
}

function openRoute() {
  renderRecent();
  setMsg('');
  routeDialog.showModal();
}

function renderRecent() {
  const list = store.get('mh.routes', []);
  $('#recentWrap').hidden = list.length === 0;
  $('#recent').innerHTML = list
    .map((r, i) => `<li><button type="button" data-recent="${i}"><span>${esc(r.name)}</span><span>${r.km} km</span></button></li>`)
    .join('');
}

function selectTab(tab) {
  $$('#routeDialog [role="tab"]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === tab)));
  $$('#routeDialog .panel').forEach((p) => (p.hidden = p.id !== `tab-${tab}`));
  setMsg('');
}

function describeError(e) {
  if (e instanceof RouteError) return e.message;
  console.error(e);
  return 'Beklenmeyen bir hata oldu. Dosyayı ya da linki kontrol edip tekrar dene.';
}

async function finishWithPoints(points, name, source = 'file') {
  setRoute({ name, points, source });
  routeDialog.close();
  toast(`Rota eklendi: ${num(state.rt.total)} km`);
}

// Durak listesinden (link ya da adres) yol ağı üzerinde rota üretir
async function routeFromWaypoints(waypoints, fallbackName) {
  setBusy(true, 'Duraklar bulunuyor…');
  const resolved = await resolveWaypoints(waypoints);
  setBusy(true, 'Rota hesaplanıyor…');
  const r = await routeVia(resolved);
  const a = resolved[0]?.name;
  const b = resolved[resolved.length - 1]?.name;
  const name = a && b ? `${a} - ${b}` : fallbackName;
  await finishWithPoints(r.points, name, 'osrm');
}

async function onFile(file) {
  if (!file) return;
  try {
    setBusy(true, 'Dosya okunuyor…');
    const parsed = await parseRouteBytes(await file.arrayBuffer());
    const base = parsed.name || file.name.replace(/\.[^.]+$/, '');
    if (parsed.needsRouting) {
      await routeFromWaypoints(parsed.waypoints, base);
    } else {
      await finishWithPoints(parsed.points, base);
      if (parsed.note) toast(parsed.note);
    }
  } catch (e) {
    setMsg(describeError(e), 'error');
  } finally {
    setBusy(false);
    $('#fileInput').value = '';
    if ($('#routeMsg').className.includes('busy')) setMsg('');
  }
}

async function onLink() {
  const text = $('#linkInput').value.trim();
  if (!text) {
    setMsg('Önce linki yapıştır.', 'error');
    return;
  }
  try {
    const { source, waypoints } = parseMapLink(text);
    const label = { google: 'Google', apple: 'Apple', yandex: 'Yandex' }[source];
    await routeFromWaypoints(waypoints, `${label} rotası`);
  } catch (e) {
    setMsg(describeError(e), 'error');
  } finally {
    setBusy(false);
    if ($('#routeMsg').className.includes('busy')) setMsg('');
  }
}

function addAddrRow(value = '', placeholder = 'Ara durak') {
  const row = document.createElement('div');
  row.className = 'addr-row';
  row.innerHTML = `<input type="text" placeholder="${esc(placeholder)}" value="${esc(value)}" autocomplete="off" autocapitalize="words" aria-label="${esc(placeholder)}">`;
  const list = $('#addrList');
  const isVia = list.children.length >= 2;
  if (isVia) {
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'btn';
    rm.setAttribute('aria-label', 'Durağı sil');
    rm.innerHTML = icon('close', 20);
    rm.addEventListener('click', () => row.remove());
    row.append(rm);
    list.insertBefore(row, list.lastElementChild); // varıştan önce
  } else {
    list.append(row);
  }
  return row;
}

function initAddrList() {
  const list = $('#addrList');
  list.innerHTML = '';
  addAddrRow('', 'Nereden (ör. İstanbul)');
  addAddrRow('', 'Nereye (ör. Ankara)');
}

async function onAddr() {
  const values = $$('#addrList input').map((i) => i.value.trim());
  const wps = values.map(toWaypoint).filter(Boolean);
  if (wps.length < 2) {
    setMsg('En az başlangıç ve varış noktasını yaz.', 'error');
    return;
  }
  try {
    await routeFromWaypoints(wps, 'Adresle oluşturulan rota');
  } catch (e) {
    setMsg(describeError(e), 'error');
  } finally {
    setBusy(false);
    if ($('#routeMsg').className.includes('busy')) setMsg('');
  }
}

/* ------------------------------------------------------------------ ayarlar */

function applySettingsUI() {
  $('#speed').value = settings.speedKmh;
  $('#speedOut').textContent = `${settings.speedKmh} km/s`;
  $$('#intervalSeg button').forEach((b) => b.setAttribute('aria-checked', String(Number(b.dataset.km) === settings.intervalKm)));
}

/* ------------------------------------------------------------------ olaylar */

function bindEvents() {
  $('#btnRoute').addEventListener('click', openRoute);
  $('#emptyRoute').addEventListener('click', openRoute);
  $('#routeClose').addEventListener('click', () => routeDialog.close());
  $('#btnSettings').addEventListener('click', () => settingsDialog.showModal());
  $('#setClose').addEventListener('click', () => settingsDialog.close());
  for (const d of [routeDialog, settingsDialog]) {
    d.addEventListener('click', (e) => {
      if (e.target === d) d.close(); // gölgeye dokununca kapat
    });
    d.addEventListener('close', () => map && map.invalidateSize());
  }

  $('#btnLive').addEventListener('click', () => (state.live ? stopLive() : startLive()));

  $('#btnMapSize').addEventListener('click', () => {
    const app = $('#app');
    const order = ['m', 'l', 's'];
    app.dataset.map = order[(order.indexOf(app.dataset.map) + 1) % order.length];
    setTimeout(() => map.invalidateSize(), 50);
  });

  $$('#routeDialog [role="tab"]').forEach((b) => b.addEventListener('click', () => selectTab(b.dataset.tab)));
  $('#fileInput').addEventListener('change', (e) => onFile(e.target.files[0]));
  $('#linkGo').addEventListener('click', onLink);
  $('#addrAdd').addEventListener('click', () => addAddrRow('', 'Ara durak').querySelector('input').focus());
  $('#addrHere').addEventListener('click', () => {
    $('#addrList input').value = 'Konumum';
  });
  $('#addrGo').addEventListener('click', onAddr);
  const demo = () => {
    setRoute(SAMPLE_ROUTE);
    if (routeDialog.open) routeDialog.close();
  };
  $('#btnDemo').addEventListener('click', demo);
  $('#emptyDemo').addEventListener('click', demo);
  $('#recent').addEventListener('click', (e) => {
    const b = e.target.closest('[data-recent]');
    if (!b) return;
    const r = store.get('mh.routes', [])[Number(b.dataset.recent)];
    if (!r) return;
    setRoute({ name: r.name, points: r.points, source: r.source }, { save: false });
    routeDialog.close();
  });

  $('#speed').addEventListener('input', (e) => {
    settings.speedKmh = Number(e.target.value);
    $('#speedOut').textContent = `${settings.speedKmh} km/s`;
    store.set('mh.settings', settings);
    recompute();
  });
  // Haritadaki süreyi girince, rotanın mesafesinden ortalama hızı bulup varış saatlerini ona eşitler
  $('#durGo').addEventListener('click', () => {
    const hint = $('#durHint');
    if (!state.rt) {
      hint.textContent = 'Önce bir rota ekle.';
      return;
    }
    const min = parseDurationMinutes($('#durInput').value);
    if (!min) {
      hint.textContent = 'Süreyi 4:30 ya da 4 sa 30 dk biçiminde yaz.';
      return;
    }
    const speed = state.rt.total / (min / 60);
    if (speed < 40 || speed > 130) {
      hint.textContent = `Bu süre için ortalama hız ${Math.round(speed)} km/s çıkıyor; 40-130 km/s arası destekleniyor. Süreyi kontrol et.`;
      return;
    }
    settings.speedKmh = Math.round(speed);
    store.set('mh.settings', settings);
    applySettingsUI();
    recompute();
    hint.textContent = `${num(state.rt.total)} km ve ${fmtDuration(min)} için ortalama hız ${settings.speedKmh} km/s olarak ayarlandı.`;
  });
  $('#intervalSeg').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-km]');
    if (!b) return;
    settings.intervalKm = Number(b.dataset.km);
    store.set('mh.settings', settings);
    applySettingsUI();
    if (state.rt) {
      state.selected = -1;
      state.token++;
      state.stops = [];
      state.forecasts = null;
      resample();
      drawRoute();
      renderAll();
      resolveNames();
      loadForecast();
    }
  });
  $('#btnClear').addEventListener('click', () => {
    for (const k of ['mh.routes', 'mh.forecast', 'mh.names']) store.remove(k);
    state.names = {};
    renderRecent();
    toast('Kayıtlı rotalar ve önbellek silindi.');
  });

  // Liste ve şerit içindeki tüm tıklamalar
  document.addEventListener('click', (e) => {
    const act = e.target.closest('[data-act]');
    if (act) {
      const a = act.dataset.act;
      if (a === 'depart' || a === 'pick') {
        state.departMs = Number(act.dataset.t);
        recompute();
      } else if (a === 'shift') {
        state.departMs = Math.max(Date.now(), state.departMs + Number(act.dataset.min) * 60000);
        recompute();
      } else if (a === 'now') {
        state.departMs = Date.now();
        recompute();
      } else if (a === 'refresh' || a === 'retry') {
        loadForecast(true);
      }
      return;
    }

    // Weather service picker dropdown
    const picker = e.target.closest('.ws-picker');
    if (picker) {
      const trigger = picker.querySelector('.ws-trigger');
      const dropdown = picker.querySelector('.ws-dropdown');
      const option = e.target.closest('.ws-opt');

      if (option) {
        // Option clicked - navigate to the service URL
        const svcId = option.dataset.svc;
        const svc = WEATHER_SERVICES.find((s) => s.id === svcId);
        if (svc) {
          // Find the stop this picker belongs to
          const stopEl = picker.closest('.stop');
          if (stopEl) {
            const idx = Number(stopEl.dataset.i);
            const items = state.stops.length ? state.stops : state.samples;
            const s = items[idx];
            if (s) {
              if (svcId === 'mgm') {
                // MGM: reverse geocode to get il/ilce, then open MGM page
                openMGMForCoordinates(s.lat, s.lng, trigger, dropdown);
              } else {
                window.open(svc.url(s.lat, s.lng), '_blank', 'noopener');
              }
            }
          }
        }
        dropdown.hidden = true;
        trigger.setAttribute('aria-expanded', 'false');
        return;
      }

      if (e.target === trigger || trigger.contains(e.target)) {
        // Toggle dropdown
        const isOpen = !dropdown.hidden;
        dropdown.hidden = isOpen;
        trigger.setAttribute('aria-expanded', String(!isOpen));
        return;
      }
    }

    // Close dropdowns when clicking outside
    if (!e.target.closest('.ws-picker')) {
      $$('.ws-dropdown').forEach((d) => (d.hidden = true));
      $$('.ws-trigger').forEach((t) => t.setAttribute('aria-expanded', 'false'));
    }

    const row = e.target.closest('.stop .body');
    if (row && !row.closest('.liverow')) selectStop(Number(row.closest('.stop').dataset.i));
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.stop .body')) {
      e.preventDefault();
      selectStop(Number(e.target.closest('.stop').dataset.i));
    }
  });

  // Uygulamaya dönünce, veri eskiyse havayı yenile; canlı takipte ekran kilidini geri al
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if (state.live) requestWake();
    maybeRefresh();
  });
  setInterval(() => {
    if (document.visibilityState === 'visible') maybeRefresh();
  }, 60000);
  addEventListener('resize', () => map && map.invalidateSize());
}

function maybeRefresh() {
  if (!state.rt || state.status === 'loading') return;
  if (Date.now() - state.fetchedAt > CONFIG.weather.cacheMinutes * 60000) loadForecast(true);
  else if (state.forecasts) recompute();
}

/* ------------------------------------------------------------------ açılış */

function init() {
  $('#btnSettings').innerHTML = icon('sliders', 22);
  $('#routeClose').innerHTML = icon('close', 22);
  $('#setClose').innerHTML = icon('close', 22);
  $('#btnMapSize').innerHTML = icon('expand', 22);
  initMap();
  initAddrList();
  applySettingsUI();
  bindEvents();

  const last = store.get('mh.routes', [])[0];
  if (last) {
    try {
      setRoute({ name: last.name, points: last.points, source: last.source }, { save: false });
    } catch {
      $('#empty').hidden = false;
    }
  } else {
    $('#empty').hidden = false;
  }

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();

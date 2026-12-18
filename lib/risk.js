// Motosiklet açısından hava riski: yağış, rüzgâr (yan rüzgâr dahil), buzlanma, soğuk/sıcak, görüş.
// Her etken 0-100 puan üretir; toplam puan en kötü etkene yakındır.
// 0-29 rahat, 30-59 dikkat, 60+ riskli. Eşikler tek yerde, kolayca ayarlanır.

const rad = (d) => (d * Math.PI) / 180;
const fmt1 = (x) => String(Math.round(x * 10) / 10).replace('.', ',');

export const LEVELS = { ok: 'Rahat', warn: 'Dikkat', bad: 'Riskli' };

export function levelOf(score) {
  return score >= 60 ? 'bad' : score >= 30 ? 'warn' : 'ok';
}

/* WMO hava kodları: [Türkçe ad, simge] */
const WMO = {
  0: ['Açık', 'clear'],
  1: ['Çoğunlukla açık', 'clear'],
  2: ['Parçalı bulutlu', 'partly'],
  3: ['Kapalı', 'cloud'],
  45: ['Sisli', 'fog'],
  48: ['Kırağılı sis', 'fog'],
  51: ['Hafif çiseleme', 'rain'],
  53: ['Çiseleme', 'rain'],
  55: ['Yoğun çiseleme', 'rain'],
  56: ['Dondurucu çiseleme', 'rain'],
  57: ['Yoğun dondurucu çiseleme', 'rain'],
  61: ['Hafif yağmur', 'rain'],
  63: ['Yağmur', 'rain'],
  65: ['Kuvvetli yağmur', 'rain'],
  66: ['Buzlu yağmur', 'rain'],
  67: ['Kuvvetli buzlu yağmur', 'rain'],
  71: ['Hafif kar', 'snow'],
  73: ['Kar', 'snow'],
  75: ['Yoğun kar', 'snow'],
  77: ['Kar taneleri', 'snow'],
  80: ['Hafif sağanak', 'rain'],
  81: ['Sağanak', 'rain'],
  82: ['Şiddetli sağanak', 'rain'],
  85: ['Kar sağanağı', 'snow'],
  86: ['Yoğun kar sağanağı', 'snow'],
  95: ['Gök gürültülü fırtına', 'storm'],
  96: ['Fırtına ve dolu', 'storm'],
  99: ['Şiddetli fırtına ve dolu', 'storm'],
};

export function describeCode(code) {
  return (WMO[code] || ['Bilinmiyor', 'cloud'])[0];
}

/** Simge adı; gece/gündüze göre güneş-ay ayrımı yapar. */
export function iconFor(code, isDay) {
  const kind = (WMO[code] || [, 'cloud'])[1];
  if (kind === 'clear') return isDay === 0 ? 'moon' : 'sun';
  if (kind === 'partly') return isDay === 0 ? 'partly-night' : 'partly-day';
  return kind;
}

const COMPASS = ['K', 'KD', 'D', 'GD', 'G', 'GB', 'B', 'KB'];
export function compass(deg) {
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/**
 * Rüzgârın gidiş yönüne göre bileşenleri.
 * dirFrom: rüzgârın estiği yön (hava servisleri böyle verir), bearing: gidiş yönü.
 * head > 0 karşıdan, head < 0 arkadan.
 */
export function windComponents(speed, gust, dirFrom, bearing) {
  const relDeg = ((dirFrom - bearing + 540) % 360) - 180; // 0 = tam karşıdan
  const rel = rad(relDeg);
  return {
    head: speed * Math.cos(rel),
    cross: Math.abs(speed * Math.sin(rel)),
    crossGust: Math.abs(gust * Math.sin(rel)),
    from: Math.abs(relDeg) < 45 ? 'head' : Math.abs(relDeg) > 135 ? 'tail' : 'side',
  };
}

/**
 * Sürüş hissi sıcaklığı (motosiklet için).
 * Hava servisleri (Open-Meteo vb.) apparent_temperature'yi 10 m yükseklikteki
 * rüzgâr hızı (genelde 10–20 km/s) ile hesaplar. Motosiklet hızı (80+ km/s)
 * ek rüzgâr soğuması yaratır ama standart formül (geçerlilik 5–50 km/s)
 * abartır; ayrıca sürücü kask/çelik/eldivenle korunaklıdır.
 * Strateji:
 *  - 5 °C üzeri: hissedilen ≈ apparent_temperature (ek soğuma ciddi değil)
 *  - 5 °C altı: buzlanma riski için hafif bir ek düzeltme uygula.
 *    Ek rüzgâr = moto_hızı + karşı_rüzgâr - 10m_rüzgâr; bunu 30 km/s'a tavanla.
 * vRel: motoya göre etkin rüzgâr hızı (km/s), wind10m: 10m rüzgâr hızı (km/s).
 */
export function ridingFeel(temp, apparent, vRel, wind10m = 15) {
  if (temp >= 5) return apparent ?? temp; // 5 °C ve üzeri: soğuk riski yok, servis değeri yeterli
  if (temp > 20) return apparent ?? temp;

  // Ek rüzgâr soğuması: moto hızı - 10m rüzgâr farkı, tavan 30 km/s (korunaklı sürücü)
  const extra = Math.min(Math.max(0, vRel - wind10m), 30);
  if (extra <= 5) return apparent ?? temp; // Ek etki yok

  // Standart formülle ek soğumayı hesapla (sadece ek rüzgâr için)
  const p = Math.pow(5 + extra, 0.16);
  const wc = 13.12 + 0.6215 * temp - 11.37 * p + 0.3965 * temp * p;
  // apparent ile wc'yi karıştır: %70 apparent, %30 ek soğuma (gerçekçi ara değer)
  const base = apparent ?? temp;
  return 0.7 * base + 0.3 * wc;
}

/**
 * w: {temp, feels, humidity, pop, precip, code, wind, dir, gust, vis, isDay}
 * ctx: {bearing, speedKmh}
 */
export function assess(w, ctx = {}) {
  const bearing = ctx.bearing ?? 0;
  const speed = ctx.speedKmh ?? 80;
  const T = w.temp ?? null;
  const hum = w.humidity ?? 0;
  const mm = w.precip ?? 0;
  const pop = w.pop ?? 0;
  const code = w.code;
  const wind = w.wind ?? 0;
  const gust = Math.max(w.gust ?? wind, wind);
  const wc = windComponents(wind, gust, w.dir ?? 0, bearing);
  // 10m rüzgâr hızı (w.wind) servisin apparent_temperature hesabında kullanılır
  const feel = T == null ? null : ridingFeel(T, w.feels, speed + wc.head, wind);

  const found = {};
  const put = (key, score, text) => {
    found[key] = { key, score, text };
  };

  // Yağış
  if (code === 95) put('precip', 90, 'Gök gürültülü fırtına');
  else if (code === 96 || code === 99) put('precip', 95, 'Fırtına ve dolu');
  else if ([56, 57, 66, 67].includes(code)) put('precip', 95, 'Buzlu yağış');
  else if ([71, 73, 75, 77, 85, 86].includes(code)) put('precip', code === 75 || code === 86 ? 88 : 78, 'Kar yağışı');
  else if (mm >= 4) put('precip', 80, `Kuvvetli yağmur (${fmt1(mm)} mm/s)`);
  else if (mm >= 1.5) put('precip', 62, `Yağmur (${fmt1(mm)} mm/s)`);
  else if (mm >= 0.3) put('precip', 38, `Hafif yağmur (${fmt1(mm)} mm/s)`);
  else if ([51, 53, 55].includes(code)) put('precip', 30, 'Çiseleme');
  else if (pop >= 70) put('precip', 35, `Yağış ihtimali %${Math.round(pop)}`);
  else if (pop >= 40) put('precip', 22, `Yağış ihtimali %${Math.round(pop)}`);

  // Rüzgâr
  if (gust >= 70) put('wind', 90, `Fırtına şiddetinde rüzgâr (hamle ${Math.round(gust)} km/s)`);
  else if (gust >= 55) put('wind', 70, `Sert rüzgâr (hamle ${Math.round(gust)} km/s)`);
  else if (gust >= 45) put('wind', 48, `Kuvvetli rüzgâr (hamle ${Math.round(gust)} km/s)`);
  else if (gust >= 35) put('wind', 20, `Rüzgârlı (hamle ${Math.round(gust)} km/s)`);

  // Yan rüzgâr: yoldan çıkarma riski, gidiş yönüne dik bileşen belirler
  if (wc.crossGust >= 50) put('cross', 80, `Sert yan rüzgâr (hamle ${Math.round(wc.crossGust)} km/s)`);
  else if (wc.crossGust >= 40) put('cross', 55, `Yan rüzgâr (hamle ${Math.round(wc.crossGust)} km/s)`);
  else if (wc.crossGust >= 30) put('cross', 32, `Yan rüzgâr (hamle ${Math.round(wc.crossGust)} km/s)`);

  // Buzlanma
  if (T != null) {
    const wet = mm > 0.1 || hum >= 85 || [45, 48, 51, 53, 55].includes(code);
    if (T <= 0 && wet) put('ice', 85, 'Buzlanma riski');
    else if (T <= 0) put('ice', 55, 'Yol buzlu olabilir');
    else if (T <= 3 && wet) put('ice', 48, 'Buzlanma riski (köprü, gölge)');
    else if (T <= 3) put('ice', 34, 'Yol buzlanabilir (köprü, gölge)');
  }

  // Soğuk: sürüş hızındaki rüzgâr soğumasına göre. Kıyafetli sürücü için yalın rüzgâr soğuması
  // abartılı olabileceğinden "riskli" eşiği yüksek tutulur; asıl kış tehlikesi buzlanmadır (yukarıda).
  if (feel != null) {
    const f = Math.round(feel);
    if (feel <= -20) put('chill', 65, `Dondurucu soğuk (sürüşte ${f}°)`);
    else if (feel <= -10) put('chill', 42, `Çok soğuk (sürüşte ${f}°)`);
    else if (feel <= -3) put('chill', 30, `Soğuk (sürüşte ${f}°)`);
    else if (feel <= 5) put('chill', 18, `Serin (sürüşte ${f}°)`);
  }

  // Sıcak
  if (T != null && T > 20) {
    const hot = Math.max(T, w.feels ?? T);
    if (hot >= 40) put('heat', 70, `Aşırı sıcak (${Math.round(hot)}°)`);
    else if (hot >= 35) put('heat', 40, `Çok sıcak (${Math.round(hot)}°)`);
    else if (hot >= 32) put('heat', 20, `Sıcak (${Math.round(hot)}°)`);
  }

  // Görüş
  const vis = w.vis;
  const visText = (v) => (v < 1000 ? `${Math.max(50, Math.round(v / 50) * 50)} m` : `${fmt1(v / 1000)} km`);
  if (vis != null) {
    if (vis < 500) put('vis', 85, `Yoğun sis (görüş ${visText(vis)})`);
    else if (vis < 1000) put('vis', 65, `Sis (görüş ${visText(vis)})`);
    else if (vis < 3000) put('vis', 35, `Düşük görüş (${visText(vis)})`);
  } else if (code === 45 || code === 48) {
    put('vis', 40, 'Sis');
  }

  const night = w.isDay === 0;
  // Aynı olayı iki kez saymamak için etkenler ailelere ayrılır: rüzgâr ile yan rüzgâr aynı hamledir,
  // buzlanma ile soğuk aynı sıcaklığın sonucudur. Puana bonus, ancak farklı ailelerden ikinci bir
  // ciddi etken varsa eklenir.
  const FAMILY = { precip: 'precip', wind: 'wind', cross: 'wind', ice: 'cold', chill: 'cold', heat: 'heat', vis: 'vis' };
  const best = {};
  for (const r of Object.values(found)) {
    const fam = FAMILY[r.key];
    if (!best[fam] || r.score > best[fam].score) best[fam] = r;
  }
  const families = Object.values(best).sort((a, b) => b.score - a.score);
  let score = families[0]?.score ?? 0;
  if ((families[1]?.score ?? 0) >= 30) score = Math.min(100, score + 8);
  if (night) score = Math.max(score, 12);

  // Gösterilecek sebepler: rüzgârda yalnızca daha yüksek olan (hamle ya da yan rüzgâr) görünür
  const list = Object.values(found)
    .filter((r) => !(r.key === 'wind' && found.cross && found.cross.score >= r.score) && !(r.key === 'cross' && found.wind && found.wind.score > r.score))
    .sort((a, b) => b.score - a.score);

  return {
    score: Math.round(score),
    level: levelOf(score),
    reasons: list.filter((r) => r.score >= 18).slice(0, 3),
    night,
    feel,
    head: wc.head,
    cross: wc.cross,
    crossGust: wc.crossGust,
    windFrom: wc.from,
  };
}

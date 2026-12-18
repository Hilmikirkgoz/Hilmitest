// Planlama: rota noktaları + varış saatleri + hava → durak listesi, kalkış saati önerisi, uyarılar.
import { pickHour, sunsetNear } from './weather.js';
import { assess, levelOf } from './risk.js';

/**
 * samples: [{km, lat, lng, bearing}], forecasts: samples ile aynı sırada
 * etaFn(km) verilirse (canlı takip) varış saatleri onunla hesaplanır.
 */
export function computePlan({ samples, forecasts, departMs, speedKmh, etaFn }) {
  return samples.map((s, i) => {
    const etaMs = etaFn ? etaFn(s.km) : departMs + (s.km / speedKmh) * 3600000;
    const w = pickHour(forecasts[i], etaMs);
    return {
      ...s,
      i,
      etaMs,
      w,
      risk: assess(w, { bearing: s.bearing, speedKmh }),
      sunset: sunsetNear(forecasts[i], etaMs),
    };
  });
}

/**
 * Yolculuğun tek sayıyla riski (0-100). Sürücü için her riskli nokta ayrı bir tehlikedir;
 * bu yüzden en kötü noktanın yanında, kaç noktanın riskli/dikkatli olduğu da sayılır.
 * Böylece kaçınılamayan bir rüzgâr noktası, kaçınılabilecek bir yağmur noktasını gölgede bırakmaz.
 */
export function tripScore(stops) {
  const scores = stops.map((s) => s.risk.score);
  const max = Math.max(...scores);
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const bad = stops.filter((s) => s.risk.level === 'bad').length;
  const warn = stops.filter((s) => s.risk.level === 'warn').length;
  return Math.min(100, 0.25 * max + 0.25 * mean + 18 * bad + 6 * warn);
}

/**
 * Şimdi ve önümüzdeki saat başlarında kalkış için yolculuk skoru.
 * Tahmin aralığına sığmayan kalkışlar listeye alınmaz.
 */
export function departureCandidates({ samples, forecasts, nowMs, speedKmh, horizonHours = 36 }) {
  const H = 3600000;
  const tzOff = new Date(nowMs).getTimezoneOffset() * 60000;
  const times = [nowMs];
  let t = Math.ceil((nowMs - tzOff) / H) * H + tzOff; // yerel saat başı
  if (t - nowMs < 20 * 60000) t += H;
  for (; t <= nowMs + horizonHours * H; t += H) times.push(t);

  const out = [];
  for (const departMs of times) {
    const stops = computePlan({ samples, forecasts, departMs, speedKmh });
    if (stops.some((s) => !s.w.inRange)) continue;
    const worst = stops.reduce((a, b) => (b.risk.score > a.risk.score ? b : a));
    out.push({
      departMs,
      score: tripScore(stops),
      level: levelOf(worst.risk.score),
      worstScore: worst.risk.score,
      worst,
    });
  }
  return out;
}

/** En düşük skorlu adaylar arasından en erken olanı (birkaç puan fark anlamlı sayılmaz). */
export function pickBest(candidates, tolerance = 2) {
  if (!candidates.length) return null;
  const min = Math.min(...candidates.map((c) => c.score));
  return candidates.find((c) => c.score <= min + tolerance);
}

export function summarize(stops) {
  const counts = { ok: 0, warn: 0, bad: 0 };
  let worst = stops[0];
  for (const s of stops) {
    counts[s.risk.level]++;
    if (s.risk.score > worst.risk.score) worst = s;
  }
  return {
    counts,
    worst,
    level: counts.bad ? 'bad' : counts.warn ? 'warn' : 'ok',
    firstDark: stops.find((s) => s.risk.night) || null,
    arrivalDark: stops[stops.length - 1].risk.night,
  };
}

/** afterKm'den sonraki ilk dikkat/riskli durak; withinKm ile mesafe sınırlanabilir. */
export function firstAlert(stops, afterKm = -1, withinKm = Infinity) {
  return stops.find((s) => s.km > afterKm && s.km <= afterKm + withinKm && s.risk.level !== 'ok') || null;
}

# Motohava — Proje Dokümantasyonu (Güncel)

## 1. Proje Özeti

**Motohava**, motosiklet sürücüleri için rota bazlı hava durumu planlama uygulamasıdır. Kullanıcı bir rota (GPX/KML dosyası, harita linki veya adres listesi) verir; uygulama rotadaki her 25–100 km'da bir hava tahmini noktası koyar, seçilen ortalama hıza ve kalkış saatine göre her noktaya **varış saati** hesaplar, o saate özel **Open-Meteo** tahminini çeker ve motosiklete özel riskleri (rüzgâr, yağış, buzlanma, soğuk/sıcak, görüş, gece) skorlayarak özet + kalkış saati şeridi sunar.

**Canlı takip** ile anlık km, hız, kalan mesafe ve önümüzdeki 100 km'deki uyarı gösterilir; ekran kilidi (Wake Lock) ile uzun yolda kapanmaz.

---

## 2. Mevcut Durum (v0.1.0) ✅

### Çalışan Özellikler
| Özellik | Durum | Not |
|---------|-------|-----|
| Rota içe aktarma (GPX/KML/KMZ) | ✅ | `lib/parse.js` |
| Google/Apple/Yandex link parse | ✅ | Kısa link reddeder, uzun link ister |
| Adres → rota (OSRM) | ✅ | `lib/net.js` |
| Harita (Leaflet + OpenStreetMap) | ✅ | **Key'siz, ücretsiz** |
| Hava tahmini (Open-Meteo) | ✅ | 16 güne kadar, 20 dk cache |
| Motosiklet risk skoru | ✅ | `lib/risk.js` - yan rüzgâr, buzlanma, ridingFeel |
| Kalkış saati şeridi (36 saat) | ✅ | En uygun saati önerir |
| Canlı konum takibi | ✅ | GPS snap-to-route, EMA hız, Wake Lock |
| PWA / Offline / Service Worker | ✅ | `sw.js`, `manifest.webmanifest` |
| Ayarlar (hız, ara mesafe, süre→hız) | ✅ | localStorage persist |
| Testler (68 test) | ✅ | `npm test` - hepsi geçiyor |

### Son Yapılan Değişiklikler (Bu Oturum)
1. **Rüzgâr soğuması (wind chill) düzeltildi** - `lib/risk.js:ridingFeel()`
   - Eski: 0°C, 90 km/h → -14°C (abartılı)
   - Yeni: 5°C üzeri `apparent_temperature` kullanır, altı için hafif ek düzeltme (kapalı sürücü varsayımı)
   - Testler güncellendi (`test/risk.test.js`)

2. **Harita provider değiştirildi** → **OpenStreetMap Standard** (key'siz)
   - CARTO (watermark sorunu) → Stadia Maps (trial) → **OSM** (son)
   - `lib/config.js` + `app.js:initMap()` + `index.html` (ayarlar inputu kaldırıldı)

3. **Hava servisi bağlantıları eklendi** — Her durakta dropdown ile dış servis açılır
   - **AccuWeather** — Arama sayfası (koordinatlar pre-filled)
   - **MGM (Meteo Türkiye)** — Resmi tahmin sayfası (il/ilçe parametreli)
   - `lib/net.js:reverseAddressComponents()` — BigDataCloud'tan yapılandırılmış adres (il/ilçe ayrımı)
   - `app.js:openMGMForCoordinates()` — Reverse geocode → MGM URL → yeni sekme
   - `app.js:weatherServicePicker()` — Dropdown UI (spinner ile loading)
   - `icons.js` + `style.css` — Spinner ikonu ve animasyon
---

## 3. Mimari

```
motohava/
├── index.html          # PWA, Leaflet CSS, app.js entry
├── app.js              # Ana uygulama: state, UI, eventler, harita, canlı takip
├── style.css           # Tüm stiller (CSS variables, dark/light, spinner animasyonu)
├── sw.js               # Service Worker (cache-first)
├── manifest.webmanifest
├── sample.js           # Demo rota (İstanbul–Ankara)
├── icons.js            # Inline SVG ikonlar (spinner eklendi)
├── lib/
│   ├── config.js       # Dış servis URL'leri, varsayılanlar
│   ├── errors.js       # RouteError
│   ├── geo.js          # Coğrafi hesaplar (mesafe, yön, örnekleme, snap)
│   ├── parse.js        # GPX/KML/KMZ + Google/Apple/Yandex link parse
│   ├── net.js          # OSRM rota, Nominatim geocode, reverse geocode (+ address components)
│   ├── weather.js      # Open-Meteo fetch, saat seçimi, önbellek
│   ├── plan.js         # computePlan, tripScore, departureCandidates, pickBest
│   └── risk.js         # Motosiklet risk skoru (ridingFeel, assess) ⭐
├── test/
│   ├── geo.test.js
│   ├── parse.test.js
│   ├── plan.test.js
│   ├── risk.test.js
│   └── weather.test.js
└── vendor/
    ├── leaflet.js
    ├── leaflet.css
    └── images/
```

---

## 4. Veri Akışı

```
Kullanıcı girişi (dosya/link/adres)
        │
        ▼
parse.js → waypoints (lat/lng veya query)
        │
        ▼
net.js → resolveWaypoints (adres→koordinat) → routeVia (OSRM)
        │
        ▼
geo.js → buildRoute, samplePoints (her intervalKm'de bir nokta + bearing)
        │
        ▼
weather.js → fetchForecasts (Open-Meteo, çoklu konum, 20 dk önbellek)
        │
---

## 5. Kritik Modüller

### 5.1 `lib/config.js`
Tüm dış servis URL'leri ve varsayılanlar tek yerde:
- `weather.url`: Open-Meteo endpoint
- `routing.url`: OSRM demo sunucusu
- `geocode.search/reverse`: Nominatim + BigDataCloud
- `tiles.light/dark`: **OpenStreetMap Standard** (key'siz)
- `defaults`: speedKmh=80, intervalKm=50, horizonHours=36

### 5.2 `lib/parse.js`
- **GPX**: `<trkpt>` (iz) → points; `<rtept>` seyrekse waypoints (needsRouting=true)
- **KML**: LineString'leri uç uca birleştirir (chainLines), kopukları atar
- **KMZ**: Zip içinden `doc.kml` çıkarır (deflate/raw destekli)
- **Harita linkleri**: Google (`/dir/`, `api=1`), Apple (`saddr/daddr`), Yandex (`rtext`)
- Kısa linkler (maps.app.goo.gl) reddedilir → uzun link isteme

### 5.3 `lib/net.js`
- `geocode(query)`: Nominatim → {lat, lng, name}
- `routeVia(waypoints)`: OSRM driving → {points[], distanceKm, durationMin}
- `reverseName(lat, lng)`: BigDataCloud → ilçe/şehir adı (localStorage cache)
- `reverseAddressComponents(lat, lng)`: BigDataCloud → {locality, city, principalSubdivision, administrative[]} — MGM için il/ilçe ayrımı
- `resolveWaypoints()`: {lat,lng} aynen, {query} geocode, {here} GPS

### 5.4 `lib/weather.js`
- `fetchForecasts(points, {days})`: Open-Meteo çoklu konum (max 40/req), parçalı paralel istek
- `pickHour(fc, tMs)`: Binary search ile en yakın saat, `inRange` flag
- `cacheKey(points, days)`: Koordinat bazlı anahtar
- `readCache/writeCache`: localStorage, 20 dk TTL

### 5.5 `lib/plan.js`
- `computePlan({samples, forecasts, departMs, speedKmh, etaFn?})`: Her sample için etaMs, pickHour, assess → stops[]
- `tripScore(stops)`: 0-100 skor (max*0.25 + mean*0.25 + bad*18 + warn*6)
- `departureCandidates({..., horizonHours=36})`: Şimdi + saat başları → aday skorları
- `pickBest(candidates, tolerance=2)`: En düşük skorlu, tolerans içinde en erken
- `summarize(stops)`: counts, worst, level, firstDark, arrivalDark
- `firstAlert(stops, afterKm, withinKm)`: İlk dikkat/riskli durak

### 5.6 `lib/risk.js` ⭐ **MOTOSİKLET ÖZELİ**
- `assess(w, {bearing, speedKmh})` → {score, level, reasons[], night, feel, windFrom, crossGust}
- **Etkenler**: Yağış (kod/miktar/POP), Rüzgâr (hamle), Yan rüzgâr (crossGust), Buzlanma (T≤3 & ıslak), Soğuk (ridingFeel), Sıcak, Görüş, Gece
- **Aileler**: precip, wind, cold, heat, vic → aynı aileden en kötü alınır, farklı aileden ikinci ciddi etken varsa +8 bonus
- **ridingFeel(temp, apparent, vRel, wind10m=15)**:
  - ≥ 5 °C: `apparent_temperature` kullanılır (ek soğuma ciddi değil, sürücü korunaklı)
  - < 5 °C: Ek rüzgâr = `vRel - wind10m` (tavan 30 km/s) → standart formülle ek soğuma → `%70 apparent + %30 wc` karışımı
  - Buzlanma riski için gerçekçi skin temperature üretir, gösterimde abartıyı önler

### 5.7 `lib/geo.js`
- `haversineKm`, `bearingDeg`, `decimate`, `buildRoute`, `pointAt`, `samplePoints`, `sliceRoute`, `snapToRoute` (GPS→rota km + sapma), `etaMs`
        ▼
plan.js → computePlan (varış saatleri + pickHour) → assess (risk.js)
        │
        ▼
app.js → renderSummary, renderDepart, renderStops, drawRoute
```

3. **Kod temizliği** - Kullanılmayan Stadia key logic silindi
---

## 6. UI Bileşenleri (app.js)

| Bileşen | Açıklama |
|---------|----------|
| **Özet (summary)** | Rota adı, km, süre, varış saati, genel verdikt (ok/warn/bad), en zor nokta sebebi, gece başlangıcı, kaynak notu |
| **Kalkış Şeridi (depart)** | 36 saatlik saat başları, çubuk yüksekliği = risk skoru, en iyi "best" işareti, öneri cümlesi, ±15 dk / Şimdi butonları |
| **Canlı Bar (banner)** | Anlık km, hız, kalan, rotadan sapma uyarısı, ön 100 km uyarısı |
| **Durak Listesi (stops)** | Her 50 km: km postu, yer adı, varış saati, risk seviyesi, hava ikonu + hissedilen/sürüşte, yağış/POP, rüzgâr ok, detay açılır (dl), **hava servisi dropdown (AccuWeather/MGM)** |
| **Harita** | Leaflet + OSM, rota çizgisi (risk rengine göre segmentler), markerlar (seçili büyür), canlı konum halkası |
| **Rota Dialog** | Sekmeler: Dosya (GPX/KML/KMZ), Link (Google/Apple/Yandex), Adres (geocode + OSRM) |
| **Ayarlar** | Ortalama hız (40-130), harita süresinden hız hesapla, ara mesafe (25/50/75/100), temizle |

---

## 7. Canlı Takip

- `navigator.geolocation.watchPosition` (high accuracy, 2 sn maxAge)
- `snapToRoute(route, pos, {hintKm})` → {km, distKm}
- Hız: GPS `coords.speed` yoksa iki fix arası Δkm/Δt, EMA (0.8/0.2)
- `offRoute` = distKm > 1.5 km
- Her 4 sn'de bir `recompute()` (etaFn ile canlı varış saatleri)
- Wake Lock (`screen`) → ekran kapanmaz
- Sayfa gizlenip gelince `maybeRefresh()` (20 dk eskiyse yenile)

---

## 8. Önbellek Stratejisi

| Veri | Süre | Depo |
|------|------|------|
| Hava tahmini | 20 dk | localStorage `mh.forecast` (key: days|lat,lng;...) |
| Yer adları | Kalıcı | localStorage `mh.names` (lat,lng → ilçe) |
| Son rotalar | 6 adet | localStorage `mh.routes` |
| Ayarlar | Kalıcı | localStorage `mh.settings` |

---

## 9. Bilinen Sınırlamalar / Notlar

1. **OSRM vs Apple/Google Rotası**: OSRM (OpenStreetMap) rotası, harita uygulamasının rotasından mesafe/sürede farklı çıkabilir. Uygulama bunu kullanıcıya bildirir (`sourceNote()`). Çözüm: GPX/KML dosyası kullan veya Ayarlar → "Süreden hız hesapla" ile harita süresine eşitle.

2. **Apple WeatherKit**: Kullanılmıyor. Apple Developer Program ($99/yıl) + JWT token gerektirir. Kişisel proje için pratik değil. Open-Meteo ücretsiz, anahtarsız, çoklu konum destekli.

3. **Rüzgâr Soğuması (Wind Chill)**: Standart formül 50 km/s'a kadar geçerli. Motosiklet hızında abartır. `ridingFeel` fonksiyonu bu düzeltildi (bkz. 5.6).

4. **Kısa Linkler**: `maps.app.goo.gl`, `goo.gl` çözülemez (tarayıcıdan redirect yapılamaz). Kullanıcı Safari'de açıp uzun linki kopyalamalı.

5. **Nominatim Rate Limit**: 1 req/sn. `resolveWaypoints` adres aramalarında 1.1 sn bekleme koyar.

6. **HTTPS Zorunlu**: Geolocation, Service Worker, PWA için HTTPS (veya localhost) gerekir.

7. **Dark Mode Harita**: OSM'de ayrı dark tile yok. `style.css` içinde `#map` için `filter: invert()` ile koyulaştırılır.
---

## 10. Geliştirme / Test

```bash
npm install          # @xmldom/xmldom (test için)
npm test             # 68 test (geo, parse, plan, risk, weather)
npm run serve        # python3 -m http.server 8080 → http://localhost:8080
```

**Test Kapsamı**:
- geo: mesafe, yön, örnekleme, snap, slice, decimate
- parse: GPX/KML/KMZ, linkler, süre parse
- plan: computePlan, tripScore, departureCandidates, pickBest, summarize
- risk: assess tüm etkenler, ridingFeel, windComponents, levelOf
- weather: fetchForecasts, pickHour, cache, error handling

---

## 11. Deployment

Static hosting (GitHub Pages, Netlify, Vercel, Cloudflare Pages) yeterli.
- `index.html`, `app.js`, `style.css`, `sw.js`, `manifest.webmanifest`, `icons/`, `fonts/`, `vendor/` → kök
- `lib/` → aynı yapıda
- HTTPS zorunlu (geolocation, SW, PWA)

---

## 12. Geliştirme Önerileri (Roadmap)

### 🔴 Yüksek Öncelik
- [ ] **TypeScript geçişi** - Tip güvenliği, refactoring kolaylığı
- [ ] **Offline harita tile cache** (IndexedDB) - Uzun rotalarda internet kesilse bile harita gözüksün
- [ ] **Paylaşılabilir rota linki** - URL parametreli (örn. `?route=...&speed=80`) → arkadaşla paylaşım

### 🟡 Orta Öncelik
- [ ] **Hava servisi seçeneği** - OpenWeatherMap, WeatherAPI (API key ile) fallback olarak
- [ ] **Rota profili** - Dağ/yol/şehir → hız çarpanı (dağda -20%, otoyolda +10%)
- [ ] **Android Auto / CarPlay** - WebView wrapper ile test
- [ ] **Gün/Gece ayrı risk eşikleri** - Gece rüzgâr/buzlanma daha riskli

### 🟢 Düşük Öncelik / Nice-to-have
- [ ] **Eğim profili** - DEM verisi ile (OpenTopoData) → frenleme/iliştirme riski
- [ ] **Trafik/Yoğunluk** - OSRM `annotations=duration` ile gerçek süre
- [ ] **İzleme modu** - Arkadaş konumunu canlı izleme (WebRTC/Firebase)
- [ ] **Export** - Planlanmış rotayı GPX/KML olarak indir (hava notalarıyla)
- [ ] **Bildirimler** - Service Worker push: "30 dk sonra yağmur başlıyor"

### 🛠 Teknik Borçlar
- [ ] `sw.js` cache stratejisi: tile'ları cache etme (şu an network-only)
- [ ] `lib/parse.js` KMZ parser: `DecompressionStream` Safari <15.4'te polyfill lazım
- [ ] Error boundary / global hata yakalama (Sentry vb. entegrasyonu opsiyonel)
- [ ] Bundle boyutu: Leaflet (120KB) → alternatif (MapLibre GL JS?) değerlendir

---

## 13. Hızlı Test Senaryoları

```bash
# 1. Unit testler
npm test

# 2. Local server
npm run serve
# → http://localhost:8080

# 3. Console'da debug
state.forecasts[0]        # Ham Open-Meteo verisi
state.stops[0]            # İşlenmiş durak
state.rt.total            # Rota km
state.live                # Canlı konum (takip aktifse)
```

---

## 14. Lisans / Kullanım

- **Kişisel / non-commercial** kullanım için hazır
- Open-Meteo: CC-BY 4.0 (attribution gerekli - footer'da var)
- OSM Tiles: © OpenStreetMap contributors (tile usage policy uyulmalı)
- OSRM: Demo server, production'da kendi instance önerilir
- Kod: MIT (isteğe bağlı eklenebilir)
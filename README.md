# Hilmitest

**Motosiklet rotası için varış saatine göre hava durumu ve risk analizi** — PWA (Progressive Web App), kurulum gerektirmez, iPhone'da "Ana Ekrana Ekle" ile native uygulama gibi çalışır.

## 🎯 Ne İşe Yarar?

- Rotanızı **GPX/KML/KMZ dosyası**, **Google/Apple/Yandex Haritalar linki** ya da **adres listesi** olarak verin
- Her **25–100 km**'de bir hava durumu noktası oluşturur
- Seçtiğiniz **ortalama hıza** ve **kalkış saatine** göre her noktaya **varış saati** hesaplar
- O saate özel **Open-Meteo** tahminini çeker (16 güne kadar, 20 dk önbellekli)
- Motosiklete özel riskleri skorlar: **yan rüzgâr, buzlanma, rüzgâr soğuması (riding feel), yağış, görüş, gece, sıcak/soğuk**
- Her noktayı **Rahat / Dikkat / Riskli** olarak renklendirir
- **36 saatlik kalkış şeridi** ile "ne zaman çıksam?" sorusuna cevap verir
- **Canlı takip**: anlık km, hız, kalan mesafe, rotadan sapma ve ön 100 km uyarısı

## 🚀 Hızlı Başlangıç

### Yerel geliştirme (Mac/Windows/Linux)
```bash
git clone https://github.com/Hilmikirkgoz/Hilmitest.git
cd Hilmitest
npm install
npm run serve   # http://localhost:8080
```

### iPhone / iPad'e kurulum (HTTPS zorunlu)
1. Bu repoyu **GitHub Pages / Netlify / Cloudflare Pages** ile ücretsiz HTTPS'e yayınlayın
2. iPhone Safari ile açın → **Paylaş → Ana Ekrana Ekle**
3. Uygulama artık çevrimdışı da açılır (hava/rota için internet gerekir)

## 📥 Rota Yükleme Yöntemleri

| Yöntem | Doğruluk | Nasıl? |
|--------|----------|--------|
| **KML/KMZ** (en iyi) | ⭐⭐⭐ | Google My Maps → "KML/KMZ'ye aktar" → Dosya sekmesinden yükle |
| **Harita Linki** | ⭐⭐ | Google Maps uzun linki (`.../maps/dir/...`) → Link sekmesine yapıştır |
| **Adres Listesi** | ⭐⭐ | Adres sekmesine başlangıç/varış/ara durakları yaz |
| **GPX** | ⭐⭐⭐ | Dosya sekmesinden `.gpx` yükle |

> ⚠️ Kısa linkler (`maps.app.goo.gl`) çalışmaz; tarayıcıda açılıp uzun link alınmalıdır.

## ⚙️ Ayarlar

- **Ortalama hız**: 40–130 km/s (varsayılan 80)
- **Ara mesafe**: 25 / 50 / 75 / 100 km (varsayılan 50)
- **Süreden hız hesapla**: Haritanın gösterdiği süreyi girin → otomatik hız ayarlar

## 🔗 Harici Hava Servisleri

Her durakta **dropdown** ile açılır:
- **AccuWeather** — arama sayfası (koordinatlar dolu gelir)
- **MGM (Meteo Türkiye)** — resmi il/ilçe tahmin sayfası (enlem/boylamdan otomatik il/ilçe tespiti, Türkçe karakter uyumlu)

## 🧪 Testler

```bash
npm test   # 71 birim testi (geometri, parsing, hava, risk, plan)
```

## 📁 Proje Yapısı

```
├── index.html, app.js, style.css   # PWA arayüz
├── sw.js, manifest.webmanifest     # Offline / Ana Ekran
├── lib/
│   ├── config.js   # Servis URL'leri, varsayılanlar
│   ├── geo.js      # Mesafe, yön, örnekleme, snap-to-route
│   ├── parse.js    # GPX/KML/KMZ + harita linki parse
│   ├── net.js      # OSRM rota, Nominatim/BigDataCloud geocode
│   ├── weather.js  # Open-Meteo fetch + 20 dk cache
│   ├── risk.js     # Motosiklet risk kuralları (ridingFeel, assess)
│   └── plan.js     # Varış saatleri, kalkış önerisi, tripScore
├── test/           # Birim testleri
└── vendor/         # Leaflet (harita)
```

## ⚠️ Bilinen Sınırlar

- **HTTPS zorunlu** (geolocation, Service Worker, PWA)
- **Arka planda konum yok** (iOS kısıtlaması) — ekran açıkken çalışır
- **Bildirim yok** — uyarılar uygulama içinde
- **Rota OSRM'den gelir** — Google/Apple'dan farklı olabilir; birebir için KML/KMZ kullanın
- **Ücretsiz servis limitleri**: Nominatim 1 req/sn, OSRM demo, Open-Meteo non-commercial

## 📄 Lisans

Kişisel / non-commercial kullanım için. Open-Meteo (CC-BY 4.0), OSM (© contributors), OSRM demo.

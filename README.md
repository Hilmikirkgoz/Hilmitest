# Motohava

Motosiklet rotanın her 50 km'sinde, **o noktaya vardığın saatin** hava tahminini gösterir. Yağış, rüzgâr (yan rüzgâr dahil), buzlanma, soğuk/sıcak ve sisi motosiklet açısından değerlendirir; her noktayı Rahat, Dikkat ya da Riskli diye işaretler. "Ne zaman çıksam?" sorusuna da kalkış saati şeridiyle cevap verir.

Kurulum gerektirmeyen bir web uygulamasıdır (PWA). iPhone'da Ana Ekran'a eklenince uygulama gibi açılır. App Store ve Apple Developer üyeliği gerekmez.

## iPhone'da çalıştırma

**1. Hızlı deneme (Mac + aynı Wi-Fi)**

```bash
cd motohava
python3 -m http.server 8080
```

iPhone Safari'de `http://<Mac'inin yerel IP adresi>:8080` adresini aç (IP: Sistem Ayarları > Wi-Fi > Ayrıntılar). Harita, rota ve hava çalışır. Ancak HTTP olduğu için **canlı takip (konum) ve çevrimdışı açılış çalışmaz**.

**2. Kalıcı kurulum (önerilir): ücretsiz HTTPS barındırma**

Klasörü ücretsiz bir statik barındırmaya yükle. Üçü de HTTPS verir:

- Cloudflare Pages: "Create project" > "Direct Upload" ile klasörü sürükle.
- Netlify: app.netlify.com/drop sayfasına klasörü sürükle.
- GitHub Pages: klasörü bir repoya koy, Settings > Pages'ten yayınla.

Sonra iPhone'da Safari'de adresi aç, **Paylaş > Ana Ekrana Ekle**. İlk açılıştan sonra uygulama arayüzü internetsiz de açılır; hava ve rota için internet gerekir.

Canlı takipte Safari konum izni ister. "Uygulamayı kullanırken" izni yeterlidir.

## Rotayı Google Maps'ten almak

Google, kayıtlı bir rotayı doğrudan dışarı veren bir yol sunmaz. Üç yol var, doğruluk sırasıyla:

1. **KML/KMZ (en doğru):** Bilgisayarda mymaps.google.com'da yeni harita aç, "Yol tarifi ekle" ile rotanı çiz (ara noktalar ekleyerek istediğin yola çek). Menüden "KML/KMZ'ye aktar" ile indir. Dosyayı uygulamada Rota > Dosya sekmesinden yükle. KMZ'yi de doğrudan okur.
2. **Link:** Google Maps'te yol tarifini aç, tarayıcının adres çubuğundaki **uzun** linki (`.../maps/dir/...`) kopyala ve Rota > Link sekmesine yapıştır. Linkteki duraklardan rotayı yol ağı üzerinde yeniden kurar; Google'ın seçtiği alternatif rotadan farklı olabilir. Ara durak ekleyerek aynı yola çekebilirsin. `maps.app.goo.gl` gibi kısa linkler tarayıcıdan çözülemez; uygulama bunu söyler.
3. **Adres:** Rota > Adres sekmesinde başlangıç, varış ve ara durakları yaz.

Aynı yollar Apple Haritalar ve Yandex linkleri ile GPX dosyaları için de geçerlidir.

## Nasıl çalışıyor

1. Rota 40 m'den sık noktalardan arındırılır ve uzunluğu hesaplanır.
2. Her 50 km'de bir nokta seçilir (25, 50, 75, 100 km ayarlanabilir). Her noktada gidiş yönü de bulunur; yan rüzgâr için gerekir.
3. Ortalama hızla her noktanın varış saati hesaplanır.
4. Open-Meteo'dan tüm noktaların saatlik tahmini tek istekte alınır; her nokta için varış saatine en yakın saat seçilir.
5. Her nokta için risk puanı çıkar. Kalkış şeridi, önümüzdeki 36 saatte her saat başı kalkış için aynı hesabı tekrarlar.

Hava verisi 20 dakika önbellekte tutulur. İnternet yokken son veri, eski olduğu belirtilerek gösterilir.

### Risk eşikleri

Hepsi `lib/risk.js` içindedir ve kendi sürüş tarzına göre ayarlanabilir. 0-29 Rahat, 30-59 Dikkat, 60 ve üzeri Riskli.

| Etken | Örnek |
| --- | --- |
| Yağış | 0,3 mm/s Dikkat, 1,5 mm/s Riskli. Fırtına, dolu, kar ve buzlu yağış Riskli |
| Rüzgâr | Hamle 45 km/s Dikkat, 55 km/s Riskli |
| Yan rüzgâr | Yola dik hamle 30 km/s Dikkat, 50 km/s Riskli |
| Buzlanma | 3 °C ve altı Dikkat, 0 °C altı ve nemli Riskli |
| Soğuk | Sürüşte hissedilen -3 °C ve altı Dikkat, -20 °C altı Riskli |
| Sıcak | 35 °C üstü Dikkat, 40 °C üstü Riskli |
| Görüş | 3 km altı Dikkat, 1 km altı Riskli |

### İki ayrı "hissedilen" değer

- **Hissedilen:** Hava servisinin durağan değeri. Hava ve harita uygulamalarındakiyle karşılaştırılabilir.
- **Sürüşte:** Aynı havanın, senin hızında (ayarlardaki ortalama hız + karşı rüzgâr) rüzgâr soğumasıyla hissedilen değeri. Yalnızca hissedilenden en az 3° düşükse görünür. Motosiklette hava hareketsiz olmadığı için asıl soğuk budur; örneğin hissedilen -2° iken sürüşte -14° çıkabilir.

Sürüşte değeri yalın rüzgâr soğuması formülüdür (kıyafet hesaba katılmaz), bu yüzden kıyafetli sürücü için biraz kötümserdir. Formül resmen 10 °C altı için tanımlıdır; ılık havada da etkisi sürdüğü için 20 °C'ye kadar yaklaşık olarak uygulanır. Bu yüzden "Riskli" eşiği yüksek tutulmuştur; kışın asıl tehlike olan buzlanma ayrıca değerlendirilir.

### Süre ve mesafe harita uygulamanla farklı çıkarsa

- **Süre:** Uygulama sabit bir ortalama hız kullanır, trafiği bilmez. Ayarlar > "Süreden hız hesapla" alanına haritadaki süreyi (ör. 4:30) yaz; ortalama hızı buna göre ayarlar.
- **Mesafe:** Link ve adresle eklenen rotalar yol ağından yeniden hesaplanır, harita uygulamasının seçtiği yoldan farklı olabilir. Birebir sonuç için KML/KMZ ya da GPX kullan.

## Apple Hava Durumu (WeatherKit) neden yok

Apple'ın hava verisine kod üzerinden erişim yalnızca WeatherKit ile mümkün ve WeatherKit, ücretli Apple Developer Program üyeliğiyle geliyor (üyelikle ayda 500.000 çağrı dahil). Üyelik olmadan anahtar alınamıyor; hava uygulamasından veri çekmenin de bir yolu yok. Üyelik alınırsa `lib/weather.js` içine bir WeatherKit bağlayıcısı eklenebilir. Apple, uygulamada Apple Weather işaretinin ve veri kaynakları bağlantısının gösterilmesini şart koşuyor.

## Bilinen sınırlar

- **Arka planda konum yok.** iOS, web uygulamasının kilitli ekranda konum izlemesine izin vermez. Canlı takip, uygulama ön plandayken ve ekran açıkken çalışır (ekran kapanmasın diye kilit engellenir). Gidona sabit telefonda sorun olmaz.
- **Bildirim yok.** Uyarılar uygulama içinde gösterilir. Anlık bildirim için küçük bir sunucu ve native uygulama gerekir.
- **Rota Google'ınkiyle birebir olmayabilir** (link ve adres yolları). Birebir için KML/KMZ kullan.
- **Ücretsiz servisler:** Open-Meteo (ticari olmayan kullanım için ücretsiz), OSRM demo sunucusu (hafif kullanım için), Nominatim (saniyede 1 istek), BigDataCloud (yer adları), OpenStreetMap (harita altlığı). Yoğun ya da ticari kullanımda kendi sunucunu ya da ücretli planı kullan. Adresler `lib/config.js` içinde.
- **Hava tahmini bir tahmindir.** Yol durumu, trafik ve çalışma bilgisi yoktur. Sürüş kararı sana aittir.

## Yeni: Hava servisi bağlantıları

Her hava durumu noktasının (her 25/50/100 km) yanında bir **dropdown** vardır. Tıklayıp seçtiğin servisin o koordinatlar için tahmin sayfası yeni sekmede açılır:

- **AccuWeather** — `accuweather.com/en/search-locations?query=lat,lon` (arama sayfası, koordinatlar dolu gelir)
- **MGM (Meteo Türkiye)** — `mgm.gov.tr/tahmin/il-ve-ilceler.aspx?il=X&ilce=Y` (il/ilçe tespiti için reverse geocoding yapılır)

## Proje yapısı

```
index.html, style.css, app.js     arayüz
lib/geo.js                        mesafe, yön, örnekleme, rotaya oturtma
lib/parse.js                      GPX, KML, KMZ ve harita linki ayrıştırma
lib/net.js                        adres arama, rota kurma, yer adı, konum
lib/weather.js                    hava servisi katmanı (Open-Meteo) ve önbellek
lib/risk.js                       motosiklet risk kuralları
lib/plan.js                       varış saatleri, kalkış önerisi, uyarılar
sw.js, manifest.webmanifest       çevrimdışı arayüz ve Ana Ekran kurulumu
test/                             birim testleri
```

## Testler

```bash
npm install
npm test
```

Testler çekirdek mantığı kapsar: geometri, dosya ve link ayrıştırma, hava servisi katmanı, risk kuralları ve kalkış önerisi. Ağ servisleri testlerde sahte yanıtlarla çalıştırılır.

## Sonraki adımlar

- Apple WeatherKit ya da AccuWeather: `lib/weather.js` içindeki `fetchForecasts` ile aynı biçimde veri döndüren bir işlev yazmak yeterli. WeatherKit için Apple Developer üyeliği gerekir; anahtarları gizlemek için küçük bir ara sunucu (ör. Cloudflare Worker) önerilir.
- Kısa Google linklerini çözen küçük bir ara sunucu.
- Flutter ya da Swift ile native sürüm: arka plan konumu ve bildirim için.

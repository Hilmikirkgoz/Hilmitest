// Dış servis adresleri ve varsayılanlar tek yerde durur.
// Hava servisini ya da harita altlığını değiştirmek için burası ve lib/weather.js yeterli.
export const CONFIG = {
  weather: {
    url: 'https://api.open-meteo.com/v1/forecast',
    cacheMinutes: 20,
    maxLocationsPerRequest: 40,
  },
  routing: {
    // Herkese açık OSRM demo sunucusu: kişisel ve hafif kullanım içindir.
    url: 'https://router.project-osrm.org/route/v1/driving',
  },
  geocode: {
    search: 'https://nominatim.openstreetmap.org/search',
    reverse: 'https://api.bigdatacloud.net/data/reverse-geocode-client',
  },
  tiles: {
    // OpenStreetMap Standard - kişisel kullanım için key'siz, ücretsiz.
    // Kullanım politikası: https://operations.osmfoundation.org/policies/tiles/
    // Kişisel/non-commercial kullanımda sorun yok.
    light: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    dark: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
  },
  defaults: {
    speedKmh: 80, // molalar dahil ortalama hız
    intervalKm: 50,
    horizonHours: 36, // kalkış saati şeridinin kapsadığı süre
  },
};

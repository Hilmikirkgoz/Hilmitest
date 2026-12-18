# Hilmitest — AI Agent Reference Document

## Project Identity
- **Name**: Hilmitest
- **Type**: Progressive Web App (PWA) for motorcycle route weather & risk analysis
- **Repo**: https://github.com/Hilmikirkgoz/Hilmitest
- **Stack**: Vanilla ES Modules (no build step), Leaflet for maps, Open-Meteo for weather
- **Deploy**: Static hosting (GitHub Pages, Netlify, Cloudflare Pages) — HTTPS required

## Core Purpose
Given a motorcycle route (GPX/KML/KMZ file, Google/Apple/Yandex Maps link, or address list), the app:
1. Samples points every 25–100 km along the route (with bearing for crosswind calc)
2. Computes arrival time at each point based on average speed + departure time
3. Fetches hourly Open-Meteo forecast for all points in batch (20 min cache)
4. Picks forecast hour nearest to arrival time
5. Scores motorcycle-specific risks: crosswind gust, icing, wind chill (ridingFeel), precipitation, visibility, night, heat/cold
6. Renders: summary verdict, 36-hour departure strip, stop list with risk badges, Live tracking banner, Leaflet map with color-coded route segments

## Key Modules (lib/)
| File | Responsibility | Key Exports |
|------|----------------|-------------|
| `config.js` | All external service URLs & defaults | `CONFIG` (weather, routing, geocode, tiles, defaults)
| `geo.js` | Geography math | `haversineKm`, `bearingDeg`, `decimate`, `buildRoute`, `samplePoints`, `sliceRoute`, `snapToRoute`, `etaMs`
| `parse.js` | Route input parsing | `parseGPX`, `parseKML`, `parseKMZ`, `parseGoogleLink`, `parseAppleLink`, `parseYandexLink`
| `net.js` | Network / geocoding / routing | `geocode`, `routeVia`, `reverseName`, `reverseAddressComponents`, `resolveWaypoints`
| `weather.js` | Weather fetching & cache | `fetchForecasts`, `pickHour`, `readCache`/`writeCache`
| `risk.js` ⭐ | Motorcycle risk scoring | `assess`, `ridingFeel`, `windComponents`, `levelOf`
| `errors.js` | Custom error class | `RouteError`

## Data Flow
```
User Input (file/link/addresses)
        │
        ▼
parse.js → waypoints (lat/lng or query)
        │
        ▼
net.js → resolveWaypoints → routeVia (OSRM) → {points[], distanceKm, durationMin}
        │
        ▼
geo.js → buildRoute, samplePoints (intervalKm + bearing)
        │
        ▼
weather.js → fetchForecasts (Open-Meteo multi-location, 20 min cache)
        │
        ▼
plan.js → computePlan (etaMs + pickHour) → assess (risk.js) → stops[]
        │
        ▼
app.js → renderSummary, renderDepart, renderStops, drawRoute
```

## Risk Model (lib/risk.js)
- **Score 0–100** → level: 0–29 **Rahat** (green), 30–59 **Dikkat** (amber), 60+ **Riskli** (red)
- **Factors** (with thresholds in `assess`):
  - Precipitation: rate, type (storm/freezing/snow = Riskli), POP
  - Wind: gust ≥45 Dikkat, ≥55 Riskli
  - Crosswind: gust × sin(angle) ≥30 Dikkat, ≥50 Riskli
  - Icing: temp ≤3°C & wet → Dikkat; temp <0°C & wet → Riskli
  - Cold (ridingFeel): ≤-3°C Dikkat, ≤-20°C Riskli
  - Heat: ≥35°C Dikkat, ≥40°C Riskli
  - Visibility: <3km Dikkat, <1km Riskli
  - Night: bonus risk after sunset
- **Family grouping**: same family takes worst; different family 2nd serious factor adds +8
- **ridingFeel(temp, apparent, vRel, wind10m=15)** — *Standard Wind Chill (Environment Canada/NWS)*:
  - **≤10°C**: Full wind chill formula `T_wc = 13.12 + 0.6215*T - 11.37*v^0.16 + 0.3965*T*v^0.16`
    - Effective wind `v` = motorcycle speed + headwind component (capped at 100 km/h)
    - Example: 80 km/h, -3°C, 15 km/h 10m wind → `v_eff ≈ 70` → **-15°C**
  - **10–20°C**: Light convective cooling (~0.1°C per 10 km/h extra wind), never below `apparent`
  - **>20°C**: No wind chill, uses `apparent_temperature` directly
  - *Note: Formula valid to ~50 km/h officially; extended to 100 km/h for motorcycle realism*

## UI Components (app.js)
| Component | Description |
|-----------|-------------|
| **Summary** | Route name, km, duration, arrival, verdict, worst factor, night start, source note |
| **Departure Strip** | 36 hourly bars (height=risk), "best" marker, recommendation sentence, ±15min/Now buttons |
| **Live Banner** | Current km, speed, remaining, off-route warning, next 100km alert |
| **Stops List** | Per 50km: km post, place name, arrival time, risk level, weather icon, feel/ridingFeel, precip/POP, wind arrow, details (dl), **weather service dropdown** (AccuWeather/MGM) |
| **Map** | Leaflet + OSM Standard tiles, route polyline colored by risk segment, markers (selected enlarges), live position ring |
| **Route Dialog** | Tabs: File (GPX/KML/KMZ), Link (Google/Apple/Yandex), Address (geocode+OSRM) |
| **Settings** | Avg speed 40–130, duration→speed calc, interval 25/50/75/100, clear data |

## Live Tracking
- `navigator.geolocation.watchPosition` (high accuracy, 2s maxAge)
- `snapToRoute(route, pos, {hintKm})` → {km, distKm}
- Speed: GPS `coords.speed` or Δkm/Δt between fixes, EMA (0.8/0.2)
- Off-route if distKm > 1.5 km
- Recompute every 4s (live ETAs via `etaFn`)
- Wake Lock (`screen`) prevents screen sleep
- `maybeRefresh()` on visibility change (if cache >20min)

## Cache Strategy
| Data | TTL | Store |
|------|-----|-------|
| Weather forecasts | 20 min | localStorage `mh.forecast` (key: days|lat,lng;...)
| Place names | Persistent | localStorage `mh.names` (lat,lng → district)
| Recent routes | 6 items | localStorage `mh.routes`
| Settings | Persistent | localStorage `mh.settings`

## External Services (config.js)
- **Weather**: `https://api.open-meteo.com/v1/forecast` (free, no key, multi-location)
- **Routing**: `https://router.project-osrm.org/route/v1/driving` (demo server)
- **Geocode**: `https://nominatim.openstreetmap.org/search` (1 req/s limit)
- **Reverse geocode**: `https://api.bigdatacloud.net/data/reverse-geocode-client` (free)
- **Map tiles**: `https://tile.openstreetmap.org/{z}/{x}/{y}.png` (OSM Standard, no key)
- **MGM link builder**: `https://www.mgm.gov.tr/tahmin/il-ve-ilceler.aspx?il=X&ilce=Y`
  - Resolves il/ilçe from coordinates via BigDataCloud `administrative[]` array (adminLevel 4=il, 6=ilçe)
  - Falls back to `principalSubdivision`/`city`/`locality` if needed
  - Turkish chars transliterated to ASCII + lowercased (Düzce/Akçakoca → duzce/akcakoca)
  - Omits `ilce` param if it equals `il` (avoids `il=Ankara&ilce=Ankara`)
- **AccuWeather link**: `https://www.accuweather.com/en/search-locations?query=lat,lon`

## Known Limitations
1. **OSRM ≠ Google/Apple route** — distance/duration may differ. Use KML/KMZ for exact match or Settings → "Calculate speed from duration"
2. **No Apple WeatherKit** — requires paid Apple Developer Program ($99/yr)
3. **Short links** (`maps.app.goo.gl`) cannot be resolved client-side
4. **Nominatim rate limit** 1 req/s — `resolveWaypoints` adds 1.1s delay between requests
5. **HTTPS mandatory** for geolocation, SW, PWA
6. **Dark mode map** — OSM has no dark tiles; CSS `filter: invert()` on `#map`
7. **No background location** on iOS — live tracking only while app foreground + screen on
8. **No push notifications** — alerts in-app only

## Development Commands
```bash
npm install          # installs @xmldom/xmldom for tests
npm test             # 71 tests (geo, parse, plan, risk, weather)
npm run serve        # python3 -m http.server 8080 → http://localhost:8080
```

## Test Coverage
- `geo.test.js`: distance, bearing, sampling, snap, slice, decimate
- `parse.test.js`: GPX/KML/KMZ, map links, duration parsing
- `plan.test.js`: computePlan, tripScore, departureCandidates, pickBest, summarize
- `risk.test.js`: assess all factors, ridingFeel, windComponents, levelOf
- `weather.test.js`: fetchForecasts, pickHour, cache, error handling

## Deployment Checklist
- [ ] All files in repo root: `index.html`, `app.js`, `style.css`, `sw.js`, `manifest.webmanifest`, `icons/`, `fonts/`, `vendor/`
- [ ] `lib/` folder deployed with same structure
- [ ] HTTPS enabled (required for geolocation, SW, PWA)
- [ ] Service Worker `sw.js` registered in `index.html`
- [ ] `manifest.webmanifest` has correct `name`/`short_name` ("Hilmitest")

## Roadmap (High Priority)
- [ ] TypeScript migration
- [ ] Offline map tile cache (IndexedDB)
- [ ] Shareable route URL (`?route=...&speed=80`)
- [ ] Additional weather providers (OpenWeatherMap, WeatherAPI) as fallback
- [ ] Route profile speed factors (mountain -20%, highway +10%)
- [ ] Day/night separate risk thresholds

## Quick Debug Console
```js
state.forecasts[0]   # Raw Open-Meteo response
state.stops[0]       # Processed stop with risk
state.rt.total       # Route distance (km)
state.live           # Live position (when tracking)
```

## License / Attribution
- Personal / non-commercial use
- Open-Meteo: CC-BY 4.0 (attribution in footer)
- OSM Tiles: © OpenStreetMap contributors (respect tile usage policy)
- OSRM: Demo server — production should self-host
- Code: MIT (add if desired)

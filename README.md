# アニメマップ AnimeMap ✿

A Ghibli-inspired, anime-styled 3D world map in the browser.

Built on [MapLibre GL JS](https://maplibre.org/) with free
[OpenFreeMap](https://openfreemap.org/) vector tiles (OpenStreetMap data) —
no API keys, no billing, fully open source.

## Run it

```bash
npm install
npm run dev      # → http://localhost:5173
```

### AI theme generator (optional backend)

Type a vibe — *"rainy Kyoto night"*, *"cyberpunk Hong Kong"*, *"autumn in Vermont"* —
and Claude generates a full 32-color palette that restyles the map live.

```bash
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
cp .env.example .env   # add ANTHROPIC_API_KEY and/or HF_TOKEN
.venv/bin/uvicorn main:app --port 8000
```

**Providers** — the backend tries Claude (`claude-opus-4-8`, structured
outputs) first; without an Anthropic key it falls back to open-source models
via Hugging Face Inference Providers (Llama 4 Maverick → Llama 3.3 70B →
Qwen 2.5 72B, first available wins). Either key alone is enough.

The Vite dev server proxies `/api` → `localhost:8000`. The backend exists for
three real reasons: API keys must never ship to the browser, generated
themes are cached (each unique prompt is generated once, ever), and per-IP
rate limiting protects your keys from abuse.

## Features

- **Anime map style** — hand-tuned Ghibli palette: cream paper land, pastel
  parks, soft teal water with drawn shorelines, warm rounded roads with
  chunky ink casings.
- **3D buildings** — toon-shaded extrusions with a height-based color
  gradient (cream low-rises → terracotta towers) that grow in as you zoom.
- **Three themes** — ☀️ Day, 🌇 Sunset, 🌙 Night (glowing amber streets).
  Switching diffs the style live, no reload.
- **3D terrain** — ⛰️ toggle enables real elevation (AWS Terrarium DEM) with
  anime-tinted hillshading. Try searching "Hakone" or "Zermatt".
- **Anime sky** — horizon gradient fog tuned per theme, visible at high pitch.
- **Search** — places, shops, and cafés via Nominatim, biased toward the area
  you're viewing, with a results picker and a 🌸 destination pin.
- **📍 Locate me** — one tap flies the camera to you (pulsing sakura dot).
- **🧭 Directions** — drive/cycle/walk routing (OSRM) drawn as an animated
  sakura ribbon with ink casing, plus distance, ETA, and turn-by-turn steps
  in a Ghibli-styled panel.
- **Sakura petals** ✿ — ambient falling petals overlay (toggleable), plus a
  paper-grain texture for a hand-drawn feel.
- **Shareable views** — camera state lives in the URL hash.
- **✨ AI themes** — describe any vibe in words and a FastAPI backend returns
  a validated `Palette` (schema-enforced JSON) that diffs onto the map live.
  Claude when configured, open-source Llama/Qwen via Hugging Face otherwise.
  Cached + rate-limited.

## 📱 Mobile apps (iOS + Android)

The same codebase ships as native apps via [Capacitor](https://capacitorjs.com) —
the `ios/` and `android/` projects are generated and committed, with location
permissions and native geolocation already wired up.

```bash
# prerequisites: Xcode (iOS) / Android Studio (Android)
sudo gem install cocoapods        # once, for iOS

npm run mobile:ios                # build web → sync → open in Xcode, press ▶
npm run mobile:android            # build web → sync → open in Android Studio, press ▶
```

Map, search, directions, and themes all work out of the box (they talk to
public services directly). For **AI themes on mobile**, deploy the backend
somewhere (Render/Fly/Railway) and set its URL before building:

```bash
echo "VITE_API_BASE=https://your-backend-url" > .env
npm run mobile:sync
```

## Architecture

| File | Role |
| --- | --- |
| [src/palettes.ts](src/palettes.ts) | The three anime color palettes — every map color in one place |
| [src/mapstyle.ts](src/mapstyle.ts) | Generates a full MapLibre style spec from a palette |
| [src/petals.ts](src/petals.ts) | Canvas sakura-petal animation |
| [src/directions.ts](src/directions.ts) | OSRM routing + animated route ribbon layers |
| [src/main.ts](src/main.ts) | Map init, theme/3D/terrain toggles, search, AI theme UI |
| [backend/main.py](backend/main.py) | FastAPI + Claude structured-output palette generator (cache, rate limit) |

To add a new theme (e.g. "rainy"), add one `Palette` object in
`palettes.ts` and a button in `index.html` — the style generator does the rest.

## License

**CC BY 4.0** — fork it, remix it, ship it, even sell it. The one rule:
**you must credit the original, visibly, wherever you use it** — in your
app's about/credits screen, README, or map attribution line:

> Based on **AnimeMap** by Hisan Usman — https://github.com/hisan-usman/Anime-3D-World-Map-with-Llama-AI-Themes

Removing the credit automatically terminates your license.
See [LICENSE](LICENSE) for the exact terms. Note that the map *data*
(OpenStreetMap, Terrarium) has its own licenses, listed below.

## Data credits

- Map data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
- Vector tiles by [OpenFreeMap](https://openfreemap.org/)
- Terrain tiles © Mapzen / AWS Open Data (Terrarium)
- Geocoding by [Nominatim](https://nominatim.org/) (fair-use policy — swap in
  a commercial geocoder before heavy production use)
- Routing by [OSRM](https://project-osrm.org/) via the FOSSGIS demo servers
  (fair-use policy applies here too)

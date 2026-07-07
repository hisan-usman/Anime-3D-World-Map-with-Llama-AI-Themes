import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { palettes, type Palette } from "./palettes";
import { buildStyle } from "./mapstyle";
import { PetalOverlay } from "./petals";
import { Capacitor } from "@capacitor/core";
import { Geolocation } from "@capacitor/geolocation";
import {
  fetchRoute,
  drawRoute,
  clearRoute,
  restoreRoute,
  type TravelMode,
} from "./directions";

// On the web the Vite proxy handles /api; in the native app there is no
// proxy, so point VITE_API_BASE at your deployed backend (see README).
const API_BASE: string = import.meta.env.VITE_API_BASE ?? "";

const IS_NATIVE = Capacitor.isNativePlatform();

// perf profile: mobile GPUs (and WebViews especially) can't afford the full
// desktop experience — lite mode trims the most fragment-hungry features
const LITE_MODE =
  IS_NATIVE || Math.min(window.innerWidth, window.innerHeight) < 720;

// greet the user with a theme matching their local time of day
function themeForHour(hour: number): string {
  if (hour >= 6 && hour < 16) return "day";
  if (hour >= 16 && hour < 19) return "sunset";
  return "night";
}

let currentTheme = themeForHour(new Date().getHours());
let terrainOn = true; // lite mode serves lower-LOD terrain instead of disabling it

const map = new maplibregl.Map({
  container: "map",
  style: buildStyle(palettes[currentTheme], terrainOn, LITE_MODE),
  center: [139.7008, 35.6592], // Shibuya, Tokyo
  zoom: 15.05,
  pitch: 55,
  bearing: -17,
  hash: true,
  attributionControl: { compact: true },
  maxPitch: LITE_MODE ? 60 : 70,
  // cap render resolution — high-DPR phones would otherwise push ~2.6x the
  // fragments of a desktop window for invisible sharpness gains
  pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
});

if (LITE_MODE) document.body.classList.add("lite");

// native app: the title greets on launch, then gets out of the way;
// the vibe input lives behind the ✨ button instead of on the map
if (IS_NATIVE) {
  document.body.classList.add("native");
  window.setTimeout(
    () => document.getElementById("title-card")!.classList.add("hide"),
    3000
  );
}

map.addControl(
  new maplibregl.NavigationControl({ visualizePitch: true }),
  "bottom-right"
);

// start with the attribution collapsed to the ⓘ button (it expands on click)
map.once("load", () => {
  document
    .querySelector(".maplibregl-ctrl-attrib")
    ?.classList.remove("maplibregl-compact-show");
});

// --- petals ---
const petalOverlay = new PetalOverlay(
  document.getElementById("petals") as HTMLCanvasElement,
  LITE_MODE ? 12 : 22
);
petalOverlay.color = palettes[currentTheme].petal;
let petalsOn = true;
petalOverlay.start();

// petals pause while the map is animating — that's exactly when the GPU
// budget is needed for the map itself
map.on("movestart", () => petalOverlay.stop());
map.on("idle", () => {
  if (petalsOn) petalOverlay.start();
});

// --- toast ---
const toastEl = document.getElementById("toast")!;
let toastTimer: number | undefined;
function toast(msg: string, sticky = false) {
  toastEl.textContent = msg;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  if (!sticky) {
    toastTimer = window.setTimeout(() => toastEl.classList.remove("show"), 2600);
  }
}

// --- theme switching ---
function isDark(hex: string): boolean {
  const n = parseInt(hex.slice(1), 16);
  const lum = 0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255);
  return lum < 128;
}

function setBodyTheme(uiClass: string) {
  // swap only the theme-* class — className assignment would wipe lite/native flags
  document.body.classList.remove("theme-day", "theme-sunset", "theme-night");
  document.body.classList.add(`theme-${uiClass}`);
}

function applyPalette(palette: Palette, uiClass: string) {
  map.setStyle(buildStyle(palette, terrainOn, LITE_MODE), { diff: true });
  setBodyTheme(uiClass);
  petalOverlay.color = palette.petal;
  // style diff drops our custom route layers — put them back once the new style lands
  map.once("styledata", () => restoreRoute(map));
}

function setTheme(theme: string) {
  currentTheme = theme;
  applyPalette(palettes[theme], theme);
  document
    .querySelectorAll<HTMLButtonElement>("#themes button")
    .forEach((b) => b.classList.toggle("active", b.dataset.theme === theme));
}

document
  .querySelectorAll<HTMLButtonElement>("#themes button")
  .forEach((btn) =>
    btn.addEventListener("click", () => setTheme(btn.dataset.theme!))
  );

// reflect the time-based initial theme in the UI (map style already uses it)
setBodyTheme(currentTheme);
document
  .querySelectorAll<HTMLButtonElement>("#themes button")
  .forEach((b) => b.classList.toggle("active", b.dataset.theme === currentTheme));

// --- 3D toggle ---
const btn3d = document.getElementById("toggle-3d")!;
btn3d.addEventListener("click", () => {
  const goingFlat = map.getPitch() > 5;
  map.easeTo({
    pitch: goingFlat ? 0 : 55,
    bearing: goingFlat ? 0 : -17,
    duration: 900,
  });
  btn3d.classList.toggle("active", !goingFlat);
});

// --- terrain toggle ---
const btnTerrain = document.getElementById("toggle-terrain")!;
btnTerrain.classList.toggle("active", terrainOn);
btnTerrain.addEventListener("click", () => {
  terrainOn = !terrainOn;
  map.setTerrain(terrainOn ? { source: "terrain", exaggeration: 1.3 } : null);
  btnTerrain.classList.toggle("active", terrainOn);
  if (terrainOn) toast("Terrain on — try mountains! (e.g. search “Hakone”)");
});

// --- rotate buttons (one-finger-friendly bearing control) ---
document.getElementById("rotate-ccw")!.addEventListener("click", () => {
  map.easeTo({ bearing: map.getBearing() - 45, duration: 600 });
});
document.getElementById("rotate-cw")!.addEventListener("click", () => {
  map.easeTo({ bearing: map.getBearing() + 45, duration: 600 });
});

// --- petals toggle ---
const btnPetals = document.getElementById("toggle-petals")!;
btnPetals.addEventListener("click", () => {
  petalsOn = btnPetals.classList.toggle("active");
  if (petalsOn) petalOverlay.start();
  else petalOverlay.stop();
});

// --- my location (📍) ---
let userLocation: [number, number] | null = null;
let userMarker: maplibregl.Marker | null = null;

function placeUserMarker(loc: [number, number]) {
  userLocation = loc;
  if (!userMarker) {
    const el = document.createElement("div");
    el.className = "user-dot";
    userMarker = new maplibregl.Marker({ element: el }).setLngLat(loc);
    userMarker.addTo(map);
  } else {
    userMarker.setLngLat(loc);
  }
}

async function locate(): Promise<[number, number]> {
  // native app: use the Capacitor plugin so iOS/Android permission prompts work
  if (Capacitor.isNativePlatform()) {
    await Geolocation.requestPermissions();
    const pos = await Geolocation.getCurrentPosition({
      enableHighAccuracy: true,
      timeout: 12000,
    });
    const loc: [number, number] = [pos.coords.longitude, pos.coords.latitude];
    placeUserMarker(loc);
    return loc;
  }
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) {
      reject(new Error("unsupported"));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const loc: [number, number] = [pos.coords.longitude, pos.coords.latitude];
        placeUserMarker(loc);
        resolve(loc);
      },
      () => reject(new Error("denied")),
      { enableHighAccuracy: true, timeout: 12000 }
    );
  });
}

document.getElementById("locate")!.addEventListener("click", async () => {
  toast("📍 Finding you…", true);
  try {
    const loc = await locate();
    map.flyTo({ center: loc, zoom: 15.5, pitch: 55, duration: 2600, essential: true });
    toast("📍 You are here!");
  } catch {
    toast("Couldn't get your location — check browser permissions");
  }
});

// --- search (Nominatim, biased to the current view) ---
interface SearchHit {
  lat: string;
  lon: string;
  display_name: string;
  type?: string;
}

const searchForm = document.getElementById("search") as HTMLFormElement;
const searchInput = document.getElementById("search-input") as HTMLInputElement;
const resultsEl = document.getElementById("search-results")!;

let destination: { lngLat: [number, number]; name: string } | null = null;
let destMarker: maplibregl.Marker | null = null;

function hideResults() {
  resultsEl.hidden = true;
  resultsEl.innerHTML = "";
}

function setDestination(hit: SearchHit) {
  const lngLat: [number, number] = [parseFloat(hit.lon), parseFloat(hit.lat)];
  const name = hit.display_name.split(",")[0];
  destination = { lngLat, name };
  destMarker?.remove();
  const el = document.createElement("div");
  el.className = "dest-pin";
  el.innerHTML = "<span>🌸</span>";
  destMarker = new maplibregl.Marker({ element: el, anchor: "bottom" }).setLngLat(lngLat);
  destMarker.addTo(map);
  map.flyTo({ center: lngLat, zoom: 16, pitch: 55, duration: 2600, essential: true });
  openDirectionsPanel(name);
}

searchForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;
  hideResults();
  try {
    // bias results toward whatever the camera is looking at (unbounded, so
    // "Paris" still works from Tokyo — nearby matches just rank first)
    const b = map.getBounds();
    const viewbox = `${b.getWest()},${b.getNorth()},${b.getEast()},${b.getSouth()}`;
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=6&viewbox=${viewbox}&q=${encodeURIComponent(query)}`
    );
    const results: SearchHit[] = await res.json();
    if (!results.length) {
      toast(`No results for “${query}”`);
      return;
    }
    resultsEl.innerHTML = "";
    for (const hit of results) {
      const [name, ...rest] = hit.display_name.split(",");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.innerHTML =
        `<span class="result-name">${name}</span>` +
        (hit.type ? ` <span class="result-detail">· ${hit.type.replaceAll("_", " ")}</span>` : "") +
        `<div class="result-detail">${rest.join(",").trim()}</div>`;
      btn.addEventListener("click", () => {
        hideResults();
        searchInput.blur();
        setDestination(hit);
      });
      resultsEl.appendChild(btn);
    }
    resultsEl.hidden = false;
  } catch {
    toast("Search failed — check your connection");
  }
});

map.on("click", () => {
  hideResults();
  aiForm.classList.remove("open");
});

// --- directions (OSRM) ---
const dirPanel = document.getElementById("directions")!;
const dirDest = document.getElementById("dir-dest")!;
const dirGo = document.getElementById("dir-go") as HTMLButtonElement;
const dirSummary = document.getElementById("dir-summary")!;
const dirSteps = document.getElementById("dir-steps")!;
let travelMode: TravelMode = "car";
let routeActive = false;

function openDirectionsPanel(destName: string) {
  dirDest.textContent = destName;
  dirSummary.hidden = true;
  dirSteps.innerHTML = "";
  dirGo.hidden = false;
  routeActive = false;
  clearRoute(map);
  dirPanel.hidden = false;
}

function formatDistance(meters: number): string {
  return meters >= 1000 ? `${(meters / 1000).toFixed(1)} km` : `${Math.round(meters)} m`;
}

async function route() {
  if (!destination) return;
  toast("🧭 Drawing your path…", true);
  try {
    const from = userLocation ?? (await locate());
    const result = await fetchRoute(from, destination.lngLat, travelMode);
    drawRoute(map, result.geometry);
    routeActive = true;
    dirGo.hidden = true;
    const minutes = Math.max(1, Math.round(result.duration / 60));
    dirSummary.textContent = `${formatDistance(result.distance)} · ${minutes} min`;
    dirSummary.hidden = false;
    dirSteps.innerHTML = "";
    for (const step of result.steps) {
      const li = document.createElement("li");
      li.innerHTML =
        `<span>${step.text}</span>` +
        (step.distance > 0 ? `<span class="step-dist">${formatDistance(step.distance)}</span>` : "");
      dirSteps.appendChild(li);
    }
    const lons = result.geometry.coordinates.map((c) => c[0]);
    const lats = result.geometry.coordinates.map((c) => c[1]);
    map.fitBounds(
      [
        [Math.min(...lons), Math.min(...lats)],
        [Math.max(...lons), Math.max(...lats)],
      ],
      { padding: { top: 80, bottom: 60, left: 320, right: 60 }, pitch: 45, duration: 2000 }
    );
    toast(`${destination.name} — ${minutes} min ✿`);
  } catch (err) {
    toast(
      (err as Error).message === "denied"
        ? "Couldn't get your location — check browser permissions"
        : "No route found — try a different travel mode"
    );
  }
}

dirGo.addEventListener("click", route);

document
  .querySelectorAll<HTMLButtonElement>("#dir-modes button")
  .forEach((btn) =>
    btn.addEventListener("click", () => {
      travelMode = btn.dataset.mode as TravelMode;
      document
        .querySelectorAll<HTMLButtonElement>("#dir-modes button")
        .forEach((b) => b.classList.toggle("active", b === btn));
      if (routeActive) route();
    })
  );

document.getElementById("dir-close")!.addEventListener("click", () => {
  dirPanel.hidden = true;
  clearRoute(map);
  routeActive = false;
  destMarker?.remove();
  destMarker = null;
  destination = null;
});

// --- AI theme generation ---
const aiForm = document.getElementById("ai-theme") as HTMLFormElement;
const aiInput = document.getElementById("ai-input") as HTMLInputElement;
let aiBusy = false;

document.getElementById("ai-open")!.addEventListener("click", () => {
  aiForm.classList.toggle("open");
  if (aiForm.classList.contains("open")) aiInput.focus();
});

aiForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const prompt = aiInput.value.trim();
  if (!prompt || aiBusy) return;
  aiBusy = true;
  aiForm.classList.add("loading");
  aiInput.disabled = true;
  toast("✨ Painting your world… (this can take ~20s)", true);
  try {
    const res = await fetch(`${API_BASE}/api/theme`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt }),
    });
    if (!res.ok) {
      const detail = (await res.json().catch(() => null))?.detail;
      toast(detail ?? `Theme generation failed (${res.status})`);
      return;
    }
    const { palette } = (await res.json()) as {
      palette: Palette & { displayName: string; emoji: string };
    };
    currentTheme = "ai";
    applyPalette(
      { ...palette, name: "ai" },
      isDark(palette.background) ? "night" : "day"
    );
    document
      .querySelectorAll<HTMLButtonElement>("#themes button")
      .forEach((b) => b.classList.remove("active"));
    toast(`${palette.emoji} ${palette.displayName}`);
    aiInput.blur();
    aiForm.classList.remove("open");
  } catch {
    toast("Theme API unreachable — is the backend running?");
  } finally {
    aiBusy = false;
    aiForm.classList.remove("loading");
    aiInput.disabled = false;
  }
});

map.on("error", (e) => {
  // tile fetch hiccups are normal; only log
  console.warn("map error:", e.error?.message ?? e);
});

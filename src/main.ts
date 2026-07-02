import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import "./style.css";
import { palettes, type Palette } from "./palettes";
import { buildStyle } from "./mapstyle";
import { PetalOverlay } from "./petals";

let currentTheme = "sunset";
let terrainOn = true;

const map = new maplibregl.Map({
  container: "map",
  style: buildStyle(palettes[currentTheme], terrainOn),
  center: [139.7008, 35.6592], // Shibuya, Tokyo
  zoom: 15.05,
  pitch: 55,
  bearing: -17,
  hash: true,
  attributionControl: { compact: true },
  maxPitch: 70,
});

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
  document.getElementById("petals") as HTMLCanvasElement
);
petalOverlay.color = palettes[currentTheme].petal;
petalOverlay.start();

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

function applyPalette(palette: Palette, uiClass: string) {
  map.setStyle(buildStyle(palette, terrainOn), { diff: true });
  document.body.className = `theme-${uiClass}`;
  petalOverlay.color = palette.petal;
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
btnTerrain.addEventListener("click", () => {
  terrainOn = !terrainOn;
  map.setTerrain(terrainOn ? { source: "terrain", exaggeration: 1.3 } : null);
  btnTerrain.classList.toggle("active", terrainOn);
  if (terrainOn) toast("Terrain on — try mountains! (e.g. search “Hakone”)");
});

// --- petals toggle ---
const btnPetals = document.getElementById("toggle-petals")!;
btnPetals.addEventListener("click", () => {
  const on = btnPetals.classList.toggle("active");
  if (on) petalOverlay.start();
  else petalOverlay.stop();
});

// --- search (Nominatim) ---
const searchForm = document.getElementById("search") as HTMLFormElement;
const searchInput = document.getElementById("search-input") as HTMLInputElement;
searchForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const query = searchInput.value.trim();
  if (!query) return;
  try {
    const res = await fetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(query)}`
    );
    const results: Array<{ lat: string; lon: string; display_name: string }> =
      await res.json();
    if (!results.length) {
      toast(`No place found for “${query}”`);
      return;
    }
    const hit = results[0];
    map.flyTo({
      center: [parseFloat(hit.lon), parseFloat(hit.lat)],
      zoom: 15.5,
      pitch: 55,
      duration: 3200,
      essential: true,
    });
    toast(hit.display_name.split(",").slice(0, 2).join(","));
    searchInput.blur();
  } catch {
    toast("Search failed — check your connection");
  }
});

// --- AI theme generation ---
const aiForm = document.getElementById("ai-theme") as HTMLFormElement;
const aiInput = document.getElementById("ai-input") as HTMLInputElement;
let aiBusy = false;

aiForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const prompt = aiInput.value.trim();
  if (!prompt || aiBusy) return;
  aiBusy = true;
  aiForm.classList.add("loading");
  aiInput.disabled = true;
  toast("✨ Painting your world… (this can take ~20s)", true);
  try {
    const res = await fetch("/api/theme", {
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

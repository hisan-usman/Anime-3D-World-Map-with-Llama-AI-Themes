import type { Map as MapLibreMap } from "maplibre-gl";

export type TravelMode = "car" | "bike" | "foot";

export interface RouteStep {
  text: string;
  distance: number;
}

export interface RouteResult {
  geometry: GeoJSON.LineString;
  distance: number;
  duration: number;
  steps: RouteStep[];
}

const OSRM_BASE = "https://routing.openstreetmap.de";
const SOURCE_ID = "anime-route";

// sakura ribbon — palette-independent so it pops on every theme
const CASING_COLOR = "#4a2438";
const LINE_COLOR = "#f272a8";
const DASH_COLOR = "#fff0f6";

// classic maplibre flowing-dash sequence
const DASH_SEQUENCE: number[][] = [
  [0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1],
  [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3],
  [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1],
  [0, 3.5, 3, 0.5],
];

let currentGeometry: GeoJSON.LineString | null = null;
let dashFrame = 0;
let dashStep = -1;

interface OsrmStep {
  name: string;
  distance: number;
  maneuver: { type: string; modifier?: string };
}

function stepText(step: OsrmStep): string {
  const { type, modifier } = step.maneuver;
  const name = step.name ? ` onto ${step.name}` : "";
  switch (type) {
    case "depart":
      return `Head ${modifier ?? "out"}${name}`;
    case "arrive":
      return "You've arrived ✿";
    case "roundabout":
    case "rotary":
      return `Take the roundabout${name}`;
    case "new name":
    case "continue":
      return `Continue${name}`;
    case "merge":
      return `Merge ${modifier ?? ""}${name}`;
    case "on ramp":
      return `Take the ramp${name}`;
    case "off ramp":
      return `Take the exit${name}`;
    default:
      return `Turn ${modifier ?? ""}${name}`.replace(/\s+/g, " ");
  }
}

export async function fetchRoute(
  from: [number, number],
  to: [number, number],
  mode: TravelMode
): Promise<RouteResult> {
  const coords = `${from[0]},${from[1]};${to[0]},${to[1]}`;
  const url =
    `${OSRM_BASE}/routed-${mode}/route/v1/driving/${coords}` +
    `?overview=full&geometries=geojson&steps=true`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`routing failed (${res.status})`);
  const data = await res.json();
  if (data.code !== "Ok" || !data.routes?.length) {
    throw new Error("no route found");
  }
  const route = data.routes[0];
  return {
    geometry: route.geometry,
    distance: route.distance,
    duration: route.duration,
    steps: (route.legs?.[0]?.steps ?? []).map((s: OsrmStep) => ({
      text: stepText(s),
      distance: s.distance,
    })),
  };
}

function addLayers(map: MapLibreMap): void {
  if (!currentGeometry || map.getSource(SOURCE_ID)) return;
  map.addSource(SOURCE_ID, {
    type: "geojson",
    data: { type: "Feature", properties: {}, geometry: currentGeometry },
  });
  map.addLayer({
    id: "route-casing",
    type: "line",
    source: SOURCE_ID,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": CASING_COLOR, "line-width": 10, "line-opacity": 0.85 },
  });
  map.addLayer({
    id: "route-line",
    type: "line",
    source: SOURCE_ID,
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": LINE_COLOR, "line-width": 6 },
  });
  map.addLayer({
    id: "route-dash",
    type: "line",
    source: SOURCE_ID,
    layout: { "line-join": "round" },
    paint: {
      "line-color": DASH_COLOR,
      "line-width": 2.5,
      "line-dasharray": DASH_SEQUENCE[0],
    },
  });
  startDashAnimation(map);
}

function startDashAnimation(map: MapLibreMap): void {
  cancelAnimationFrame(dashFrame);
  const tick = (now: number) => {
    if (!currentGeometry || !map.getLayer("route-dash")) return;
    const step = Math.floor(now / 60) % DASH_SEQUENCE.length;
    if (step !== dashStep) {
      dashStep = step;
      map.setPaintProperty("route-dash", "line-dasharray", DASH_SEQUENCE[step]);
    }
    dashFrame = requestAnimationFrame(tick);
  };
  dashFrame = requestAnimationFrame(tick);
}

export function drawRoute(map: MapLibreMap, geometry: GeoJSON.LineString): void {
  clearRoute(map);
  currentGeometry = geometry;
  addLayers(map);
}

export function clearRoute(map: MapLibreMap): void {
  cancelAnimationFrame(dashFrame);
  currentGeometry = null;
  for (const id of ["route-dash", "route-line", "route-casing"]) {
    if (map.getLayer(id)) map.removeLayer(id);
  }
  if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
}

/** Re-add route layers after a theme change replaces the style. */
export function restoreRoute(map: MapLibreMap): void {
  if (currentGeometry) addLayers(map);
}

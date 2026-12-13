/* TreeNerd front end: MapLibre + the Worker API. No build step. */
import { scientificParts, treeHeading } from "./names.js";
const $ = (s, el = document) => el.querySelector(s);
const fmt = new Intl.NumberFormat("en-SG");
/** Only allow https links from data into href attributes. */
const safeUrl = (u) => { try { const x = new URL(u); return x.protocol === "https:" ? x.href : null; } catch { return null; } };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
// Dates and times are Singapore's (where the trees and NEA's stations are), whatever the device's time zone.
const SG_TIME = { timeZone: "Asia/Singapore" };
// a missing date (null in the data) shows nothing: new Date(null) would be 1 Jan 1970
const fmtDate = (s) => { if (s == null || s === "") return ""; const d = new Date(s); return isNaN(d) ? "" : d.toLocaleDateString("en-SG", { ...SG_TIME, day: "numeric", month: "short", year: "numeric" }); };
/** A girth or height band as NParks records it ("1.0-1.5", "0.6 - 1.0", "> 1.5", "more than 1.5m", "0m – 0.5m"), in one style: "1.0–1.5 m", "over 1.5 m". */
function bandText(b) {
  const s = String(b ?? "").trim().toLowerCase().replace(/m\b/g, "").replace(/\s+/g, " ").trim();
  let m = /^(?:>|more than|over)\s*([\d.]+)$/.exec(s);
  if (m) return `over ${m[1]} m`;
  m = /^([\d.]+)\s*[-–]\s*([\d.]+)$/.exec(s);
  if (m) return `${m[1]}–${m[2]} m`;
  m = /^(?:<|less than|under)\s*([\d.]+)$/.exec(s);
  if (m) return `under ${m[1]} m`;
  return String(b ?? "").trim();
}
/** NParks' planting date, if it's one that can be true: not before Singapore's first botanic garden (1822) or in the future. */
function plantedDate(s) {
  const d = new Date(s);
  return !s || isNaN(d) || d.getUTCFullYear() < 1822 || d > new Date() ? null : d;
}
/** The age NParks gives every tree it already had when it began plotting ("29 or more" in 2026), from the build (meta.age_cap). */
const ageCap = () => state.meta?.age_cap ?? null;

const CATS = [
  { code: 1, key: "street", label: "Street trees" },
  { code: 2, key: "park", label: "Park trees" },
  { code: 3, key: "botanic", label: "Botanic Gardens" },
  { code: 5, key: "conservation", label: "Conservation" },
  { code: 6, key: "heritage", label: "Heritage" },
  { code: 4, key: "user", label: "Planted by public" },
  { code: 0, key: "other", label: "Other" },
];
const KIND_LABEL = {
  road: "Road", park: "Park", subzone: "Subzone", planning_area: "Planning area", pcn: "Park connector",
  constituency: "Constituency", heritage_road: "Heritage road", species: "Species", address: "Address", mrt: "Station",
  trail: "Trail", tca: "Tree Conservation Area",
};
const css = (v) => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
const catColor = (key) => css(`--c-${key}`);
const isPhone = () => innerWidth <= 720;

// ------------------------------------------------------------------ dev preview banner (dev.treenerd.fyi)
if (location.hostname.startsWith("dev.")) {
  document.documentElement.classList.add("is-dev");
  document.title = `[DEV] ${document.title}`;
  const bar = document.createElement("div");
  bar.className = "dev-banner"; bar.setAttribute("role", "note");
  const live = document.createElement("a");
  const liveUrl = () => `https://treenerd.fyi/${location.search}${location.hash}`;
  live.href = liveUrl();
  live.addEventListener("click", () => { live.href = liveUrl(); }); // the same view as now, not as first loaded
  live.textContent = "Open the live site";
  bar.append("DEV PREVIEW · not the live site · ", live);
  document.body.prepend(bar);
}

// ------------------------------------------------------------------ theme: follows the device until toggled
// "auto" = follow the device. Clicking switches to the opposite of what's showing; switching back to
// what the device uses returns to "auto", so later device changes are followed again.
const svg = (d) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${d}</svg>`;
const SUN = svg('<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>');
const MOON = svg('<path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/>');
const systemDark = matchMedia("(prefers-color-scheme: dark)");
let theme = (() => { try { return localStorage.getItem("theme") || "auto"; } catch { return "auto"; } })();
if (!["auto", "light", "dark"].includes(theme)) theme = "auto";
const dark = () => theme === "dark" || (theme === "auto" && systemDark.matches);
function applyThemeAttr() {
  if (theme === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
  const btn = $("#theme");
  btn.innerHTML = dark() ? SUN : MOON; // shows what a tap switches to
  btn.title = dark() ? "Switch to light mode" : "Switch to dark mode";
  btn.setAttribute("aria-label", btn.title);
  for (const m of document.querySelectorAll('meta[name="theme-color"]')) m.content = dark() ? "#0f1411" : "#f6f7f4";
}
applyThemeAttr();

/** Tree types to show: all of them, unless the link carries ?c=1,2,… */
function catsFromUrl() {
  const all = CATS.map((c) => c.code);
  const raw = new URL(location.href).searchParams.get("c");
  if (raw == null) return new Set(all);
  return new Set(raw.split(",").map(Number).filter((n) => all.includes(n)));
}
const state = {
  cats: catsFromUrl(),
  highlight: null,        // maplibre expression selecting highlighted trees
  place: null, species: null, tree: null,
  meta: null, speciesDict: {}, sheet: "half",
};

async function api(path) {
  const r = await fetch(path);
  if (r.status === 429) throw new Error("Too many requests. Please try again in a minute.");
  if (!r.ok) throw Object.assign(new Error((await r.json().catch(() => ({}))).error || r.statusText), { status: r.status });
  return r.json();
}
function toast(msg, ms = 3500) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms);
}

// Was a map view in the URL when the page opened? (maplibre writes its own hash on load)
const INITIAL_VIEW = location.hash.includes("map=");

// ------------------------------------------------------------------ map

const tileUrl = (style) => `https://www.onemap.gov.sg/maps/tiles/${style}/{z}/{x}/{y}.png`;
// The area OneMap actually draws (it clips Johor to a rectangle). The view is kept inside it, so its edges never show
// (on very wide screens this also limits how far you can zoom out).
const BASEMAP_AREA = [[103.582, 1.15], [104.164, 1.4935]];
// At map zoom < 11.5 OneMap's tiles include a "Pedra Branca, not to scale" inset box off Marina Parade; paint sea over it.
const INSET_MASK = [[103.9159, 1.24273, 104.00002, 1.29422], [103.908, 1.25097, 103.9159, 1.29147],
  [103.93478, 1.29422, 103.9698, 1.30211], [103.93616, 1.23449, 103.97118, 1.24273]];
const seaColor = () => (dark() ? "#033046" : "#d4d4d3"); // OneMap sea as drawn over the background
const map = new maplibregl.Map({
  container: "map",
  hash: "map",
  center: [103.8198, 1.3521], zoom: 11.3, minZoom: 10.5, maxZoom: 20,
  maxBounds: BASEMAP_AREA,
  attributionControl: false,
  dragRotate: false, pitchWithRotate: false, touchPitch: false,
  style: {
    version: 8,
    sources: {
      base: {
        type: "raster", tileSize: 256, minzoom: 11, maxzoom: 19, tiles: [tileUrl(dark() ? "Night" : "Grey")],
        bounds: BASEMAP_AREA.flat(),
      },
      "inset-mask": { type: "geojson", data: { type: "Feature", properties: {}, geometry: { type: "MultiPolygon",
        coordinates: INSET_MASK.map(([w, so, e, n]) => [[[w, so], [e, so], [e, n], [w, n], [w, so]]]) } } },
    },
    layers: [
      { id: "bg", type: "background", paint: { "background-color": dark() ? "#0f1411" : "#eef0ea" } },
      { id: "base", type: "raster", source: "base", paint: { "raster-opacity": dark() ? 0.8 : 0.9 } },
      { id: "inset-mask", type: "fill", source: "inset-mask", maxzoom: 11.5, paint: { "fill-color": seaColor(), "fill-antialias": false } },
    ],
  },
});
map.touchZoomRotate.disableRotation();
// Moves that keep a spot clear of the card pass `padding`, and MapLibre keeps it on the camera afterwards.
// maxBounds then holds only the padded part of the view inside the basemap, so after a tree opened on a phone,
// zooming out showed blank space past it under the card. Once a move ends, swap the padding for the same view
// without it (centre = what's in the middle of the screen), so the whole screen stays inside the basemap again.
const NO_PADDING = { top: 0, bottom: 0, left: 0, right: 0 };
map.on("moveend", () => {
  const p = map.getPadding();
  if (!(p.top || p.bottom || p.left || p.right)) return;
  const c = map.getCanvas();
  map.jumpTo({ center: map.unproject([c.clientWidth / 2, c.clientHeight / 2]), padding: NO_PADDING });
});
// Map credits: an (i) button that opens a small card, one source per line. Replaces MapLibre's own
// attribution strip, which wrapped mid-phrase on phones and tablets.
// Each line is one link (the whole row is the tap target), so nothing small sits inside a sentence.
const CREDITS = [
  ["Basemap", "https://www.onemap.gov.sg/", `<img class="om-logo" src="https://www.onemap.gov.sg/web-assets/images/logo/om_logo.png" alt="" width="16" height="16">OneMap © contributors | Singapore Land Authority`],
  ["Trees", "https://treessg.nparks.gov.sg", "Trees.sg © National Parks Board"],
  ["Roads", "https://www.openstreetmap.org/copyright", "© OpenStreetMap contributors"],
  ["Places, trails and amenities", "https://data.gov.sg/open-data-licence", "data.gov.sg, Singapore Open Data Licence"],
];
class CreditsControl {
  onAdd() {
    const el = document.createElement("div");
    el.className = "maplibregl-ctrl credits";
    el.innerHTML = `
      <div class="credits-panel" id="credits-panel" role="dialog" aria-label="Map data sources" hidden>
        <ul>${CREDITS.map(([what, href, who]) => `<li><a class="credits-row" href="${href}" target="_blank" rel="noopener noreferrer"><span class="credits-what">${what}</span><span class="credits-who">${who}</span></a></li>`).join("")}</ul>
        <button class="linkish credits-more" type="button">All sources and how figures are worked out</button>
      </div>
      <button class="credits-btn" type="button" aria-label="Map data sources" aria-controls="credits-panel" aria-expanded="false">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor"/><path d="M12 10.5v6.5M12 7.2v.1" stroke="var(--surface)" stroke-width="2.4" stroke-linecap="round"/></svg>
      </button>`;
    const btn = el.querySelector(".credits-btn"), card = el.querySelector(".credits-panel");
    // The legend sits above the map (and its controls), so it steps aside while the card is open.
    const set = (open) => { card.hidden = !open; btn.setAttribute("aria-expanded", String(open)); document.body.classList.toggle("credits-open", open); };
    btn.addEventListener("click", (e) => { e.stopPropagation(); set(card.hidden); });
    el.querySelector(".credits-more").addEventListener("click", () => { set(false); $("#about").click(); });
    document.addEventListener("click", (e) => !el.contains(e.target) && set(false));
    document.addEventListener("keydown", (e) => e.key === "Escape" && !card.hidden && (set(false), btn.focus()));
    this.el = el;
    return el;
  }
  onRemove() { this.el.remove(); }
}
map.addControl(new CreditsControl(), "bottom-right");
// Zoom buttons only where there's no pinch-to-zoom.
if (!matchMedia("(pointer: coarse)").matches) map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

function colorExpr() {
  return ["match", ["get", "c"], ...CATS.flatMap((c) => [c.code, catColor(c.key)]), catColor("other")];
}
function radiusExpr() {
  const g = ["coalesce", ["get", "g"], 40]; // girth in cm
  const touch = matchMedia("(pointer: coarse)").matches ? 1.3 : 1; // slightly bigger dots for fingers
  // a species or place that's open: its trees are drawn larger (at least 3 px, 6 px from zoom 14) so they stand out
  // and are easy to tap among the faded rest (owner's report, 12 Dec 2026)
  const hl = state.highlight;
  const pick = (base, min) => hl ? ["case", hl, ["max", min, ["*", 1.5, base]], base] : base;
  return ["interpolate", ["linear"], ["zoom"],
    11, pick(["case", ["==", ["get", "c"], 6], 2.5, 0.8], 2),
    14, pick(["case", ["==", ["get", "c"], 6], 5, 2 * touch], 5),
    17, pick(["*", touch, ["+", 2.5, ["/", ["min", g, 400], 45]]], 7),
    20, pick(["*", touch, ["+", 6, ["/", ["min", g, 400], 14]]], 9)];
}
/** Dot outlines: a dark ring around the trees of an open species or place, so they read at a glance. */
function strokeColorExpr() {
  const plain = dark() ? "#0f1411" : "#ffffff";
  return state.highlight ? ["case", state.highlight, css("--c-ink"), plain] : plain;
}
function strokeWidthExpr() {
  const base = ["interpolate", ["linear"], ["zoom"], 14, 0, 16, 0.6, 18, 1.2];
  return state.highlight ? ["interpolate", ["linear"], ["zoom"], 11, ["case", state.highlight, 0.8, 0], 14, ["case", state.highlight, 1.2, 0],
    16, ["case", state.highlight, 1.5, 0.6], 18, ["case", state.highlight, 2, 1.2]] : base;
}
/** Drawing order: the open species' or place's trees on top, then smaller trunks over larger ones. */
function sortKeyExpr() {
  const bySize = ["-", 0, ["coalesce", ["get", "g"], 0]];
  return state.highlight ? ["+", ["case", state.highlight, 100000, 0], bySize] : bySize;
}
function filterExpr() {
  return ["in", ["get", "c"], ["literal", [...state.cats]]];
}
function opacityExpr() {
  if (!state.highlight) return ["interpolate", ["linear"], ["zoom"], 11, 0.55, 15, 0.85];
  return ["case", state.highlight, 1, 0.06];
}

map.on("load", async () => {

  const meta = await api("/api/meta").catch(() => null);
  state.meta = meta;
  Object.assign(METHOD, meta?.method || {});
  const v = encodeURIComponent(meta?.built_at || "dev");
  // Tiles are served one by one by the Worker (no HTTP Range requests, which some corporate proxies break).
  map.addSource("trees", { type: "vector", url: `${location.origin}/tiles/trees.json?v=${v}`, promoteId: "id" });
  map.addLayer({
    id: "trees", type: "circle", source: "trees", "source-layer": "trees", filter: filterExpr(),
    layout: { "circle-sort-key": sortKeyExpr() },
    paint: {
      "circle-color": colorExpr(), "circle-radius": radiusExpr(), "circle-opacity": opacityExpr(),
      "circle-stroke-color": strokeColorExpr(), "circle-stroke-width": strokeWidthExpr(),
      "circle-stroke-opacity": opacityExpr(),
    },
  });
  // a trail's route, drawn under the trees when a trail is open
  // Tree Conservation Area outlines: a faint fill and a dashed edge, under the trees
  map.addSource("areas", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "areas-fill", type: "fill", source: "areas", paint: { "fill-color": css("--c-ink"), "fill-opacity": 0.06 } }, "trees");
  map.addLayer({ id: "areas-line", type: "line", source: "areas", layout: { "line-join": "round" },
    paint: { "line-color": css("--c-ink"), "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 15, 2.5], "line-dasharray": [3, 2] } }, "trees");
  // nature reserve outlines: solid edge, so they're told apart from the dashed conservation areas without colour
  map.addSource("reserves", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "reserves-fill", type: "fill", source: "reserves", paint: { "fill-color": css("--c-ink"), "fill-opacity": 0.05 } }, "trees");
  map.addLayer({ id: "reserves-line", type: "line", source: "reserves", layout: { "line-join": "round" },
    paint: { "line-color": css("--c-ink"), "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.5, 15, 3] } }, "trees");
  map.addSource("trail", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  // drawn bold, with an outline, so it stands out from the basemap's own thin green paths
  map.addLayer({ id: "trail-casing", type: "line", source: "trail", layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": dark() ? "#0f1411" : "#ffffff", "line-width": ["interpolate", ["linear"], ["zoom"], 10, 6, 13, 9, 17, 14] } }, "trees");
  map.addLayer({ id: "trail", type: "line", source: "trail", layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": TRAIL_COLOR(), "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3, 13, 5, 17, 9] } }, "trees");
  // amenities, hawker centres and heritage sites for the open park, area or "near" circle
  map.addSource("pois", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  // amenities, hawker centres and heritage sites are rings (a hollow centre), so they never read as tree dots
  map.addLayer({ id: "pois", type: "circle", source: "pois", paint: poiPaint() });
  map.addSource("sel", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "sel", type: "circle", source: "sel", paint: {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 8, 18, 18], "circle-color": "transparent",
    "circle-stroke-width": 3, "circle-stroke-color": css("--c-ink") } }); // neutral: visible around any tree colour
  map.addSource("near", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
  map.addLayer({ id: "near", type: "line", source: "near", paint: { "line-color": css("--accent"), "line-width": 2, "line-dasharray": [2, 2] } });
  buildLegend();
  showAreas(); showReserves(); // a shared link with ?tca=1 or ?res=1 opens with the outlines on
  fetch(`/data/species.json?v=${v}`).then((r) => r.ok && r.json()).then((d) => d && (state.speciesDict = d));
  wireMapEvents();
  restoreFromUrl();
  showHint();
});

// ---- first visit: one line on how to use the map (owner's choice, 12 Dec 2026). It goes for good once a tree is
// opened, the map is pressed and held (or right-clicked), or it's closed; it steps aside while a card is open.
const HINT_KEY = "treenerd-hint-seen";
function hintSeen() { try { return localStorage.getItem(HINT_KEY) === "1"; } catch { return false; } }
function hideHint(forGood = true) {
  $("#hint")?.remove();
  if (forGood) try { localStorage.setItem(HINT_KEY, "1"); } catch { /* private mode: it shows again next visit */ }
}
function showHint() {
  if (hintSeen() || !panel.hidden || $("#hint")) return;
  const touch = matchMedia("(pointer: coarse)").matches;
  const el = document.createElement("div");
  el.id = "hint"; el.className = "hint"; el.setAttribute("role", "status");
  el.innerHTML = `<span>${touch ? "Tap a tree for its details. Press and hold the map to list the trees there."
    : "Click a tree for its details. Right-click the map to list the trees there."}</span>
    <button class="icon-btn" id="hint-close" aria-label="Close tip">✕</button>`;
  document.body.append(el);
  $("#hint-close").addEventListener("click", () => hideHint());
}

// iPhone: moving the map by hand lowers the card to its title, so the map can be seen (owner's request, 12 Dec 2026).
// Only a person's drag, pinch or rotate does this (originalEvent), not the app's own moves to a place.
function lowerSheet(e) {
  if (e.originalEvent && isPhone() && !panel.hidden && state.sheet !== "peek") setSheet("peek");
}
for (const ev of ["dragstart", "zoomstart", "rotatestart", "pitchstart"]) map.on(ev, lowerSheet);

// ---- overlays: a trail's line and points of interest
function poiPaint() {
  return {
    "circle-radius": ["interpolate", ["linear"], ["zoom"], 12, 4, 17, 8],
    "circle-color": dark() ? "#0f1411" : "#ffffff",
    "circle-stroke-width": ["interpolate", ["linear"], ["zoom"], 12, 2.5, 17, 4],
    "circle-stroke-color": ["match", ["get", "kind"], "heritage", poiColor("heritage"), "hawker", poiColor("hawker"), poiColor("amenity")],
  };
}
// Overlays are told apart from tree dots by form, not only colour: the trail is a bold neutral line,
// points of interest are rings. Their colours are checked for colour blindness in tests/test_colours.py.
const TRAIL_COLOR = () => css("--c-ink");
const POI_COLORS = { light: { heritage: "#71142b", hawker: "#f29e0d", amenity: "#0b3d91" },
  dark: { heritage: "#dd4077", hawker: "#f5f247", amenity: "#a5d8ff" } };
const poiColor = (kind) => POI_COLORS[dark() ? "dark" : "light"][kind] || POI_COLORS.light.amenity;
const POI_ICON = { heritage: "🏛", hawker: "🍜", amenity: "📍" };
const EMPTY = { type: "FeatureCollection", features: [] };
let trailShapes = null;
async function showTrail(slug) {
  if (!slug) return map.getSource("trail")?.setData(EMPTY);
  try {
    trailShapes ||= await fetch(`/data/trails.geojson?v=${encodeURIComponent(state.meta?.built_at || "")}`).then((r) => (r.ok ? r.json() : EMPTY));
  } catch { trailShapes = EMPTY; }
  map.getSource("trail")?.setData({ type: "FeatureCollection", features: trailShapes.features.filter((f) => f.properties.s === slug) });
}
function showPois(rows) {
  map.getSource("pois")?.setData({ type: "FeatureCollection", features: (rows || []).map((p) => ({ type: "Feature",
    geometry: { type: "Point", coordinates: [Number(p.lng), Number(p.lat)] },
    properties: { kind: p.kind, class: p.class, name: p.name, description: p.description || "", url: p.url || "" } })) });
}
function clearOverlays() {
  showTrail(null); showPois(null); popup?.remove();
  if (areaFocus) { areaFocus = null; showAreas(); }
  if (reserveFocus) { reserveFocus = null; showReserves(); }
}
let popup = null;
/** A tapped amenity or heritage site: a small card on the map. */
function poiPopup(f) {
  const p = f.properties, url = safeUrl(p.url);
  popup?.remove();
  popup = new maplibregl.Popup({ closeButton: false, maxWidth: "280px", className: "poi-popup", offset: 10 })
    .setLngLat(f.geometry.coordinates)
    .setHTML(`<b>${POI_ICON[p.kind] || ""} ${esc(p.name)}</b><br><span class="muted">${esc(p.class)}</span>
      ${p.description ? `<br>${esc(p.description.length > 160 ? `${p.description.slice(0, 157)}…` : p.description)}` : ""}
      ${url ? `<br><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Read more ↗</a>` : ""}`)
    .addTo(map);
}

function refreshMapTheme() {
  applyThemeAttr();
  if (!map.getLayer("bg")) return;
  map.getSource("base").setTiles([tileUrl(dark() ? "Night" : "Grey")]);
  map.setPaintProperty("bg", "background-color", dark() ? "#0f1411" : "#eef0ea");
  map.setPaintProperty("base", "raster-opacity", dark() ? 0.8 : 0.9);
  map.setPaintProperty("inset-mask", "fill-color", seaColor());
  if (map.getLayer("trees")) {
    map.setPaintProperty("trees", "circle-color", colorExpr());
    map.setPaintProperty("trees", "circle-stroke-color", strokeColorExpr());
    map.setPaintProperty("sel", "circle-stroke-color", css("--c-ink"));
    map.setPaintProperty("near", "line-color", css("--accent"));
    map.setPaintProperty("areas-fill", "fill-color", css("--c-ink"));
    map.setPaintProperty("areas-line", "line-color", css("--c-ink"));
    map.setPaintProperty("reserves-fill", "fill-color", css("--c-ink"));
    map.setPaintProperty("reserves-line", "line-color", css("--c-ink"));
    map.setPaintProperty("trail", "line-color", TRAIL_COLOR());
    map.setPaintProperty("trail-casing", "line-color", dark() ? "#0f1411" : "#ffffff");
    for (const [k, v] of Object.entries(poiPaint())) map.setPaintProperty("pois", k, v);
    buildLegendItems();
  }
}
$("#theme").addEventListener("click", () => {
  const next = dark() ? "light" : "dark";
  theme = next === (systemDark.matches ? "dark" : "light") ? "auto" : next;
  try { theme === "auto" ? localStorage.removeItem("theme") : localStorage.setItem("theme", theme); } catch { /* private mode */ }
  refreshMapTheme();
});
systemDark.addEventListener("change", () => theme === "auto" && refreshMapTheme());

function setHighlight(expr) {
  state.highlight = expr;
  if (!map.getLayer("trees")) return;
  map.setPaintProperty("trees", "circle-opacity", opacityExpr());
  map.setPaintProperty("trees", "circle-stroke-opacity", opacityExpr());
  map.setPaintProperty("trees", "circle-radius", radiusExpr());
  map.setPaintProperty("trees", "circle-stroke-color", strokeColorExpr());
  map.setPaintProperty("trees", "circle-stroke-width", strokeWidthExpr());
  map.setLayoutProperty("trees", "circle-sort-key", sortKeyExpr());
}
function selectPoint(lngLat) {
  map.getSource("sel")?.setData({ type: "FeatureCollection", features: lngLat ? [{ type: "Feature", geometry: { type: "Point", coordinates: lngLat }, properties: {} }] : [] });
}
function fitBbox(b, maxZoom = 17) {
  if (!b) return;
  map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: panelPadding(), maxZoom, duration: 900 });
}
function panelPadding() {
  if (!isPhone()) return { top: 90, bottom: 40, left: 430, right: 60 };
  const sheet = panel.hidden ? 0 : panel.getBoundingClientRect().height;
  return { top: 80, bottom: Math.min(sheet + 20, innerHeight - 160), left: 30, right: 30 };
}

function wireMapEvents() {
  const hover = $("#hover");
  map.on("mousemove", "trees", (e) => {
    if (matchMedia("(pointer: coarse)").matches) return;
    const f = e.features[0];
    map.getCanvas().style.cursor = "pointer";
    const s = state.speciesDict[f.properties.s];
    const h = treeHeading(s?.n, s?.sci);
    hover.innerHTML = `<b>${h.scientific ? sciHtml(h.title) : esc(h.title)}</b>${h.common ? `<br>${esc(h.common)}` : ""}` +
      (f.properties.g ? `<br><span class="muted">Girth ${(f.properties.g / 100).toFixed(1)} m</span>` : "");
    hover.style.left = `${e.originalEvent.clientX + 14}px`;
    hover.style.top = `${e.originalEvent.clientY + 14}px`;
    hover.hidden = false;
  });
  map.on("mouseleave", "trees", () => { map.getCanvas().style.cursor = ""; hover.hidden = true; });
  map.on("click", (e) => {
    if (Date.now() - heldAt < 800) return; // the finger lifting after a press-and-hold isn't a tap
    const r = matchMedia("(pointer: coarse)").matches ? 16 : 8;
    const poi = map.getLayer("pois") && map.queryRenderedFeatures([[e.point.x - r, e.point.y - r], [e.point.x + r, e.point.y + r]], { layers: ["pois"] })[0];
    if (poi) return poiPopup(poi); // amenities sit on top of the trees, and are fewer
    popup?.remove();
    const cands = treesAt(e.point);
    if (!cands.length) {
      if (isPhone() && !panel.hidden) setSheet("peek");
      else if (!isPhone() && !state.place && !state.species) closePanel();
      return;
    }
    // trees that are about as close to the tap as the nearest one: the tap is ambiguous between them
    const tied = cands.filter((c) => c.d <= cands[0].d + TIE_PX);
    if (tied.length === 1) return openTree(cands[0].id, true, true);
    if (map.getZoom() < 17) {
      // too zoomed out to tell them apart: zoom in on the spot instead of guessing
      return map.easeTo({ center: e.lngLat, zoom: Math.min(map.getZoom() + 2.5, 18.5), duration: 500 });
    }
    showTreesHere(tied.slice(0, 8));
  });
}

const TIE_PX = 6;
/** Trees under/near a screen point, nearest first (by distance to the tree's centre, not its size). */
function treesAt(point) {
  const r = matchMedia("(pointer: coarse)").matches ? 16 : 8;
  const box = [[point.x - r, point.y - r], [point.x + r, point.y + r]];
  // with a species or place open, a tap goes to its trees, not the faded ones around them; elsewhere, any tree
  let feats = state.highlight ? map.queryRenderedFeatures(box, { layers: ["trees"], filter: state.highlight }) : [];
  if (!feats.length) feats = map.queryRenderedFeatures(box, { layers: ["trees"] });
  const byId = new Map();
  for (const f of feats) {
    const id = f.properties.id;
    if (byId.has(id)) continue; // the same tree can appear in two tiles
    const c = map.project(f.geometry.coordinates);
    byId.set(id, { id, d: Math.hypot(c.x - point.x, c.y - point.y), s: f.properties.s, g: f.properties.g, h: f.properties.h,
      lngLat: f.geometry.coordinates });
  }
  return [...byId.values()].sort((a, b) => a.d - b.d);
}

/** Several trees on (almost) the same spot: let the person pick. */
function showTreesHere(trees) {
  selectPoint(trees[0].lngLat);
  openPanel(`
    <h2>${trees.length} trees here</h2>
    <p class="sub">They're too close together to tell apart. Pick one:</p>
    <ul class="list">${trees.map((t) => {
      const sp = state.speciesDict[t.s];
      return `<li><button data-id="${Number(t.id)}"><span>${nameHtml(sp?.n, sp?.sci)}</span>
        <span class="meta">${dots([t.g ? `${(t.g / 100).toFixed(1)} m girth` : "", t.h ? `≤${Number(t.h)} m tall` : "", `#${Number(t.id)}`])}</span></button></li>`;
    }).join("")}</ul>`, { sheet: "half" });
  map.easeTo({ center: trees[0].lngLat, padding: panelPadding(), duration: 400 }); // keep the spot visible above the sheet
  body.querySelectorAll("button[data-id]").forEach((b) => b.addEventListener("click", () => openTree(Number(b.dataset.id), false, true)));
}

// ------------------------------------------------------------------ legend
// The types in this build (those with trees), and which of them are switched on. Counts come from the build.
const presentCats = () => CATS.filter((c) => (state.meta?.category_counts || {})[c.key] || !state.meta);
function buildLegendItems() {
  const counts = state.meta?.category_counts || {};
  $("#legend-items").innerHTML = presentCats().map((c) => `
    <label><input type="checkbox" data-c="${c.code}" ${state.cats.has(c.code) ? "checked" : ""}>
      <span class="dot" style="background:${catColor(c.key)}"></span>${c.label}
      <span class="n">${counts[c.key] ? fmt.format(counts[c.key]) : ""}</span></label>`).join("") +
    `<button class="legend-all" id="legend-all" hidden>Show all</button>` +
    (hasAreas() ? `<label class="legend-area"><input type="checkbox" id="legend-tca" ${areasOn ? "checked" : ""}>
      <span class="area-swatch" aria-hidden="true"></span>Tree Conservation Areas</label>` : "") +
    (hasReserves() ? `<label class="legend-area${hasAreas() ? " next" : ""}"><input type="checkbox" id="legend-res" ${reservesOn ? "checked" : ""}>
      <span class="area-swatch solid" aria-hidden="true"></span>Nature reserves</label>` : "");
  updateLegendHeader();
}
/**
 * The header says what's on the map even when the panel is closed: a dot per type (a hollow ring when
 * switched off), and the number of trees shown. A filter is never hidden: "4 of 6 types" appears with
 * a "Show all" button whenever any type is off.
 */
function updateLegendHeader() {
  const counts = state.meta?.category_counts || {}, present = presentCats();
  const on = present.filter((c) => state.cats.has(c.code)), all = on.length === present.length;
  $("#legend-dots").innerHTML = present.map((c) => `<span class="dot${state.cats.has(c.code) ? "" : " ring"}" style="${
    state.cats.has(c.code) ? `background:${catColor(c.key)}` : `color:${catColor(c.key)}`}"></span>`).join("");
  const shown = on.reduce((n, c) => n + (counts[c.key] || 0), 0);
  const trees = all ? state.meta?.tree_count : shown;
  $("#total").textContent = !state.meta ? "" : all ? `${fmt.format(trees || 0)} trees`
    : `${on.length} of ${present.length} types · ${fmt.format(shown)} trees`;
  $("#legend").classList.toggle("filtered", !all);
  const btn = $("#legend-all");
  if (btn) btn.hidden = all;
}
function buildLegend() {
  // Updates run weekly. If the data is clearly older than that, say so rather than look current.
  const age = state.meta?.built_at ? (Date.now() - Date.parse(state.meta.built_at)) / 86400e3 : 0;
  state.stale = age > 10;
  $("#updated").textContent = state.meta?.built_at ? `Updated ${fmtDate(state.meta.built_at)}${state.stale ? " · update overdue" : ""}` : "";
  $("#updated").classList.toggle("stale", state.stale);
  buildLegendItems();
  const applyCats = () => {
    map.setFilter("trees", filterExpr());
    const u = new URL(location.href); // keep the choice in the link, so a shared link shows the same trees
    if (state.cats.size === CATS.length) u.searchParams.delete("c");
    else u.searchParams.set("c", [...state.cats].sort().join(","));
    history.replaceState(null, "", u);
    updateLegendHeader();
  };
  $("#legend-items").addEventListener("change", (e) => {
    if (e.target.id === "legend-res") { // likewise
      reservesOn = e.target.checked;
      const u = new URL(location.href);
      reservesOn ? u.searchParams.set("res", "1") : u.searchParams.delete("res");
      history.replaceState(null, "", u);
      return showReserves();
    }
    if (e.target.id === "legend-tca") { // an outline on the map, not a tree filter
      areasOn = e.target.checked;
      const u = new URL(location.href);
      areasOn ? u.searchParams.set("tca", "1") : u.searchParams.delete("tca");
      history.replaceState(null, "", u);
      return showAreas();
    }
    const c = Number(e.target.dataset.c);
    e.target.checked ? state.cats.add(c) : state.cats.delete(c);
    applyCats();
  });
  $("#legend-items").addEventListener("click", (e) => {
    if (e.target.id !== "legend-all") return;
    CATS.forEach((c) => state.cats.add(c.code));
    $("#legend-items").querySelectorAll("input[data-c]").forEach((i) => { i.checked = true; }); // not the areas switch
    applyCats();
  });
  const lg = $("#legend"), tg = $("#legend-toggle");
  const setCollapsed = (v, remember) => {
    lg.classList.toggle("collapsed", v);
    tg.setAttribute("aria-expanded", String(!v));
    tg.title = v ? "Show the tree types" : "Hide the tree types";
    if (remember) { try { localStorage.setItem("legend", v ? "closed" : "open"); } catch { /* private mode */ } }
  };
  let saved = null;
  try { saved = localStorage.getItem("legend"); } catch { /* private mode */ }
  // Starts closed where it would cover much of the map: phones, short screens, and narrow touch screens.
  const cramped = isPhone() || innerHeight <= 500 || (matchMedia("(pointer: coarse)").matches && innerWidth < 900);
  setCollapsed(saved ? saved === "closed" : cramped, false);
  tg.addEventListener("click", () => setCollapsed(!lg.classList.contains("collapsed"), true));
}

// ------------------------------------------------------------------ search
const q = $("#q"), results = $("#results");
let active = -1, items = [], searchSeq = 0;
q.addEventListener("input", () => {
  $("#clear").hidden = !q.value;
  clearTimeout(q.t);
  q.t = setTimeout(runSearch, 150);
});
q.addEventListener("keydown", (e) => {
  if (results.hidden) return;
  if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) {
    e.preventDefault();
    active = (active + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
    const opts = [...results.querySelectorAll("li[role=option]")];
    opts.forEach((li, i) => li.setAttribute("aria-selected", i === active));
    q.setAttribute("aria-activedescendant", opts[active].id);
    opts[active].scrollIntoView({ block: "nearest" });
  } else if (e.key === "Enter" && items.length) {
    choose(items[Math.max(active, 0)]);
  } else if (e.key === "Escape") hideResults();
});
q.addEventListener("focus", () => (q.value.trim().length < 2 ? showSuggestions() : items.length && showResults()));
document.addEventListener("click", (e) => !e.target.closest(".search") && hideResults());
$("#clear").addEventListener("click", () => { q.value = ""; $("#clear").hidden = true; hideResults(); q.focus(); showSuggestions(); });

/** With nothing typed, offer the rankings as a starting point. */
const SUGGESTIONS = [
  { kind: "top", top: "road", name: "Roads with the most trees" },
  { kind: "top", top: "park", name: "Parks with the most trees" },
  { kind: "top", top: "trail", by: "per_km", name: "Leafiest trails and cycling routes" },
  { kind: "top", top: "planning_area", name: "Areas with the most trees" },
  { kind: "top", top: "tree", name: "Widest tree trunks in Singapore" },
  { kind: "top", top: "changes", name: "Trees added and removed lately", badge: "New" },
];
/** Features that need data the live build may not have yet (older builds lack trails and residents). */
const hasTrails = () => Number(state.meta?.place_counts?.trail) > 0;
// Tree Conservation Areas appear once the live build has them (older builds have no pages or outlines)
const hasAreas = () => Number(state.meta?.place_counts?.tca) > 0;
let areaShapes = null, areasOn = new URL(location.href).searchParams.get("tca") === "1", areaFocus = null;
/** Draw the Tree Conservation Area outlines: all of them with the map switch on, else just the open area's. */
async function showAreas() {
  const src = map.getSource("areas");
  if (!src) return;
  if (!hasAreas() || (!areasOn && !areaFocus)) return src.setData(EMPTY);
  try {
    areaShapes ||= await fetch(`/data/tca.geojson?v=${encodeURIComponent(state.meta?.built_at || "")}`).then((r) => (r.ok ? r.json() : EMPTY));
  } catch { areaShapes = null; return; }
  src.setData({ type: "FeatureCollection", features: areaShapes.features.filter((f) => areasOn || f.properties.s === areaFocus) });
}
// The four gazetted nature reserves (NParks), drawn like the conservation areas; from builds that have them
const hasReserves = () => Number(state.meta?.nature_reserves) > 0;
let reserveShapes = null, reservesOn = new URL(location.href).searchParams.get("res") === "1", reserveFocus = null;
async function showReserves() {
  const src = map.getSource("reserves");
  if (!src) return;
  if (!hasReserves() || (!reservesOn && !reserveFocus)) return src.setData(EMPTY);
  try {
    reserveShapes ||= await fetch(`/data/reserves.geojson?v=${encodeURIComponent(state.meta?.built_at || "")}`).then((r) => (r.ok ? r.json() : EMPTY));
  } catch { reserveShapes = null; return; }
  src.setData({ type: "FeatureCollection", features: reserveShapes.features.filter((f) => reservesOn || f.properties.s === reserveFocus) });
}
const NPARKS_RESERVES = "https://www.nparks.gov.sg/visit/when-visiting-parks/about-parks-nature-reserves-pcns";
/** Slug of a Tree Conservation Area from its name, as the pipeline makes it (pipeline/common.py slugify). */
const slugify = (n) => n.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^\x00-\x7f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
// NParks' current page on Tree Conservation Areas (the link inside NParks' dataset no longer works)
const NPARKS_TCA = "https://www.nparks.gov.sg/services/development-plan-submission/before-submit-development-plan";
const TCA_RULE = "Inside a Tree Conservation Area, cutting any tree with a girth of more than 1 m, measured 1 m above the ground, needs written approval from NParks, even if no building works are under way.";
const hasResidents = () => !!state.meta?.poi_counts; // built by the same pipeline version
function showSuggestions() {
  items = SUGGESTIONS.filter((r) => r.top !== "trail" || hasTrails()); active = -1;
  results.innerHTML = `<li class="group" role="presentation">Explore</li>` + items.map((r, i) => `
    <li role="option" id="opt-${i}" aria-selected="false"><span class="badge">${r.badge || "Top"}</span><span class="r-name">${esc(r.name)}</span></li>`).join("");
  wireResults();
  showResults();
}
function wireResults() {
  [...results.querySelectorAll("li[role=option]")].forEach((li, i) => li.addEventListener("click", () => choose(items[i])));
}

const looksLikeAddress = (t) => /\d/.test(t) || /^(blk|block)\b/i.test(t);

async function runSearch() {
  const text = q.value.trim();
  if (text.length < 2) { ++searchSeq; return document.activeElement === q ? showSuggestions() : hideResults(); }
  const seq = ++searchSeq;
  const addressFirst = looksLikeAddress(text);
  const geocode = () => (text.length >= 3 ? api(`/api/geocode?q=${encodeURIComponent(text)}`).catch(() => ({ results: [] })) : Promise.resolve({ results: [] }));
  const geoP = addressFirst ? geocode() : null; // start early when it's probably an address
  let local = { results: [] };
  try { local = await api(`/api/search?q=${encodeURIComponent(text)}`); }
  catch (e) { if (!addressFirst) toast(e.message); }
  if (seq !== searchSeq) return;
  renderResults(text, local.results, [], addressFirst);
  // look up buildings/addresses too when local matches are thin
  const geo = geoP ? await geoP : (local.results.length < 5 ? await geocode() : { results: [] });
  if (seq !== searchSeq || !geo.results.length) return;
  renderResults(text, local.results, geo.results, addressFirst);
}
/** A species search result, named as everywhere else: the scientific name, with the common name under it. */
function speciesResult(r) {
  const sci = r.alt?.[0], h = treeHeading(r.name === sci ? null : r.name, sci);
  return `${h.scientific ? sciHtml(h.title) : esc(h.title)}${h.common ? `<span class="r-alt">${esc(h.common)}</span>` : ""}`;
}
function renderResults(text, local, addresses, addressFirst) {
  const addr = addresses.map((a) => ({ ...a, kind: "address" }));
  items = addressFirst ? [...addr, ...local].slice(0, 12) : [...local.slice(0, 8), ...addr].slice(0, 12);
  active = -1;
  results.innerHTML = items.length ? items.map((r, i) => r.kind === "address" ? `
      <li role="option" id="opt-${i}" aria-selected="false">
        <span class="badge addr">${r.postal ? "Postal" : "Address"}</span>
        <span class="r-name">${esc(r.name)}<span class="r-alt">${esc(r.address)}</span></span></li>` : `
      <li role="option" id="opt-${i}" aria-selected="false">
        <span class="badge">${esc(KIND_LABEL[r.kind] || r.kind)}</span>
        <span class="r-name">${r.kind === "species" ? speciesResult(r) : esc(r.name)}</span>
        <span class="r-count">${fmt.format(r.count)}</span></li>`).join("")
    : `<li class="empty" role="status">No matches for “${esc(text)}”</li>`;
  wireResults();
  showResults();
}
function showResults() { results.hidden = false; q.setAttribute("aria-expanded", "true"); q.removeAttribute("aria-activedescendant"); }
function hideResults() { results.hidden = true; q.setAttribute("aria-expanded", "false"); q.removeAttribute("aria-activedescendant"); }
function choose(r) {
  hideResults();
  if (r.kind === "top") { q.blur(); return r.top === "changes" ? openChanges() : openTop(r.top, r.by); }
  q.value = r.name; $("#clear").hidden = false; q.blur();
  if (r.kind === "address") nearby(r.lat, r.lng, 150, { title: r.name, sub: r.address });
  else if (r.kind === "mrt") nearby(r.lat, r.lng, METHOD.station_radius_m, { title: r.name, sub: "Station" });
  else if (r.kind === "species") openSpecies(r.slug);
  else openPlace(r.kind, r.slug, r.bbox);
}

// ------------------------------------------------------------------ panel / bottom sheet
const panel = $("#panel"), body = $("#panel-body"), handle = $("#handle");
const SHEET_ORDER = ["peek", "half", "full"];
// A card opens at 70% of the screen on phones: most of its content shows, with a strip of map above for the
// place; the X (or a swipe down) goes back to the map.
function sheetHeight(mode) {
  return { peek: 150, half: Math.round(innerHeight * 0.7), full: innerHeight }[mode];
}
function setSheet(mode) {
  state.sheet = mode;
  panel.style.setProperty("--sheet-h", `${sheetHeight(mode)}px`);
  requestAnimationFrame(() => document.documentElement.style.setProperty("--sheet-offset",
    panel.hidden ? "0px" : `${panel.getBoundingClientRect().height}px`));
  if (mode !== "full") panel.scrollTop = 0;
}
// a divider under the pinned title once the content has scrolled beneath it
panel.addEventListener("scroll", () => panel.classList.toggle("scrolled", panel.scrollTop > 4), { passive: true });
function openPanel(html, { sheet } = {}) {
  const wasHidden = panel.hidden;
  hideHint(false);
  body.innerHTML = html; panel.hidden = false; panel.scrollTop = 0; panel.classList.remove("scrolled");
  document.body.classList.add("panel-open");
  if (isPhone() && (wasHidden || sheet || state.sheet === "peek")) setSheet(sheet || "half");
  requestAnimationFrame(() => map.triggerRepaint()); // some GPUs leave a stale canvas under new overlays
}
function closePanel() {
  navSeq++;
  panel.hidden = true; document.body.classList.remove("panel-open");
  document.documentElement.style.setProperty("--sheet-offset", "0px");
  state.place = state.species = state.tree = null;
  setHighlight(null); selectPoint(null); clearOverlays();
  map.getSource("near")?.setData({ type: "FeatureCollection", features: [] });
  setUrl({});
}
$("#close").addEventListener("click", closePanel);
document.addEventListener("keydown", (e) => e.key === "Escape" && !panel.hidden && document.activeElement !== q && closePanel());
addEventListener("resize", () => isPhone() && !panel.hidden && setSheet(state.sheet));

// drag the handle to resize; tap it to toggle half/full; flick down to close
(() => {
  let start = null;
  handle.addEventListener("pointerdown", (e) => {
    if (!isPhone()) return;
    start = { y: e.clientY, h: panel.getBoundingClientRect().height, t: performance.now() };
    handle.setPointerCapture(e.pointerId);
    panel.classList.add("dragging");
  });
  handle.addEventListener("pointermove", (e) => {
    if (!start) return;
    const h = Math.max(80, Math.min(innerHeight, start.h + (start.y - e.clientY)));
    panel.style.setProperty("--sheet-h", `${h}px`);
  });
  const end = (e) => {
    if (!start) return;
    panel.classList.remove("dragging");
    const dy = start.y - e.clientY, dt = performance.now() - start.t, v = dy / Math.max(dt, 1);
    const h = panel.getBoundingClientRect().height;
    start = null;
    if (Math.abs(dy) < 6) return setSheet(state.sheet === "full" ? "half" : "full"); // tap
    if (v < -0.8 && state.sheet === "peek") return closePanel();                    // flick down from peek
    if (Math.abs(v) > 0.5) {                                                           // flick: next snap in that direction
      const i = SHEET_ORDER.indexOf(state.sheet) + (v > 0 ? 1 : -1);
      return i < 0 ? closePanel() : setSheet(SHEET_ORDER[Math.min(i, 2)]);
    }
    if (h < sheetHeight("peek") - 50) return closePanel();
    setSheet(SHEET_ORDER.reduce((a, b) => (Math.abs(sheetHeight(b) - h) < Math.abs(sheetHeight(a) - h) ? b : a)));
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
  handle.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSheet(state.sheet === "full" ? "half" : "full"); }
  });
})();

/**
 * Put what's open into the link. Opening something new adds a history entry, so the browser's
 * Back button returns to the previous place / tree / list; re-rendering the same thing doesn't.
 */
function setUrl(params) {
  const u = new URL(location.href);
  for (const k of ["p", "ps", "s", "t", "q", "near", "n", "top"]) u.searchParams.delete(k);
  for (const [k, v] of Object.entries(params)) if (v != null) u.searchParams.set(k, v);
  if (u.search === location.search) history.replaceState(null, "", u);
  else history.pushState(null, "", u);
}
// Back / Forward: show whatever that link describes (the map view comes back through its #map= part).
addEventListener("popstate", () => {
  const sp = new URL(location.href).searchParams;
  if (["p", "s", "t", "near", "top"].some((k) => sp.has(k))) restoreFromUrl(true);
  else if (!panel.hidden) closePanel();
});
function restoreFromUrl(hasView = INITIAL_VIEW) {
  const u = new URL(location.href);
  const p = u.searchParams.get("p"), s = u.searchParams.get("s"), t = u.searchParams.get("t");
  const top = u.searchParams.get("top");
  if (top === "changes") return openChanges();
  if (top) { const [kind, by] = top.split(":"); return openTop(kind, by); }
  if (!p && !s) state.place = state.species = null;
  if (!t) selectPoint(null);
  if (!u.searchParams.has("near")) map.getSource("near")?.setData({ type: "FeatureCollection", features: [] });
  const near = (u.searchParams.get("near") || "").split(",").map(Number);
  if (near.length >= 2 && near.every(Number.isFinite)) {
    const name = (u.searchParams.get("n") || "").slice(0, 80);
    return nearby(near[0], near[1], [100, 150, 250, 500].includes(near[2]) ? near[2] : 150, name ? { title: name, sub: "" } : null);
  }
  const query = (u.searchParams.get("q") || "").slice(0, 100);
  if (query && !p && !s && !t) { q.value = query; $("#clear").hidden = false; runSearch(); return; }
  if (p) { const [kind, ...slug] = p.split("/"), ps = Number(u.searchParams.get("ps")); openPlace(kind, slug.join("/"), null, !hasView, ps > 0 ? ps : null); }
  else if (s) openSpecies(s, !hasView);
  if (t) openTree(Number(t), !hasView && !p && !s);
}

/** A scientific name in italics, except ranks ("var."), "sp.", the hybrid sign and cultivar names (botanical convention). */
const sciHtml = (name) => `<span class="sci-name">${scientificParts(name).map((p) => p.italic ? `<i>${esc(p.text)}</i>` : esc(p.text)).join(" ")}</span>`;
/**
 * A species as named in lists: two lines, the scientific name (italic, as on tree cards: NParks officers go by it)
 * over the common name in grey (owner's choice, 12 Dec 2026). `mark` (such as the heritage star) follows the first
 * line; `more` (such as a place) joins the second. Without a scientific name, the common name is the first line.
 */
function nameHtml(common, scientific, { mark = "", more = [] } = {}) {
  const h = treeHeading(common, scientific);
  const sub = dots([h.common, ...more].filter(Boolean).map(esc));
  return `<span class="names"><span class="name">${h.scientific ? sciHtml(h.title) : esc(h.title)}${mark}</span>` +
    `${sub ? `<span class="name-sub">${sub}</span>` : ""}</span>`;
}
/**
 * Pieces of a line joined with " · ", each kept whole: a line that's too long breaks between pieces onto a second
 * line, never inside one ("6.9 m girth ·" / "15–18 m tall"), on every card and list (owner's choice, 12 Dec 2026).
 * Pieces are HTML (escape text first).
 */
const dots = (parts) => parts.filter(Boolean).map((p) => `<span class="piece">${p}</span>`).join(" · ");
/** The same name as plain text, for button labels and the like. */
const nameText = (common, scientific) => treeHeading(common, scientific).title;
/** A page that couldn't be opened: say why in words, not the server's terse message. */
const notFound = (e, missing) => e.status === 404 ? `<h2>Not found</h2><p class="muted">${esc(missing)}</p>`
  : `<h2>Couldn't load this</h2><p class="muted">${esc(e.message)}</p>`;
const statTile = (value, label) => `<div class="stat"><b>${value}</b><span>${label}</span></div>`;
const tonnes = (kg) => (kg >= 1000 ? `${fmt.format(Math.round(kg / 1000))} t` : `${fmt.format(Math.round(kg || 0))} kg`);

function barList(rows, total, { onclick, active } = {}) {
  const max = Math.max(...rows.map((r) => r.n), 1);
  return `<div class="bars">${rows.map((r, i) => `
    <${onclick ? "button" : "div"} class="bar ${active === r.id ? "on" : ""}" ${onclick ? `data-i="${i}"` : ""}>
      <span>${r.html ?? esc(r.label)}</span>
      <span class="n">${fmt.format(r.n)}${total ? ` · ${Math.round((r.n / total) * 100)}%` : ""}</span>
      <span class="track"><span class="fill" style="width:${(r.n / max) * 100}%"></span></span>
    </${onclick ? "button" : "div"}>`).join("")}</div>`;
}
function categoryStack(cats, total) {
  const byKey = Object.fromEntries(cats.map((c) => [c.k, c.n]));
  const present = CATS.filter((c) => byKey[c.key]);
  return `<div class="stack">${present.map((c) => `<span style="width:${(byKey[c.key] / total) * 100}%;background:${catColor(c.key)}" title="${c.label}"></span>`).join("")}</div>
    <div class="stack-legend">${present.map((c) => `<span><span class="dot" style="background:${catColor(c.key)}"></span>${c.label} ${fmt.format(byKey[c.key])}</span>`).join("")}</div>`;
}

function originStack(native, total) {
  const parts = [["1", "Native", "var(--c-street)"], ["0", "Non-native", "var(--c-user)"], ["null", "Unknown", "var(--c-other)"]]
    .map(([k, label, color]) => ({ label, color, n: native[k] || 0 })).filter((p) => p.n);
  return `<div class="stack">${parts.map((p) => `<span style="width:${(p.n / total) * 100}%;background:${p.color}" title="${p.label}"></span>`).join("")}</div>
    <div class="stack-legend">${parts.map((p) => `<span><span class="dot" style="background:${p.color}"></span>${p.label} ${fmt.format(p.n)}</span>`).join("")}</div>`;
}

// Only the latest thing opened may draw the panel: a slow answer to an earlier tap is dropped.
let navSeq = 0;

/** A road description, unless it only restates where the road is ("X, a street that is located in the Central Region."). */
const storyText = (t) => (t && !/^[^.]*\b(?:a|an) (?:street|road)\b[^.]*\blocated in the \w+(?:-\w+)? Region\.?$/i.test(t.trim()) ? t : "");

// ---- place (road / park / area …)
/** A place's page; with `speciesId`, filtered to that species (from a species card's "Roads with the most"). */
async function openPlace(kind, slug, bbox, fly = true, speciesId = null) {
  const seq = ++navSeq;
  openPanel(`<p class="muted">Loading…</p>`, { sheet: "half" });
  let d;
  try { d = await api(`/api/place/${encodeURIComponent(kind)}/${encodeURIComponent(slug)}`); }
  catch (e) { return seq === navSeq && openPanel(notFound(e, "This place isn't in the current data. It may have been renamed or merged with another in an update: try searching for it.")); }
  if (seq !== navSeq) return;
  state.place = d; state.species = null; state.placeSpecies = d.trees_listed === false ? null : speciesId;
  setUrl({ p: `${kind}/${d.slug || slug}`, ps: state.placeSpecies }); // an old section link shows the park's own address
  if (fly) fitBbox(d.bbox || bbox, kind === "road" ? 18 : 17);
  popup?.remove();
  showTrail(kind === "trail" ? d.slug : null);
  showPois(d.pois);
  areaFocus = kind === "tca" ? d.slug : null;
  showAreas();
  // a park that is a gazetted nature reserve shows the reserve's legal boundary (matched by name)
  reserveFocus = kind === "park" && d.extra?.nature_reserve ? slugify(d.name) : null;
  showReserves();
  await highlightPlace(d, state.placeSpecies);
  if (seq === navSeq) renderPlace(d);
}
async function highlightPlace(d, speciesId) {
  if (d.trees_listed === false) return setHighlight(null); // a Tree Conservation Area: its outline shows instead
  let expr;
  if (d.tile_key) expr = ["==", ["get", d.tile_key], d.place_id];
  else {
    const { ids } = await api(`/api/place/${encodeURIComponent(d.kind)}/${encodeURIComponent(d.slug)}/ids`);
    expr = ["in", ["get", "id"], ["literal", ids]];
  }
  if (speciesId) expr = ["all", expr, ["==", ["get", "s"], speciesId]];
  setHighlight(expr);
}
/** A Tree Conservation Area: the build's figures, NParks' rule, and what the map can't show. */
function renderArea(d) {
  const extra = d.extra || {};
  const species = d.top_species.map((s) => ({ id: s.id, n: s.n, html: nameHtml(s.common, s.scientific) }));
  openPanel(`
    <h2>${esc(d.name)}</h2>
    <p class="sub">${esc(KIND_LABEL.tca)}</p>
    <div class="callout">${esc(TCA_RULE)} This includes trees on private land, such as homes and condos.</div>
    <p class="note">Most trees on private land aren't in NParks' records, so they aren't shown on this map. Check with NParks before cutting a large tree. Applications go to NParks or through the OneService app.</p>
    <div class="actions"><a class="btn" href="${NPARKS_TCA}" target="_blank" rel="noopener noreferrer">NParks: Tree Conservation Areas ↗</a></div>
    <div class="stats">
      ${statTile(fmt.format(d.tree_count), "trees NParks records here")}
      ${statTile(fmt.format(d.species_count), "species")}
      ${statTile(tonnes(d.carbon_kg), "carbon stored (est.)")}
    </div>
    ${d.heritage_count ? `<div class="callout">🌟 ${d.heritage_count} heritage tree${d.heritage_count > 1 ? "s" : ""}</div>` : ""}
    <h3>Tree types</h3>${categoryStack(d.categories, d.tree_count)}
    <h3>Top species</h3>${barList(species, d.tree_count)}
    <p class="note">The dashed line on the map is the area's boundary, from NParks. Its trees aren't listed one by one here: the area is large, so open a road, park or area inside it to see them.</p>
    <div class="actions"><button class="btn" id="share">🔗 Share</button></div>`);
  $("#share").addEventListener("click", share);
}
function renderPlace(d) {
  if (d.kind === "tca") return renderArea(d);
  const native = Object.fromEntries((d.native || []).map((r) => [String(r.k), r.n]));
  const pct = (n) => (d.tree_count ? Math.round(((n || 0) / d.tree_count) * 100) : 0);
  const nativePct = pct(native["1"]), unknownPct = pct(native["null"]);
  const extra = d.extra || {};
  const sub = [KIND_LABEL[d.kind], extra.planning_area, extra.region, ...(d.alt || [])].filter(Boolean).map(esc);
  const species = d.top_species.map((s) => ({ id: s.id, n: s.n, html: nameHtml(s.common, s.scientific) }));
  const fs = state.placeSpecies;
  setUrl({ p: `${d.kind}/${d.slug}`, ps: fs });
  // filtered to one species: say so first, with that species' trees, and a way back to all of them
  const fsRow = fs ? d.top_species.find((x) => x.id === fs) : null, fsDict = fs ? state.speciesDict[fs] : null;
  const fsName = fs ? { common: fsRow ? fsRow.common : fsDict?.n, scientific: fsRow ? fsRow.scientific : fsDict?.sci } : null;
  const treeSection = `
    <h3>${fs ? "These trees, largest first" : "Largest trees"}</h3>
    <ul class="list" id="tree-list"></ul>
    <div class="actions">
      <button class="btn" id="more">Show more</button>
      <a class="btn" href="/api/place/${encodeURIComponent(d.kind)}/${encodeURIComponent(d.slug)}/trees.csv${fs ? `?species=${fs}` : ""}" download>⬇ CSV</a>
    </div>`;
  openPanel(`
    <h2>${esc(d.name)}</h2>
    <p class="sub">${dots(sub)}</p>
    ${fs ? `<div class="callout filter">
      <p class="muted">Showing only</p>
      <p class="filter-what">${nameHtml(fsName.common, fsName.scientific)}</p>
      <p class="muted" id="ps-count">${fsRow ? `${fmt.format(fsRow.n)} of ${fmt.format(d.tree_count)} trees here` : ""}</p>
      <button class="btn" id="ps-clear">Show all trees here</button>
    </div>${treeSection}<h3>All trees here</h3>` : ""}
    <div class="stats">
      ${statTile(fmt.format(d.tree_count), d.kind === "trail" ? `trees within ${M("trail_max_m")} m` : "trees")}
      ${statTile(fmt.format(d.species_count), "species")}
      ${statTile(`${nativePct}%`, `of trees are native species${unknownPct ? ` · ${unknownPct}% unknown origin` : ""}`)}
      ${statTile(tonnes(d.carbon_kg), "carbon stored (est.)")}
      ${extra.trees_per_km != null ? statTile(fmt.format(extra.trees_per_km), `trees per km · ${fmt.format(extra.length_km)} km long`) : ""}
      ${extra.trees_per_1000_residents != null ? statTile(fmt.format(extra.trees_per_1000_residents), "trees per 1,000 residents") : ""}
      ${extra.paths ? statTile(`${fmt.format(extra.paths.paths_km)} km`, `of paths${extra.paths.cycling_km ? ` · ${fmt.format(extra.paths.cycling_km)} km allow cycling` : " · no cycling"}`) : ""}
    </div>
    ${extra.paths && (extra.paths.boardwalk_km || extra.paths.has_stairs) ? `<p class="note">${[
      extra.paths.boardwalk_km ? `Includes ${fmt.format(extra.paths.boardwalk_km)} km of boardwalk or trail` : "",
      extra.paths.has_stairs ? "some paths have stairs" : ""].filter(Boolean).join("; ").replace(/^s/, "S")}. Paths as NParks maps them.</p>` : ""}
    ${residentsNote(extra)}
    ${d.kind === "park" && extra.nature_reserve ? `<div class="callout">A nature reserve. NParks: "Our 4 nature reserves safeguard Singapore's ecosystems and are conserved under the Parks and Trees Act." <a href="${NPARKS_RESERVES}" target="_blank" rel="noopener noreferrer">NParks ↗</a></div>` : ""}
    ${placeWeatherPoint(d) ? WEATHER_SLOT : ""}
    ${extra.type ? `<p class="note">${esc(extra.type)}. The trees counted are those NParks records within ${M("trail_max_m")} m of the route; forest trees aren't recorded one by one.</p>` : ""}
    ${storyText(extra.story) ? `<h3>About this road</h3><p>${esc(extra.story)}</p><p class="note">From the ${esc(extra.story_source || "National Library Board")}.</p>` : ""}

    ${d.heritage_count ? `<div class="callout">🌟 ${d.heritage_count} heritage tree${d.heritage_count > 1 ? "s" : ""}</div>` : ""}
    ${safeUrl(extra.url) ? `<p><a href="${esc(safeUrl(extra.url))}" target="_blank" rel="noopener noreferrer">About this heritage road ↗</a></p>` : ""}
    <h3>Tree types</h3>${categoryStack(d.categories, d.tree_count)}
    <h3>Origin</h3>${originStack(native, d.tree_count)}
    <h3>Top species <span class="muted" style="text-transform:none;letter-spacing:0">· tap to filter</span></h3>
    <div id="place-species">${barList(species, d.tree_count, { onclick: true, active: state.placeSpecies })}</div>
    ${fs ? "" : treeSection}
    ${poiSection(d.pois, d.kind === "park" ? "In this park" : "Places here")}
    ${changesSection(d.changes)}
    <div class="actions"><button class="btn" id="share">🔗 Share</button></div>`);
  $("#ps-clear")?.addEventListener("click", async () => {
    state.placeSpecies = null;
    await highlightPlace(d, null);
    renderPlace(d);
  });
  // a species outside the top ten: count its trees here from the place's own list
  if (fs && !fsRow) api(`/api/place/${encodeURIComponent(d.kind)}/${encodeURIComponent(d.slug)}/ids?species=${fs}`).then(({ ids }) => {
    const el = $("#ps-count");
    if (el && state.place === d && state.placeSpecies === fs) el.textContent = `${fmt.format(ids.length)} of ${fmt.format(d.tree_count)} trees here`;
  }).catch(() => {});
  $("#place-species").querySelectorAll("button.bar").forEach((b) => b.addEventListener("click", async () => {
    const id = species[Number(b.dataset.i)].id;
    state.placeSpecies = state.placeSpecies === id ? null : id;
    await highlightPlace(d, state.placeSpecies);
    renderPlace(d);
  }));
  $("#share").addEventListener("click", share);
  wireChangeRows();
  wirePoiRows(d.pois);
  const wp = placeWeatherPoint(d);
  if (wp) showWeather(wp.lat, wp.lng, wp.from);
  loadTreeList(d, 0);
  $("#more").addEventListener("click", () => loadTreeList(d, $("#tree-list").children.length));
}
async function loadTreeList(d, offset) {
  const sp = state.placeSpecies ? `&species=${state.placeSpecies}` : "";
  let r;
  try { r = await api(`/api/place/${encodeURIComponent(d.kind)}/${encodeURIComponent(d.slug)}/trees?limit=25&offset=${offset}${sp}`); }
  catch (e) { return toast(e.message); }
  const ul = $("#tree-list");
  if (!ul) return;
  ul.insertAdjacentHTML("beforeend", r.trees.map((t) => `
    <li><button data-id="${Number(t.id)}"><span>${nameHtml(t.common, t.scientific, { mark: t.ht_no ? " 🌟" : "" })}</span>
      <span class="meta">${dots([t.girth_m ? `${t.girth_m.toFixed(1)} m girth` : "", t.height_band ? `${esc(bandText(t.height_band))} tall` : ""])}</span></button></li>`).join(""));
  ul.querySelectorAll("button:not([data-wired])").forEach((b) => {
    b.dataset.wired = 1;
    b.addEventListener("click", () => openTree(Number(b.dataset.id), true, true));
  });
  const more = $("#more");
  if (more) more.hidden = ul.children.length >= (state.placeSpecies ? Infinity : d.tree_count) || r.trees.length < 25;
}

// ---- species
async function openSpecies(id, fly = true) {
  const seq = ++navSeq;
  openPanel(`<p class="muted">Loading…</p>`, { sheet: "half" });
  let s;
  try { s = await api(`/api/species/${encodeURIComponent(id)}`); }
  catch (e) { return seq === navSeq && openPanel(notFound(e, "This species isn't in the current data: try searching for it.")); }
  if (seq !== navSeq) return;
  state.species = s; state.place = null;
  clearOverlays();
  setUrl({ s: id });
  setHighlight(["==", ["get", "s"], s.id]);
  if (fly) map.flyTo({ center: [103.8198, 1.3521], zoom: 11.3, padding: panelPadding() });
  const placeRows = (rows) => `<ul class="list">${rows.map((r) => `<li><button data-kind="${esc(r.kind)}" data-slug="${esc(r.slug)}">
    <span>${esc(r.name)}</span><span class="meta">${fmt.format(r.n)}</span></button></li>`).join("")}</ul>`;
  const heading = treeHeading(s.common, s.scientific);
  const nativeLabel = s.native === 1 ? "Native to Singapore" : s.native === 0 ? "Non-native" : "Not recorded";
  const sources = [
    s.family_src ? "family" : null,
    s.native_src ? "origin (native range entirely outside Asia)" : null,
  ].filter(Boolean);
  openPanel(`
    <h2>${heading.scientific ? sciHtml(heading.title) : esc(heading.title)}</h2>
    <p class="sub">${dots([heading.common ? esc(heading.common) : "", s.family ? esc(s.family) : ""])}</p>
    <div class="stats">${statTile(fmt.format(s.tree_count), "trees in Singapore")}${statTile(esc(nativeLabel || "—"), "origin")}</div>
    <dl class="kv">
      ${s.growth_form ? `<dt>Growth form</dt><dd>${esc(s.growth_form)}</dd>` : ""}
      ${s.native_distribution ? `<dt>Native range</dt><dd>${esc(s.native_distribution)}</dd>` : ""}
      ${s.conservation_status ? `<dt>Status</dt><dd>${esc(s.conservation_status)}</dd>` : ""}
      ${s.wood_density ? `<dt>Wood density</dt><dd>${Number(s.wood_density).toFixed(2)} g/cm³ <span class="muted">(${s.wood_density_src === "genus" ? "average for its genus" : "this species"})</span></dd>` : ""}
      ${s.aliases?.length ? `<dt>Also called</dt><dd>${esc(s.aliases.slice(0, 8).join(", "))}</dd>` : ""}
    </dl>
    ${sources.length ? `<p class="note">NParks doesn't list this species' ${sources.join(" or ")}; shown from Kew's World Checklist of Vascular Plants.</p>` : ""}
    <div class="actions">
      ${safeUrl(s.ffw_url) ? `<a class="btn" href="${esc(safeUrl(s.ffw_url))}" target="_blank" rel="noopener noreferrer">Flora &amp; Fauna Web ↗</a>` : ""}
      <button class="btn" id="share">🔗 Share</button>
    </div>
    ${s.top_roads?.length ? `<h3>Roads with the most</h3>${placeRows(s.top_roads)}` : ""}
    ${s.top_parks?.length ? `<h3>Parks with the most</h3>${placeRows(s.top_parks)}` : ""}
    ${s.top_planning_areas?.length ? `<h3>Areas with the most</h3>${placeRows(s.top_planning_areas)}` : ""}`);
  $("#share").addEventListener("click", share);
  // a road, park or area with the most of this species opens filtered to it (owner's report, 12 Dec 2026)
  body.querySelectorAll("button[data-kind]").forEach((b) => b.addEventListener("click", () => openPlace(b.dataset.kind, b.dataset.slug, null, true, s.id)));
}

// Why a tree has no carbon estimate (the model only covers ordinary trunks).
const CARBON_SKIP = {
  palm: "the model doesn't cover palms, pandans or bamboo",
  wide: "the recorded girth is wider than any trunk the model covers (often a fig measured around its aerial roots)",
  flag: "the recorded girth and height can't both be right",
};

// ---- tree
async function openTree(id, fly = true, keepContext = false) {
  hideHint();
  let t;
  const seq = ++navSeq;
  // on a slow connection, say so instead of leaving the tap looking ignored
  const slow = setTimeout(() => seq === navSeq && openPanel(`<p class="muted" role="status">Loading tree…</p>`, { sheet: "half" }), 300);
  try { t = await api(`/api/tree/${encodeURIComponent(id)}`); }
  catch (e) { if (seq === navSeq) toast(e.status === 404 ? `Tree ${id} isn't in NParks' current records.` : `Tree ${id}: ${e.message}`); return; }
  finally { clearTimeout(slow); }
  if (seq !== navSeq) return;
  state.tree = t;
  const back = keepContext && (state.place || state.species);
  setUrl({ ...(state.place ? { p: `${state.place.kind}/${state.place.slug}` } : {}), ...(state.species ? { s: state.species.id } : {}), t: id });
  selectPoint([t.lng, t.lat]);
  const s = t.species || {};
  const cat = CATS.find((c) => c.key === t.category) || CATS.at(-1);
  const P = t.places || {};
  const planted = plantedDate(t.date_planted);
  // the scientific name is the heading (NParks officers go by it; owner's choice, 11 Dec 2026), the common name under it
  const heading = treeHeading(s.common, s.scientific);
  // Where the tree is: one tappable row per place (a full-width 44-point target), so the facts above stay compact
  const whereRow = (label, kind, slug, name, meta = "", id = "") => `<li><button data-kind="${kind}" data-slug="${esc(slug)}"${id ? ` id="${id}"` : ""}>
    <span class="w-k">${label}</span><span class="w-v">${dots([esc(name), meta ? `<span class="muted">${meta}</span>` : ""])}</span><span class="chev" aria-hidden="true">›</span></button></li>`;
  const plainRow = (label, value) => `<li><div><span class="w-k">${label}</span><span class="w-v">${esc(value)}</span></div></li>`;
  const where = [
    ...[["Road", "road"], ["Park", "park"], ["Park connector", "pcn"]].filter(([, k]) => P[k])
      .map(([label, k]) => whereRow(label, k, P[k].slug, P[k].name, k === "road" && t.road_dist != null ? `${Math.round(t.road_dist)} m away` : "")),
    ...(t.nature_way ? [plainRow("Nature Way", t.nature_way)] : []),
    ...[["Subzone", "subzone"], ["Planning area", "planning_area"], ["Constituency", "constituency"], ["Heritage road", "heritage_road"]]
      .filter(([, k]) => P[k]).map(([label, k]) => whereRow(label, k, P[k].slug, P[k].name)),
    ...(t.tca ? [hasAreas() ? whereRow("Conservation area", "tca", slugify(t.tca), t.tca, "", "tca-link") : plainRow("Conservation area", t.tca)] : []),
  ];
  const rows = [
    ["Girth", t.girth_m ? `${t.girth_m.toFixed(2)} m <span class="muted">(≈${Math.round((t.girth_m / Math.PI) * 100)} cm diameter)</span>${t.measure_flag ? " ⚠" : ""}` : t.girth_band ? esc(bandText(t.girth_band)) : null],
    ["Height", t.height_band ? `${esc(bandText(t.height_band))}${t.measure_flag ? " ⚠" : ""}` : null],
    // NParks' estimate, not a measurement; one worked out from an impossible planting date (625 from "1400") isn't shown
    // NParks' age 0 isn't shown: it's given to big old trunks and left on trees planted a year or more before (11 Dec 2026)
    ["Age", t.age != null && t.age > 0 && !(t.date_planted && !planted)
      ? `${ageCap() != null && t.age === ageCap() && !planted ? `${ageCap()}+ years` : `~${Number(t.age)} year${Number(t.age) === 1 ? "" : "s"}`} <span class="muted">(NParks' estimate)</span>` : null],
    // may be the day the tree was first recorded rather than planted, so it's said to be NParks' record
    ["Planted", planted ? `${esc(fmtDate(planted))} <span class="muted">(NParks' record)</span>` : null],
    ["Carbon", t.carbon_kg ? `~${tonnes(t.carbon_kg)} <span class="muted">(estimate)</span>` : CARBON_SKIP[t.carbon_skip] ? `<span class="muted">Not estimated: ${CARBON_SKIP[t.carbon_skip]}</span>` : null],
    ["Land use", esc(t.land_use)],
    ["Tree ID", `${Number(t.id)}`],
    ["Record updated", esc(fmtDate(t.last_edited))],
  ].filter(([, v]) => v);
  openPanel(`
    ${back ? `<button class="linkish" id="back">← Back to ${esc(state.place?.name || (state.species ? nameText(state.species.common, state.species.scientific) : "list"))}</button>` : ""}
    <div class="panel-head"><h2>${heading.scientific ? sciHtml(heading.title) : esc(heading.title)}</h2>
    <p class="sub">${dots([heading.common ? esc(heading.common) : "", s.family ? esc(s.family) : ""])}</p></div>
    <p><span class="chip"><span class="dot" style="background:${catColor(cat.key)}"></span>${cat.label}</span>
      ${s.native === 1 ? `<span class="chip">Native</span>` : s.native === 0 ? `<span class="chip" ${s.native_src ? 'title="From Kew\'s World Checklist: native range entirely outside Asia"' : ""}>Non-native${s.native_src ? " ·&nbsp;Kew" : ""}</span>` : ""}
      ${t.incorrect ? `<span class="chip" title="Reported as incorrect on Trees.sg">⚠ Reported</span>` : ""}</p>
    ${t.ht_no ? `<div class="callout">🌟 <b>Heritage Tree ${esc(t.ht_no)}</b>${t.ht_desc ? `<br>${esc(t.ht_desc)}` : ""}${safeUrl(t.ht_url) ? `<br><a href="${esc(safeUrl(t.ht_url))}" target="_blank" rel="noopener noreferrer">Read its story ↗</a>` : ""}</div>` : ""}
    ${t.measure_flag ? `<div class="callout warn">⚠ <b>Possible recording error.</b> The recorded girth (${Number(t.girth_m).toFixed(1)} m) and height (${esc(bandText(t.height_band))}) can't both be right: the trunk would be wider than the tree is plausibly tall. One of them is probably mis-recorded in the source data, so no carbon estimate is shown.</div>` : ""}
    <h3>Details</h3>
    <dl class="kv">${rows.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join("")}</dl>
    ${where.length ? `<h3>Location</h3><ul class="where">${where.join("")}</ul>` : ""}
    ${t.tca ? `<p class="note">${esc(TCA_RULE.replace("Inside a Tree Conservation Area, cutting any tree", "Cutting a tree in this area"))}</p>` : ""}
    <div class="actions">
      ${s.id ? `<button class="btn" id="sp">All ${esc(nameText(s.common, s.scientific))} trees</button>` : ""}
      ${safeUrl(s.ffw_url) ? `<a class="btn" href="${esc(safeUrl(s.ffw_url))}" target="_blank" rel="noopener noreferrer">Flora &amp; Fauna Web ↗</a>` : ""}
      <a class="btn" href="https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${Number(t.lat)},${Number(t.lng)}" target="_blank" rel="noopener noreferrer">Street View ↗</a>
      <button class="btn" id="share">🔗 Share</button>
    </div>
    ${WEATHER_SLOT}
    <p class="note">Carbon is an allometric estimate (Chave et al. 2014) from girth, height band and wood density${s.wood_density ? ` (${Number(s.wood_density).toFixed(2)} g/cm³, ${s.wood_density_src === "genus" ? "the average for its genus" : "for this species"})` : state.meta?.wood_density ? ` (${Number(state.meta.wood_density.default).toFixed(2)} g/cm³, the average across Singapore's trees)` : ""}.</p>`, { sheet: "half" });
  if (fly) map.easeTo({ center: [t.lng, t.lat], zoom: Math.max(map.getZoom(), 18), padding: panelPadding(), duration: 700 });
  showWeather(Number(t.lat), Number(t.lng), "this tree");
  $("#back")?.addEventListener("click", () => state.place ? renderPlace(state.place) : openSpecies(state.species.id, false));
  $("#sp")?.addEventListener("click", () => openSpecies(s.id));
  $("#share").addEventListener("click", share);
  body.querySelectorAll("button[data-kind]").forEach((b) => b.addEventListener("click", () => openPlace(b.dataset.kind, b.dataset.slug)));
}

// ---- near me / near an address
$("#near").addEventListener("click", () => {
  if (!navigator.geolocation) return toast("Location isn't available in this browser");
  toast("Finding trees near you…", 2000);
  navigator.geolocation.getCurrentPosition((pos) => nearby(pos.coords.latitude, pos.coords.longitude),
    () => toast("Couldn't get your location. Check location permission for this site."),
    { enableHighAccuracy: true, timeout: 10000 });
});
map.on("contextmenu", (e) => { hideHint(); nearby(e.lngLat.lat, e.lngLat.lng); }); // right-click (desktop): trees here
// Touch screens have no right-click (and iOS sends no contextmenu): press and hold does the same.
let hold = null, heldAt = 0;
const cancelHold = () => { clearTimeout(hold?.timer); hold = null; };
map.on("touchstart", (e) => {
  cancelHold();
  if (e.originalEvent.touches.length !== 1) return;
  const { lngLat, point } = e;
  hold = { point, timer: setTimeout(() => { hold = null; heldAt = Date.now(); hideHint(); nearby(lngLat.lat, lngLat.lng); }, 600) };
});
map.on("touchmove", (e) => { if (hold && Math.hypot(e.point.x - hold.point.x, e.point.y - hold.point.y) > 10) cancelHold(); });
map.on("touchend", cancelHold);
map.on("touchcancel", cancelHold);

async function nearby(lat, lng, r = 150, label = null) {
  // Privacy: only a position rounded to ~10 m ever leaves the browser.
  lat = Math.round(lat * 1e4) / 1e4; lng = Math.round(lng * 1e4) / 1e4;
  const seq = ++navSeq;
  let d;
  try { d = await api(`/api/near?lat=${lat}&lng=${lng}&r=${r}&limit=60`); }
  catch (e) { return seq === navSeq && toast(e.message); }
  if (seq !== navSeq) return;
  state.place = state.species = null;
  setUrl({ near: `${lat.toFixed(4)},${lng.toFixed(4)},${r}`, n: label?.title || null });
  const circle = Array.from({ length: 65 }, (_, i) => {
    const a = (i / 64) * 2 * Math.PI;
    return [lng + (r / (111320 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a), lat + (r / 111320) * Math.sin(a)];
  });
  map.getSource("near")?.setData({ type: "Feature", geometry: { type: "LineString", coordinates: circle }, properties: {} });
  setHighlight(["in", ["get", "id"], ["literal", d.trees.map((t) => t.id)]]);
  selectPoint(label ? [lng, lat] : null);
  popup?.remove(); showTrail(null); showPois(d.pois);
  const heritageTrees = d.trees.filter((t) => t.ht_no);
  openPanel(`
    <h2>${label ? esc(label.title) : `Trees within ${r} m`}</h2>
    ${label ? `<p class="sub">${dots([label.sub ? esc(label.sub) : "", `trees within ${r} m`])}</p>` : ""}
    <div class="stats">${statTile(fmt.format(d.count), "trees")}${statTile(d.trees.length ? `${Number(d.trees[0].dist_m)} m` : "—", "to the nearest tree")}</div>
    ${WEATHER_SLOT}
    <h3>Species here</h3>${barList(d.species.map((s) => ({ n: s.n, ...("scientific" in s ? { html: nameHtml(s.common, s.scientific) } : { label: s.name }) })), d.count)}
    ${heritageTrees.length ? `<h3>Heritage trees here</h3><ul class="list">${heritageTrees.map((t) => `<li><button data-id="${Number(t.id)}"><span>${nameHtml(t.common, t.scientific, { mark: " 🌟" })}</span>
      <span class="meta">${Number(t.dist_m)} m</span></button></li>`).join("")}</ul>` : ""}
    ${poiSection(d.pois, `Within ${r} m`, true)}
    <h3>Nearest trees</h3>
    <ul class="list">${d.trees.slice(0, 40).map((t) => `<li><button data-id="${Number(t.id)}"><span>${nameHtml(t.common, t.scientific)}</span>
      <span class="meta">${dots([`${Number(t.dist_m)} m`, t.girth_m ? `${t.girth_m.toFixed(1)} m girth` : ""])}</span></button></li>`).join("")}</ul>
    <div class="actions">${[100, 250, 500].filter((x) => x !== r).map((x) => `<button class="btn" data-r="${x}">${x} m</button>`).join("")}
      <button class="btn" id="share">🔗 Share</button></div>`,
    { sheet: "half" });
  map.easeTo({ center: [lng, lat], zoom: r > 300 ? 16.2 : 17.2, padding: panelPadding() });
  body.querySelectorAll("button[data-id]").forEach((b) => b.addEventListener("click", () => openTree(Number(b.dataset.id))));
  body.querySelectorAll("button[data-r]").forEach((b) => b.addEventListener("click", () => nearby(lat, lng, Number(b.dataset.r), label)));
  $("#share").addEventListener("click", share);
  wirePoiRows(d.pois);
  showWeather(lat, lng, "this spot");
}

// ---- points of interest in panels
function residentsNote(extra) {
  if (extra.trees_per_1000_residents != null) {
    return `<p class="note">Per resident: ${fmt.format(extra.residents)} residents in the ${extra.residents_year || METHOD.residents_year} census. Workers, students and visitors aren't counted, so business and industrial areas score high.</p>`;
  }
  if (extra.residents) return `<p class="note">Only ${fmt.format(extra.residents)} residents in the ${extra.residents_year || METHOD.residents_year} census, too few for a per-resident figure.</p>`;
  return "";
}
/** Counts by type, then heritage sites and hawker centres by name (amenities are on the map). */
function poiSection(rows, title, withDistance = false) {
  if (!rows?.length) return "";
  const counts = new Map();
  for (const p of rows) if (p.kind === "amenity") counts.set(p.class, (counts.get(p.class) || 0) + 1);
  const named = rows.filter((p) => p.kind !== "amenity").slice(0, 30);
  const row = (p, i) => `<li><button data-poi="${i}"><span><span class="names"><span class="name">${POI_ICON[p.kind]} ${esc(p.name)}</span><span class="name-sub">${esc(p.class)}</span></span></span>
    <span class="meta">${withDistance ? dots([`${Number(p.dist_m)} m`]) : ""}</span></button></li>`;
  return `<h3>${esc(title)}</h3>
    ${counts.size ? `<div class="poi-counts">${[...counts].sort((a, b) => b[1] - a[1]).map(([c, n]) =>
      `<span class="chip"><span class="dot ring" style="color:${poiColor("amenity")}"></span>${esc(c)} ${fmt.format(n)}</span>`).join("")}</div>` : ""}
    ${named.length ? `<ul class="list">${named.map((p) => row(p, rows.indexOf(p))).join("")}</ul>` : ""}
    <p class="note">Amenities: NParks. Hawker centres: NEA. Historic sites and national monuments: National Heritage Board. Tap a dot on the map for details.</p>`;
}
function wirePoiRows(rows) {
  body.querySelectorAll("button[data-poi]").forEach((b) => b.addEventListener("click", () => {
    const p = rows[Number(b.dataset.poi)];
    const f = { properties: { ...p, description: p.description || "", url: p.url || "" }, geometry: { coordinates: [Number(p.lng), Number(p.lat)] } };
    map.easeTo({ center: f.geometry.coordinates, zoom: Math.max(map.getZoom(), 17), padding: panelPadding(), duration: 600 });
    if (isPhone()) setSheet("peek");
    poiPopup(f);
  }));
}

// ---- which pages show live weather, and for which point (see docs/DECISIONS.md)
// Places are measured from the middle of their bounding box. Long roads get no card: one reading can't
// describe a road several km long. Trails, park connectors and constituencies never do, for the same reason.
const WEATHER_MAX_EXTENT_KM = 3;
const WEATHER_KINDS = { park: "the park", subzone: "the subzone", planning_area: "the area", road: "the road", heritage_road: "the road" };
const bboxKm = (b) => haversineKm(b[1], b[0], b[3], b[2]);
function haversineKm(lat1, lng1, lat2, lng2) {
  const r = Math.PI / 180, a = Math.sin((lat2 - lat1) * r / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin((lng2 - lng1) * r / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}
/** The point a place's weather card is for, or null when it gets none. */
function placeWeatherPoint(d) {
  if (!WEATHER_KINDS[d.kind] || !Array.isArray(d.bbox) || d.bbox.length !== 4) return null;
  if ((d.kind === "road" || d.kind === "heritage_road") && bboxKm(d.bbox) > WEATHER_MAX_EXTENT_KM) return null;
  return { lat: (d.bbox[1] + d.bbox[3]) / 2, lng: (d.bbox[0] + d.bbox[2]) / 2, from: `the middle of ${WEATHER_KINDS[d.kind]}` };
}

// ---- the method's limits, as the live build used them (meta.method); defaults are for builds older than that
const METHOD_DEFAULTS = { road_max_m: 30, trail_max_m: 15, station_radius_m: 250, carbon_max_diameter_cm: 212, min_residents: 1000, residents_year: 2020 };
const METHOD = { ...METHOD_DEFAULTS };
const M = (k) => fmt.format(METHOD[k]);

// ---- live air temperature (NEA): the nearest station's reading, said plainly as such
/**
 * The card's colour, blue (cool) to red (very hot), on Singapore's own scale. From NEA's 2024
 * readings (6.9 million, all stations): under 26 °C is the coolest 5% (rain, small hours), 26-29
 * is a typical night or morning, 29-31 a typical day, 31-33 a hot afternoon, 33 and up the
 * hottest 2%. Only the colour changes; the number is what's shown.
 */
const TEMP_BANDS = [[33, "very-hot"], [31, "hot"], [29, "warm"], [26, "mild"], [-Infinity, "cool"]];
const tempBand = (c) => TEMP_BANDS.find(([min]) => c >= min)[1];
const WEATHER_SLOT = `<div id="weather" class="weather-card" role="group" aria-label="Weather now" hidden></div>`;
const hm = (at) => new Date(at).toLocaleTimeString("en-SG", { ...SG_TIME, hour: "numeric", minute: "2-digit" });
const hour = (at) => new Date(at).toLocaleTimeString("en-SG", { ...SG_TIME, hour: "numeric" });
// The point sent is rounded to 0.001° (about 100 m, for caching and privacy), so distances are shown no finer than that.
const away = (m) => (m >= 950 ? `${(m / 1000).toFixed(1)} km` : m < 100 ? "under 100 m" : `${Math.round(m / 100) * 100} m`);
const wxRow = (k, v, where, cls = "") => `<li class="wx-row ${cls}"><span class="wx-k">${k}</span><span class="wx-v">${v}<span class="wx-src">${where}</span></span></li>`;
/** Fill the weather card with whatever NEA has fresh readings for (the Worker drops stale ones); hidden if none. */
async function showWeather(lat, lng, from = "this spot") {
  const slot = $("#weather");
  if (!slot) return;
  let d;
  try { d = await api(`/api/weather?lat=${lat.toFixed(3)}&lng=${lng.toFixed(3)}`); } catch { return; }
  const el = $("#weather");
  if (!el || el !== slot || !d) return; // the panel changed while waiting: this reading is for another place
  const w = d.reading, alerts = [], rows = [];
  // warnings always show; on phones the other readings fold into a one-line summary (tap for details)
  if (d.lightning) {
    const l = d.lightning, more = l.count > 1 ? `, ${l.count} strikes within 10 km` : "";
    alerts.push(wxRow("⚡ Lightning", `<b>${away(l.dist_m)}${l.dist_m < 100 ? "" : " away"}</b>`, `${esc(hm(l.at))}${l.kind ? ` · ${esc(l.kind.toLowerCase())}` : ""}${more}`, "wx-alert"));
  }
  if (d.rain) rows.push(wxRow("Raining now", `<b>${Number(d.rain.mm)} mm</b> in 5 min`, `${esc(d.rain.station)} rain gauge, ${away(d.rain.dist_m)} · ${esc(hm(d.rain.at))}`));
  if (d.forecast) rows.push(wxRow("Next 2 hours", `<b>${esc(d.forecast.text)}</b>`, `${esc(d.forecast.area)} area, until ${esc(hm(d.forecast.until))}`));
  if (d.heat) rows.push(wxRow("Heat stress", `<b>${esc(d.heat.level)}</b> (WBGT ${Number(d.heat.wbgt).toFixed(1)} °C)`, `${esc(d.heat.station)}, ${away(d.heat.dist_m)} · ${esc(hm(d.heat.at))}`));
  if (d.uv) rows.push(wxRow("UV index", `<b>${Number(d.uv.index)} ${esc(d.uv.level.toLowerCase())}</b>`, `measured at Changi · ${esc(hour(d.uv.at))}`));
  if (d.air) {
    const a = d.air, row = wxRow("Air (PM2.5)", `<b>${Number(a.pm25)} µg/m³ ${esc(a.band.toLowerCase())}</b>`, `NEA ${esc(a.region)} region · ${esc(hour(a.at))}`);
    if (a.advice) alerts.push(row, `<li class="wx-advice"><span></span><span>${esc(a.advice)} <span class="muted">(NEA)</span></span></li>`);
    else rows.push(row);
  }
  if (!w && !rows.length && !alerts.length) return;
  const fold = isPhone() && rows.length > 0;
  let open = false;
  try { open = localStorage.getItem("wx-open") === "1"; } catch { /* private mode */ }
  const summary = [d.rain && "Raining now", d.forecast && `${d.forecast.text} next 2 h`, d.heat && `Heat stress ${d.heat.level.toLowerCase()}`,
    d.uv && `UV ${Number(d.uv.index)}`].filter(Boolean).map(esc).join(" · ");
  const note = `<p class="weather-note">Latest readings from NEA, each from the station, area or region named; distances are from ${esc(from)}. They aren't a measure of how much the trees cool it.</p>`;
  el.dataset.band = w ? tempBand(Number(w.celsius)) : "none";
  el.innerHTML = (w ? `
    <div class="weather-main">
      <svg class="weather-icon" viewBox="0 0 24 24" width="28" height="28" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
        <path d="M14 14.8V5a2 2 0 1 0-4 0v9.8a4 4 0 1 0 4 0z"/><path d="M12 9v7" stroke-width="2.6"/></svg>
      <div class="weather-reading"><span class="weather-temp">${Number(w.celsius).toFixed(1)}<span class="weather-unit">°C</span></span></div>
    </div>
    <div class="weather-where">
      <span>${esc(w.station)} station</span>
      <span class="muted">${away(w.dist_m)}${w.dist_m < 100 ? "" : " away"} · ${esc(hm(w.at))}</span>
    </div>` : "")
    + (alerts.length ? `<ul class="wx-rows wx-alerts">${alerts.join("")}</ul>` : "")
    + (fold ? `<button class="wx-toggle" aria-expanded="${open}" aria-controls="wx-more"><span class="wx-sum">${summary || "More readings"}</span><span class="wx-chev" aria-hidden="true">▾</span></button>` : "")
    + `<div class="wx-more" id="wx-more"${fold && !open ? " hidden" : ""}>${rows.length ? `<ul class="wx-rows">${rows.join("")}</ul>` : ""}${note}</div>`;
  el.querySelector(".wx-toggle")?.addEventListener("click", (e) => {
    const b = e.currentTarget, now = b.getAttribute("aria-expanded") !== "true";
    b.setAttribute("aria-expanded", String(now));
    el.querySelector(".wx-more").hidden = !now;
    try { localStorage.setItem("wx-open", now ? "1" : "0"); } catch { /* private mode */ } // remembered for the next card
  });
  el.hidden = false;
}

// ---- changes: trees added to / no longer in NParks' records
const changeRow = (c) => `<li><button data-change="${c.change === "added" ? "added" : "removed"}" data-id="${Number(c.tree_id)}" data-lng="${Number(c.lng)}" data-lat="${Number(c.lat)}">
  <span><span class="delta ${c.change === "added" ? "plus" : "minus"}">${c.change === "added" ? "+" : "−"}</span> ${nameHtml(c.common, c.scientific, { more: [c.place] })}</span>
  <span class="meta">${dots([c.girth_m ? `${Number(c.girth_m).toFixed(1)} m girth` : "", esc(fmtDate(c.seen))])}</span></button></li>`;
const CHANGE_NOTE = `<p class="note">Compared with NParks' records at each update. A tree that's no longer listed isn't always felled; it may have been re-recorded.</p>`;
function changesSection(rows) {
  if (!rows) return ""; // not tracked for this kind of place
  const added = rows.filter((c) => c.change === "added").length, removed = rows.length - added;
  // Say "none" only once updates have actually been compared; before that, nothing is known.
  if (!rows.length) return `<h3>Recent changes</h3><p class="muted">${state.meta?.changes && !state.meta.changes.skipped
    ? "No trees added or removed here in recent updates."
    : "Not tracked yet. TreeNerd lists added and removed trees from its next data update."}</p>`;
  return `<h3>Recent changes</h3>
    <p><span class="delta plus">+${fmt.format(added)}</span> added · <span class="delta minus">−${fmt.format(removed)}</span> no longer listed</p>
    <details class="changes"><summary>Show them</summary><ul class="list">${rows.slice(0, 100).map(changeRow).join("")}</ul>${CHANGE_NOTE}</details>`;
}
function wireChangeRows() {
  body.querySelectorAll("button[data-change]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.change === "added") return openTree(Number(b.dataset.id), true, true);
    const at = [Number(b.dataset.lng), Number(b.dataset.lat)]; // the tree is gone: show where it stood
    if (!at.every(Number.isFinite)) return;
    selectPoint(at);
    map.easeTo({ center: at, zoom: Math.max(map.getZoom(), 18), padding: panelPadding(), duration: 700 });
    if (isPhone()) setSheet("peek");
  }));
}
async function openChanges() {
  const seq = ++navSeq;
  openPanel(`<p class="muted" role="status">Loading…</p>`, { sheet: "half" });
  let d;
  try { d = await api("/api/changes"); }
  catch (e) { return seq === navSeq && openPanel(`<h2>Recent changes</h2><p class="muted">${esc(e.message)}</p>`); }
  if (seq !== navSeq) return;
  state.place = state.species = null;
  setHighlight(null); selectPoint(null); clearOverlays();
  setUrl({ top: "changes" });
  const byBuild = new Map();
  for (const b of d.builds) {
    const row = byBuild.get(b.seen) || { seen: b.seen, since: b.since, added: 0, removed: 0 };
    row[b.change === "added" ? "added" : "removed"] = b.n;
    byBuild.set(b.seen, row);
  }
  openPanel(`
    <h2>Recent changes</h2>
    <p class="sub">Trees added to, or no longer in, NParks' records</p>
    ${byBuild.size ? `<ul class="list plain">${[...byBuild.values()].map((b) => `<li><span>${esc(fmtDate(b.seen))} update${b.since ? ` <span class="muted">· since ${esc(fmtDate(b.since))}</span>` : ""}</span>
        <span class="meta"><span class="delta plus">+${fmt.format(b.added)}</span> · <span class="delta minus">−${fmt.format(b.removed)}</span></span></li>`).join("")}</ul>
      <h3>Latest</h3><ul class="list">${d.trees.slice(0, 150).map(changeRow).join("")}</ul>${CHANGE_NOTE}`
    : `<p class="muted">Nothing yet. TreeNerd compares NParks' records at every update, so changes will appear here after the next one.</p>`}
    <div class="actions"><button class="btn" id="share">🔗 Share</button></div>`, { sheet: "half" });
  wireChangeRows();
  $("#share").addEventListener("click", share);
}

// ---- rankings
const TOP_KINDS = [["road", "Roads"], ["park", "Parks"], ["trail", "Trails"], ["planning_area", "Areas"], ["subzone", "Subzones"],
  ["constituency", "Constituencies"], ["tree", "Widest trunks"]];
const TOP_BYS = [["trees", "Most trees"], ["species", "Most species"], ["carbon", "Most carbon"],
  ["per_km", "Most per km"], ["per_resident", "Most per resident"]];
const TOP_ONLY = { per_km: ["trail"], per_resident: ["planning_area", "subzone"] };
const bysFor = (kind) => TOP_BYS.filter(([b]) => (!TOP_ONLY[b] || TOP_ONLY[b].includes(kind)) && (b !== "per_resident" || hasResidents()));
const topKinds = () => TOP_KINDS.filter(([k]) => k !== "trail" || hasTrails());
async function openTop(kind = "road", by = "trees") {
  if (!topKinds().some(([k]) => k === kind)) kind = "road";
  if (!bysFor(kind).some(([b]) => b === by)) by = "trees";
  const seq = ++navSeq;
  openPanel(`<p class="muted" role="status">Loading…</p>`, { sheet: "half" });
  let d;
  try { d = await api(`/api/top?kind=${kind}${kind === "tree" ? "" : `&by=${by}`}`); }
  catch (e) { return seq === navSeq && openPanel(`<h2>Rankings</h2><p class="muted">${esc(e.message)}</p>`); }
  if (seq !== navSeq) return;
  const n = (kind === "tree" ? d.trees : d.places).length; // how many are listed, not how many were asked for
  state.place = state.species = null;
  setHighlight(null); selectPoint(null); clearOverlays();
  setUrl({ top: kind === "tree" ? "tree" : `${kind}:${by}` });
  const chips = (list, on, attr) => `<div class="chips">${list.map(([k, label]) =>
    `<button class="chip-btn${k === on ? " on" : ""}" data-${attr}="${k}" aria-pressed="${k === on}">${label}</button>`).join("")}</div>`;
  const value = (r) => ({
    carbon: tonnes(r.carbon_kg), species: `${fmt.format(r.species_count)} species`, trees: `${fmt.format(r.tree_count)} trees`,
    per_km: `${fmt.format(r.extra?.trees_per_km)} per km`, per_resident: `${fmt.format(r.extra?.trees_per_1000_residents)} per 1,000`,
  }[by]);
  openPanel(`
    <h2>${kind === "tree" ? "Widest tree trunks" : `${esc(TOP_KINDS.find(([k]) => k === kind)[1])}: ${esc(TOP_BYS.find(([b]) => b === by)[1].toLowerCase())}`}</h2>
    <p class="sub">${kind === "tree" ? "By recorded girth. Figs and clumping palms are measured around the whole clump."
      : by === "carbon" ? `Top ${n} in Singapore, by estimated carbon`
      : by === "per_resident" ? `Top ${n}, trees per 1,000 residents (${METHOD.residents_year} census). Areas with under ${M("min_residents")} residents are left out.`
      : by === "per_km" ? `Top ${n}, trees within ${M("trail_max_m")} m per km of route` : `Top ${n} in Singapore`}</p>
    ${chips(topKinds(), kind, "kind")}
    ${kind === "tree" ? "" : chips(bysFor(kind), by, "by")}
    ${(kind === "tree" ? d.trees : d.places).length ? "" : `<p class="muted">Nothing to rank yet.</p>`}
    <ol class="list ranked">${kind === "tree"
      ? d.trees.map((t) => `<li><button data-id="${Number(t.id)}"><span>${nameHtml(t.common, t.scientific, { mark: t.ht_no ? " 🌟" : "", more: [t.place] })}</span>
          <span class="meta">${Number(t.girth_m).toFixed(1)} m girth</span></button></li>`).join("")
      : d.places.map((r) => `<li><button data-kind="${esc(r.kind)}" data-slug="${esc(r.slug)}"><span>${esc(r.name)}</span>
          <span class="meta">${value(r)}</span></button></li>`).join("")}</ol>
    <div class="actions"><button class="btn" id="share">🔗 Share</button></div>`, { sheet: "half" });
  body.querySelectorAll("button[data-kind].chip-btn").forEach((b) => b.addEventListener("click", () => openTop(b.dataset.kind, bysFor(b.dataset.kind).some(([x]) => x === by) ? by : "trees")));
  body.querySelectorAll("button[data-by]").forEach((b) => b.addEventListener("click", () => openTop(kind, b.dataset.by)));
  body.querySelectorAll(".ranked button[data-kind]").forEach((b) => b.addEventListener("click", () => openPlace(b.dataset.kind, b.dataset.slug)));
  body.querySelectorAll(".ranked button[data-id]").forEach((b) => b.addEventListener("click", () => openTree(Number(b.dataset.id))));
  $("#share").addEventListener("click", share);
}

// ---- about
const TELEGRAM = "https://t.me/treenerd";
$("#about").addEventListener("click", () => {
  const m = state.meta || {};
  navSeq++;
  state.place = state.species = null;
  openPanel(`
    <h2>About TreeNerd</h2>
    <div class="prose">
      <p>Explore ${m.tree_count ? `the ${fmt.format(m.tree_count)} trees NParks records in Singapore` : "the trees NParks records in Singapore"} by road, park, area, address or species. Forest trees, such as those in the nature reserves, aren't recorded one by one, so they aren't included.</p>
      <h3>Data</h3>
      <ul>
        <li>Trees: <a href="https://treessg.nparks.gov.sg" target="_blank" rel="noopener noreferrer">Trees.sg</a> © National Parks Board${m.source_last_edit ? `, last changed ${esc(fmtDate(m.source_last_edit))}` : ""}</li>
        <li>Boundaries, parks and heritage data: <a href="https://data.gov.sg" target="_blank" rel="noopener noreferrer">data.gov.sg</a> (Singapore Open Data Licence)</li>
        <li>Roads © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors (ODbL)</li>
        <li>Basemap and address search: <a href="https://www.onemap.gov.sg" target="_blank" rel="noopener noreferrer">OneMap</a> © Singapore Land Authority</li>
        <li>Missing species families and origins: <a href="https://powo.science.kew.org/about-wcvp" target="_blank" rel="noopener noreferrer">World Checklist of Vascular Plants</a>, Royal Botanic Gardens, Kew (CC BY 4.0)</li>
        <li>Trails: NParks park connector routes; cycling paths: Land Transport Authority, via data.gov.sg</li>
        <li>Park amenities: NParks. Hawker centres and live air temperature: National Environment Agency. Historic sites and national monuments: National Heritage Board. Road descriptions: National Library Board. Residents: Census of Population ${METHOD.residents_year}, Department of Statistics. All via data.gov.sg (Singapore Open Data Licence).</li>
        <li>Wood density: <a href="https://doi.org/10.5281/zenodo.16919509" target="_blank" rel="noopener noreferrer">Global Wood Density Database v.2</a>, Fischer et al. 2026 (CC BY 4.0)</li>
        <li>MRT and LRT stations: Land Transport Authority, via data.gov.sg</li>
      </ul>
      ${m.built_at ? `<p class="muted">TreeNerd data updated ${esc(fmtDate(m.built_at))}. ${state.stale ? "An update is overdue, so recent changes by NParks aren't shown yet." : "It refreshes every week."}</p>` : ""}
      <h3>How it's worked out</h3>
      <ul>
        <li><b>Roads</b> are matched to the nearest named road within ${M("road_max_m")} m. A park tree that close to a road counts for both, so it appears on the road's page and the park's.</li>
        <li><b>Carbon</b> is an estimate from girth, height and the species' wood density (Chave et al. 2014), not a measurement. It isn't estimated for palms, pandans and bamboo, for trunks recorded as wider than ${(METHOD.carbon_max_diameter_cm / 100).toFixed(1)} m across, which the model doesn't cover, or for trees whose girth and height can't both be right.</li>
        <li><b>Changes</b> come from comparing NParks' records at each update. A tree that's no longer listed isn't always felled.</li>
        <li><b>Trails</b> count the trees NParks records within ${M("trail_max_m")} m of the route. Nature reserve trails aren't listed, because forest trees aren't recorded one by one.</li>
        <li><b>Trees per resident</b> uses the ${METHOD.residents_year} census, which counts residents only. Areas with under ${M("min_residents")} residents get no figure.</li>
        <li><b>Weather</b> appears on trees, parks, areas, subzones, roads up to ${WEATHER_MAX_EXTENT_KM} km across, and around any spot. It comes live from NEA, and each reading names where it's from. For a place, distances are measured from the middle of the box that contains it, which for an irregular shape can lie just outside it. Air temperature and heat stress are from the nearest station, rain from the nearest rain gauge (shown only while it records rain), and the 2-hour forecast is for the nearest of NEA's forecast areas. Lightning is shown when NEA records a strike within 10 km in the last 15 minutes. The UV index is NEA's single reading for Singapore, measured at Changi. PM2.5 is the 1-hour reading for the nearest of NEA's regions (north, south, east, west, central), with NEA's band and advice. Old readings aren't shown. None of this measures how much trees cool a place.</li>
        <li><b>Nature reserves</b> are the four gazetted reserves (Central Catchment, Bukit Timah, Sungei Buloh and Labrador), with their legal boundaries from NParks' Nature Reserves Gazette. NParks: they "safeguard Singapore's ecosystems and are conserved under the Parks and Trees Act".</li>
        <li><b>Park paths</b> are the paths NParks maps in each park (open to walking), with how much allows cycling, boardwalks and whether any have stairs. A path belongs to the park its midpoint is in. They don't say whether a path suits wheelchairs: NParks' data doesn't define that.</li>
        <li><b>Tree Conservation Areas</b> are NParks' two gazetted areas (Central and Changi), with boundaries from NParks. ${esc(TCA_RULE)} The rule covers private land too, but most private trees aren't in NParks' records, so they aren't on this map. The site doesn't say whether a particular tree needs approval: NParks' records don't say at what height each girth was measured.</li>
        <li><b>The "Conservation" tree type</b> is NParks' own layer of "conservation trees". NParks doesn't publish what it covers; most of these trees are in nature parks and reserves. It isn't the same as the Tree Conservation Areas: most trees in those areas are street, park or Botanic Gardens trees.</li>
        <li><b>Heights</b> are published in 3 m bands.</li>
        <li><b>Age</b> is NParks' estimate, not a measurement. ${ageCap() != null ? `NParks began plotting trees about ${ageCap()} years ago, so a tree it already had is listed as ${ageCap()}, shown here as "${ageCap()}+".` : "Trees NParks already had when it began plotting are all listed at the same age, so for them it means that age or more."} A planting date is as NParks records it, and may be the day the tree was recorded rather than planted. Dates before 1822 or in the future are errors, so they aren't shown, and neither are ages worked out from them. An age of 0 isn't shown either: NParks gives it to trees with large trunks, and keeps it on trees planted more than a year earlier.</li>
        <li><b>Names</b> are NParks'. Species are named by their scientific name first, as NParks officers do, with the common name after it. Where NParks records "Tree", "Palm" or "Unknown" instead of a common name, only the scientific name is shown; "Wild Species" (a tree whose species wasn't identified) is shown as "Species not identified", and a genus alone (such as "Vitex Species") as "Vitex sp.".</li>
        <li><b>Origin</b> comes from NParks. Where NParks has none, a species is marked non-native only if Kew records its whole native range outside Asia; otherwise it stays unknown rather than guessed.</li>
      </ul>
      <h3>Feedback</h3>
      <p>Ideas, bugs or questions? Join our Telegram channel.</p>
      <div class="actions"><a class="btn" href="${TELEGRAM}" target="_blank" rel="noopener noreferrer">💬 Join on Telegram</a></div>
      <p class="muted">TreeNerd is an independent project and isn't affiliated with NParks or any government agency.
        To report a problem with a tree itself, such as a wrong species or a felled tree, contact NParks.</p>
    </div>`, { sheet: "half" });
});

async function share() {
  const url = location.href;
  try {
    if (navigator.share) await navigator.share({ title: document.title, url });
    else { await navigator.clipboard.writeText(url); toast("Link copied"); }
  } catch { /* cancelled */ }
}

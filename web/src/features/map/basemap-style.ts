import { type Flavor, layers, namedFlavor } from "@protomaps/basemaps";
import { LayerSpecification, StyleSpecification } from "maplibre-gl";
import { basemapArchiveUrl, basemapSourceUrl } from "./basemap-archive.ts";
import { MAP_ATTRIBUTION } from "./map-attribution.ts";

const PROTOMAPS_SOURCE_ID = "protomaps";
const PROTOMAPS_ASSETS_BASE = "https://protomaps.github.io/basemaps-assets";
const PMTILES_MAX_ZOOM = 15;
// The basemap file holds no buildings, no POIs but stations, and only the
// landuse kinds the landuse layers draw (scripts/extract-basemap.mjs); drawing
// more of them needs a new basemap file.
const EXCLUDED_LAYER_ID_PATTERNS = [
  /^address_/u,
  /^buildings/u,
  /^roads_oneway/u,
  /^roads_shields/u,
  /^roads_labels_minor/u,
  /^roads_tunnels_/u,
  /^roads_bridges_/u,
  /^roads_.*_casing/u,
  /^water_waterway_label/u,
  /^earth_label_islands/u,
  /^landcover/u,
  /^landuse_(hospital|industrial|school|zoo|aerodrome|pedestrian|pier|runway)$/u,
];

function isLightweightLayer(layer: LayerSpecification) {
  return !EXCLUDED_LAYER_ID_PATTERNS.some((pattern) => pattern.test(layer.id));
}

function keepTransitStations(layer: LayerSpecification): LayerSpecification {
  if (layer.id !== "pois" || layer.type !== "symbol") {
    return layer;
  }

  return {
    ...layer,
    filter: [
      "all",
      ["==", ["get", "kind"], "station"],
      [">=", ["zoom"], ["+", ["get", "min_zoom"], 0]],
    ],
  } as LayerSpecification;
}

const WARM_WASHI_FLAVOR: Flavor = {
  ...namedFlavor("light"),
  background: "#f1ebe0",
  earth: "#f1ebe0",
  park_a: "#dce2cc",
  park_b: "#d5ddc3",
  wood_a: "#d5ddc3",
  wood_b: "#cdd7b8",
  scrub_a: "#e3e5d2",
  scrub_b: "#dde0cb",
  water: "#c8d7dc",
  buildings: "#e9e0d0",
  other: "#faf6ec",
  minor_service: "#f7f1e5",
  minor_a: "#faf6ec",
  minor_b: "#faf6ec",
  link: "#f9f3e6",
  major: "#fffdf7",
  highway: "#f6e7c8",
  railway: "#bfb5a6",
  boundaries: "#cfc4b2",
  roads_label_major: "#5c5145",
  roads_label_major_halo: "#faf6ec",
  roads_label_minor: "#786b5c",
  roads_label_minor_halo: "#faf6ec",
  subplace_label: "#6b5e52",
  subplace_label_halo: "#faf6ec",
  city_label: "#3a322c",
  city_label_halo: "#faf6ec",
  state_label: "#5c5145",
  state_label_halo: "#faf6ec",
  country_label: "#3a322c",
};

// The same warm ground as the light flavor in sumi tones, with washi-colored labels.
const SUMI_FLAVOR: Flavor = {
  ...namedFlavor("dark"),
  background: "#1f1b17",
  earth: "#1f1b17",
  park_a: "#262b1f",
  park_b: "#2a3022",
  wood_a: "#2a3022",
  wood_b: "#2e3524",
  scrub_a: "#25281f",
  scrub_b: "#282b21",
  water: "#1c2a30",
  buildings: "#2a2520",
  other: "#2e2924",
  minor_service: "#2b2621",
  minor_a: "#332d27",
  minor_b: "#332d27",
  link: "#38312b",
  major: "#3f3730",
  highway: "#4d4131",
  railway: "#5c5246",
  boundaries: "#4f463c",
  roads_label_major: "#cbbfab",
  roads_label_major_halo: "#1f1b17",
  roads_label_minor: "#a99d8b",
  roads_label_minor_halo: "#1f1b17",
  subplace_label: "#b3a795",
  subplace_label_halo: "#1f1b17",
  city_label: "#e3d9c7",
  city_label_halo: "#1f1b17",
  state_label: "#cbbfab",
  state_label_halo: "#1f1b17",
  country_label: "#e3d9c7",
};

export type ColorMode = "light" | "dark";

export function createBasemapStyle(
  colorMode: ColorMode = "light",
): StyleSpecification {
  const archive = basemapArchiveUrl();
  if (archive) {
    return {
      version: 8,
      glyphs: `${PROTOMAPS_ASSETS_BASE}/fonts/{fontstack}/{range}.pbf`,
      sprite: `${PROTOMAPS_ASSETS_BASE}/sprites/v4/${colorMode}`,
      sources: {
        [PROTOMAPS_SOURCE_ID]: {
          type: "vector",
          url: basemapSourceUrl(archive),
          maxzoom: PMTILES_MAX_ZOOM,
          attribution: MAP_ATTRIBUTION,
        },
      },
      layers: layers(
        PROTOMAPS_SOURCE_ID,
        colorMode === "dark" ? SUMI_FLAVOR : WARM_WASHI_FLAVOR,
        {
          lang: "ja",
        },
      )
        .filter(isLightweightLayer)
        .map(keepTransitStations),
    };
  }

  if (!import.meta.env.DEV || import.meta.env.MODE === "e2e") {
    return {
      version: 8,
      sources: {},
      layers: [
        {
          id: "background",
          type: "background",
          paint: {
            "background-color": colorMode === "dark" ? "#1f1b17" : "#f5efe6",
          },
        },
      ],
      glyphs: "https://fonts.openmaptiles.org/{fontstack}/{range}.pbf",
    };
  }

  return {
    version: 8,
    sources: {
      osm: {
        type: "raster",
        tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
        tileSize: 256,
      },
    },
    layers: [
      {
        id: "osm",
        type: "raster",
        source: "osm",
        minzoom: 0,
        maxzoom: 24,
      },
    ],
    glyphs: "https://fonts.openmaptiles.org/{fontstack}/{range}.pbf",
  };
}

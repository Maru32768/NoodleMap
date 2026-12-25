import { type Flavor, layers, namedFlavor } from "@protomaps/basemaps";
import { LayerSpecification, StyleSpecification } from "maplibre-gl";

const PROTOMAPS_SOURCE_ID = "protomaps";
const PMTILES_PROTOCOL_PREFIX = "pmtiles://";
const PROTOMAPS_ASSETS_BASE = "https://protomaps.github.io/basemaps-assets";
const PMTILES_MAX_ZOOM = 15;
const MAP_ATTRIBUTION =
  '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a> | <a href="https://protomaps.com">Protomaps</a> | 店舗の位置:<a href="https://geocode.csis.u-tokyo.ac.jp/">CSISシンプルジオコーディング実験(街区レベル位置参照情報)</a>による(<a href="https://maps.gsi.go.jp/">国土地理院</a>の住所検索を利用)';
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

function toPmTilesUrl(url: string) {
  return url.startsWith(PMTILES_PROTOCOL_PREFIX)
    ? url
    : `${PMTILES_PROTOCOL_PREFIX}${url}`;
}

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

export function createBasemapStyle(): StyleSpecification {
  const pmTilesUrl = import.meta.env.VITE_BASEMAP_PMTILES_URL?.trim();
  if (pmTilesUrl) {
    return {
      version: 8,
      glyphs: `${PROTOMAPS_ASSETS_BASE}/fonts/{fontstack}/{range}.pbf`,
      sprite: `${PROTOMAPS_ASSETS_BASE}/sprites/v4/light`,
      sources: {
        [PROTOMAPS_SOURCE_ID]: {
          type: "vector",
          url: toPmTilesUrl(pmTilesUrl),
          maxzoom: PMTILES_MAX_ZOOM,
          attribution: MAP_ATTRIBUTION,
        },
      },
      layers: layers(PROTOMAPS_SOURCE_ID, WARM_WASHI_FLAVOR, {
        lang: "ja",
      })
        .filter(isLightweightLayer)
        .map(keepTransitStations),
    };
  }

  if (!import.meta.env.DEV) {
    return {
      version: 8,
      sources: {},
      layers: [
        {
          id: "background",
          type: "background",
          paint: {
            "background-color": "#f5efe6",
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

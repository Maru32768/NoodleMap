import type { ColorMode } from "@/features/map/basemap-style.ts";
import { buildNearestKmMap } from "@/features/map/nearest-km.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { NM_COLORS } from "@/theme.ts";
import type {
  ExpressionSpecification,
  FilterSpecification,
  MapLayerMouseEvent,
  Map as MapLibreMap,
  StyleSpecification,
  SymbolLayerSpecification,
} from "maplibre-gl";
import type { HoveredPin } from "./hover-pin-overlay.ts";
import {
  DRAFT_IMAGE_ID,
  getPinImageId,
  PIN_COLORS,
  PIN_HOVER_SCALE,
} from "./shop-pin-images.ts";

const SHOPS_SOURCE_ID = "shops";
export const SHOP_PINS_LAYER_ID = "shop-pins";
const SHOP_LABELS_LAYER_ID = "shop-labels";
const SHOP_LABELS_HOVERED_LAYER_ID = "shop-labels-hovered";
const SHOP_SELECTED_LAYER_ID = "shop-selected";
const DRAFT_SOURCE_ID = "draft-shop";
const DRAFT_LAYER_ID = "draft-shop-pin";
const USER_LOCATION_SOURCE_ID = "user-location";
const USER_LOCATION_HALO_LAYER_ID = "user-location-halo";
const USER_LOCATION_DOT_LAYER_ID = "user-location-dot";

const SHOPS_SOURCE_UPDATE_DEBOUNCE_MS = 150;

const LABEL_SIZE = 12;
const LABEL_OFFSET_EM: [number, number] = [-1.5, -1.6];

// Every name is laid out at both sizes once, so a hover only switches which one is drawn. A filter or a size per shop would send the whole source back through layout on each hover.
function labelOpacity(enlarged: boolean): ExpressionSpecification {
  return [
    "case",
    ["boolean", ["feature-state", "hovered"], false],
    enlarged ? 1 : 0,
    enlarged ? 0 : 1,
  ];
}

export type MapPoint = { lat: number; lng: number };

export function toShopsGeoJson(shops: Shop[]) {
  const nearestKmMap = buildNearestKmMap(shops);
  const features = shops.map((shop) => {
    const nearestKm = nearestKmMap.get(shop.id) ?? 99;
    const state =
      shop.lifecycleStatus === "closed"
        ? "closed"
        : shop.eatenStatus === "eaten"
          ? "eaten"
          : "wish";
    const accent =
      state === "eaten"
        ? shop.favorite
        : state === "wish" && shop.wishLevel === "high";
    const paused = shop.closureStatus === "temporarilyClosed";
    const sortKey =
      state === "closed" ? -100 : (shop.rate ?? 0) + (accent ? 100 : 0);

    return {
      type: "Feature" as const,
      id: shop.id,
      properties: {
        id: shop.id,
        name: shop.name,
        nearestKm,
        catType: shop.category,
        state,
        accent,
        sortKey,
        icon: getPinImageId(state, shop.category, accent, paused),
      },
      geometry: {
        type: "Point" as const,
        coordinates: [shop.lng, shop.lat],
      },
    };
  });
  // Pre-sort once so MapLibre paints higher-priority pins on top without per-frame
  // symbol-sort-key bucket partitioning during pan/zoom placement.
  features.sort((a, b) => a.properties.sortKey - b.properties.sortKey);
  return {
    type: "FeatureCollection" as const,
    features,
  };
}

export function toPointGeoJson(point: MapPoint | null) {
  return {
    type: "FeatureCollection" as const,
    features: point
      ? [
          {
            type: "Feature" as const,
            properties: {},
            geometry: {
              type: "Point" as const,
              coordinates: [point.lng, point.lat],
            },
          },
        ]
      : [],
  };
}

export function selectedShopFilter(
  selectedId: string | null,
): FilterSpecification {
  return ["==", ["get", "id"], selectedId ?? ""];
}

const CUSTOM_SOURCE_IDS = [
  SHOPS_SOURCE_ID,
  DRAFT_SOURCE_ID,
  USER_LOCATION_SOURCE_ID,
];

function shopLabelPaint(
  colorMode: ColorMode,
): SymbolLayerSpecification["paint"] {
  const dark = colorMode === "dark";
  const mode = dark ? "_dark" : "_light";
  return {
    "text-color": [
      "case",
      ["==", ["get", "state"], "closed"],
      NM_COLORS.sysClosed[mode],
      ["==", ["get", "catType"], "udon"],
      NM_COLORS.kinchaDeep[mode],
      dark ? NM_COLORS.shu._dark : PIN_COLORS.ramen,
    ],
    "text-halo-color": dark ? "rgba(29,26,22,0.92)" : "rgba(255,255,255,0.92)",
    "text-halo-width": 1.5,
  };
}

// setStyle drops what the next style lacks; this keeps the pins, their data and the selection across a color mode switch.
export function keepShopLayers(
  previous: StyleSpecification,
  next: StyleSpecification,
  colorMode: ColorMode,
): StyleSpecification {
  const sources = { ...next.sources };
  for (const id of CUSTOM_SOURCE_IDS) {
    const source = previous.sources[id];
    if (source) {
      sources[id] = source;
    }
  }
  const custom = previous.layers
    .filter(
      (layer) => "source" in layer && CUSTOM_SOURCE_IDS.includes(layer.source),
    )
    .map((layer) =>
      (layer.id === SHOP_LABELS_LAYER_ID ||
        layer.id === SHOP_LABELS_HOVERED_LAYER_ID) &&
      layer.type === "symbol"
        ? { ...layer, paint: { ...layer.paint, ...shopLabelPaint(colorMode) } }
        : layer,
    );
  return { ...next, sources, layers: [...next.layers, ...custom] };
}

function addShopLayers(
  map: MapLibreMap,
  initialSelectedId: string | null,
  colorMode: ColorMode,
) {
  map.addLayer({
    id: SHOP_SELECTED_LAYER_ID,
    type: "circle",
    source: SHOPS_SOURCE_ID,
    filter: selectedShopFilter(initialSelectedId),
    paint: {
      "circle-color": "rgba(181,74,60,0.18)",
      "circle-radius": 23,
      "circle-stroke-color": "#f6b552",
      "circle-stroke-width": 3,
      "circle-translate": [0, -18],
    },
  });

  map.addLayer({
    id: SHOP_PINS_LAYER_ID,
    type: "symbol",
    source: SHOPS_SOURCE_ID,
    layout: {
      "icon-image": ["get", "icon"],
      "icon-anchor": "bottom",
      "icon-size": 1,
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
      // Keep the pre-sorted GeoJSON feature order instead of MapLibre's default
      // viewport-y sort so accent pins always paint above normal/closed pins.
      "symbol-z-order": "source",
    },
  });

  const labels: SymbolLayerSpecification = {
    id: SHOP_LABELS_LAYER_ID,
    type: "symbol",
    source: SHOPS_SOURCE_ID,
    minzoom: 9,
    layout: {
      "text-field": [
        "step",
        ["zoom"],
        "",
        9,
        [
          "case",
          [">", ["to-number", ["get", "nearestKm"], 0], 4.8],
          ["get", "name"],
          "",
        ],
        10,
        [
          "case",
          [">", ["to-number", ["get", "nearestKm"], 0], 1.6],
          ["get", "name"],
          "",
        ],
        11,
        [
          "case",
          [">", ["to-number", ["get", "nearestKm"], 0], 0.8],
          ["get", "name"],
          "",
        ],
        13,
        [
          "case",
          [">", ["to-number", ["get", "nearestKm"], 0], 0.4],
          ["get", "name"],
          "",
        ],
        14,
        ["get", "name"],
      ],
      "text-font": ["Noto Sans Regular"],
      "text-size": LABEL_SIZE,
      "text-anchor": "right",
      "text-offset": LABEL_OFFSET_EM,
      "text-max-width": 8,
      "text-allow-overlap": false,
      "text-ignore-placement": false,
    },
    paint: {
      ...shopLabelPaint(colorMode),
      "text-opacity": labelOpacity(false),
    },
  };
  map.addLayer(labels);
  // A touch screen does not hover, so it skips laying out every name a second time.
  if (window.matchMedia("(hover: hover)").matches) {
    map.addLayer({
      ...labels,
      id: SHOP_LABELS_HOVERED_LAYER_ID,
      layout: {
        ...labels.layout,
        // The offset is in ems, so the name grows about its pin's foot, as the pin does.
        "text-size": LABEL_SIZE * PIN_HOVER_SCALE,
        "text-allow-overlap": true,
        "text-ignore-placement": true,
      },
      paint: {
        ...shopLabelPaint(colorMode),
        "text-opacity": labelOpacity(true),
      },
    });
  }
}

function addDraftLayer(map: MapLibreMap) {
  map.addLayer({
    id: DRAFT_LAYER_ID,
    type: "symbol",
    source: DRAFT_SOURCE_ID,
    layout: {
      "icon-image": DRAFT_IMAGE_ID,
      "icon-anchor": "bottom",
      "icon-size": 1,
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
  });
}

function addUserLocationLayers(map: MapLibreMap) {
  map.addLayer({
    id: USER_LOCATION_HALO_LAYER_ID,
    type: "circle",
    source: USER_LOCATION_SOURCE_ID,
    paint: {
      "circle-color": "rgba(26, 115, 232, 0.18)",
      "circle-radius": 17,
      "circle-stroke-color": "rgba(255,255,255,0.75)",
      "circle-stroke-width": 1,
    },
  });

  map.addLayer({
    id: USER_LOCATION_DOT_LAYER_ID,
    type: "circle",
    source: USER_LOCATION_SOURCE_ID,
    paint: {
      "circle-color": "#1a73e8",
      "circle-radius": 8,
      "circle-stroke-color": "#fff",
      "circle-stroke-width": 3,
    },
  });
}

export function createShopLayersController(
  map: MapLibreMap,
  onPinClick: (id: string, latlng?: [number, number]) => void,
  onShopsApplied?: () => void,
) {
  let ready = false;
  let disposed = false;
  let appliedShopCount = 0;
  let shopsTimer: number | null = null;
  let latestShops: Shop[] = [];
  let latestDraft: MapPoint | null = null;
  let latestUserLocation: MapPoint | null = null;
  let latestSelectedId: string | null = null;
  let enlargedNameId: string | null = null;

  const setGeoJsonData = (
    sourceId: string,
    data: ReturnType<typeof toShopsGeoJson> | ReturnType<typeof toPointGeoJson>,
  ) => {
    const source = map.getSource(sourceId) as
      | { setData?: (next: typeof data) => void }
      | undefined;
    if (source && typeof source.setData === "function") {
      source.setData(data);
    }
  };

  const clearShopsTimer = () => {
    if (shopsTimer !== null) {
      window.clearTimeout(shopsTimer);
      shopsTimer = null;
    }
  };

  const handlePinClick = (e: MapLayerMouseEvent) => {
    const feature = e.features?.[0];
    const id = feature?.properties?.id;
    if (typeof id === "string") {
      let latlng: [number, number] | undefined;
      if (feature?.geometry.type === "Point") {
        const [lng, lat] = feature.geometry.coordinates;
        latlng = [lat, lng];
      }
      onPinClick(id, latlng);
    }
  };

  const install = (initial?: {
    shops?: Shop[];
    draft?: MapPoint | null;
    userLocation?: MapPoint | null;
    selectedId?: string | null;
    colorMode?: ColorMode;
  }) => {
    if (disposed) {
      return;
    }
    if (initial?.shops !== undefined) {
      latestShops = initial.shops;
    }
    if (initial?.draft !== undefined) {
      latestDraft = initial.draft;
    }
    if (initial?.userLocation !== undefined) {
      latestUserLocation = initial.userLocation;
    }
    if (initial?.selectedId !== undefined) {
      latestSelectedId = initial.selectedId;
    }

    map.addSource(SHOPS_SOURCE_ID, {
      type: "geojson",
      // Zoom 15 gives ~0.3m tile precision and avoids re-tiling points at zooms 16–19.
      maxzoom: 15,
      promoteId: "id",
      data: toShopsGeoJson(latestShops),
    });
    map.addSource(DRAFT_SOURCE_ID, {
      type: "geojson",
      data: toPointGeoJson(latestDraft),
    });
    map.addSource(USER_LOCATION_SOURCE_ID, {
      type: "geojson",
      data: toPointGeoJson(latestUserLocation),
    });
    addShopLayers(map, latestSelectedId, initial?.colorMode ?? "light");
    addDraftLayer(map);
    addUserLocationLayers(map);
    map.on("click", SHOP_PINS_LAYER_ID, handlePinClick);

    ready = true;
    appliedShopCount = latestShops.length;
  };

  const setShops = (shops: Shop[]) => {
    latestShops = shops;
    if (!ready || disposed) {
      return;
    }
    clearShopsTimer();
    const apply = () => {
      if (disposed) {
        return;
      }
      setGeoJsonData(SHOPS_SOURCE_ID, toShopsGeoJson(latestShops));
      appliedShopCount = latestShops.length;
      onShopsApplied?.();
    };
    // Populate pins immediately on first load; coalesce rapid typing/filter
    // updates so MapLibre's worker does not stall the main thread per keystroke.
    if (appliedShopCount === 0 && shops.length > 0) {
      apply();
      return;
    }
    shopsTimer = window.setTimeout(() => {
      shopsTimer = null;
      apply();
    }, SHOPS_SOURCE_UPDATE_DEBOUNCE_MS);
  };

  const setSelected = (selectedId: string | null) => {
    latestSelectedId = selectedId;
    if (!ready || disposed || !map.getLayer(SHOP_SELECTED_LAYER_ID)) {
      return;
    }
    map.setFilter(SHOP_SELECTED_LAYER_ID, selectedShopFilter(selectedId));
  };

  const setNameEnlarged = (id: string, hovered: boolean) => {
    map.setFeatureState({ source: SHOPS_SOURCE_ID, id }, { hovered });
  };

  const setHovered = (hovered: HoveredPin | null) => {
    if (!ready || disposed || !map.getLayer(SHOP_LABELS_HOVERED_LAYER_ID)) {
      return;
    }
    if (enlargedNameId !== null) {
      setNameEnlarged(enlargedNameId, false);
      enlargedNameId = null;
    }
    if (!hovered) {
      return;
    }
    const pin = map.project(hovered.lngLat);
    // A name hidden by a collision stays hidden: enlarged, it would be drawn across the names that hid it.
    const shown = map.queryRenderedFeatures(
      [
        pin.x + (LABEL_OFFSET_EM[0] - 0.5) * LABEL_SIZE,
        pin.y + LABEL_OFFSET_EM[1] * LABEL_SIZE,
      ],
      {
        layers: [SHOP_LABELS_LAYER_ID],
        filter: ["==", ["get", "id"], hovered.id],
      },
    );
    if (shown.length > 0) {
      enlargedNameId = hovered.id;
      setNameEnlarged(hovered.id, true);
    }
  };

  const setDraft = (point: MapPoint | null) => {
    latestDraft = point;
    if (!ready || disposed) {
      return;
    }
    setGeoJsonData(DRAFT_SOURCE_ID, toPointGeoJson(point));
  };

  const setUserLocation = (point: MapPoint | null) => {
    latestUserLocation = point;
    if (!ready || disposed) {
      return;
    }
    setGeoJsonData(USER_LOCATION_SOURCE_ID, toPointGeoJson(point));
  };

  const dispose = () => {
    disposed = true;
    clearShopsTimer();
    if (ready) {
      map.off("click", SHOP_PINS_LAYER_ID, handlePinClick);
    }
    ready = false;
    appliedShopCount = 0;
  };

  return {
    install,
    isReady: () => ready && !disposed,
    setShops,
    setSelected,
    setHovered,
    setDraft,
    setUserLocation,
    dispose,
  };
}

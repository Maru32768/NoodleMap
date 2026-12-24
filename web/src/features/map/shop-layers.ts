import { buildNearestKmMap } from "@/features/map/nearest-km.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import type {
  FilterSpecification,
  MapLayerMouseEvent,
  Map as MapLibreMap,
} from "maplibre-gl";
import { DRAFT_IMAGE_ID, getPinImageId } from "./shop-pin-images.ts";

const SHOPS_SOURCE_ID = "shops";
export const SHOP_PINS_LAYER_ID = "shop-pins";
const SHOP_HOVER_LAYER_ID = "shop-hover";
const SHOP_LABELS_LAYER_ID = "shop-labels";
const SHOP_SELECTED_LAYER_ID = "shop-selected";
const DRAFT_SOURCE_ID = "draft-shop";
const DRAFT_LAYER_ID = "draft-shop-pin";
const USER_LOCATION_SOURCE_ID = "user-location";
const USER_LOCATION_HALO_LAYER_ID = "user-location-halo";
const USER_LOCATION_DOT_LAYER_ID = "user-location-dot";

const SHOPS_SOURCE_UPDATE_DEBOUNCE_MS = 150;

export type MapPoint = { lat: number; lng: number };

export function toShopsGeoJson(shops: Shop[]) {
  const nearestKmMap = buildNearestKmMap(shops);
  return {
    type: "FeatureCollection" as const,
    features: shops.map((shop) => {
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
          sortKey:
            state === "closed" ? -100 : (shop.rate ?? 0) + (accent ? 100 : 0),
          icon: getPinImageId(state, shop.category, accent, paused),
        },
        geometry: {
          type: "Point" as const,
          coordinates: [shop.lng, shop.lat],
        },
      };
    }),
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

function addShopLayers(map: MapLibreMap, initialSelectedId: string | null) {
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
      "symbol-sort-key": ["get", "sortKey"],
    },
  });

  // MapLibre layout `icon-size` does not accept feature-state expressions, so a
  // filtered overlay symbol layer scales the hovered pin above its neighbors.
  map.addLayer({
    id: SHOP_HOVER_LAYER_ID,
    type: "symbol",
    source: SHOPS_SOURCE_ID,
    filter: selectedShopFilter(null),
    layout: {
      "icon-image": ["get", "icon"],
      "icon-anchor": "bottom",
      "icon-size": 1.15,
      "icon-allow-overlap": true,
      "icon-ignore-placement": true,
    },
  });

  map.addLayer({
    id: SHOP_LABELS_LAYER_ID,
    type: "symbol",
    source: SHOPS_SOURCE_ID,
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
      "text-size": 12,
      "text-anchor": "right",
      "text-offset": [-1.5, -1.6],
      "text-max-width": 8,
      "text-allow-overlap": false,
      "text-ignore-placement": false,
    },
    paint: {
      "text-color": [
        "case",
        ["==", ["get", "state"], "closed"],
        "#1a1614",
        ["==", ["get", "catType"], "udon"],
        "#b88947",
        "#b54a3c",
      ],
      "text-halo-color": "rgba(255,255,255,0.92)",
      "text-halo-width": 1.5,
    },
  });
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
) {
  let ready = false;
  let disposed = false;
  let appliedShopCount = 0;
  let shopsTimer: number | null = null;
  let latestShops: Shop[] = [];
  let latestDraft: MapPoint | null = null;
  let latestUserLocation: MapPoint | null = null;
  let latestSelectedId: string | null = null;
  let latestHoveredId: string | null = null;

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
    addShopLayers(map, latestSelectedId);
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

  const setHovered = (hoveredId: string | null) => {
    if (hoveredId === latestHoveredId) {
      return;
    }
    latestHoveredId = hoveredId;
    if (!ready || disposed || !map.getLayer(SHOP_HOVER_LAYER_ID)) {
      return;
    }
    map.setFilter(SHOP_HOVER_LAYER_ID, selectedShopFilter(hoveredId));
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

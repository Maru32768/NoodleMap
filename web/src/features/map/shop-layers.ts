import { buildNearestKmMap } from "@/features/map/nearest-km.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import type { FilterSpecification, Map as MapLibreMap } from "maplibre-gl";
import { DRAFT_IMAGE_ID, getPinImageId } from "./shop-pin-images.ts";

export const SHOPS_SOURCE_ID = "shops";
export const SHOP_PINS_LAYER_ID = "shop-pins";
const SHOP_LABELS_LAYER_ID = "shop-labels";
export const SHOP_SELECTED_LAYER_ID = "shop-selected";
export const DRAFT_SOURCE_ID = "draft-shop";
const DRAFT_LAYER_ID = "draft-shop-pin";
export const USER_LOCATION_SOURCE_ID = "user-location";
const USER_LOCATION_HALO_LAYER_ID = "user-location-halo";
const USER_LOCATION_DOT_LAYER_ID = "user-location-dot";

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

export function toPointGeoJson(point: { lat: number; lng: number } | null) {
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
      "circle-translate": [0, -20],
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
      "text-offset": [-1.5, -2],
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

export function installShopSources(
  map: MapLibreMap,
  {
    shops,
    draft,
    userLocation,
    selectedId,
    onShopsReady,
  }: {
    shops: Shop[];
    draft: ReturnType<typeof toPointGeoJson>;
    userLocation: ReturnType<typeof toPointGeoJson>;
    selectedId: string | null;
    onShopsReady: (count: number) => void;
  },
) {
  map.addSource(SHOPS_SOURCE_ID, {
    type: "geojson",
    data: toShopsGeoJson(shops),
  });
  onShopsReady(shops.length);
  map.addSource(DRAFT_SOURCE_ID, { type: "geojson", data: draft });
  map.addSource(USER_LOCATION_SOURCE_ID, {
    type: "geojson",
    data: userLocation,
  });
  addShopLayers(map, selectedId);
  addDraftLayer(map);
  addUserLocationLayers(map);
}

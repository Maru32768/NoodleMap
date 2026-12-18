import { createBasemapStyle } from "@/features/map/basemap-style.ts";
import {
  appendDragInertiaSample,
  appendPinchZoomSample,
  classifyWheelZoomEvent,
  createDragInertiaSample,
  createPinchZoomSample,
  createWheelZoomController,
  DRAG_INERTIA_MULTI_TOUCH_COOLDOWN_MS,
  DRAG_PAN_INERTIA_OPTIONS,
  DragGlideState,
  DragInertiaSample,
  glideAfterDrag,
  glideAfterPinch,
  isActivelyGliding,
  MOUSE_PAN_CLICK_TOLERANCE_PX,
  PinchZoomSample,
  resolveInputTimestamp,
  ScreenPoint,
  startDragInertiaSamples,
  startPinchZoomSamples,
  TOUCH_PINCH_ZOOM_THRESHOLD,
  TWO_FINGER_TAP_MUTE_PAN_PX,
  TWO_FINGER_TAP_MUTE_ZOOM_DELTA,
} from "@/features/map/drag-inertia.ts";
import { buildNearestKmMap } from "@/features/map/nearest-km.ts";
import { initializeMapLibreRuntime } from "@/features/map/pmtiles-protocol.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { useUserGeolocation } from "@/utils/use-user-geolocation.ts";
import maplibregl, { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  Dispatch,
  forwardRef,
  memo,
  SetStateAction,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import "./map.css";

export interface MapHandle {
  getCenter: () => { lat: number; lng: number };
  getZoom: () => number;
  flyTo: (center: [number, number]) => void;
  panTo: (
    center: [number, number],
    options?: { animate?: boolean; duration?: number },
  ) => void;
  syncToUserLocation: (
    location: UserLocation,
    options?: { animate?: boolean; duration?: number },
  ) => void;
  requestUserLocationTracking: () => boolean;
}

export interface UserLocation {
  lat: number;
  lng: number;
}

export type LocationTrackingMode = "off" | "follow";

export interface MapEventHandler {
  (map: MapHandle, source: "user" | "programmatic"): void;
}

export type MapSelectSource = "map" | "external";

export interface MapSelectDetails {
  source: MapSelectSource;
  latlng?: [number, number];
}

interface Props {
  initialCenter: [number, number];
  shops: Shop[];
  selectedId: string | null;
  onSelect: (id: string, details: MapSelectDetails) => void;
  onMoveEnd: MapEventHandler;
  initialZoom?: number;
  onMapClick?: (latlng: { lat: number; lng: number }) => void;
  draftLatLng?: { lat: number; lng: number } | null;
  onLocationTrackingModeChange?: (mode: LocationTrackingMode) => void;
}

type State = "eaten" | "wish" | "closed";

const SHOPS_SOURCE_ID = "shops";
const SHOP_PINS_LAYER_ID = "shop-pins";
const SHOP_LABELS_LAYER_ID = "shop-labels";
const SHOP_SELECTED_LAYER_ID = "shop-selected";
const DRAFT_SOURCE_ID = "draft-shop";
const DRAFT_LAYER_ID = "draft-shop-pin";
const DRAFT_IMAGE_ID = "draft-shop-pin-image";
const USER_LOCATION_SOURCE_ID = "user-location";
const USER_LOCATION_HALO_LAYER_ID = "user-location-halo";
const USER_LOCATION_DOT_LAYER_ID = "user-location-dot";
const PIN_IMAGE_PIXEL_RATIO = 2;
const PIN_IMAGE_WIDTH = 38;
const PIN_IMAGE_HEIGHT = 46;
const DEFAULT_PAN_DURATION_MS = 450;

function toLngLat(center: [number, number]): [number, number] {
  return [center[1], center[0]];
}

function toGeoJson(shops: Shop[]) {
  const nearestKmMap = buildNearestKmMap(shops);
  return {
    type: "FeatureCollection" as const,
    features: shops.map((shop) => {
      const nearestKm = nearestKmMap.get(shop.id) ?? 99;
      const state: State =
        shop.lifecycleStatus === "closed"
          ? "closed"
          : shop.eatenStatus === "eaten"
            ? "eaten"
            : "wish";
      // お気に入り on a 食べた pin, 絶対行きたい on a 気になる pin.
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

function toDraftGeoJson(draftLatLng: { lat: number; lng: number } | null) {
  return {
    type: "FeatureCollection" as const,
    features: draftLatLng
      ? [
          {
            type: "Feature" as const,
            properties: {},
            geometry: {
              type: "Point" as const,
              coordinates: [draftLatLng.lng, draftLatLng.lat],
            },
          },
        ]
      : [],
  };
}

function toUserLocationGeoJson(userLocation: UserLocation | null) {
  return {
    type: "FeatureCollection" as const,
    features: userLocation
      ? [
          {
            type: "Feature" as const,
            properties: {},
            geometry: {
              type: "Point" as const,
              coordinates: [userLocation.lng, userLocation.lat],
            },
          },
        ]
      : [],
  };
}

function getPinImageId(
  state: State,
  catType: string,
  accent: boolean,
  paused: boolean,
) {
  return `shop-pin-${state}-${catType}-${accent ? "accent" : "normal"}${paused ? "-paused" : ""}`;
}

function getPinStyle(state: State, catType: string) {
  switch (state) {
    case "closed": {
      return {
        bodyColor: "#1a1614",
        ringColor: "rgba(255,255,255,0.6)",
        glyphColor: "rgba(255,255,255,0.85)",
      };
    }
    case "eaten": {
      return {
        bodyColor: catType === "udon" ? "#b88947" : "#b54a3c",
        ringColor: "rgba(255,255,255,0.85)",
        glyphColor: "#faf6ec",
      };
    }
    case "wish": {
      return {
        bodyColor: "#faf6ec",
        ringColor: catType === "udon" ? "#b88947" : "#b54a3c",
        glyphColor: catType === "udon" ? "#8c6332" : "#8c2e21",
      };
    }
  }
}

function createPinCanvas() {
  const canvas = document.createElement("canvas");
  canvas.width = PIN_IMAGE_WIDTH * PIN_IMAGE_PIXEL_RATIO;
  canvas.height = PIN_IMAGE_HEIGHT * PIN_IMAGE_PIXEL_RATIO;
  // willReadFrequently keeps the 2D canvas CPU-backed so repeated getImageData
  // calls do not flush the GPU pipeline on startup.
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) {
    throw new Error("Failed to create marker image");
  }
  return { canvas, ctx };
}

function createPinImage(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  state: State,
  catType: string,
  accent: boolean,
  paused: boolean,
  glyphImage: HTMLImageElement | null,
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(PIN_IMAGE_PIXEL_RATIO, PIN_IMAGE_PIXEL_RATIO);
  drawPinImage(ctx, state, catType, accent, paused, glyphImage);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function createDraftPinImage(
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.scale(PIN_IMAGE_PIXEL_RATIO, PIN_IMAGE_PIXEL_RATIO);
  const x = PIN_IMAGE_WIDTH / 2;
  const top = 2;

  ctx.save();
  ctx.shadowColor = "rgba(26, 22, 20, 0.32)";
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.moveTo(x, top + 1);
  ctx.bezierCurveTo(x - 10, top + 1, x - 17, top + 8, x - 17, top + 16);
  ctx.bezierCurveTo(x - 17, top + 25, x, top + 43, x, top + 43);
  ctx.bezierCurveTo(x, top + 43, x + 17, top + 25, x + 17, top + 16);
  ctx.bezierCurveTo(x + 17, top + 8, x + 10, top + 1, x, top + 1);
  ctx.closePath();
  ctx.fillStyle = "#b54a3c";
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.strokeStyle = "#fffaf0";
  ctx.lineWidth = 2.4;
  ctx.stroke();

  ctx.strokeStyle = "#fffaf0";
  ctx.lineWidth = 2.8;
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.moveTo(x, top + 11);
  ctx.lineTo(x, top + 25);
  ctx.moveTo(x - 7, top + 18);
  ctx.lineTo(x + 7, top + 18);
  ctx.stroke();
  ctx.restore();

  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

function drawPinImage(
  ctx: CanvasRenderingContext2D,
  state: State,
  catType: string,
  accent: boolean,
  paused: boolean,
  glyphImage: HTMLImageElement | null,
) {
  const { bodyColor, ringColor, glyphColor } = getPinStyle(state, catType);
  const x = PIN_IMAGE_WIDTH / 2;
  const top = 4;

  ctx.save();
  ctx.shadowColor = "rgba(26, 22, 20, 0.28)";
  ctx.shadowBlur = 7;
  ctx.shadowOffsetY = 3;
  ctx.beginPath();
  ctx.moveTo(x, top + 1);
  ctx.bezierCurveTo(x - 9, top + 1, x - 15, top + 7, x - 15, top + 14);
  ctx.bezierCurveTo(x - 15, top + 22, x, top + 37, x, top + 37);
  ctx.bezierCurveTo(x, top + 37, x + 15, top + 22, x + 15, top + 14);
  ctx.bezierCurveTo(x + 15, top + 7, x + 9, top + 1, x, top + 1);
  ctx.closePath();
  ctx.fillStyle = bodyColor;
  ctx.fill();

  ctx.shadowColor = "transparent";
  ctx.lineWidth = 2.2;
  ctx.strokeStyle = ringColor;
  ctx.stroke();

  ctx.strokeStyle = glyphColor;
  ctx.fillStyle = glyphColor;
  ctx.lineWidth = 1.55;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  if (state === "closed") {
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x - 5, top + 13);
    ctx.lineTo(x + 5, top + 23);
    ctx.moveTo(x + 5, top + 13);
    ctx.lineTo(x - 5, top + 23);
    ctx.stroke();
  } else if (glyphImage) {
    ctx.drawImage(
      glyphImage,
      x - GLYPH_SIZE / 2,
      top + 5,
      GLYPH_SIZE,
      GLYPH_SIZE,
    );
  }

  // A dot on the shoulder: gold for お気に入り, the ring color for 絶対行きたい.
  if (accent && state !== "closed") {
    ctx.beginPath();
    ctx.arc(x + 10, top + 8, 5, 0, Math.PI * 2);
    ctx.fillStyle = state === "eaten" ? "#f6b552" : ringColor;
    ctx.fill();
    ctx.strokeStyle = "#fffaf0";
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  // 臨時休業: a 休 badge on the other shoulder.
  if (paused) {
    ctx.beginPath();
    ctx.arc(x - 10, top + 8, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = "#3f4c59";
    ctx.fill();
    ctx.strokeStyle = "#fffaf0";
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = "#fffaf0";
    ctx.font = "bold 8px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("休", x - 10, top + 8.5);
  }

  ctx.restore();
}

const GLYPH_SIZE = 20;

function buildGlyphSvg(catType: "ramen" | "udon", color: string): string {
  const sw = 1.6;
  if (catType === "udon") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="3 2 18 16" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
<path d="M3.5 11 H20.5 A8.5 5 0 0 1 3.5 11 Z" fill="${color}" fill-opacity="0.14"/>
<path d="M3.5 11 H20.5"/>
<path d="M6 8.4 Q9 6.6 12 8.4 T18 8.4"/>
<path d="M5.5 6.4 Q9 4.6 12.5 6.4 T18.5 6.4"/>
<path d="M2 14 H22" stroke-width="${sw * 0.75}" opacity="0.55"/>
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round">
<path d="M4 5 L20 1.5" stroke-width="${sw * 0.95}"/>
<path d="M4 7.5 L20 4" stroke-width="${sw * 0.95}"/>
<path d="M8.5 5.2 C7 8.2 9.5 11.5 8 14.5" stroke-width="${sw * 0.85}"/>
<path d="M12 4.5 C10.5 7.5 13 11 11.5 14" stroke-width="${sw * 0.85}"/>
<path d="M15.5 3.8 C14 7.5 16.5 11 15 14" stroke-width="${sw * 0.85}"/>
<path d="M2 15 C2 21 7 23 12 23 C17 23 22 21 22 15 Z" fill="${color}" fill-opacity="0.16"/>
<path d="M2 15 H22" stroke-width="${sw * 1.05}"/>
<g stroke-width="${sw * 0.75}" stroke-linecap="square" stroke-linejoin="miter">
<path d="M4.4 18.5 h1.7 v1.8 h1.7"/>
<path d="M10.3 18.5 h1.7 v1.8 h1.7"/>
<path d="M16.2 18.5 h1.7 v1.8 h1.7"/>
</g>
</svg>`;
}

async function loadGlyphImage(svg: string): Promise<HTMLImageElement> {
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const img = new globalThis.Image();
  img.src = url;
  await img.decode();
  return img;
}

const SHOPS_SOURCE_UPDATE_DEBOUNCE_MS = 150;
const PIN_IMAGE_BATCH_SIZE = 6;

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

let cachedPinImagesPromise: Promise<globalThis.Map<string, ImageData>> | null =
  null;

function getPinImages(): Promise<globalThis.Map<string, ImageData>> {
  if (!cachedPinImagesPromise) {
    cachedPinImagesPromise = (async () => {
      const glyphs: Record<string, HTMLImageElement> = {};

      await Promise.all(
        (["eaten", "wish"] as const).flatMap((state) =>
          (["ramen", "udon"] as const).map(async (catType) => {
            const { glyphColor } = getPinStyle(state, catType);
            const key = `${catType}:${glyphColor}`;
            if (key in glyphs) {
              return;
            }
            glyphs[key] = await loadGlyphImage(
              buildGlyphSvg(catType, glyphColor),
            );
          }),
        ),
      );

      const { canvas, ctx } = createPinCanvas();
      const images = new globalThis.Map<string, ImageData>();
      let drawn = 0;

      for (const state of ["closed", "eaten", "wish"] as const) {
        for (const catType of ["ramen", "udon"]) {
          for (const accent of [false, true]) {
            for (const paused of [false, true]) {
              const id = getPinImageId(state, catType, accent, paused);
              const { glyphColor } = getPinStyle(state, catType);
              const glyphImage = glyphs[`${catType}:${glyphColor}`] ?? null;
              images.set(
                id,
                createPinImage(
                  canvas,
                  ctx,
                  state,
                  catType,
                  accent,
                  paused,
                  glyphImage,
                ),
              );
              drawn++;
              if (drawn % PIN_IMAGE_BATCH_SIZE === 0) {
                await yieldToMain();
              }
            }
          }
        }
      }

      images.set(DRAFT_IMAGE_ID, createDraftPinImage(canvas, ctx));
      return images;
    })().catch((err) => {
      cachedPinImagesPromise = null;
      throw err;
    });
  }
  return cachedPinImagesPromise;
}

async function ensurePinImages(
  map: MapLibreMap,
  isDisposed: () => boolean,
): Promise<boolean> {
  const images = await getPinImages();
  if (isDisposed()) {
    return false;
  }
  for (const [id, image] of images) {
    if (map.hasImage(id)) {
      map.updateImage(id, image);
    } else {
      map.addImage(id, image, {
        pixelRatio: PIN_IMAGE_PIXEL_RATIO,
      });
    }
  }
  return true;
}

function createMapHandle(
  map: MapLibreMap,
  pendingProgrammaticMoveEndsRef: React.RefObject<number>,
  userLocationRef: React.RefObject<UserLocation | null>,
  setLocationTrackingMode: Dispatch<SetStateAction<LocationTrackingMode>>,
  beforeProgrammaticMove: () => void,
): MapHandle {
  const startProgrammaticMove = () => {
    beforeProgrammaticMove();
    pendingProgrammaticMoveEndsRef.current += 1;
  };

  return {
    getCenter: () => {
      const center = map.getCenter();
      return { lat: center.lat, lng: center.lng };
    },
    getZoom: () => map.getZoom(),
    flyTo: (center) => {
      startProgrammaticMove();
      map.flyTo({ center: toLngLat(center), essential: true });
    },
    panTo: (center, options) => {
      startProgrammaticMove();
      if (options?.animate === false) {
        map.jumpTo({ center: toLngLat(center) });
        return;
      }

      map.easeTo({
        center: toLngLat(center),
        duration: options?.duration ?? DEFAULT_PAN_DURATION_MS,
        easing: (t) => 1 - Math.pow(1 - t, 3),
        essential: true,
      });
    },
    syncToUserLocation: (location, options) => {
      startProgrammaticMove();
      const center = toLngLat([location.lat, location.lng]);
      if (options?.animate === false) {
        map.jumpTo({ center });
        return;
      }

      map.easeTo({
        center,
        duration: options?.duration ?? DEFAULT_PAN_DURATION_MS,
        easing: (t) => 1 - Math.pow(1 - t, 3),
        essential: true,
      });
    },
    requestUserLocationTracking: () => {
      const location = userLocationRef.current;
      if (!location) {
        return false;
      }

      setLocationTrackingMode("follow");
      startProgrammaticMove();
      map.easeTo({
        center: toLngLat([location.lat, location.lng]),
        duration: DEFAULT_PAN_DURATION_MS,
        easing: (t) => 1 - Math.pow(1 - t, 3),
        essential: true,
      });
      return true;
    },
  };
}

function createPendingMapHandle(
  handleRef: React.RefObject<MapHandle | null>,
  fallbackCenterRef: React.RefObject<[number, number]>,
  fallbackZoomRef: React.RefObject<number>,
): MapHandle {
  return {
    getCenter: () => {
      if (handleRef.current) {
        return handleRef.current.getCenter();
      }
      const center = fallbackCenterRef.current;
      return { lat: center[0], lng: center[1] };
    },
    getZoom: () => handleRef.current?.getZoom() ?? fallbackZoomRef.current,
    flyTo: (center) => {
      handleRef.current?.flyTo(center);
    },
    panTo: (center, options) => {
      handleRef.current?.panTo(center, options);
    },
    syncToUserLocation: (location, options) => {
      handleRef.current?.syncToUserLocation(location, options);
    },
    requestUserLocationTracking: () =>
      handleRef.current?.requestUserLocationTracking() ?? false,
  };
}

function addShopLayers(map: MapLibreMap, initialSelectedId: string | null) {
  map.addLayer({
    id: SHOP_SELECTED_LAYER_ID,
    type: "circle",
    source: SHOPS_SOURCE_ID,
    filter: ["==", ["get", "id"], initialSelectedId ?? ""],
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

type MapLibreInternalInertia = MapLibreMap & {
  handlers?: { _inertia?: { clear?: () => void } };
  _stop?: (allowGestures?: boolean) => void;
};

function clearBuiltinInertia(
  map: MapLibreMap,
  preserveActiveGestures: boolean,
) {
  if (!preserveActiveGestures) {
    if (!map.isMoving() && !map.isEasing()) {
      map.stop();
    }
    return;
  }
  // Clearing _inertia directly keeps TouchPanHandler active when one finger lifts
  // after a symmetric pinch and the remaining finger continues panning.
  const internalMap = map as MapLibreInternalInertia;
  if (typeof internalMap.handlers?._inertia?.clear === "function") {
    internalMap.handlers._inertia.clear();
    return;
  }
  queueMicrotask(() => {
    if (map.isEasing()) {
      internalMap._stop?.(true);
    }
  });
}

type MapLibreInternalMousePan = {
  _clickTolerance?: number;
  _lastPoint?: maplibregl.Point;
  _moved?: boolean;
  mousedown?: (e: MouseEvent, point: maplibregl.Point) => unknown;
  mousemoveWindow?: (e: MouseEvent, point: maplibregl.Point) => unknown;
  mouseup?: (e: MouseEvent) => unknown;
  reset?: (e?: MouseEvent) => void;
};

type MapLibreInternalDragPan = {
  dragPan?: {
    _mousePan?: MapLibreInternalMousePan;
  };
};

function configureMousePanTolerance(map: MapLibreMap) {
  const mousePan = (map as unknown as MapLibreInternalDragPan).dragPan
    ?._mousePan;
  if (!mousePan || typeof mousePan._clickTolerance !== "number") {
    return;
  }
  const clickSuppressTolerance = Math.max(
    mousePan._clickTolerance,
    MOUSE_PAN_CLICK_TOLERANCE_PX,
  );
  mousePan._clickTolerance = MOUSE_PAN_CLICK_TOLERANCE_PX;

  const origMouseDown = mousePan.mousedown;
  const origMouseMoveWindow = mousePan.mousemoveWindow;
  const origMouseUp = mousePan.mouseup;
  const origReset = mousePan.reset;
  if (
    typeof origMouseDown !== "function" ||
    typeof origMouseMoveWindow !== "function" ||
    typeof origMouseUp !== "function" ||
    typeof origReset !== "function"
  ) {
    return;
  }

  let startPoint: maplibregl.Point | null = null;
  let exceededClickTolerance = false;

  // Pan immediately at 1 CSS px, while deferring DragHandler's DOM.suppressClick()
  // until cursor travel reaches MapLibre's 3 px click tolerance so 1-2 px pin clicks still open.
  mousePan.mousedown = function (e, point) {
    const hadActiveStart = Boolean(this._lastPoint);
    const result = origMouseDown.call(this, e, point);
    if (!hadActiveStart && this._lastPoint) {
      startPoint = point;
      exceededClickTolerance = false;
    }
    return result;
  };
  mousePan.mousemoveWindow = function (e, point) {
    if (startPoint && point.dist(startPoint) >= clickSuppressTolerance) {
      exceededClickTolerance = true;
    }
    return origMouseMoveWindow.call(this, e, point);
  };
  mousePan.mouseup = function (e) {
    if (!exceededClickTolerance && e.button === 0) {
      this._moved = false;
    }
    return origMouseUp.call(this, e);
  };
  mousePan.reset = function (e) {
    startPoint = null;
    exceededClickTolerance = false;
    return origReset.call(this, e);
  };
}

function toCanvasPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
): ScreenPoint {
  const rect = canvas.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function getActivePointersMidpoint(
  activePointers: ReadonlyMap<number, ScreenPoint>,
): ScreenPoint | undefined {
  if (activePointers.size < 2) {
    return undefined;
  }
  const [first, second] = activePointers.values();
  return {
    x: (first.x + second.x) * 0.5,
    y: (first.y + second.y) * 0.5,
  };
}

function hasTwoMapTouches(
  canvasContainer: HTMLElement,
  originalEvent: Event | undefined,
): boolean {
  if (!originalEvent || !("touches" in originalEvent)) {
    return false;
  }
  let mapTouchCount = 0;
  for (const touch of Array.from((originalEvent as TouchEvent).touches)) {
    const target = touch.target;
    if (!(target instanceof Node) || canvasContainer.contains(target)) {
      mapTouchCount += 1;
      if (mapTouchCount >= 2) {
        return true;
      }
    }
  }
  return false;
}

function resolvePinchMidpoint(
  canvas: HTMLCanvasElement,
  canvasContainer: HTMLElement,
  originalEvent: Event | undefined,
  activePointers: ReadonlyMap<number, ScreenPoint>,
): ScreenPoint | undefined {
  if (originalEvent && "touches" in originalEvent) {
    let first: Touch | null = null;
    for (const touch of Array.from((originalEvent as TouchEvent).touches)) {
      if (
        !(touch.target instanceof Node) ||
        canvasContainer.contains(touch.target)
      ) {
        if (!first) {
          first = touch;
        } else {
          return toCanvasPoint(
            canvas,
            (first.clientX + touch.clientX) * 0.5,
            (first.clientY + touch.clientY) * 0.5,
          );
        }
      }
    }
  }
  return getActivePointersMidpoint(activePointers);
}

export const Map = memo(
  forwardRef<MapHandle, Props>(function Map(
    {
      initialCenter,
      shops,
      selectedId,
      onSelect,
      onMoveEnd,
      initialZoom = 13,
      onMapClick,
      draftLatLng,
      onLocationTrackingModeChange,
    },
    ref,
  ) {
    const isPc = useIsPc();
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const handleRef = useRef<MapHandle | null>(null);
    const pendingHandleRef = useRef<MapHandle | null>(null);
    const pendingProgrammaticMoveEndsRef = useRef(0);
    const initialCenterRef = useRef(initialCenter);
    const initialZoomRef = useRef(initialZoom);
    const dragGlideStateRef = useRef<DragGlideState>({ type: "idle" });
    const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
    const userLocationRef = useRef<UserLocation | null>(null);
    const [locationTrackingMode, setLocationTrackingMode] =
      useState<LocationTrackingMode>("off");
    const { coords } = useUserGeolocation({ watchPosition: true });

    // Not useEffectEvent: react-dom 19.2 never refreshes its handler inside
    // memo/forwardRef components, which froze onMapClick at its first-render
    // value (the admin pin-drop add did nothing).
    const handlersRef = useRef({
      onSelect,
      onMoveEnd,
      onMapClick,
      onLocationTrackingModeChange,
    });
    const onSelectEvent = (id: string, details: MapSelectDetails) => {
      handlersRef.current.onSelect(id, details);
    };
    const onMoveEndEvent = (
      map: MapHandle,
      source: "user" | "programmatic",
    ) => {
      handlersRef.current.onMoveEnd(map, source);
    };
    const onMapClickEvent = (latlng: { lat: number; lng: number }) => {
      handlersRef.current.onMapClick?.(latlng);
    };
    const onLocationTrackingModeChangeEvent = (mode: LocationTrackingMode) => {
      handlersRef.current.onLocationTrackingModeChange?.(mode);
    };
    const shopsRef = useRef(shops);
    const selectedIdRef = useRef(selectedId);
    const shopsSourceReadyRef = useRef(false);
    const appliedShopCountRef = useRef(0);
    const draftGeoJsonData = useMemo(() => {
      return toDraftGeoJson(draftLatLng ?? null);
    }, [draftLatLng]);
    const draftDataRef = useRef(draftGeoJsonData);
    const userLocationGeoJsonData = useMemo(() => {
      return toUserLocationGeoJson(userLocation ?? null);
    }, [userLocation]);
    const userLocationDataRef = useRef(userLocationGeoJsonData);

    useLayoutEffect(() => {
      initialCenterRef.current = initialCenter;
      initialZoomRef.current = initialZoom;
      handlersRef.current = {
        onSelect,
        onMoveEnd,
        onMapClick,
        onLocationTrackingModeChange,
      };
      shopsRef.current = shops;
      selectedIdRef.current = selectedId;
      draftDataRef.current = draftGeoJsonData;
      userLocationDataRef.current = userLocationGeoJsonData;
    });

    useImperativeHandle(ref, () => {
      if (handleRef.current) {
        return handleRef.current;
      }
      if (!pendingHandleRef.current) {
        pendingHandleRef.current = createPendingMapHandle(
          handleRef,
          initialCenterRef,
          initialZoomRef,
        );
      }
      return pendingHandleRef.current;
    });

    useEffect(() => {
      if (!containerRef.current || mapRef.current) {
        return;
      }

      initializeMapLibreRuntime();

      const container = containerRef.current;

      const map = new maplibregl.Map({
        container,
        center: toLngLat(initialCenterRef.current),
        zoom: initialZoomRef.current,
        maxZoom: 19,
        scrollZoom: false,
        dragPan: DRAG_PAN_INERTIA_OPTIONS,
        dragRotate: false,
        touchPitch: false,
        pitchWithRotate: false,
        refreshExpiredTiles: false,
        attributionControl: false,
        maxTileCacheSize: 1024,
        fadeDuration: 0,
        style: createBasemapStyle(),
      });

      map.dragPan.enable(DRAG_PAN_INERTIA_OPTIONS);
      configureMousePanTolerance(map);
      map.touchZoomRotate.disableRotation();
      map.touchZoomRotate.setZoomThreshold(TOUCH_PINCH_ZOOM_THRESHOLD);
      map.touchPitch.disable();
      mapRef.current = map;

      const canvas = map.getCanvas();
      const canvasContainer = map.getCanvasContainer();

      const activePointers = new globalThis.Map<number, ScreenPoint>();
      let pointerDownSample: DragInertiaSample | null = null;
      let pinchDownSample: PinchZoomSample | null = null;
      let initialTwoPointerDistance = 0;
      let initialTwoPointerMidpoint: ScreenPoint | null = null;
      let lastMultiTouchTime = -Infinity;
      let caughtMovingGlide = false;
      let caughtTapGestureResetPending = false;
      let lastCaughtClickTime = -Infinity;
      let mutedDoubleClickZoom = false;
      let suppressMoveEnd = false;
      let isHoveringPin = false;
      let lastHoverPoint: maplibregl.Point | null = null;
      let pendingHoverPoint: maplibregl.Point | null = null;
      let hoverCursorRafId: number | null = null;
      let refreshHoverCursorOnSettle: (() => void) | null = null;

      let disposed = false;
      const isMapDisposed = () => disposed || mapRef.current !== map;

      const setPinHoverCursor = (hovering: boolean) => {
        if (isHoveringPin === hovering) {
          return;
        }
        isHoveringPin = hovering;
        canvas.style.cursor = hovering ? "pointer" : "";
      };

      const cancelPendingHoverCursorCheck = () => {
        if (hoverCursorRafId !== null) {
          window.cancelAnimationFrame(hoverCursorRafId);
          hoverCursorRafId = null;
        }
        pendingHoverPoint = null;
      };

      const resetPointer = () => {
        cancelPendingHoverCursorCheck();
        setPinHoverCursor(false);
      };

      const wheelZoom = createWheelZoomController({
        map,
        isDisposed: isMapDisposed,
        onApplyZoom: (apply) => {
          suppressMoveEnd = true;
          apply();
          suppressMoveEnd = false;
        },
        onSettleMoveEnd: () => {
          if (isMapDisposed()) {
            return;
          }
          if (handleRef.current) {
            onMoveEndEvent(handleRef.current, "user");
          }
          refreshHoverCursorOnSettle?.();
        },
        scheduler: {
          now: () => performance.now(),
          getDevicePixelRatio: () => window.devicePixelRatio || 1,
          requestFrame: (cb) => window.requestAnimationFrame(cb),
          cancelFrame: (id) => window.cancelAnimationFrame(id),
          setTimer: (cb, delayMs) => window.setTimeout(cb, delayMs),
          clearTimer: (id) => window.clearTimeout(id),
        },
      });

      const scheduleHoverCursorCheck = (point: maplibregl.Point) => {
        if (
          isMapDisposed() ||
          !shopsSourceReadyRef.current ||
          activePointers.size > 0 ||
          wheelZoom.isActive() ||
          dragGlideStateRef.current.type !== "idle" ||
          map.isMoving() ||
          map.isEasing()
        ) {
          return;
        }
        pendingHoverPoint = point;
        if (hoverCursorRafId !== null) {
          return;
        }
        hoverCursorRafId = window.requestAnimationFrame(() => {
          hoverCursorRafId = null;
          const queryPoint = pendingHoverPoint;
          pendingHoverPoint = null;
          if (
            !queryPoint ||
            isMapDisposed() ||
            !shopsSourceReadyRef.current ||
            activePointers.size > 0 ||
            wheelZoom.isActive() ||
            dragGlideStateRef.current.type !== "idle" ||
            map.isMoving() ||
            map.isEasing() ||
            !map.getLayer(SHOP_PINS_LAYER_ID)
          ) {
            return;
          }
          const features = map.queryRenderedFeatures(queryPoint, {
            layers: [SHOP_PINS_LAYER_ID],
          });
          setPinHoverCursor(features.length > 0);
        });
      };

      refreshHoverCursorOnSettle = () => {
        if (lastHoverPoint) {
          scheduleHoverCursorCheck(lastHoverPoint);
        }
      };

      const handleMapMouseMove = (e: maplibregl.MapMouseEvent) => {
        lastHoverPoint = e.point;
        scheduleHoverCursorCheck(e.point);
      };

      const handleMapMouseOut = () => {
        lastHoverPoint = null;
        resetPointer();
      };

      const muteDoubleClickZoom = () => {
        if (!mutedDoubleClickZoom && map.doubleClickZoom.isEnabled()) {
          mutedDoubleClickZoom = true;
          map.doubleClickZoom.disable();
        }
      };

      const restoreDoubleClickZoom = () => {
        if (mutedDoubleClickZoom) {
          mutedDoubleClickZoom = false;
          map.doubleClickZoom.enable();
        }
      };

      const cancelUserGlideBeforeProgrammaticMove = () => {
        wheelZoom.cancel(false);
        const wasGliding = dragGlideStateRef.current.type === "gliding";
        dragGlideStateRef.current = { type: "idle" };
        pointerDownSample = null;
        pinchDownSample = null;
        caughtMovingGlide = false;
        caughtTapGestureResetPending = false;
        restoreDoubleClickZoom();
        if (wasGliding && map.isEasing()) {
          suppressMoveEnd = true;
          map.stop();
          suppressMoveEnd = false;
        }
      };

      handleRef.current = createMapHandle(
        map,
        pendingProgrammaticMoveEndsRef,
        userLocationRef,
        setLocationTrackingMode,
        cancelUserGlideBeforeProgrammaticMove,
      );

      const isMultiTouchLocked = (now: number) =>
        activePointers.size >= 2 ||
        dragGlideStateRef.current.type === "pinching" ||
        map.isZooming() ||
        now - lastMultiTouchTime < DRAG_INERTIA_MULTI_TOUCH_COOLDOWN_MS;

      const settleInterruptedGlide = () => {
        if (
          !handleRef.current ||
          dragGlideStateRef.current.type !== "interrupted-glide" ||
          map.isMoving()
        ) {
          return;
        }

        dragGlideStateRef.current = { type: "idle" };
        setLocationTrackingMode("off");
        onMoveEndEvent(handleRef.current, "user");
      };

      const settlePendingPinchGlide = (
        samples: PinchZoomSample[],
        releaseTime: number,
      ) => {
        if (!handleRef.current) {
          dragGlideStateRef.current = { type: "idle" };
          return;
        }
        const motion = glideAfterPinch(
          map,
          samples,
          releaseTime,
          performance.now(),
        );
        if (motion) {
          dragGlideStateRef.current = { type: "gliding", motion };
          return;
        }
        dragGlideStateRef.current = { type: "idle" };
        setLocationTrackingMode("off");
        onMoveEndEvent(handleRef.current, "user");
      };

      const handleMoveEnd = () => {
        if (!handleRef.current || suppressMoveEnd) {
          return;
        }

        if (pendingProgrammaticMoveEndsRef.current > 0) {
          pendingProgrammaticMoveEndsRef.current -= 1;
          onMoveEndEvent(handleRef.current, "programmatic");
          return;
        }

        const dragGlideState = dragGlideStateRef.current;
        if (dragGlideState.type === "pending-glide") {
          const motion = glideAfterDrag(
            map,
            dragGlideState.samples,
            dragGlideState.releaseTime,
            performance.now(),
          );
          if (motion) {
            dragGlideStateRef.current = { type: "gliding", motion };
            return;
          }

          dragGlideStateRef.current = { type: "idle" };
        } else if (dragGlideState.type === "pending-pinch-glide") {
          if (activePointers.size > 0) {
            return;
          }
          settlePendingPinchGlide(
            dragGlideState.samples,
            dragGlideState.releaseTime,
          );
          return;
        } else if (dragGlideState.type === "gliding") {
          dragGlideStateRef.current = { type: "idle" };
        } else if (dragGlideState.type === "interrupted-glide") {
          if (activePointers.size > 0) {
            return;
          }
          dragGlideStateRef.current = { type: "idle" };
        }

        setLocationTrackingMode("off");
        onMoveEndEvent(handleRef.current, "user");
        refreshHoverCursorOnSettle?.();
      };

      const handleShopClick = (e: maplibregl.MapLayerMouseEvent) => {
        const feature = e.features?.[0];
        const id = feature?.properties?.id;
        if (typeof id === "string") {
          let latlng: [number, number] | undefined;
          if (feature?.geometry.type === "Point") {
            const [lng, lat] = feature.geometry.coordinates;
            latlng = [lat, lng];
          }

          onSelectEvent(id, { source: "map", latlng });
        }
      };

      const handleMapClick = (e: maplibregl.MapMouseEvent) => {
        onMapClickEvent({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      };

      const handlePointerDown = (e: PointerEvent) => {
        if (e.pointerType === "mouse" && e.button !== 0) {
          return;
        }
        wheelZoom.cancel(true);
        caughtMovingGlide = false;
        caughtTapGestureResetPending = false;
        const perfNow = performance.now();
        const inputNow = resolveInputTimestamp(e, perfNow);
        activePointers.set(
          e.pointerId,
          toCanvasPoint(canvas, e.clientX, e.clientY),
        );

        if (activePointers.size >= 2) {
          lastMultiTouchTime = inputNow;
          pointerDownSample = null;
          if (dragGlideStateRef.current.type === "dragging") {
            dragGlideStateRef.current = { type: "dragging", samples: [] };
          }
          if (activePointers.size === 2) {
            const [first, second] = activePointers.values();
            initialTwoPointerDistance = Math.hypot(
              second.x - first.x,
              second.y - first.y,
            );
            initialTwoPointerMidpoint =
              getActivePointersMidpoint(activePointers) ?? null;
            pinchDownSample = createPinchZoomSample(
              map,
              initialTwoPointerMidpoint ?? undefined,
              inputNow,
            );
          }
        }

        if (dragGlideStateRef.current.type === "gliding") {
          caughtMovingGlide = isActivelyGliding(
            dragGlideStateRef.current.motion,
            perfNow,
          );
          if (caughtMovingGlide) {
            caughtTapGestureResetPending = activePointers.size === 1;
            muteDoubleClickZoom();
          }
          dragGlideStateRef.current = { type: "interrupted-glide" };
          map.stop();
        }

        if (activePointers.size === 1) {
          pinchDownSample = null;
          pointerDownSample = createDragInertiaSample(map, inputNow);
        }
      };

      const handlePointerMove = (e: PointerEvent) => {
        if (!activePointers.has(e.pointerId)) {
          return;
        }
        if (e.pointerType === "mouse" && activePointers.size < 2) {
          return;
        }
        activePointers.set(
          e.pointerId,
          toCanvasPoint(canvas, e.clientX, e.clientY),
        );
        if (activePointers.size >= 2 && !mutedDoubleClickZoom) {
          const [first, second] = activePointers.values();
          const distance = Math.hypot(second.x - first.x, second.y - first.y);
          const hasPinched =
            initialTwoPointerDistance > 0 &&
            distance > 0 &&
            Math.abs(Math.log2(distance / initialTwoPointerDistance)) >=
              TWO_FINGER_TAP_MUTE_ZOOM_DELTA;
          const midpoint = getActivePointersMidpoint(activePointers);
          const hasPanned =
            Boolean(midpoint && initialTwoPointerMidpoint) &&
            Math.hypot(
              midpoint!.x - initialTwoPointerMidpoint!.x,
              midpoint!.y - initialTwoPointerMidpoint!.y,
            ) >= TWO_FINGER_TAP_MUTE_PAN_PX;
          if (hasPinched || hasPanned) {
            muteDoubleClickZoom();
          }
        }
      };

      const handlePointerFinish = (e: PointerEvent) => {
        if (!activePointers.has(e.pointerId)) {
          return;
        }
        const hadMultiTouch = activePointers.size >= 2;
        const inputNow = resolveInputTimestamp(e, performance.now());
        activePointers.delete(e.pointerId);
        if (hadMultiTouch) {
          lastMultiTouchTime = inputNow;
        }
        if (e.type === "pointercancel") {
          pointerDownSample = null;
          pinchDownSample = null;
          caughtMovingGlide = false;
          caughtTapGestureResetPending = false;
          clearBuiltinInertia(map, activePointers.size > 0);
          if (
            dragGlideStateRef.current.type === "dragging" ||
            dragGlideStateRef.current.type === "pinching" ||
            dragGlideStateRef.current.type === "pending-pinch-glide"
          ) {
            dragGlideStateRef.current = { type: "idle" };
          }
        }
        if (activePointers.size === 0) {
          if (e.pointerType !== "touch" || e.type === "pointercancel") {
            restoreDoubleClickZoom();
          }
          if (
            dragGlideStateRef.current.type === "pending-pinch-glide" &&
            !map.isMoving() &&
            !map.isEasing()
          ) {
            settlePendingPinchGlide(
              dragGlideStateRef.current.samples,
              inputNow,
            );
            return;
          }
          settleInterruptedGlide();
        }
      };

      const handleContainerTouchEnd = (e: TouchEvent) => {
        if (e.touches.length > 0) {
          return;
        }
        restoreDoubleClickZoom();
        if (!caughtTapGestureResetPending) {
          return;
        }
        caughtTapGestureResetPending = false;
        // Reset MapLibre's TapDragZoomHandler and TapZoomHandler so an immediate
        // re-swipe after a catch tap pans instead of turning into 1-finger zoom.
        if (!map.isMoving() && !map.isEasing()) {
          map.stop();
        }
      };

      const handleWindowBlur = (e: FocusEvent) => {
        if (e.target !== window) {
          return;
        }
        wheelZoom.cancel(true);
        if (activePointers.size >= 2) {
          lastMultiTouchTime = performance.now();
        }
        activePointers.clear();
        pointerDownSample = null;
        pinchDownSample = null;
        caughtMovingGlide = false;
        caughtTapGestureResetPending = false;
        restoreDoubleClickZoom();
        if (
          dragGlideStateRef.current.type === "dragging" ||
          dragGlideStateRef.current.type === "pending-glide" ||
          dragGlideStateRef.current.type === "pinching" ||
          dragGlideStateRef.current.type === "pending-pinch-glide"
        ) {
          dragGlideStateRef.current = { type: "idle" };
          return;
        }
        settleInterruptedGlide();
      };

      const handleCaptureClick = (e: MouseEvent) => {
        if (!caughtMovingGlide) {
          return;
        }
        caughtMovingGlide = false;
        lastCaughtClickTime = performance.now();
        e.preventDefault();
        e.stopPropagation();
      };

      const handleCaptureDblClick = (e: MouseEvent) => {
        if (performance.now() - lastCaughtClickTime >= 500) {
          return;
        }
        lastCaughtClickTime = -Infinity;
        e.preventDefault();
        e.stopPropagation();
      };

      const handleDragStart = (e: { originalEvent?: Event }) => {
        caughtMovingGlide = false;
        caughtTapGestureResetPending = false;
        if (activePointers.size === 1) {
          restoreDoubleClickZoom();
        }
        lastHoverPoint = null;
        resetPointer();
        setLocationTrackingMode("off");
        if (dragGlideStateRef.current.type === "pinching") {
          pointerDownSample = null;
          return;
        }
        const now = resolveInputTimestamp(e.originalEvent, performance.now());
        const anchor = pointerDownSample;
        pointerDownSample = null;

        if (isMultiTouchLocked(now)) {
          dragGlideStateRef.current = { type: "dragging", samples: [] };
          return;
        }

        dragGlideStateRef.current = {
          type: "dragging",
          samples: startDragInertiaSamples(map, anchor, now),
        };
      };

      const handleDrag = (e: { originalEvent?: Event }) => {
        const dragGlideState = dragGlideStateRef.current;
        const now = resolveInputTimestamp(e.originalEvent, performance.now());
        if (dragGlideState.type === "pending-pinch-glide") {
          if (activePointers.size === 1) {
            if (isMultiTouchLocked(now)) {
              pointerDownSample = createDragInertiaSample(map, now);
            } else {
              const anchor = pointerDownSample;
              pointerDownSample = null;
              dragGlideStateRef.current = {
                type: "dragging",
                samples: startDragInertiaSamples(map, anchor, now),
              };
            }
          }
          return;
        }
        if (dragGlideState.type !== "dragging") {
          return;
        }

        if (isMultiTouchLocked(now)) {
          if (dragGlideState.samples.length > 0) {
            dragGlideStateRef.current = { type: "dragging", samples: [] };
          }
          return;
        }

        dragGlideStateRef.current = {
          type: "dragging",
          samples: appendDragInertiaSample(map, dragGlideState.samples, now),
        };
      };

      const handleDragEnd = (e: { originalEvent?: Event }) => {
        const dragGlideState = dragGlideStateRef.current;
        const endEventType = e.originalEvent?.type;
        const isCancelled =
          endEventType === "touchcancel" || endEventType === "pointercancel";
        if (isCancelled) {
          clearBuiltinInertia(map, activePointers.size > 0);
          if (
            dragGlideState.type === "dragging" ||
            dragGlideState.type === "pending-pinch-glide"
          ) {
            dragGlideStateRef.current = { type: "idle" };
          }
          return;
        }

        const now = resolveInputTimestamp(e.originalEvent, performance.now());

        if (dragGlideState.type === "pending-pinch-glide") {
          clearBuiltinInertia(map, activePointers.size > 0);
          dragGlideStateRef.current = {
            type: "pending-pinch-glide",
            samples: dragGlideState.samples,
            releaseTime: now,
          };
          return;
        }

        if (dragGlideState.type !== "dragging") {
          return;
        }

        if (isMultiTouchLocked(now) || dragGlideState.samples.length < 2) {
          clearBuiltinInertia(map, activePointers.size > 0);
          dragGlideStateRef.current = { type: "idle" };
          return;
        }

        dragGlideStateRef.current = {
          type: "pending-glide",
          samples: dragGlideState.samples,
          releaseTime: now,
        };
      };

      const handleZoomStart = (e: { originalEvent?: Event }) => {
        if (
          activePointers.size < 2 &&
          !hasTwoMapTouches(canvasContainer, e.originalEvent)
        ) {
          return;
        }
        caughtMovingGlide = false;
        caughtTapGestureResetPending = false;
        lastHoverPoint = null;
        resetPointer();
        setLocationTrackingMode("off");
        const now = resolveInputTimestamp(e.originalEvent, performance.now());
        lastMultiTouchTime = now;
        const anchor = pinchDownSample;
        pinchDownSample = null;
        pointerDownSample = null;
        const samples = startPinchZoomSamples(
          map,
          anchor,
          resolvePinchMidpoint(
            canvas,
            canvasContainer,
            e.originalEvent,
            activePointers,
          ),
          now,
        );
        // Only mute while fingers are still on screen; a single-frame pinch whose
        // touchend already ran must not leave doubleClickZoom disabled for the next tap.
        if (
          activePointers.size >= 2 &&
          Math.abs(samples.at(-1)!.zoom - samples[0].zoom) >=
            TWO_FINGER_TAP_MUTE_ZOOM_DELTA
        ) {
          muteDoubleClickZoom();
        }
        dragGlideStateRef.current = {
          type: "pinching",
          samples,
        };
      };

      const handleZoom = (e: { originalEvent?: Event }) => {
        const dragGlideState = dragGlideStateRef.current;
        if (dragGlideState.type !== "pinching") {
          if (
            activePointers.size >= 2 ||
            hasTwoMapTouches(canvasContainer, e.originalEvent)
          ) {
            handleZoomStart(e);
          }
          return;
        }
        if (
          activePointers.size < 2 &&
          !hasTwoMapTouches(canvasContainer, e.originalEvent)
        ) {
          return;
        }
        const now = resolveInputTimestamp(e.originalEvent, performance.now());
        lastMultiTouchTime = now;
        const samples = appendPinchZoomSample(
          map,
          dragGlideState.samples,
          resolvePinchMidpoint(
            canvas,
            canvasContainer,
            e.originalEvent,
            activePointers,
          ),
          now,
        );
        if (
          activePointers.size >= 2 &&
          Math.abs(samples.at(-1)!.zoom - samples[0].zoom) >=
            TWO_FINGER_TAP_MUTE_ZOOM_DELTA
        ) {
          muteDoubleClickZoom();
        }
        dragGlideStateRef.current = {
          type: "pinching",
          samples,
        };
      };

      const handleZoomEnd = (e: { originalEvent?: Event }) => {
        const endEventType = e.originalEvent?.type;
        if (
          endEventType === "touchcancel" ||
          endEventType === "pointercancel"
        ) {
          clearBuiltinInertia(map, activePointers.size > 0);
          if (
            dragGlideStateRef.current.type === "pinching" ||
            dragGlideStateRef.current.type === "pending-pinch-glide"
          ) {
            dragGlideStateRef.current = { type: "idle" };
          }
          return;
        }

        const dragGlideState = dragGlideStateRef.current;
        if (dragGlideState.type !== "pinching") {
          return;
        }

        // Clear MapLibre's built-in zoom HandlerInertia buffer before _fireEvents
        // runs _inertia._onMoveEnd, avoiding double inertia and stationary-hold overshoot.
        clearBuiltinInertia(map, activePointers.size > 0);
        if (dragGlideState.samples.length < 2) {
          dragGlideStateRef.current = { type: "idle" };
          return;
        }

        const now = resolveInputTimestamp(e.originalEvent, performance.now());
        if (activePointers.size === 1) {
          pointerDownSample = createDragInertiaSample(map, now);
        }
        dragGlideStateRef.current = {
          type: "pending-pinch-glide",
          samples: dragGlideState.samples,
          releaseTime: now,
        };
      };

      const handleWheel = (e: maplibregl.MapWheelEvent) => {
        e.originalEvent.preventDefault();
        if (activePointers.size > 0) {
          return;
        }
        const aroundPoint = toCanvasPoint(
          canvas,
          e.originalEvent.clientX,
          e.originalEvent.clientY,
        );
        lastHoverPoint = new maplibregl.Point(aroundPoint.x, aroundPoint.y);
        const wasGliding = dragGlideStateRef.current.type === "gliding";
        if (!wasGliding && map.isEasing()) {
          if (
            classifyWheelZoomEvent(
              e.originalEvent,
              window.devicePixelRatio || 1,
            ) === null
          ) {
            return;
          }
          // Let an interrupted programmatic panTo/flyTo emit its own unsuppressed
          // moveend before wheelZoom's suppressed easeTo steps run.
          map.stop();
        }
        const handled = wheelZoom.handleWheel(e.originalEvent, aroundPoint);
        if (!handled) {
          return;
        }

        caughtMovingGlide = false;
        caughtTapGestureResetPending = false;
        restoreDoubleClickZoom();
        if (wasGliding && map.isEasing()) {
          suppressMoveEnd = true;
          map.stop();
          suppressMoveEnd = false;
        }
        dragGlideStateRef.current = { type: "idle" };
        setLocationTrackingMode("off");
        if (wheelZoom.isActive() || wasGliding) {
          resetPointer();
        }
        if (wasGliding) {
          if (wheelZoom.isActive()) {
            wheelZoom.markUnsettledMove();
          } else if (handleRef.current) {
            onMoveEndEvent(handleRef.current, "user");
          }
        }
      };

      map.on("load", () => {
        void ensurePinImages(map, isMapDisposed)
          .then((ready) => {
            if (!ready || isMapDisposed()) {
              return;
            }
            const initialShops = shopsRef.current;
            map.addSource(SHOPS_SOURCE_ID, {
              type: "geojson",
              data: toGeoJson(initialShops),
            });
            shopsSourceReadyRef.current = true;
            appliedShopCountRef.current = initialShops.length;
            map.addSource(DRAFT_SOURCE_ID, {
              type: "geojson",
              data: draftDataRef.current,
            });
            map.addSource(USER_LOCATION_SOURCE_ID, {
              type: "geojson",
              data: userLocationDataRef.current,
            });
            addShopLayers(map, selectedIdRef.current);
            addDraftLayer(map);
            addUserLocationLayers(map);
            map.on("click", SHOP_PINS_LAYER_ID, handleShopClick);
            refreshHoverCursorOnSettle?.();
          })
          .catch(() => {
            // Pin glyph failed to decode or map was torn down mid-initialization.
          });
      });

      map.on("moveend", handleMoveEnd);
      map.on("click", handleMapClick);
      map.on("mousemove", handleMapMouseMove);
      map.on("mouseout", handleMapMouseOut);
      map.on("dragstart", handleDragStart);
      map.on("drag", handleDrag);
      map.on("dragend", handleDragEnd);
      map.on("zoomstart", handleZoomStart);
      map.on("zoom", handleZoom);
      map.on("zoomend", handleZoomEnd);
      map.on("wheel", handleWheel);
      canvas.addEventListener("pointerdown", handlePointerDown, {
        passive: true,
      });
      container.addEventListener("touchend", handleContainerTouchEnd, {
        passive: true,
      });
      canvasContainer.addEventListener("click", handleCaptureClick, true);
      canvasContainer.addEventListener("dblclick", handleCaptureDblClick, true);
      window.addEventListener("pointermove", handlePointerMove, {
        passive: true,
      });
      window.addEventListener("pointerup", handlePointerFinish, {
        passive: true,
      });
      window.addEventListener("pointercancel", handlePointerFinish, {
        passive: true,
      });
      // Capture phase runs before MapLibre's bubble-phase window blur listener,
      // which reuses the last move event on dragend and would otherwise trigger inertia.
      window.addEventListener("blur", handleWindowBlur, true);

      return () => {
        disposed = true;
        wheelZoom.cancel(false);
        cancelPendingHoverCursorCheck();
        map.off("click", SHOP_PINS_LAYER_ID, handleShopClick);
        map.off("mousemove", handleMapMouseMove);
        map.off("mouseout", handleMapMouseOut);
        map.off("moveend", handleMoveEnd);
        map.off("click", handleMapClick);
        map.off("dragstart", handleDragStart);
        map.off("drag", handleDrag);
        map.off("dragend", handleDragEnd);
        map.off("zoomstart", handleZoomStart);
        map.off("zoom", handleZoom);
        map.off("zoomend", handleZoomEnd);
        map.off("wheel", handleWheel);
        canvas.removeEventListener("pointerdown", handlePointerDown);
        container.removeEventListener("touchend", handleContainerTouchEnd);
        canvasContainer.removeEventListener("click", handleCaptureClick, true);
        canvasContainer.removeEventListener(
          "dblclick",
          handleCaptureDblClick,
          true,
        );
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerFinish);
        window.removeEventListener("pointercancel", handlePointerFinish);
        window.removeEventListener("blur", handleWindowBlur, true);
        map.remove();
        mapRef.current = null;
        handleRef.current = null;
        shopsSourceReadyRef.current = false;
        appliedShopCountRef.current = 0;
      };
    }, []);

    useEffect(() => {
      const map = mapRef.current;
      const container = containerRef.current;
      if (!map || !container) {
        return;
      }
      const control = new maplibregl.AttributionControl({ compact: true });
      map.addControl(control, isPc ? "bottom-right" : "bottom-left");
      container
        .querySelector(".maplibregl-ctrl-attrib")
        ?.classList.remove("maplibregl-compact-show");
      return () => {
        if (mapRef.current === map) {
          map.removeControl(control);
        }
      };
    }, [isPc]);

    useEffect(() => {
      if (!coords) {
        return;
      }

      setUserLocation({
        lat: coords.latitude,
        lng: coords.longitude,
      });
    }, [coords]);

    useEffect(() => {
      if (!shopsSourceReadyRef.current) {
        return;
      }
      const apply = () => {
        const source = mapRef.current?.getSource(SHOPS_SOURCE_ID);
        if (source instanceof GeoJSONSource) {
          source.setData(toGeoJson(shops));
          appliedShopCountRef.current = shops.length;
        }
      };
      // Populate pins immediately on first load; coalesce rapid typing/filter
      // updates so MapLibre's worker does not stall the main thread per keystroke.
      if (appliedShopCountRef.current === 0 && shops.length > 0) {
        apply();
        return;
      }
      const timer = window.setTimeout(apply, SHOPS_SOURCE_UPDATE_DEBOUNCE_MS);
      return () => window.clearTimeout(timer);
    }, [shops]);

    useEffect(() => {
      const source = mapRef.current?.getSource(DRAFT_SOURCE_ID);
      if (source instanceof GeoJSONSource) {
        source.setData(draftGeoJsonData);
      }
    }, [draftGeoJsonData]);

    useEffect(() => {
      const source = mapRef.current?.getSource(USER_LOCATION_SOURCE_ID);
      if (source instanceof GeoJSONSource) {
        source.setData(userLocationGeoJsonData);
      }
    }, [userLocationGeoJsonData]);

    useEffect(() => {
      userLocationRef.current = userLocation;
      if (locationTrackingMode === "off" || !userLocation) {
        return;
      }

      handleRef.current?.syncToUserLocation(userLocation, {
        animate: false,
      });
    }, [locationTrackingMode, userLocation]);

    useEffect(() => {
      onLocationTrackingModeChangeEvent(locationTrackingMode);
    }, [locationTrackingMode]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map?.getLayer(SHOP_SELECTED_LAYER_ID)) {
        return;
      }

      map.setFilter(SHOP_SELECTED_LAYER_ID, [
        "==",
        ["get", "id"],
        selectedId ?? "",
      ]);
    }, [selectedId]);

    return <div ref={containerRef} className="nm-maplibre" />;
  }),
);

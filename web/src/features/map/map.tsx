import { createBasemapStyle } from "@/features/map/basemap-style.ts";
import { initializeMapLibreRuntime } from "@/features/map/pmtiles-protocol.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { useUserGeolocation } from "@/utils/use-user-geolocation.ts";
import maplibregl, { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  DRAG_PAN_INERTIA_OPTIONS,
  TOUCH_PINCH_ZOOM_THRESHOLD,
} from "./drag-inertia.ts";
import {
  createMapHandle,
  createPendingMapHandle,
  toLngLat,
  type LocationTrackingMode,
  type MapHandle,
  type UserLocation,
} from "./map-handle.ts";
import { createMapInteractionController } from "./map-interaction.ts";
import "./map.css";
import { configureMousePanTolerance } from "./maplibre-internals.ts";
import {
  DRAFT_SOURCE_ID,
  SHOPS_SOURCE_ID,
  SHOP_PINS_LAYER_ID,
  SHOP_SELECTED_LAYER_ID,
  USER_LOCATION_SOURCE_ID,
  installShopSources,
  selectedShopFilter,
  toPointGeoJson,
  toShopsGeoJson,
} from "./shop-layers.ts";
import { ensurePinImages } from "./shop-pin-images.ts";

export type {
  LocationTrackingMode,
  MapHandle,
  UserLocation,
} from "./map-handle.ts";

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

const SHOPS_SOURCE_UPDATE_DEBOUNCE_MS = 150;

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
    const initialCenterRef = useRef(initialCenter);
    const initialZoomRef = useRef(initialZoom);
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
      return toPointGeoJson(draftLatLng ?? null);
    }, [draftLatLng]);
    const draftDataRef = useRef(draftGeoJsonData);
    const userLocationGeoJsonData = useMemo(() => {
      return toPointGeoJson(userLocation ?? null);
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

      let disposed = false;
      const isMapDisposed = () => disposed || mapRef.current !== map;

      const interaction = createMapInteractionController({
        map,
        isMapDisposed,
        isSourceReady: () => shopsSourceReadyRef.current,
        onMoveEnd: (source) => {
          if (handleRef.current) {
            onMoveEndEvent(handleRef.current, source);
          }
        },
        stopTracking: () => setLocationTrackingMode("off"),
      });
      handleRef.current = createMapHandle(
        map,
        userLocationRef,
        setLocationTrackingMode,
        interaction.beginProgrammaticMove,
      );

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

      map.on("load", () => {
        void ensurePinImages(map, isMapDisposed)
          .then((ready) => {
            if (!ready || isMapDisposed()) {
              return;
            }

            installShopSources(map, {
              shops: shopsRef.current,
              draft: draftDataRef.current,
              userLocation: userLocationDataRef.current,
              selectedId: selectedIdRef.current,
              onShopsReady: (count) => {
                shopsSourceReadyRef.current = true;
                appliedShopCountRef.current = count;
              },
            });
            map.on("click", SHOP_PINS_LAYER_ID, handleShopClick);
            interaction.refreshHoverCursor();
          })
          .catch(() => {
            // Pin glyph failed to decode or map was torn down mid-initialization.
          });
      });

      const detach = interaction.attach({
        container,
        handleMapClick,
        handleShopClick,
      });
      return () => {
        disposed = true;
        detach();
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
          source.setData(toShopsGeoJson(shops));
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

      map.setFilter(SHOP_SELECTED_LAYER_ID, selectedShopFilter(selectedId));
    }, [selectedId]);

    return <div ref={containerRef} className="nm-maplibre" />;
  }),
);

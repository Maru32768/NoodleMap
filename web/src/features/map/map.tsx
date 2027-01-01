import { useColorMode } from "@/components/ui/color-mode.tsx";
import {
  createBasemapStyle,
  type ColorMode,
} from "@/features/map/basemap-style.ts";
import { initializeMapLibreRuntime } from "@/features/map/pmtiles-protocol.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { toastGeolocationError } from "@/utils/toast.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { useUserGeolocation } from "@/utils/use-user-geolocation.ts";
import maplibregl, { Map as MapLibreMap } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  forwardRef,
  memo,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  DRAG_PAN_INERTIA_OPTIONS,
  TOUCH_PINCH_ZOOM_THRESHOLD,
} from "./drag-inertia.ts";
import { createHoverPinOverlay } from "./hover-pin-overlay.ts";
import {
  createMapHandle,
  createPendingMapHandle,
  toLngLat,
  type LocationTrackingMode,
  type MapHandle,
  type PendingMapHandle,
  type UserLocation,
} from "./map-handle.ts";
import { createMapInteractionController } from "./map-interaction.ts";
import "./map.css";
import { configureMousePanTolerance } from "./maplibre-internals.ts";
import { createPhotoMarkersController } from "./photo-markers.ts";
import { createShopLayersController, keepShopLayers } from "./shop-layers.ts";
import { ensurePinImages } from "./shop-pin-images.ts";

export type {
  LocationTrackingMode,
  MapBounds,
  MapHandle,
  UserLocation,
} from "./map-handle.ts";

// next-themes resolves the OS setting only after its first effect, which runs after the map's.
function systemColorMode(): ColorMode {
  return window.matchMedia("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
}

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
  /** Also called with each new fix, so a listener can keep up with where the user is. */
  onLocationTrackingModeChange?: (
    mode: LocationTrackingMode,
    location: UserLocation | null,
  ) => void;
  cooperativeWheelZoom?: boolean;
  aboveMobileSheet?: boolean;
  compactCredits?: boolean;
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
      cooperativeWheelZoom = false,
      aboveMobileSheet = false,
      compactCredits = false,
    },
    ref,
  ) {
    const isPc = useIsPc();
    const { colorMode: resolvedColorMode } = useColorMode();
    const colorMode: ColorMode =
      (resolvedColorMode ?? systemColorMode()) === "dark" ? "dark" : "light";
    const colorModeRef = useRef(colorMode);
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<MapLibreMap | null>(null);
    const creditsShownRef = useRef(false);
    const handleRef = useRef<MapHandle | null>(null);
    const pendingHandleRef = useRef<PendingMapHandle | null>(null);
    const layersRef = useRef<ReturnType<
      typeof createShopLayersController
    > | null>(null);
    const photoMarkersRef = useRef<ReturnType<
      typeof createPhotoMarkersController
    > | null>(null);
    const interactionRef = useRef<ReturnType<
      typeof createMapInteractionController
    > | null>(null);
    const initialCenterRef = useRef(initialCenter);
    const initialZoomRef = useRef(initialZoom);
    const cooperativeWheelZoomRef = useRef(cooperativeWheelZoom);
    const [userLocation, setUserLocation] = useState<UserLocation | null>(null);
    const userLocationRef = useRef<UserLocation | null>(null);
    const syncedFollowLocationRef = useRef<UserLocation | null>(null);
    const [locationTrackingMode, setLocationTrackingMode] =
      useState<LocationTrackingMode>("off");
    const locationTrackingModeRef = useRef<LocationTrackingMode>("off");
    const { requestLocation } = useUserGeolocation({
      watchPosition: true,
      autoStartOnlyIfGranted: true,
      onPosition: (nextCoords) => {
        const nextLocation = {
          lat: nextCoords.latitude,
          lng: nextCoords.longitude,
        };
        userLocationRef.current = nextLocation;
        setUserLocation(nextLocation);
        if (locationTrackingModeRef.current === "locating") {
          syncedFollowLocationRef.current = nextLocation;
          locationTrackingModeRef.current = "follow";
          setLocationTrackingMode("follow");
          handleRef.current?.panTo([nextLocation.lat, nextLocation.lng]);
        }
      },
      onError: (reason) => {
        if (reason === "permission_denied") {
          userLocationRef.current = null;
          setUserLocation(null);
        }
        const mode = locationTrackingModeRef.current;
        if (
          mode === "locating" ||
          (mode === "follow" && reason === "permission_denied")
        ) {
          locationTrackingModeRef.current = "off";
          setLocationTrackingMode("off");
        }
        if (mode === "locating") {
          toastGeolocationError(reason);
        }
      },
    });

    // Not useEffectEvent: react-dom 19.2 never refreshes its handler inside
    // memo/forwardRef components, which froze onMapClick at its first-render
    // value (the admin pin-drop add did nothing).
    const handlersRef = useRef({
      onSelect,
      onMoveEnd,
      onMapClick,
      onLocationTrackingModeChange,
      requestLocation,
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
      handlersRef.current.onLocationTrackingModeChange?.(
        mode,
        userLocationRef.current,
      );
    };
    const shopsRef = useRef(shops);
    const selectedIdRef = useRef(selectedId);
    const draftRef = useRef(draftLatLng ?? null);

    useLayoutEffect(() => {
      initialCenterRef.current = initialCenter;
      initialZoomRef.current = initialZoom;
      handlersRef.current = {
        onSelect,
        onMoveEnd,
        onMapClick,
        onLocationTrackingModeChange,
        requestLocation,
      };
      shopsRef.current = shops;
      selectedIdRef.current = selectedId;
      draftRef.current = draftLatLng ?? null;
      userLocationRef.current = userLocation;
      locationTrackingModeRef.current = locationTrackingMode;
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
        style: createBasemapStyle(colorModeRef.current),
      });

      map.dragPan.enable(DRAG_PAN_INERTIA_OPTIONS);
      configureMousePanTolerance(map);
      map.touchZoomRotate.disableRotation();
      map.touchZoomRotate.setZoomThreshold(TOUCH_PINCH_ZOOM_THRESHOLD);
      map.touchPitch.disable();
      mapRef.current = map;

      let disposed = false;
      const isMapDisposed = () => disposed || mapRef.current !== map;

      // On a map that takes clicks for itself, a click meant for the map would also select the shop whose name it lands on.
      const namesAreTargets = !handlersRef.current.onMapClick;
      const layers = createShopLayersController(
        map,
        (id, latlng) => {
          onSelectEvent(id, { source: "map", latlng });
        },
        () => {
          interactionRef.current?.refreshHoverCursor();
        },
        namesAreTargets,
      );
      layersRef.current = layers;

      const photoMarkers = createPhotoMarkersController(map, (id, latlng) => {
        onSelectEvent(id, { source: "map", latlng });
      });
      photoMarkersRef.current = photoMarkers;

      const hoverOverlay = createHoverPinOverlay(map);

      const interaction = createMapInteractionController({
        map,
        isMapDisposed,
        isSourceReady: layers.isReady,
        onHoverChange: (hovered) => {
          // A photo covers its pin, so that pin enlarged would show only its rim and its 休 badge around the photo.
          const onPhoto = photoMarkers.setHovered(hovered?.id ?? null);
          hoverOverlay.setHovered(onPhoto ? null : hovered);
        },
        namesAreTargets,
        cooperativeWheelZoom: cooperativeWheelZoomRef.current,
        onMoveEnd: (source) => {
          photoMarkers.sync();
          if (handleRef.current) {
            onMoveEndEvent(handleRef.current, source);
          }
        },
        stopTracking: () => {
          locationTrackingModeRef.current = "off";
          setLocationTrackingMode("off");
        },
      });
      interactionRef.current = interaction;
      map.on("resize", photoMarkers.sync);
      // MapLibre checks for `load` only while rendering, and a failed tile schedules no render, so the pins
      // would wait for the next pan whenever the last pending tile fails, as tiles not on the device do offline.
      map.on("error", (event) => {
        console.error(event.error);
        map.triggerRepaint();
      });
      handleRef.current = createMapHandle(
        map,
        userLocationRef,
        (mode) => {
          locationTrackingModeRef.current = mode;
          setLocationTrackingMode(mode);
        },
        interaction.beginProgrammaticMove,
        (location) => {
          syncedFollowLocationRef.current = location;
        },
        () => {
          if (locationTrackingModeRef.current === "locating") {
            return;
          }
          locationTrackingModeRef.current = "locating";
          setLocationTrackingMode("locating");
          handlersRef.current.requestLocation();
        },
      );

      const handleMapClick = (e: maplibregl.MapMouseEvent) => {
        const { lat, lng } = e.lngLat.wrap();
        onMapClickEvent({ lat, lng });
      };

      map.on("load", () => {
        void ensurePinImages(map, isMapDisposed)
          .then((ready) => {
            if (!ready || isMapDisposed()) {
              return;
            }

            layers.install({
              shops: shopsRef.current,
              draft: draftRef.current,
              userLocation: userLocationRef.current,
              selectedId: selectedIdRef.current,
              colorMode: colorModeRef.current,
            });
            photoMarkers.setSelected(selectedIdRef.current);
            photoMarkers.setShops(
              handlersRef.current.onMapClick ? [] : shopsRef.current,
            );
            if (handleRef.current) {
              onMoveEndEvent(handleRef.current, "programmatic");
            }
            interaction.refreshHoverCursor();
          })
          .catch(() => {
            // Pin glyph failed to decode or map was torn down mid-initialization.
          });
      });

      const detach = interaction.attach({
        container,
        handleMapClick,
      });
      pendingHandleRef.current?.flush(handleRef.current);
      return () => {
        disposed = true;
        map.off("resize", photoMarkers.sync);
        interactionRef.current = null;
        hoverOverlay.dispose();
        photoMarkers.dispose();
        photoMarkersRef.current = null;
        layers.dispose();
        layersRef.current = null;
        detach();
        map.remove();
        mapRef.current = null;
        handleRef.current = null;
      };
    }, []);

    useEffect(() => {
      const map = mapRef.current;
      const container = containerRef.current;
      if (!map || !container) {
        return;
      }
      const control = new maplibregl.AttributionControl({
        compact: !isPc || compactCredits,
      });
      map.addControl(control, isPc ? "bottom-right" : "bottom-left");
      // MapLibre opens compact credits until the first drag. Once they have been shown, a re-added control stays closed so the legend is not hidden again.
      if (creditsShownRef.current && isPc && compactCredits) {
        const credits = container.querySelector(".maplibregl-ctrl-attrib");
        credits?.classList.remove("maplibregl-compact-show");
        credits?.removeAttribute("open");
      }
      creditsShownRef.current = true;
      return () => {
        if (mapRef.current === map) {
          map.removeControl(control);
        }
      };
    }, [isPc, compactCredits]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map || colorModeRef.current === colorMode) {
        return;
      }
      colorModeRef.current = colorMode;
      // A style that cannot be diffed is rebuilt without the pin images.
      // shortcut: on that rebuild, shop, selection and location updates that arrive before the new style loads are dropped and the pre-switch state returns, re-push the controller's latest state on style.load if switches start landing mid-update.
      map.once("style.load", () => {
        void ensurePinImages(map, () => mapRef.current !== map);
      });
      map.setStyle(createBasemapStyle(colorMode), {
        transformStyle: (previous, next) =>
          previous ? keepShopLayers(previous, next, colorMode) : next,
      });
    }, [colorMode]);

    const disablePhotoPins = Boolean(onMapClick);
    useEffect(() => {
      interactionRef.current?.resetHover();
      layersRef.current?.setShops(shops);
      photoMarkersRef.current?.setShops(disablePhotoPins ? [] : shops);
    }, [shops, disablePhotoPins]);

    useEffect(() => {
      layersRef.current?.setDraft(draftLatLng ?? null);
    }, [draftLatLng]);

    useEffect(() => {
      layersRef.current?.setUserLocation(userLocation);
    }, [userLocation]);

    useEffect(() => {
      userLocationRef.current = userLocation;
      if (locationTrackingMode !== "follow") {
        syncedFollowLocationRef.current = null;
        return;
      }
      if (!userLocation || syncedFollowLocationRef.current === userLocation) {
        return;
      }

      syncedFollowLocationRef.current = userLocation;
      handleRef.current?.panTo([userLocation.lat, userLocation.lng], {
        animate: false,
      });
    }, [locationTrackingMode, userLocation]);

    useEffect(() => {
      onLocationTrackingModeChangeEvent(locationTrackingMode);
    }, [locationTrackingMode, userLocation]);

    useEffect(() => {
      layersRef.current?.setSelected(selectedId);
      photoMarkersRef.current?.setSelected(selectedId);
      // Selecting can give the hovered shop its photo, which the enlarged pin must not stay under.
      interactionRef.current?.resetHover();
      interactionRef.current?.refreshHoverCursor();
    }, [selectedId]);

    return (
      <div
        ref={containerRef}
        className={
          aboveMobileSheet
            ? "nm-maplibre nm-maplibre--above-sheet"
            : "nm-maplibre"
        }
      />
    );
  }),
);

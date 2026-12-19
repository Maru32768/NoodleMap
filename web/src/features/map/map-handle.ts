import type { Map as MapLibreMap } from "maplibre-gl";
import type { RefObject } from "react";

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

const DEFAULT_PAN_DURATION_MS = 450;

export function toLngLat(center: [number, number]): [number, number] {
  return [center[1], center[0]];
}

export function createMapHandle(
  map: MapLibreMap,
  userLocationRef: RefObject<UserLocation | null>,
  setLocationTrackingMode: (mode: LocationTrackingMode) => void,
  beginProgrammaticMove: () => void,
): MapHandle {
  return {
    getCenter: () => {
      const center = map.getCenter();
      return { lat: center.lat, lng: center.lng };
    },
    getZoom: () => map.getZoom(),
    flyTo: (center) => {
      beginProgrammaticMove();
      map.flyTo({ center: toLngLat(center), essential: true });
    },
    panTo: (center, options) => {
      beginProgrammaticMove();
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
      beginProgrammaticMove();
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
      beginProgrammaticMove();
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

export function createPendingMapHandle(
  handleRef: RefObject<MapHandle | null>,
  fallbackCenterRef: RefObject<[number, number]>,
  fallbackZoomRef: RefObject<number>,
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

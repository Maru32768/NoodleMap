import type { Map as MapLibreMap } from "maplibre-gl";
import type { RefObject } from "react";

export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export function isInBounds(
  point: { lat: number; lng: number },
  bounds: MapBounds,
): boolean {
  return (
    point.lat >= bounds.south &&
    point.lat <= bounds.north &&
    point.lng >= bounds.west &&
    point.lng <= bounds.east
  );
}

export function readMapBounds(map: MapLibreMap): MapBounds | null {
  const bounds = map.getBounds?.();
  if (!bounds) {
    return null;
  }
  return {
    north: bounds.getNorth(),
    south: bounds.getSouth(),
    east: bounds.getEast(),
    west: bounds.getWest(),
  };
}

export interface MapHandle {
  getCenter: () => { lat: number; lng: number };
  getZoom: () => number;
  getBounds?: () => MapBounds | null;
  panTo: (
    center: [number, number],
    options?: { animate?: boolean; duration?: number; zoom?: number },
  ) => void;
  requestUserLocationTracking: () => boolean;
}

export interface PendingMapHandle extends MapHandle {
  flush: (handle: MapHandle) => void;
}

export interface UserLocation {
  lat: number;
  lng: number;
}

export type LocationTrackingMode = "off" | "follow";

const DEFAULT_PAN_DURATION_MS = 450;
const EASE_OUT_CUBIC = (t: number) => 1 - Math.pow(1 - t, 3);

export function toLngLat(center: [number, number]): [number, number] {
  return [center[1], center[0]];
}

export function createMapHandle(
  map: MapLibreMap,
  userLocationRef: RefObject<UserLocation | null>,
  setLocationTrackingMode: (mode: LocationTrackingMode) => void,
  beginProgrammaticMove: () => void,
  onFollowStarted?: (location: UserLocation) => void,
): MapHandle {
  const easeToCenter = (center: [number, number], duration?: number) => {
    map.easeTo({
      center: toLngLat(center),
      duration: duration ?? DEFAULT_PAN_DURATION_MS,
      easing: EASE_OUT_CUBIC,
      essential: true,
    });
  };

  return {
    getCenter: () => {
      const center = map.getCenter();
      return { lat: center.lat, lng: center.lng };
    },
    getZoom: () => map.getZoom(),
    getBounds: () => readMapBounds(map),
    panTo: (center, options) => {
      beginProgrammaticMove();
      if (options?.animate === false) {
        map.jumpTo({
          center: toLngLat(center),
          ...(options.zoom !== undefined ? { zoom: options.zoom } : {}),
        });
        return;
      }

      easeToCenter(center, options?.duration);
    },
    requestUserLocationTracking: () => {
      const location = userLocationRef.current;
      if (!location) {
        return false;
      }

      onFollowStarted?.(location);
      setLocationTrackingMode("follow");
      beginProgrammaticMove();
      easeToCenter([location.lat, location.lng]);
      return true;
    },
  };
}

export function createPendingMapHandle(
  handleRef: RefObject<MapHandle | null>,
  fallbackCenterRef: RefObject<[number, number]>,
  fallbackZoomRef: RefObject<number>,
): PendingMapHandle {
  let pendingPan: {
    center: [number, number];
    options?: { animate?: boolean; duration?: number; zoom?: number };
  } | null = null;

  return {
    getCenter: () => {
      if (handleRef.current) {
        return handleRef.current.getCenter();
      }
      const center = fallbackCenterRef.current;
      return { lat: center[0], lng: center[1] };
    },
    getZoom: () => handleRef.current?.getZoom() ?? fallbackZoomRef.current,
    getBounds: () => handleRef.current?.getBounds?.() ?? null,
    panTo: (center, options) => {
      if (handleRef.current) {
        handleRef.current.panTo(center, options);
        return;
      }
      pendingPan = { center, options };
    },
    requestUserLocationTracking: () =>
      handleRef.current?.requestUserLocationTracking() ?? false,
    flush: (handle) => {
      if (!pendingPan) {
        return;
      }
      const next = pendingPan;
      pendingPan = null;
      handle.panTo(next.center, next.options);
    },
  };
}

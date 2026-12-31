import type {
  LngLat,
  LngLatBoundsLike,
  Map as MapLibreMap,
  PaddingOptions,
} from "maplibre-gl";
import type { RefObject } from "react";

export interface MapBounds {
  north: number;
  south: number;
  east: number;
  west: number;
}

export function unwrappedEast({ west, east }: MapBounds): number {
  return east < west ? east + 360 : east;
}

export function isInBounds(
  point: { lat: number; lng: number },
  bounds: MapBounds,
): boolean {
  const east = unwrappedEast(bounds);
  // Compare the nearest world copy directly so rounding cannot exclude a pin on the edge.
  const center = (bounds.west + east) / 2;
  const lng = point.lng + 360 * Math.round((center - point.lng) / 360);
  return (
    point.lat >= bounds.south &&
    point.lat <= bounds.north &&
    lng >= bounds.west &&
    lng <= east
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

export interface MapPanOptions {
  animate?: boolean;
  duration?: number;
}

export interface MapFitBoundsOptions {
  padding?: number | PaddingOptions;
  maxZoom?: number;
  animate?: boolean;
}

export interface MapCamera {
  center: [number, number];
  zoom: number;
}

export interface MapHandle {
  getCenter: () => { lat: number; lng: number };
  getZoom: () => number;
  getBounds?: () => MapBounds | null;
  panTo: (center: [number, number], options?: MapPanOptions) => void;
  /** The camera it moves to, or null when the bounds cannot fit inside the padding. */
  fitBounds?: (
    bounds: MapBounds,
    options?: MapFitBoundsOptions,
  ) => MapCamera | null;
  requestUserLocationTracking: () => boolean;
}

export interface PendingMapHandle extends MapHandle {
  flush: (handle: MapHandle) => void;
}

export interface UserLocation {
  lat: number;
  lng: number;
}

export type LocationTrackingMode = "off" | "locating" | "follow";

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
  onLocationMissing?: () => void,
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
        map.jumpTo({ center: toLngLat(center) });
        return;
      }

      easeToCenter(center, options?.duration);
    },
    fitBounds: (bounds, options) => {
      const box: LngLatBoundsLike = [
        [bounds.west, bounds.south],
        [bounds.east, bounds.north],
      ];
      const fit = {
        padding: options?.padding ?? 48,
        maxZoom: options?.maxZoom ?? 15,
      };
      // MapLibre skips such a fit, and the moveend it never fires would then be counted against the next move.
      const camera = map.cameraForBounds(box, fit);
      if (!camera?.center || camera.zoom === undefined) {
        return null;
      }
      // Following would pull the camera straight back to the user.
      setLocationTrackingMode("off");
      beginProgrammaticMove();
      map.fitBounds(box, {
        ...fit,
        animate: options?.animate ?? true,
        duration: options?.animate === false ? 0 : DEFAULT_PAN_DURATION_MS,
      });
      // cameraForBounds returns a LngLat; importing LngLat to convert would pull MapLibre into the search page's chunk.
      const center = camera.center as LngLat;
      return { center: [center.lat, center.lng], zoom: camera.zoom };
    },
    requestUserLocationTracking: () => {
      const location = userLocationRef.current;
      if (!location) {
        onLocationMissing?.();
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
  let pendingMove:
    | {
        kind: "pan";
        center: [number, number];
        options?: MapPanOptions;
      }
    | {
        kind: "fit";
        bounds: MapBounds;
        options?: MapFitBoundsOptions;
      }
    | null = null;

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
      pendingMove = { kind: "pan", center, options };
    },
    fitBounds: (bounds, options) => {
      if (handleRef.current) {
        return handleRef.current.fitBounds?.(bounds, options) ?? null;
      }
      pendingMove = { kind: "fit", bounds, options };
      return null;
    },
    requestUserLocationTracking: () =>
      handleRef.current?.requestUserLocationTracking() ?? false,
    flush: (handle) => {
      if (!pendingMove) {
        return;
      }
      const next = pendingMove;
      pendingMove = null;
      if (next.kind === "pan") {
        handle.panTo(next.center, next.options);
      } else {
        handle.fitBounds?.(next.bounds, next.options);
      }
    },
  };
}

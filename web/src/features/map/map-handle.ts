import type {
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
  selection?: {
    padding: Required<PaddingOptions>;
    fromMap: boolean;
    onSettled: () => void;
  };
}

export interface MapFitBoundsOptions {
  padding?: number | PaddingOptions;
  maxZoom?: number;
  animate?: boolean;
}

export interface MapHandle {
  getCenter: () => { lat: number; lng: number };
  /** The point in the middle of what the padding leaves of the map, which is where a selection puts its pin. */
  getVisibleCenter?: (
    padding: Required<PaddingOptions>,
  ) => { lat: number; lng: number } | null;
  getZoom: () => number;
  getBounds?: () => MapBounds | null;
  panTo: (center: [number, number], options?: MapPanOptions) => void;
  /** False when the bounds cannot fit inside the padding and the map stays put. */
  fitBounds?: (bounds: MapBounds, options?: MapFitBoundsOptions) => boolean;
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

function visibleCenterOffset({
  left,
  right,
  top,
  bottom,
}: Required<PaddingOptions>): [number, number] {
  return [(left - right) / 2, (top - bottom) / 2];
}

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
    getVisibleCenter: (padding) => {
      const { clientWidth, clientHeight } = map.getContainer();
      const [x, y] = visibleCenterOffset(padding);
      const { lat, lng } = map.unproject([
        clientWidth / 2 + x,
        clientHeight / 2 + y,
      ]);
      return { lat, lng };
    },
    getZoom: () => map.getZoom(),
    getBounds: () => readMapBounds(map),
    panTo: (center, options) => {
      if (options?.selection) {
        // The search page can reappear before ResizeObserver has updated MapLibre's center point.
        const { clientWidth, clientHeight } = map.getContainer();
        if (
          clientWidth !== map.transform.width ||
          clientHeight !== map.transform.height
        ) {
          map.resize();
        }
        const { padding, fromMap, onSettled } = options.selection;
        const target = toLngLat(center);
        if (fromMap) {
          const { left, right, top, bottom } = padding;
          const { x, y } = map.project(target);
          if (
            x >= left &&
            x <= clientWidth - right &&
            y >= top &&
            y <= clientHeight - bottom
          ) {
            return;
          }
        }
        const zoom = map.getZoom();
        setLocationTrackingMode("off");
        beginProgrammaticMove();
        // Finish the previous ease before listening: stop also fires moveend.
        map.stop();
        map.once("moveend", onSettled);
        map.easeTo({
          center: target,
          offset: visibleCenterOffset(padding),
          zoom: !fromMap && zoom < 14 ? 15 : zoom,
          duration: options.animate === false ? 0 : DEFAULT_PAN_DURATION_MS,
          easing: EASE_OUT_CUBIC,
          essential: true,
        });
        return;
      }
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
      if (!map.cameraForBounds(box, fit)) {
        return false;
      }
      // Following would pull the camera straight back to the user.
      setLocationTrackingMode("off");
      beginProgrammaticMove();
      map.fitBounds(box, {
        ...fit,
        animate: options?.animate ?? true,
        duration: options?.animate === false ? 0 : DEFAULT_PAN_DURATION_MS,
      });
      return true;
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
    getVisibleCenter: (padding) =>
      handleRef.current?.getVisibleCenter?.(padding) ?? null,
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
        return handleRef.current.fitBounds?.(bounds, options) ?? false;
      }
      pendingMove = { kind: "fit", bounds, options };
      return false;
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

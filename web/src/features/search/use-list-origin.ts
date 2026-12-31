import { distanceM } from "@/features/map/lat-lng.ts";
import type {
  LocationTrackingMode,
  UserLocation,
} from "@/features/map/map-handle.ts";
import type { MapCenter } from "@/features/search/search-state-storage.ts";
import { useCallback, useMemo, useState } from "react";

// GPS jitter stays under this; a shorter step would reorder the rows while the user stands still.
const FOLLOW_STEP_M = 50;

/**
 * Where the list sorts and measures from: the user's location while the map
 * follows it, otherwise the given center of the map.
 */
export function useListOrigin(mapCenter: MapCenter) {
  const [location, setLocation] = useState<UserLocation | null>(null);

  const handleTrackingModeChange = useCallback(
    (mode: LocationTrackingMode, at: UserLocation | null) => {
      setLocation((current) => {
        if (mode !== "follow" || !at) {
          return null;
        }
        return current && distanceM(current, at) < FOLLOW_STEP_M ? current : at;
      });
    },
    [],
  );

  const [lat, lng] = mapCenter;
  const origin = useMemo(() => location ?? { lat, lng }, [location, lat, lng]);

  return { origin, fromLocation: location !== null, handleTrackingModeChange };
}

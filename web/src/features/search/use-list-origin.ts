import type {
  LocationTrackingMode,
  UserLocation,
} from "@/features/map/map-handle.ts";
import type { MapCenter } from "@/features/search/search-state-storage.ts";
import { useCallback, useMemo, useState } from "react";

/**
 * Where the list sorts and measures from: the user's location while the map
 * follows it, otherwise the center the user last moved the map to. A
 * selection's pan moves neither, so the rows hold still under a click.
 */
export function useListOrigin(initialCenter: MapCenter) {
  const [mapCenter, setMapCenter] = useState(initialCenter);
  // Read once when following starts, as in the admin list: GPS jitter would otherwise reorder the rows.
  // shortcut: walking away while following keeps the starting point, re-read it past a distance once that matters.
  const [location, setLocation] = useState<UserLocation | null>(null);

  const handleTrackingModeChange = useCallback(
    (mode: LocationTrackingMode, at: UserLocation | null) => {
      setLocation(mode === "follow" ? at : null);
    },
    [],
  );

  const origin = useMemo(
    () => location ?? { lat: mapCenter[0], lng: mapCenter[1] },
    [location, mapCenter],
  );

  return {
    origin,
    fromLocation: location !== null,
    handleUserMove: setMapCenter,
    handleTrackingModeChange,
  };
}

import type { MapHandle, MapSelectDetails } from "@/features/map/map.tsx";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { SHOP_PARAM } from "@/utils/path.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  type RefObject,
} from "react";
import { useLocation, useNavigate } from "react-router";
import { restoresSearchCamera } from "./search-navigation.tsx";
import type { MapView } from "./search-state-storage.ts";
import {
  decideSelectionCamera,
  queueSelectionPending,
  type SelectionCameraState,
} from "./selection-camera.ts";

export function useShopSelection({
  active,
  shops,
  partial = false,
  mapReady,
  mapRef,
  zoom,
  handleMapViewChange,
}: {
  active: boolean;
  shops: Shop[] | undefined;
  partial?: boolean;
  mapReady: boolean;
  mapRef: RefObject<Pick<MapHandle, "panTo"> | null>;
  zoom: number;
  handleMapViewChange: (view: MapView) => void;
}) {
  // The selected shop lives in `?shop=<id>` so the detail view is linkable.
  const location = useLocation();
  const navigate = useNavigate();
  const selectedId = useMemo(
    () =>
      new URLSearchParams(location.search).get(SHOP_PARAM)?.toLowerCase() ??
      null,
    [location.search],
  );
  // Keep select/close stable for the map and list while using the latest URL.
  const route = useRef({ location, navigate, selectedId });
  const mapZoomRef = useRef(zoom);
  useLayoutEffect(() => {
    route.current = { location, navigate, selectedId };
    mapZoomRef.current = zoom;
  });

  const setSelectedId = useCallback((id: string | null, expected?: string) => {
    const { location, navigate, selectedId } = route.current;
    if (expected !== undefined && expected !== selectedId) {
      return;
    }
    const next = new URLSearchParams(location.search);
    if (id) {
      next.set(SHOP_PARAM, id);
    } else {
      next.delete(SHOP_PARAM);
    }
    void navigate(
      {
        pathname: location.pathname,
        search: next.toString(),
        hash: location.hash,
      },
      { replace: true },
    );
  }, []);
  const restoreCamera = restoresSearchCamera(location.state);
  const camera = useRef<SelectionCameraState>({
    handledLocationKey: restoreCamera ? location.key : null,
    appliedSelectedId: null,
    pending: null,
  });

  const selectedShop = useMemo(
    () => shops?.find((r) => r.id === selectedId) ?? undefined,
    [shops, selectedId],
  );

  useEffect(() => {
    const decision = decideSelectionCamera(camera.current, {
      active,
      selectedId,
      // A missing row only invalidates a shared link after a complete read.
      shopsLoaded: !!shops && (!partial || !!selectedShop),
      selectedShop,
      mapReady,
      locationKey: location.key,
      restoreCamera,
    });
    camera.current = decision.state;
    if (decision.action === "clear") {
      setSelectedId(null);
    } else if (decision.action === "pan") {
      const { center, animate } = decision;
      handleMapViewChange({ center, zoom: mapZoomRef.current });
      mapRef.current?.panTo(center, { animate });
    }
  }, [
    active,
    shops,
    partial,
    selectedId,
    selectedShop,
    mapReady,
    setSelectedId,
    handleMapViewChange,
    location.key,
    restoreCamera,
    mapRef,
  ]);

  const select = useCallback(
    (id: string, details: MapSelectDetails = { source: "external" }) => {
      const normalized = id.toLowerCase();
      camera.current = queueSelectionPending(camera.current, normalized, details);
      setSelectedId(normalized);
    },
    [setSelectedId],
  );

  const clear = useCallback(() => {
    setSelectedId(null);
  }, [setSelectedId]);

  const clearIfSelected = useCallback(
    (id: string) => {
      setSelectedId(null, id.toLowerCase());
    },
    [setSelectedId],
  );

  return { selectedId, selectedShop, select, clear, clearIfSelected };
}

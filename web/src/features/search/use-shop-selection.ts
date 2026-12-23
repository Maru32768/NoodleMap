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
  type SetStateAction,
} from "react";
import { useLocation, useSearchParams } from "react-router";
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
  mapReady,
  mapRef,
  zoom,
  handleMapViewChange,
}: {
  active: boolean;
  shops: Shop[] | undefined;
  mapReady: boolean;
  mapRef: RefObject<Pick<MapHandle, "panTo"> | null>;
  zoom: number;
  handleMapViewChange: (view: MapView) => void;
}) {
  // The selected shop lives in `?shop=<id>` so the detail view is linkable.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get(SHOP_PARAM);
  // setSearchParams changes identity with every URL change; a ref keeps the
  // select/close callbacks stable for the map and list children.
  const setSearchParamsRef = useRef(setSearchParams);
  const mapZoomRef = useRef(zoom);
  useLayoutEffect(() => {
    setSearchParamsRef.current = setSearchParams;
    mapZoomRef.current = zoom;
  });

  const setSelectedId = useCallback((update: SetStateAction<string | null>) => {
    setSearchParamsRef.current(
      (prev) => {
        const next = new URLSearchParams(prev);
        const id =
          typeof update === "function" ? update(prev.get(SHOP_PARAM)) : update;
        if (id) {
          next.set(SHOP_PARAM, id);
        } else {
          next.delete(SHOP_PARAM);
        }
        return next;
      },
      { replace: true },
    );
  }, []);

  const location = useLocation();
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
      shopsLoaded: !!shops,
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
      camera.current = queueSelectionPending(camera.current, id, details);
      setSelectedId(id);
    },
    [setSelectedId],
  );

  const clear = useCallback(() => {
    setSelectedId(null);
  }, [setSelectedId]);

  const clearIfSelected = useCallback(
    (id: string) => {
      setSelectedId((current) => (current === id ? null : current));
    },
    [setSelectedId],
  );

  return { selectedId, selectedShop, select, clear, clearIfSelected };
}

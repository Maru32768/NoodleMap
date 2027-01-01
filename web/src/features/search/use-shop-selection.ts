import type { MapSelectDetails } from "@/features/map/map.tsx";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { SHOP_PARAM } from "@/utils/path.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router";
import {
  restoresSearchCamera,
  shopHistory,
  shopNavigation,
} from "./search-navigation.tsx";
import type { MapCenter } from "./search-state-storage.ts";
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
  onPan,
  readListDetent,
}: {
  active: boolean;
  shops: Shop[] | undefined;
  partial?: boolean;
  mapReady: boolean;
  readListDetent?: () => string | undefined;
  onPan: (
    center: MapCenter,
    options: { animate: boolean; fromMap: boolean },
  ) => void;
}) {
  // The selected shop lives in `?shop=<id>` so the detail view is linkable.
  const location = useLocation();
  const navigate = useNavigate();
  const historyMove = useNavigationType() === "POP";
  const [closingFrom, setClosingFrom] = useState<string | null>(null);
  const closing = closingFrom !== null && closingFrom !== location.key;
  const urlId = useMemo(
    () =>
      new URLSearchParams(location.search).get(SHOP_PARAM)?.toLowerCase() ??
      null,
    [location.search],
  );
  if (closing && !urlId) {
    setClosingFrom(null);
  }
  const selectedId = closing ? null : urlId;
  const { listDetent } = shopHistory(location.state);
  const selectedShop = useMemo(
    () => shops?.find((shop) => shop.id === selectedId),
    [shops, selectedId],
  );
  // A second click can arrive before React Router commits the first transition.
  const navigatingFrom = useRef<string | null>(null);
  const currentRoute = {
    location,
    navigate,
    selectedId,
    selectedShop,
    onPan,
    readListDetent,
  };
  const route = useRef(currentRoute);
  useLayoutEffect(() => {
    if (navigatingFrom.current !== location.key) {
      navigatingFrom.current = null;
    }
    route.current = currentRoute;
  });

  const setSelectedId = useCallback((id: string | null, expected?: string) => {
    const { location, navigate, selectedId } = route.current;
    if (expected !== undefined && expected !== selectedId) {
      return;
    }
    navigatingFrom.current = location.key;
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
      id
        ? shopNavigation(location, id, route.current.readListDetent)
        : { replace: true },
    );
  }, []);
  const restoreCamera = restoresSearchCamera(location.state);
  const camera = useRef<SelectionCameraState>({
    handledLocationKey: restoreCamera ? location.key : null,
    appliedSelectedId: restoreCamera ? selectedId : null,
    pending: null,
  });

  useLayoutEffect(() => {
    // A chain started on a shared detail has no list entry underneath it.
    if (closing && urlId) {
      setSelectedId(null);
    }
  }, [closing, urlId, setSelectedId]);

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
      historyMove,
    });
    camera.current = decision.state;
    if (decision.action === "clear") {
      setSelectedId(null);
    } else if (decision.action === "pan") {
      const { center, animate, fromMap } = decision;
      onPan(center, { animate, fromMap });
    }
  }, [
    active,
    shops,
    partial,
    selectedId,
    selectedShop,
    mapReady,
    setSelectedId,
    onPan,
    location.key,
    restoreCamera,
    historyMove,
  ]);

  const select = useCallback(
    (id: string, details: MapSelectDetails = { source: "external" }) => {
      if (navigatingFrom.current !== null) {
        return;
      }
      const normalized = id.toLowerCase();
      const { selectedShop, onPan, selectedId } = route.current;
      if (normalized === selectedId) {
        if (selectedShop) {
          onPan([selectedShop.lat, selectedShop.lng], {
            animate: true,
            fromMap: details.source === "map",
          });
        }
        return;
      }
      camera.current = queueSelectionPending(
        camera.current,
        normalized,
        details,
      );
      setSelectedId(normalized);
    },
    [setSelectedId],
  );

  const clear = useCallback(() => {
    const { location, navigate, selectedId } = route.current;
    if (!selectedId || navigatingFrom.current !== null) {
      return;
    }
    const { shopDepth } = shopHistory(location.state);
    if (shopDepth > 0) {
      navigatingFrom.current = location.key;
      setClosingFrom(location.key);
      void navigate(-shopDepth);
      return;
    }
    setSelectedId(null);
  }, [setSelectedId]);

  const clearIfSelected = useCallback(
    (id: string) => {
      setSelectedId(null, id.toLowerCase());
    },
    [setSelectedId],
  );

  return {
    selectedId,
    selectedShop,
    listDetent,
    select,
    clear,
    clearIfSelected,
  };
}

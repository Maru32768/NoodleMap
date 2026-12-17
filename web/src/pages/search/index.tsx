import { LazyBoundary } from "@/components/chunk-error-boundary.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  DrawerBackdrop,
  DrawerBody,
  DrawerCloseTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerRoot,
  DrawerTitle,
} from "@/components/ui/drawer.tsx";
import { FlyToLocationButton } from "@/features/map/fly-to-location-button.tsx";
import type {
  LocationTrackingMode,
  MapEventHandler,
  MapHandle,
  MapSelectDetails,
} from "@/features/map/map.tsx";
import { restoresSearchCamera } from "@/features/meal-records/record-navigation.tsx";
import { useSearchState } from "@/features/search/use-search-state.ts";
import { filterShops, sortShops } from "@/features/search/utils.ts";
import { useShops } from "@/features/shops/api/use-shops.ts";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { SHOP_PARAM } from "@/utils/path.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { Box, Input } from "@chakra-ui/react";
import dayjs from "dayjs";
import {
  lazy,
  memo,
  SetStateAction,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

const loadDetailPanel = () => import("@/features/shops/detail-panel.tsx");
const loadSidebarModule = () => import("@/features/shops/sidebar.tsx");
const loadShopMealRecordHistory = () =>
  import("@/features/meal-records/shop-meal-record-history.tsx");

const LazyMap = lazy(() =>
  import("@/features/map/map.tsx").then((m) => ({ default: m.Map })),
);
const LazySidebar = lazy(() =>
  loadSidebarModule().then((m) => ({ default: m.Sidebar })),
);
const LazyShopFilters = lazy(() =>
  loadSidebarModule().then((m) => ({ default: m.ShopFilters })),
);
const LazyDetailPanel = lazy(() =>
  loadDetailPanel().then((m) => ({ default: m.DetailPanel })),
);
const LazyMobileSheet = lazy(() =>
  import("@/features/shops/mobile-sheet.tsx").then((m) => ({
    default: m.MobileSheet,
  })),
);
const LazyShopEditModal = lazy(() =>
  import("@/features/shops/shop-edit-modal.tsx").then((m) => ({
    default: m.ShopEditModal,
  })),
);
import { CiFilter } from "react-icons/ci";
import { LuX } from "react-icons/lu";
import { useLocation, useSearchParams } from "react-router";

const DEFAULT_CENTER = { lat: 35.6895315, lng: 139.700492 } as const;

const MobileSearchBar = memo(function MobileSearchBar({
  query,
  onQueryChange,
  onFilterClick,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  onFilterClick: () => void;
}) {
  const [localQuery, setLocalQuery] = useState(query);
  const [prevQuery, setPrevQuery] = useState(query);
  if (prevQuery !== query) {
    setLocalQuery(query);
    setPrevQuery(query);
  }

  return (
    <Box
      position="absolute"
      top="14px"
      left="14px"
      right="14px"
      zIndex={600}
      display={{ base: "flex", md: "none" }}
      bg="nm.paper"
      borderRadius="999px"
      boxShadow="nmMd"
      alignItems="center"
      px="14px"
      py="8px"
      pl="14px"
      pr="10px"
      gap="8px"
    >
      <Box
        w="30px"
        h="30px"
        borderRadius="full"
        bg="nm.shu"
        display="grid"
        placeItems="center"
        fontFamily="display"
        color="nm.paper"
        fontWeight={700}
        fontSize="14px"
        flexShrink={0}
      >
        麺
      </Box>
      <Input
        flex="1"
        bg="transparent"
        border="none"
        outline="none"
        fontSize="14px"
        placeholder="店名・読み・エリア・タグで検索..."
        value={localQuery}
        onChange={(e) => {
          const next = e.target.value;
          setLocalQuery(next);
          startTransition(() => {
            onQueryChange(next);
          });
        }}
      />
      {localQuery && (
        <Button
          variant="plain"
          w="28px"
          h="28px"
          minW="28px"
          minH="28px"
          p="0"
          borderRadius="full"
          color="nm.inkMuted"
          display="grid"
          placeItems="center"
          // Keeps the keyboard up: the input keeps focus.
          onPointerDown={(e) => e.preventDefault()}
          onClick={() => {
            setLocalQuery("");
            startTransition(() => {
              onQueryChange("");
            });
          }}
          aria-label="検索語をクリア"
        >
          <LuX style={{ width: 18, height: 18 }} />
        </Button>
      )}
      <Button
        variant="plain"
        w="34px"
        h="34px"
        minW="34px"
        minH="34px"
        p="0"
        borderRadius="full"
        color="nm.ink"
        display="grid"
        placeItems="center"
        onClick={onFilterClick}
        aria-label="フィルター"
      >
        <CiFilter style={{ width: 22, height: 22 }} />
      </Button>
    </Box>
  );
});

const SearchMapViewport = memo(function SearchMapViewport({
  isPc,
  mapHandleRef,
  onMapReady,
  initialCenter,
  initialZoom,
  shops,
  selectedId,
  onSelect,
  onMoveEnd,
}: {
  isPc: boolean;
  mapHandleRef: React.RefObject<MapHandle | null>;
  onMapReady: () => void;
  initialCenter: [number, number];
  initialZoom: number;
  shops: ReturnType<typeof filterShops>;
  selectedId: string | null;
  onSelect: (id: string, details: MapSelectDetails) => void;
  onMoveEnd: MapEventHandler;
}) {
  // Kept local so GPS tracking toggles only re-render FlyToLocationButton, not SearchPage.
  const [locationTrackingMode, setLocationTrackingMode] =
    useState<LocationTrackingMode>("off");

  const setMapRef = useCallback(
    (handle: MapHandle | null) => {
      mapHandleRef.current = handle;
      if (handle) {
        onMapReady();
      }
    },
    [mapHandleRef, onMapReady],
  );

  const handleFlyToLocation = useCallback(() => {
    mapHandleRef.current?.requestUserLocationTracking();
  }, [mapHandleRef]);

  return (
    <Box
      position="relative"
      bg="nm.bgSoft"
      overflow="hidden"
      h="100%"
      w="100%"
    >
      <LazyBoundary>
        <LazyMap
          ref={setMapRef}
          initialCenter={initialCenter}
          initialZoom={initialZoom}
          shops={shops}
          selectedId={selectedId}
          onSelect={onSelect}
          onMoveEnd={onMoveEnd}
          onLocationTrackingModeChange={setLocationTrackingMode}
        />
      </LazyBoundary>

      {/* Map legend */}
      {isPc && (
        <Box
          position="absolute"
          bottom="28px"
          left="396px"
          zIndex={500}
          bg="nm.paper"
          borderRadius="nmMd"
          px="14px"
          py="10px"
          boxShadow="nmMd"
          fontSize="11px"
          display="flex"
          alignItems="center"
          gap="14px"
        >
          {[
            { label: "食べた", bg: "nm.shu" },
            { label: "気になる", bg: "nm.paper", border: "nm.inkSoft" },
            { label: "閉店", bg: "nm.ink" },
            { label: "臨時休業", bg: "#3f4c59", glyph: "休" },
          ].map(({ label, bg, border, glyph }) => (
            <Box
              key={label}
              display="flex"
              alignItems="center"
              gap="6px"
              color="nm.inkSoft"
            >
              <Box
                w={glyph ? "14px" : "10px"}
                h={glyph ? "14px" : "10px"}
                borderRadius="full"
                bg={bg}
                border={border ? "2px solid" : glyph ? "0" : "2px solid white"}
                borderColor={border ?? "white"}
                boxShadow={`0 0 0 1px var(--chakra-colors-nm-line-strong)`}
                display="grid"
                placeItems="center"
                color="white"
                fontSize="8px"
                fontWeight={700}
                lineHeight={1}
              >
                {glyph}
              </Box>
              {label}
            </Box>
          ))}
        </Box>
      )}

      {/* Fly to location button */}
      <Box
        position="absolute"
        bg="nm.bg"
        borderRadius="full"
        bottom="calc(var(--nm-mobile-sheet-peek) + 0.75rem)"
        right={3}
        lg={{ bottom: 20, right: 5 }}
      >
        <FlyToLocationButton
          trackingMode={locationTrackingMode}
          onClick={handleFlyToLocation}
        />
      </Box>
    </Box>
  );
});

function formatMapCoordinate(n: number) {
  return n.toFixed(6);
}

/** `active` is false while the page stays mounted, hidden, behind another page. */
export default function SearchPage({ active = true }: { active?: boolean }) {
  const isPc = useIsPc();
  const {
    filters,
    handleFilterChange,
    handleMapViewChange,
    handleQueryChange,
    initialMapView,
    mapView,
    query,
  } = useSearchState();

  const deferredQuery = useDeferredValue(query);
  const deferredFilters = useDeferredValue(filters);

  // The selected shop lives in `?shop=<id>` so the detail view is linkable.
  const [searchParams, setSearchParams] = useSearchParams();
  const selectedId = searchParams.get(SHOP_PARAM);
  // setSearchParams changes identity with every URL change; a ref keeps the
  // select/close callbacks stable for the map and list children.
  const setSearchParamsRef = useRef(setSearchParams);
  useLayoutEffect(() => {
    setSearchParamsRef.current = setSearchParams;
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
  const handledLocationKeyRef = useRef<string | null>(
    restoresSearchCamera(location.state) ? location.key : null,
  );
  const appliedSelectedIdRef = useRef<string | null>(null);
  const pendingSelectionRef = useRef<{
    id: string;
    details: MapSelectDetails;
  } | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [mapReady, setMapReady] = useState(false);

  const mapRef = useRef<MapHandle>(null);
  const mapZoomRef = useRef(mapView.zoom);
  useLayoutEffect(() => {
    mapZoomRef.current = mapView.zoom;
  });

  const handleMapReady = useCallback(() => {
    setMapReady(true);
  }, []);

  const handleMoveEnd: MapEventHandler = useCallback(
    (map, source) => {
      if (source === "programmatic") {
        return;
      }

      const center = map.getCenter();
      const lat = formatMapCoordinate(center.lat);
      const lng = formatMapCoordinate(center.lng);
      handleMapViewChange({
        center: [Number(lat), Number(lng)],
        zoom: map.getZoom(),
      });
    },
    [handleMapViewChange],
  );

  const { shops } = useShops();

  // 今営業中 follows the clock: the current minute, read on every render, while it is chosen.
  const followsClock = deferredFilters.openAt === "now";
  const subscribeToMinutes = useCallback(
    (onMinute: () => void) => {
      if (!followsClock) {
        return () => {};
      }
      const timer = setInterval(onMinute, 60_000);
      return () => clearInterval(timer);
    },
    [followsClock],
  );
  const minute = useSyncExternalStore(subscribeToMinutes, () =>
    followsClock ? Math.floor(Date.now() / 60_000) : 0,
  );

  const filteredShops = useMemo(() => {
    if (!shops) {
      return [];
    }
    return filterShops(shops, {
      query: deferredQuery,
      filters: deferredFilters,
      now: dayjs(minute * 60_000),
    });
  }, [shops, deferredQuery, deferredFilters, minute]);

  const sortedShops = useMemo(() => {
    const center = mapView
      ? { lat: mapView.center[0], lng: mapView.center[1] }
      : DEFAULT_CENTER;
    return sortShops(filteredShops, center);
  }, [filteredShops, mapView]);

  const selectedShop = useMemo(
    () => shops?.find((r) => r.id === selectedId) ?? undefined,
    [shops, selectedId],
  );
  useDocumentTitle(selectedShop?.name, undefined, active);
  // Keep the selected shop's pin even when the filters would hide it.
  const mapShops = useMemo(
    () =>
      selectedShop && !filteredShops.includes(selectedShop)
        ? [...filteredShops, selectedShop]
        : filteredShops,
    [filteredShops, selectedShop],
  );

  useEffect(() => {
    if (!active) {
      return;
    }
    if (!selectedId) {
      appliedSelectedIdRef.current = null;
      return;
    }
    if (!shops) {
      return;
    }
    if (!selectedShop) {
      setSelectedId(null);
      return;
    }
    if (!mapReady) {
      return;
    }
    if (handledLocationKeyRef.current === location.key) {
      return;
    }
    // Back from another page: keep the camera only if this selection was already applied.
    if (
      restoresSearchCamera(location.state) &&
      appliedSelectedIdRef.current === selectedId
    ) {
      handledLocationKeyRef.current = location.key;
      return;
    }
    const pending = pendingSelectionRef.current;
    const animate = pending !== null || handledLocationKeyRef.current !== null;
    handledLocationKeyRef.current = location.key;
    appliedSelectedIdRef.current = selectedId;
    pendingSelectionRef.current = null;
    const center: [number, number] =
      pending?.id === selectedId &&
      pending.details.source === "map" &&
      pending.details.latlng
        ? pending.details.latlng
        : [selectedShop.lat, selectedShop.lng];
    handleMapViewChange({ center, zoom: mapZoomRef.current });
    mapRef.current?.panTo(center, { animate });
  }, [
    active,
    shops,
    selectedId,
    selectedShop,
    mapReady,
    setSelectedId,
    handleMapViewChange,
    location.key,
    location.state,
  ]);

  // Warm interaction-triggered chunks after initial paint so stale deploys or
  // flaky mobile connections do not fail on first tap.
  useEffect(() => {
    if (!active || navigator.onLine === false) {
      return;
    }
    const prefetch = () => {
      void loadShopMealRecordHistory().catch(() => {});
      if (isPc) {
        void loadDetailPanel().catch(() => {});
      } else {
        void loadSidebarModule().catch(() => {});
      }
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(prefetch, { timeout: 3000 });
      return () => window.cancelIdleCallback(id);
    }
    const timer = window.setTimeout(prefetch, 1500);
    return () => window.clearTimeout(timer);
  }, [active, isPc]);

  const editShop = useMemo(
    () => shops?.find((r) => r.id === editId) ?? undefined,
    [shops, editId],
  );

  const handleSelect = useCallback(
    (id: string, details: MapSelectDetails = { source: "external" }) => {
      pendingSelectionRef.current = { id, details };
      setSelectedId(id);
    },
    [setSelectedId],
  );

  const handleClose = useCallback(() => {
    setSelectedId(null);
  }, [setSelectedId]);

  const handleEditOpen = useCallback((id: string) => {
    setEditId(id);
  }, []);

  const handleEditClose = useCallback(() => {
    setEditId(null);
  }, []);

  const handleMobileFiltersOpen = useCallback(() => {
    setMobileFiltersOpen(true);
  }, []);

  const handleMobileFiltersOpenChange = useCallback(
    (details: { open: boolean }) => {
      setMobileFiltersOpen(details.open);
    },
    [],
  );

  const handleShopDeleted = useCallback(
    (id: string) => {
      setSelectedId((current) => (current === id ? null : current));
    },
    [setSelectedId],
  );

  return (
    <Box
      position="relative"
      h="100vh"
      w="100vw"
      overflow="hidden"
      display="flex"
    >
      {/* Sidebar (desktop) */}
      {isPc && (
        <LazyBoundary>
          <LazySidebar
            allShops={shops}
            sortedShops={sortedShops}
            query={query}
            onQueryChange={handleQueryChange}
            filters={filters}
            onFilterChange={handleFilterChange}
            selectedId={selectedId}
            onSelect={handleSelect}
          />
        </LazyBoundary>
      )}

      {/* Map column */}
      <Box position="absolute" inset="0" overflow="hidden" h="100%" w="100%">
        {/* Mobile search bar */}
        {!isPc && (
          <MobileSearchBar
            query={query}
            onQueryChange={handleQueryChange}
            onFilterClick={handleMobileFiltersOpen}
          />
        )}

        <SearchMapViewport
          isPc={isPc}
          mapHandleRef={mapRef}
          onMapReady={handleMapReady}
          initialCenter={initialMapView.center}
          initialZoom={initialMapView.zoom}
          shops={mapShops}
          selectedId={selectedId}
          onSelect={handleSelect}
          onMoveEnd={handleMoveEnd}
        />

        {/* Desktop detail panel */}
        {isPc && selectedShop && (
          <LazyBoundary>
            <LazyDetailPanel
              shop={selectedShop}
              onAdminEdit={handleEditOpen}
              onClose={handleClose}
            />
          </LazyBoundary>
        )}
      </Box>

      {/* Mobile bottom sheet */}
      {!isPc && (
        <LazyBoundary>
          <LazyMobileSheet
            hidden={!active}
            shop={selectedShop}
            sortedShops={sortedShops}
            onAdminEdit={handleEditOpen}
            onSelect={handleSelect}
            onClose={handleClose}
          />
        </LazyBoundary>
      )}

      {!isPc && (
        <DrawerRoot
          open={active && mobileFiltersOpen}
          onOpenChange={handleMobileFiltersOpenChange}
          placement="bottom"
          lazyMount
          unmountOnExit
        >
          <DrawerBackdrop />
          <DrawerContent borderTopRadius="nmLg" height="90vh">
            <DrawerHeader>
              <DrawerTitle>フィルター</DrawerTitle>
            </DrawerHeader>
            <DrawerCloseTrigger />
            <DrawerBody px="0">
              <LazyBoundary>
                <LazyShopFilters
                  filters={filters}
                  onFilterChange={handleFilterChange}
                />
              </LazyBoundary>
            </DrawerBody>
          </DrawerContent>
        </DrawerRoot>
      )}

      {active && editShop && (
        <LazyBoundary>
          <LazyShopEditModal
            shop={editShop}
            open={!!editId}
            initialTab="info"
            onClose={handleEditClose}
            onDeleted={handleShopDeleted}
          />
        </LazyBoundary>
      )}
    </Box>
  );
}

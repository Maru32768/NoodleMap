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
  MapBounds,
  MapEventHandler,
  MapHandle,
  MapSelectDetails,
} from "@/features/map/map.tsx";
import {
  DEFAULT_MAP_VIEW,
  readSavedSearchState,
} from "@/features/search/search-state-storage.ts";
import { useSearchState } from "@/features/search/use-search-state.ts";
import { useShopSelection } from "@/features/search/use-shop-selection.ts";
import {
  filterShops,
  isInBounds,
  sortShops,
} from "@/features/search/utils.ts";
import { ZineShareDialog } from "@/features/search/zine-share-dialog.tsx";
import { useShops, useTags } from "@/features/shops/api/use-shops.ts";
import {
  countExcludedUnknownHoursShops,
  pickRecommendedShops,
} from "@/features/shops/shop-picks.ts";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { SEARCH_PATH } from "@/utils/path.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { useTransitionInput } from "@/utils/use-transition-input.ts";
import { Box, Input } from "@chakra-ui/react";
import dayjs from "dayjs";
import {
  lazy,
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useLocation, useNavigate } from "react-router";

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

const MobileSearchBar = memo(function MobileSearchBar({
  query,
  onQueryChange,
  onFilterClick,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  onFilterClick: () => void;
}) {
  const [localQuery, handleLocalQueryChange] = useTransitionInput(
    query,
    onQueryChange,
  );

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
        onChange={(e) => handleLocalQueryChange(e.target.value)}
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
          onClick={() => handleLocalQueryChange("")}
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
            { label: "ラーメン", bg: "nm.shu", radius: "full" },
            { label: "うどん", bg: "nm.kincha", radius: "3px" },
            {
              label: "未訪問",
              bg: "nm.paper",
              border: "nm.inkSoft",
              radius: "full",
            },
            { label: "閉店", bg: "nm.ink", radius: "full" },
            { label: "臨時休業", bg: "#3f4c59", glyph: "休", radius: "full" },
          ].map(({ label, bg, border, glyph, radius }) => (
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
                borderRadius={radius}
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
  const location = useLocation();
  const navigate = useNavigate();
  const { shops } = useShops();
  const { tags } = useTags();
  const {
    filters,
    handleFilterChange,
    handleMapViewChange,
    handleQueryChange,
    initialInViewport,
    initialMapView,
    initialUrlBounds,
    mapView,
    query,
    zine,
  } = useSearchState(tags, location.search);

  const deferredQuery = useDeferredValue(query);
  const deferredFilters = useDeferredValue(filters);

  const [editId, setEditId] = useState<string | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [zineShareOpen, setZineShareOpen] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapBounds, setMapBounds] = useState<MapBounds | null>(
    initialUrlBounds,
  );
  const preserveSharedBoundsRef = useRef(initialUrlBounds !== null);
  const [inViewport, setInViewport] = useState(initialInViewport);

  const mapRef = useRef<MapHandle>(null);

  const handleMapReady = useCallback(() => {
    setMapReady(true);
    if (preserveSharedBoundsRef.current) {
      return;
    }
    const bounds = mapRef.current?.getBounds?.() ?? null;
    if (bounds) {
      setMapBounds(bounds);
    }
  }, []);

  const handleMoveEnd: MapEventHandler = useCallback(
    (map, source) => {
      if (source !== "programmatic") {
        preserveSharedBoundsRef.current = false;
      }
      if (!preserveSharedBoundsRef.current) {
        const bounds = map.getBounds?.() ?? null;
        if (bounds) {
          setMapBounds(bounds);
        }
      }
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

  // Keep a minute-granularity clock while active so both open-now filtering and
  // 3-shop picks' open-now badges stay accurate when the tab stays open.
  const subscribeToMinutes = useCallback(
    (onMinute: () => void) => {
      if (!active) {
        return () => {};
      }
      const timer = setInterval(onMinute, 60_000);
      return () => clearInterval(timer);
    },
    [active],
  );
  const minute = useSyncExternalStore(subscribeToMinutes, () =>
    Math.floor(Date.now() / 60_000),
  );

  const now = useMemo(() => dayjs(minute * 60_000), [minute]);

  const filteredShops = useMemo(() => {
    if (!shops) {
      return [];
    }
    return filterShops(shops, {
      query: deferredQuery,
      filters: deferredFilters,
      now,
    });
  }, [shops, deferredQuery, deferredFilters, now]);

  const sortedShops = useMemo(() => {
    const center = { lat: mapView.center[0], lng: mapView.center[1] };
    return sortShops(filteredShops, center);
  }, [filteredShops, mapView]);

  const hasQuery = deferredQuery.trim().length > 0;
  const listShops = useMemo(() => {
    if (!inViewport || !mapBounds || hasQuery) {
      return sortedShops;
    }
    return sortedShops.filter((shop) => isInBounds(shop, mapBounds));
  }, [sortedShops, inViewport, mapBounds, hasQuery]);

  const picks = useMemo(() => {
    if (hasQuery || listShops.length < 4) {
      return [];
    }
    return pickRecommendedShops(
      listShops,
      { lat: mapView.center[0], lng: mapView.center[1] },
      now,
    );
  }, [hasQuery, listShops, mapView, now]);

  const unknownHoursCount = useMemo(
    () =>
      countExcludedUnknownHoursShops(shops, {
        query: deferredQuery,
        filters: deferredFilters,
        mapBounds,
        inViewport,
        now,
      }),
    [shops, deferredQuery, deferredFilters, mapBounds, inViewport, now],
  );

  const handleClearOpenAt = useCallback(() => {
    handleFilterChange("openAt", null);
  }, [handleFilterChange]);

  const handleOpenZineShare = useCallback(() => {
    setZineShareOpen(true);
  }, []);

  const handleExitZine = useCallback(() => {
    preserveSharedBoundsRef.current = false;
    setInViewport(true);
    navigate(SEARCH_PATH, { replace: true });
    const restoredView = readSavedSearchState()?.mapView ?? DEFAULT_MAP_VIEW;
    mapRef.current?.panTo(restoredView.center, {
      animate: false,
      zoom: restoredView.zoom,
    });
  }, [navigate]);

  const handlePreviewZine = useCallback(
    (url: string) => {
      const parsed = new URL(url, window.location.origin);
      const vpOff = parsed.searchParams.get("vp") === "0";
      preserveSharedBoundsRef.current = false;
      setInViewport(!vpOff);
      navigate(`${parsed.pathname}${parsed.search}`);
      const lat = Number(parsed.searchParams.get("lat"));
      const lng = Number(parsed.searchParams.get("lng"));
      const z = Number(parsed.searchParams.get("z"));
      if (Number.isFinite(lat) && Number.isFinite(lng)) {
        mapRef.current?.panTo([lat, lng], {
          animate: false,
          zoom: Number.isFinite(z) ? z : undefined,
        });
      }
    },
    [navigate],
  );

  const { selectedId, selectedShop, select, clear, clearIfSelected } =
    useShopSelection({
      active,
      shops,
      mapReady,
      mapRef,
      zoom: mapView.zoom,
      handleMapViewChange,
    });
  useDocumentTitle(selectedShop?.name ?? zine?.title, undefined, active);
  // Keep the selected shop's pin even when the filters would hide it.
  const mapShops = useMemo(
    () =>
      selectedShop && !filteredShops.includes(selectedShop)
        ? [...filteredShops, selectedShop]
        : filteredShops,
    [filteredShops, selectedShop],
  );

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

  return (
    <Box
      position="relative"
      h="100vh"
      w="100vw"
      overflow="hidden"
      display="flex"
    >
      {isPc && (
        <LazyBoundary>
          <LazySidebar
            allShops={shops}
            sortedShops={listShops}
            picks={picks}
            totalFilteredCount={sortedShops.length}
            unknownHoursCount={unknownHoursCount}
            onClearOpenAt={handleClearOpenAt}
            inViewport={inViewport}
            onInViewportChange={setInViewport}
            zine={zine}
            onShareZine={handleOpenZineShare}
            onExitZine={handleExitZine}
            query={query}
            onQueryChange={handleQueryChange}
            filters={filters}
            onFilterChange={handleFilterChange}
            selectedId={selectedId}
            onSelect={select}
          />
        </LazyBoundary>
      )}

      {/* Map column */}
      <Box position="absolute" inset="0" overflow="hidden" h="100%" w="100%">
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
          onSelect={select}
          onMoveEnd={handleMoveEnd}
        />

        {isPc && selectedShop && (
          <LazyBoundary>
            <LazyDetailPanel
              shop={selectedShop}
              onAdminEdit={handleEditOpen}
              onClose={clear}
            />
          </LazyBoundary>
        )}
      </Box>

      {!isPc && (
        <LazyBoundary>
          <LazyMobileSheet
            hidden={!active}
            shop={selectedShop}
            sortedShops={listShops}
            picks={picks}
            totalFilteredCount={sortedShops.length}
            unknownHoursCount={unknownHoursCount}
            onClearOpenAt={handleClearOpenAt}
            inViewport={inViewport}
            onInViewportChange={setInViewport}
            zine={zine}
            onShareZine={handleOpenZineShare}
            onExitZine={handleExitZine}
            onAdminEdit={handleEditOpen}
            onSelect={select}
            onClose={clear}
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
            onDeleted={clearIfSelected}
          />
        </LazyBoundary>
      )}

      {active && zineShareOpen && (
        <ZineShareDialog
          open={zineShareOpen}
          onOpenChange={setZineShareOpen}
          query={query}
          filters={filters}
          mapView={mapView}
          mapBounds={mapBounds}
          inViewport={inViewport}
          listShops={listShops}
          onPreviewZine={handlePreviewZine}
        />
      )}
    </Box>
  );
}

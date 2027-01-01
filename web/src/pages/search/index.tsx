import { LazyBoundary } from "@/components/chunk-error-boundary.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  DrawerBackdrop,
  DrawerBody,
  DrawerCloseTrigger,
  DrawerContent,
  DrawerFooter,
  DrawerHeader,
  DrawerRoot,
  DrawerTitle,
} from "@/components/ui/drawer.tsx";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { useHomeScreenHint } from "@/features/home-screen/home-screen.ts";
import { FlyToLocationButton } from "@/features/map/fly-to-location-button.tsx";
import { PIN_COLORS } from "@/features/map/shop-pin-images.ts";
import type {
  LocationTrackingMode,
  MapBounds,
  MapEventHandler,
  MapHandle,
  MapSelectDetails,
  UserLocation,
} from "@/features/map/map.tsx";
import type { MapCenter } from "@/features/search/search-state-storage.ts";
import { useListOrigin } from "@/features/search/use-list-origin.ts";
import { useSearchState } from "@/features/search/use-search-state.ts";
import { useShopSelection } from "@/features/search/use-shop-selection.ts";
import {
  boundsOf,
  countActiveFilters,
  countExcludedUnknownHoursShops,
  filterShops,
  fitPadding,
  scopeToMap,
  SearchFilters,
  sortShops,
} from "@/features/search/utils.ts";
import { useShops, useTags } from "@/features/shops/api/use-shops.ts";
import { QuickFilterChips } from "@/features/shops/filter-chips.tsx";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { useTransitionInput } from "@/utils/use-transition-input.ts";
import {
  Box,
  type BoxProps,
  Input,
  useBreakpointValue,
} from "@chakra-ui/react";
import dayjs from "dayjs";
import type { PaddingOptions } from "maplibre-gl";
import {
  lazy,
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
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
const LazyAddMealRecordDialog = lazy(() =>
  import("@/features/meal-records/add-meal-record-dialog.tsx").then((m) => ({
    default: m.AddMealRecordDialog,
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
  filters,
  onFilterChange,
  onFilterClick,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  filters: SearchFilters;
  onFilterChange: <K extends keyof SearchFilters>(
    key: K,
    value: SearchFilters[K],
  ) => void;
  onFilterClick: () => void;
}) {
  const [localQuery, handleLocalQueryChange] = useTransitionInput(
    query,
    onQueryChange,
  );
  const activeFilterCount = countActiveFilters(filters);

  return (
    <Box
      className="nm-mobile-search"
      data-map-cover="top"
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
          position="relative"
          w="28px"
          h="28px"
          minW="28px"
          minH="28px"
          p="0"
          borderRadius="full"
          color="nm.inkMuted"
          display="grid"
          placeItems="center"
          _after={{
            content: '""',
            position: "absolute",
            top: "-9px",
            bottom: "-9px",
            // Stops at the input's edge: a tap there must not clear the query.
            left: "-9px",
            right: "-9px",
          }}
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
        position="relative"
        w="34px"
        h="34px"
        minW="34px"
        minH="34px"
        p="0"
        borderRadius="full"
        color="nm.ink"
        display="grid"
        placeItems="center"
        _after={{
          content: '""',
          position: "absolute",
          top: "-6px",
          bottom: "-6px",
          left: "-1px",
          right: "-11px",
        }}
        onClick={onFilterClick}
        aria-label={
          activeFilterCount > 0
            ? `フィルター(${activeFilterCount}件適用中)`
            : "フィルター"
        }
      >
        <CiFilter style={{ width: 22, height: 22 }} />
        {activeFilterCount > 0 && (
          <Box
            as="span"
            aria-hidden
            position="absolute"
            top="-1px"
            right="-1px"
            minW="16px"
            h="16px"
            px="4px"
            borderRadius="8px"
            bg="nm.shu"
            color="nm.onAccent"
            fontSize="11px"
            fontWeight={700}
            lineHeight="16px"
            textAlign="center"
          >
            {activeFilterCount}
          </Box>
        )}
      </Button>
      <Box
        className="nm-quick-filters"
        role="group"
        aria-label="クイックフィルター"
        data-map-cover="top"
        // Hangs below the bar, so it follows the bar's height on short screens.
        position="absolute"
        top="100%"
        left="-14px"
        right="-14px"
        display="flex"
        gap="6px"
        px="14px"
        // Room inside the scroller for the chips' enlarged tap areas.
        pt="4px"
        pb="14px"
        overflowX="auto"
        pointerEvents="none"
        css={{
          scrollbarWidth: "none",
          "&::-webkit-scrollbar": { display: "none" },
        }}
      >
        <QuickFilterChips
          filters={filters}
          onFilterChange={onFilterChange}
          overMap
        />
      </Box>
    </Box>
  );
});

const LEGEND_ITEMS: {
  label: string;
  bg: string;
  radius: string;
  border?: string;
  glyph?: string;
}[] = [
  { label: "ラーメン", bg: PIN_COLORS.ramen, radius: "full" },
  { label: "うどん", bg: PIN_COLORS.udon, radius: "3px" },
  {
    label: "未訪問",
    bg: "nmFixed.paper",
    border: "nm.inkSoft",
    radius: "full",
  },
  { label: "閉店", bg: PIN_COLORS.closed, radius: "full" },
  { label: "臨時休業", bg: PIN_COLORS.paused, glyph: "休", radius: "full" },
];

function MapLegend(props: BoxProps) {
  return (
    <Box
      role="group"
      aria-label="地図の凡例"
      display="flex"
      flexWrap="wrap"
      alignItems="center"
      fontSize="11px"
      {...props}
    >
      {LEGEND_ITEMS.map(({ label, bg, border, glyph, radius }) => (
        <Box
          key={label}
          display="flex"
          alignItems="center"
          gap="6px"
          whiteSpace="nowrap"
          color="nm.inkSoft"
        >
          <Box
            w={glyph ? "16px" : "10px"}
            h={glyph ? "16px" : "10px"}
            borderRadius={radius}
            bg={bg}
            border={border ? "2px solid" : glyph ? "0" : "2px solid white"}
            borderColor={border ?? "white"}
            boxShadow={`0 0 0 1px var(--chakra-colors-nm-line-strong)`}
            display="grid"
            placeItems="center"
            color="white"
            fontSize="11px"
            fontWeight={700}
            lineHeight={1}
          >
            {glyph}
          </Box>
          {label}
        </Box>
      ))}
    </Box>
  );
}

const BELOW_XL = { base: true, xl: false };
// Chakra otherwise renders the base value first, which would add a throwaway compact control on wide screens.
const CLIENT_ONLY = { ssr: false };

const SearchMapViewport = memo(function SearchMapViewport({
  isPc,
  mapHandleRef,
  controlsHostRef,
  onMapReady,
  initialCenter,
  initialZoom,
  shops,
  selectedId,
  onSelect,
  onMoveEnd,
  onTrackingModeChange,
}: {
  isPc: boolean;
  mapHandleRef: React.RefObject<MapHandle | null>;
  controlsHostRef: React.RefObject<HTMLDivElement | null>;
  onMapReady: () => void;
  initialCenter: [number, number];
  initialZoom: number;
  shops: ReturnType<typeof filterShops>;
  selectedId: string | null;
  onSelect: (id: string, details: MapSelectDetails) => void;
  onMoveEnd: MapEventHandler;
  onTrackingModeChange: (
    mode: LocationTrackingMode,
    location: UserLocation | null,
  ) => void;
}) {
  // Kept local so locating only re-renders FlyToLocationButton; SearchPage re-renders only when its list origin changes.
  const [locationTrackingMode, setLocationTrackingMode] =
    useState<LocationTrackingMode>("off");
  const handleTrackingModeChange = useCallback(
    (mode: LocationTrackingMode, location: UserLocation | null) => {
      setLocationTrackingMode(mode);
      onTrackingModeChange(mode, location);
    },
    [onTrackingModeChange],
  );
  // Below xl, or beside an open detail panel, the full credits wrap into the legend.
  const narrowMap = useBreakpointValue(BELOW_XL, CLIENT_ONLY);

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
      ref={controlsHostRef}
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
          onLocationTrackingModeChange={handleTrackingModeChange}
          aboveMobileSheet
          compactCredits={isPc && (selectedId !== null || narrowMap === true)}
        />
      </LazyBoundary>

      {isPc && (
        <MapLegend
          className="nm-map-legend"
          data-map-cover="bottom"
          position="absolute"
          bottom="28px"
          left="calc(var(--nm-map-left, 23.75rem) + 1rem)"
          maxW="calc(100% - var(--nm-map-left, 23.75rem) - var(--nm-map-right, 0px) - 5.5rem)"
          zIndex={500}
          bg="nm.paper"
          borderRadius="nmMd"
          px="14px"
          py="10px"
          boxShadow="nmMd"
          gap="14px"
        />
      )}

      <Box
        data-map-sheet-control=""
        position="absolute"
        bg="nm.bg"
        borderRadius="full"
        boxShadow="nmMd"
        bottom="calc(var(--nm-footer-h) + 0.75rem)"
        willChange="transform"
        right="calc(var(--nm-map-right, 0px) + 0.75rem)"
        md={{
          bottom: 20,
          right: "calc(var(--nm-map-right, 0px) + 1.25rem)",
          willChange: "auto",
        }}
      >
        <FlyToLocationButton
          trackingMode={locationTrackingMode}
          onClick={handleFlyToLocation}
        />
      </Box>
    </Box>
  );
});

function savedCenter(lat: number, lng: number): [number, number] {
  return [Number(lat.toFixed(6)), Number(lng.toFixed(6))];
}

// The map runs under the search UI, so a fit keeps the shops clear of what covers it.
function uncoveredMapPadding(
  map: HTMLElement,
  selecting = false,
): Required<PaddingOptions> {
  const box = map.getBoundingClientRect();
  const edge = {
    top: box.top,
    bottom: box.bottom,
    left: box.left,
    right: box.right,
  };
  for (const el of document.querySelectorAll<HTMLElement>("[data-map-cover]")) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || getComputedStyle(el).visibility === "hidden") {
      continue;
    }
    const side = el.dataset.mapCover;
    if (side === "top") {
      edge.top = Math.max(edge.top, rect.bottom);
    } else if (side === "bottom") {
      const height = selecting && el.dataset.mapCoverHeight;
      edge.bottom = Math.min(
        edge.bottom,
        height ? box.bottom - Number(height) : rect.top,
      );
    } else if (side === "left") {
      edge.left = Math.max(edge.left, rect.right);
    } else if (side === "right") {
      // The panel slides in over the map. offsetLeft ignores its entry transform.
      edge.right = Math.min(
        edge.right,
        selecting ? box.left + el.offsetLeft : rect.left,
      );
    }
  }
  const [top, bottom] = fitPadding(
    box.height,
    edge.top - box.top,
    box.bottom - edge.bottom,
  );
  const [left, right] = fitPadding(
    box.width,
    edge.left - box.left,
    box.right - edge.right,
  );
  return { top, bottom, left, right };
}

/** `active` is false while the page stays mounted, hidden, behind another page. */
export default function SearchPage({ active = true }: { active?: boolean }) {
  const isPc = useIsPc();
  const { shops: catalog, partialShops, fromSavedCopy } = useShops();
  const shops = catalog ?? partialShops;
  const { tags } = useTags();
  const {
    filters,
    handleFilterChange,
    handleFiltersReset,
    handleInViewportChange,
    handleMapViewChange,
    handleQueryChange,
    inViewport,
    initialMapView,
    mapView,
    query,
  } = useSearchState(tags);

  const deferredQuery = useDeferredValue(query);
  const deferredFilters = useDeferredValue(filters);

  const currentUser = useCurrentUser();
  const adminId = currentUser.type === "admin" ? currentUser.id : null;
  const [edit, setEdit] = useState<{ id: string; owner: string } | null>(null);
  // The map stays mounted across account changes. Discard the former editor's inputs.
  if (edit && edit.owner !== adminId) {
    setEdit(null);
  }
  const editId = edit?.id;
  // History can change the detail behind an unsaved form.
  const [record, setRecord] = useState<{
    owner: string;
    shopIds: string[];
    open: boolean;
  } | null>(null);
  if (record && record.owner !== adminId) {
    setRecord(null);
  }
  const handleAddRecord = useCallback(
    (id: string) => {
      if (adminId) {
        setRecord({ owner: adminId, shopIds: [id], open: true });
      }
    },
    [adminId],
  );
  const handleRecordClose = useCallback(() => {
    setRecord((current) => current && { ...current, open: false });
  }, []);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [sidebarCover, setSidebarCover] = useState<HTMLElement | null>(null);
  const [detailCover, setDetailCover] = useState<HTMLDivElement | null>(null);
  const [mapBounds, setMapBounds] = useState<MapBounds | null>(null);

  const mapRef = useRef<MapHandle>(null);
  const mapControlsHostRef = useRef<HTMLDivElement>(null);
  // The map runs under the panels, so the middle of what the user sees of it is off the camera's center: by 1.5km
  // beside the PC sidebar at the default zoom. The list measures from what the user sees, where a selection puts
  // its pin. It is read when the map stops, not when a panel moves, so the rows hold still under a dragged sheet.
  const [listCenter, setListCenter] = useState<MapCenter | null>(null);
  const readListCenter = useCallback((padding?: Required<PaddingOptions>) => {
    const host = mapControlsHostRef.current;
    const seen =
      host &&
      mapRef.current?.getVisibleCenter?.(padding ?? uncoveredMapPadding(host));
    setListCenter(seen ? savedCenter(seen.lat, seen.lng) : null);
  }, []);
  // The first read waits for the panel that covers the map: it mounts lazily, after the map.
  const coversReady = mapReady && (isPc ? !!sidebarCover : !!detailCover);
  useEffect(() => {
    if (coversReady) {
      readListCenter();
    }
  }, [coversReady, readListCenter]);
  const {
    origin: listOrigin,
    fromLocation,
    handleTrackingModeChange: followOrigin,
  } = useListOrigin(listCenter ?? mapView.center);
  const followingRef = useRef(false);
  const fitInFlightRef = useRef(false);

  const saveMapView = useCallback(
    (padding?: Required<PaddingOptions>) => {
      const map = mapRef.current;
      if (!map) {
        return;
      }
      const { lat, lng } = map.getCenter();
      handleMapViewChange({
        center: savedCenter(lat, lng),
        zoom: map.getZoom(),
      });
      readListCenter(padding);
    },
    [handleMapViewChange, readListCenter],
  );

  const handleTrackingModeChange = useCallback(
    (mode: LocationTrackingMode, at: UserLocation | null) => {
      // Following moved the map without saving it, so the saved center is still where the user left it before.
      if (followingRef.current && mode !== "follow") {
        saveMapView();
      }
      followingRef.current = mode === "follow";
      followOrigin(mode, at);
    },
    [followOrigin, saveMapView],
  );

  const handleMapReady = useCallback(() => {
    setMapReady(true);
    const bounds = mapRef.current?.getBounds?.() ?? null;
    if (bounds) {
      setMapBounds(bounds);
    }
  }, []);

  const handleMoveEnd: MapEventHandler = useCallback(
    (map, source) => {
      const bounds = map.getBounds?.() ?? null;
      // A fit the user asked for is saved where it really ended: a touch can cut it short.
      const byUser = source !== "programmatic" || fitInFlightRef.current;
      fitInFlightRef.current = false;
      startTransition(() => {
        if (bounds) {
          setMapBounds(bounds);
        }
        if (byUser) {
          saveMapView();
        }
      });
    },
    [saveMapView],
  );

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

  const sortedShops = useMemo(
    () => sortShops(filteredShops, listOrigin),
    [filteredShops, listOrigin],
  );

  const hasQuery = deferredQuery.trim().length > 0;
  const { listed: listShops, outside: outsideCount } = useMemo(
    () => scopeToMap(sortedShops, { inViewport, mapBounds, hasQuery }),
    [sortedShops, inViewport, mapBounds, hasQuery],
  );

  // Moves the map only on this press, never as the query or filters change.
  const handleShowOutside = useCallback(() => {
    const bounds = boundsOf(filteredShops);
    const host = mapControlsHostRef.current;
    if (!bounds || !host) {
      return;
    }
    fitInFlightRef.current =
      mapRef.current?.fitBounds?.(bounds, {
        padding: uncoveredMapPadding(host),
      }) ?? false;
  }, [filteredShops]);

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

  const handleSelectionPan = useCallback(
    (
      center: [number, number],
      { animate, fromMap }: { animate: boolean; fromMap: boolean },
    ) => {
      const host = mapControlsHostRef.current;
      if (host) {
        const padding = uncoveredMapPadding(host, true);
        mapRef.current?.panTo(center, {
          animate,
          selection: {
            fromMap,
            padding,
            // The padding of the move, not of its last frame: the panel may still be sliding in.
            onSettled: () => saveMapView(padding),
          },
        });
        // Starting the pan can synchronously settle the previous move. Reorder after that, before this ease ends.
        if (!fromMap) {
          setListCenter(savedCenter(...center));
        }
      }
    },
    [saveMapView],
  );

  const readListDetent = useCallback(
    () =>
      detailCover?.querySelector<HTMLElement>("[data-detent]")?.dataset.detent,
    [detailCover],
  );

  const {
    selectedId,
    selectedShop,
    listDetent,
    select,
    clear,
    clearIfSelected,
  } = useShopSelection({
    active,
    shops,
    // A shop added since this device saved its list is missing from it.
    partial: !!partialShops || fromSavedCopy,
    // Lazy panels can mount after the map, especially on a shared URL.
    mapReady: mapReady && !!detailCover && (!isPc || !!sidebarCover),
    onPan: handleSelectionPan,
    readListDetent,
  });
  useDocumentTitle(selectedShop?.name, undefined, active);
  useHomeScreenHint(
    active && !isPc && mapReady,
    selectedId !== null,
    !!selectedShop,
  );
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
    () => catalog?.find((r) => r.id === editId),
    [catalog, editId],
  );

  const handleEditOpen = useCallback(
    (id: string) => {
      if (adminId) {
        setEdit({ id, owner: adminId });
      }
    },
    [adminId],
  );

  const handleEditClose = useCallback(() => {
    setEdit(null);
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
      className="nm-search"
      data-detail-open={isPc && selectedShop ? "" : undefined}
      position="relative"
      h="100vh"
      w="100vw"
      overflow="hidden"
      display="flex"
    >
      {isPc && (
        <LazyBoundary>
          <LazySidebar
            coverRef={setSidebarCover}
            allShops={shops}
            sortedShops={listShops}
            distanceFromLocation={fromLocation}
            totalFilteredCount={filteredShops.length}
            unknownHoursCount={unknownHoursCount}
            onClearOpenAt={handleClearOpenAt}
            outsideCount={outsideCount}
            onShowOutside={handleShowOutside}
            inViewport={inViewport}
            onInViewportChange={handleInViewportChange}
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
            filters={filters}
            onFilterChange={handleFilterChange}
            onFilterClick={handleMobileFiltersOpen}
          />
        )}

        <SearchMapViewport
          isPc={isPc}
          mapHandleRef={mapRef}
          controlsHostRef={mapControlsHostRef}
          onMapReady={handleMapReady}
          initialCenter={initialMapView.center}
          initialZoom={initialMapView.zoom}
          shops={mapShops}
          selectedId={selectedId}
          onSelect={select}
          onMoveEnd={handleMoveEnd}
          onTrackingModeChange={handleTrackingModeChange}
        />

        {isPc && selectedShop && (
          <LazyBoundary>
            <LazyDetailPanel
              coverRef={setDetailCover}
              shop={selectedShop}
              onAdminEdit={catalog ? handleEditOpen : undefined}
              onAddRecord={handleAddRecord}
              onClose={clear}
            />
          </LazyBoundary>
        )}
      </Box>

      {!isPc && (
        <LazyBoundary>
          <LazyMobileSheet
            coverRef={setDetailCover}
            hidden={!active}
            listDetent={listDetent}
            shop={selectedShop}
            sortedShops={listShops}
            distanceFromLocation={fromLocation}
            totalFilteredCount={filteredShops.length}
            unknownHoursCount={unknownHoursCount}
            onClearOpenAt={handleClearOpenAt}
            outsideCount={outsideCount}
            onShowOutside={handleShowOutside}
            inViewport={inViewport}
            onInViewportChange={handleInViewportChange}
            onAdminEdit={catalog ? handleEditOpen : undefined}
            onAddRecord={handleAddRecord}
            onSelect={select}
            onClose={clear}
            mapControlsHostRef={mapControlsHostRef}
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
          <DrawerContent borderTopRadius="nmLg" height="90vh" bg="nm.paper">
            <DrawerHeader>
              <DrawerTitle>フィルター</DrawerTitle>
            </DrawerHeader>
            <DrawerCloseTrigger />
            <DrawerBody px="0">
              <MapLegend
                mx="1.25rem"
                px="10px"
                py="8px"
                columnGap="12px"
                rowGap="6px"
                bg="nm.bg"
                borderRadius="nmMd"
              />
              <LazyBoundary>
                <LazyShopFilters
                  filters={filters}
                  onFilterChange={handleFilterChange}
                />
              </LazyBoundary>
            </DrawerBody>
            <DrawerFooter
              px="1.25rem"
              py="0.625rem"
              borderTop="1px solid"
              borderTopColor="nm.line"
            >
              <Button
                variant="plain"
                position="relative"
                minW="auto"
                minH="auto"
                h="auto"
                px="14px"
                py="7px"
                border="1px solid"
                borderColor="nm.lineStrong"
                borderRadius="8px"
                bg="nm.paper"
                fontSize="0.75rem"
                fontWeight={600}
                lineHeight={1.3}
                color="nm.inkSoft"
                _disabled={{ opacity: 0.45, cursor: "not-allowed" }}
                // Stays inside the footer's padding.
                _after={{
                  content: '""',
                  position: "absolute",
                  top: "calc((100% - 44px) / 2)",
                  bottom: "calc((100% - 44px) / 2)",
                  left: "0",
                  right: "0",
                }}
                // Not `disabled`: the press itself empties the count, and a disabled button would drop the focus.
                aria-disabled={countActiveFilters(filters) === 0}
                onClick={
                  countActiveFilters(filters) === 0
                    ? undefined
                    : handleFiltersReset
                }
              >
                条件をクリア
              </Button>
            </DrawerFooter>
          </DrawerContent>
        </DrawerRoot>
      )}

      {record && (
        <LazyBoundary>
          <LazyAddMealRecordDialog
            key={record.shopIds[0]}
            open={active && record.open}
            keepMounted={record.open}
            initialPrefill={record}
            onClose={handleRecordClose}
          />
        </LazyBoundary>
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
    </Box>
  );
}

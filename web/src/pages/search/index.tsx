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
import { DetailPanel } from "@/features/shops/detail-panel.tsx";
import { MobileSheet } from "@/features/shops/mobile-sheet.tsx";
import { ShopFilters, Sidebar } from "@/features/shops/sidebar.tsx";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { SHOP_PARAM } from "@/utils/path.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { Box, Input } from "@chakra-ui/react";
import dayjs from "dayjs";
import {
  lazy,
  SetStateAction,
  Suspense,
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";

const LazyMap = lazy(() =>
  import("@/features/map/map.tsx").then((m) => ({ default: m.Map })),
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

function MobileSearchBar({
  query,
  onQueryChange,
  onFilterClick,
}: {
  query: string;
  onQueryChange: (q: string) => void;
  onFilterClick: () => void;
}) {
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
        value={query}
        onChange={(e) => {
          onQueryChange(e.target.value);
        }}
      />
      {query && (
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
          onClick={() => onQueryChange("")}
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
}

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
  const pendingSelectionRef = useRef<{
    id: string;
    details: MapSelectDetails;
  } | null>(null);
  const [editId, setEditId] = useState<string | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [locationTrackingMode, setLocationTrackingMode] =
    useState<LocationTrackingMode>("off");

  const mapRef = useRef<MapHandle>(null);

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
    if (!shops || !selectedId) {
      return;
    }
    if (!selectedShop) {
      setSelectedId(null);
      return;
    }
    if (handledLocationKeyRef.current === location.key) {
      return;
    }
    // Back from another page: the kept map is already where the user left it.
    if (restoresSearchCamera(location.state)) {
      handledLocationKeyRef.current = location.key;
      return;
    }
    const pending = pendingSelectionRef.current;
    const animate = pending !== null || handledLocationKeyRef.current !== null;
    handledLocationKeyRef.current = location.key;
    pendingSelectionRef.current = null;
    const center: [number, number] =
      pending?.id === selectedId &&
      pending.details.source === "map" &&
      pending.details.latlng
        ? pending.details.latlng
        : [selectedShop.lat, selectedShop.lng];
    handleMapViewChange({ center, zoom: mapView.zoom });
    mapRef.current?.panTo(center, { animate });
  }, [
    shops,
    selectedId,
    selectedShop,
    setSelectedId,
    handleMapViewChange,
    mapView.zoom,
    location.key,
    location.state,
  ]);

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
        <Sidebar
          allShops={shops}
          sortedShops={sortedShops}
          query={query}
          onQueryChange={handleQueryChange}
          filters={filters}
          onFilterChange={handleFilterChange}
          selectedId={selectedId}
          onSelect={handleSelect}
        />
      )}

      {/* Map column */}
      <Box position="absolute" inset="0" overflow="hidden" h="100%" w="100%">
        {/* Mobile search bar */}
        {!isPc && (
          <MobileSearchBar
            query={query}
            onQueryChange={handleQueryChange}
            onFilterClick={() => setMobileFiltersOpen(true)}
          />
        )}

        <Box
          position="relative"
          bg="nm.bgSoft"
          overflow="hidden"
          h="100%"
          w="100%"
        >
          <Suspense fallback={null}>
            <LazyMap
              ref={mapRef}
              initialCenter={mapView.center}
              initialZoom={mapView.zoom}
              shops={mapShops}
              selectedId={selectedId}
              onSelect={handleSelect}
              onMoveEnd={handleMoveEnd}
              onLocationTrackingModeChange={setLocationTrackingMode}
            />
          </Suspense>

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
                    border={
                      border ? "2px solid" : glyph ? "0" : "2px solid white"
                    }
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
              onClick={() => {
                mapRef.current?.requestUserLocationTracking();
              }}
            />
          </Box>
        </Box>

        {/* Desktop detail panel */}
        {isPc && selectedShop && (
          <DetailPanel
            shop={selectedShop}
            onAdminEdit={handleEditOpen}
            onClose={handleClose}
          />
        )}
      </Box>

      {/* Mobile bottom sheet */}
      {!isPc && (
        <MobileSheet
          hidden={!active}
          shop={selectedShop}
          sortedShops={sortedShops}
          onAdminEdit={handleEditOpen}
          onSelect={handleSelect}
          onClose={handleClose}
        />
      )}

      {!isPc && (
        <DrawerRoot
          open={active && mobileFiltersOpen}
          onOpenChange={(details) => setMobileFiltersOpen(details.open)}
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
              <ShopFilters
                filters={filters}
                onFilterChange={handleFilterChange}
              />
            </DrawerBody>
          </DrawerContent>
        </DrawerRoot>
      )}

      {active && editShop && (
        <Suspense fallback={null}>
          <LazyShopEditModal
            shop={editShop}
            open={!!editId}
            initialTab="info"
            onClose={() => setEditId(null)}
            onDeleted={handleShopDeleted}
          />
        </Suspense>
      )}
    </Box>
  );
}

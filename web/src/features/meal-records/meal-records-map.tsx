import { Button } from "@/components/ui/button.tsx";
import { Map as NoodleMap, type MapHandle } from "@/features/map/map.tsx";
import {
  computeShopsMapViewport,
  JAPAN_OVERVIEW_BOUNDS,
} from "@/features/meal-records/filter-meal-records.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { Box } from "@chakra-ui/react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { LuMaximize2, LuX } from "react-icons/lu";

const noopMoveEnd = () => {};
const FIT_BOUNDS_OPTIONS = { padding: 44, maxZoom: 14 } as const;

interface MealRecordsMapProps {
  shops: Shop[];
  selectedShopId: string | null;
  venueOnlyCount: number;
  onSelectShop: (shopId: string | null) => void;
  onClose: () => void;
}

export function MealRecordsMap({
  shops,
  selectedShopId,
  venueOnlyCount,
  onSelectShop,
  onClose,
}: MealRecordsMapProps) {
  const mapRef = useRef<MapHandle | null>(null);
  const viewport = useMemo(() => computeShopsMapViewport(shops), [shops]);
  // Order-independent key so reversing the sort order keeps the user's map view.
  const shopKey = useMemo(
    () =>
      shops
        .map((s) => s.id)
        .toSorted()
        .join(","),
    [shops],
  );
  const prevShopKeyRef = useRef<string | null>(null);

  const selectedShop = useMemo(
    () =>
      selectedShopId ? shops.find((s) => s.id === selectedShopId) : undefined,
    [shops, selectedShopId],
  );

  const fitAllShops = useCallback(
    (animate: boolean) => {
      const handle = mapRef.current;
      if (!handle || !viewport.bounds) {
        return;
      }
      const isJapanOverview = viewport.bounds === JAPAN_OVERVIEW_BOUNDS;
      handle.fitBounds?.(viewport.bounds, {
        ...(isJapanOverview ? { padding: 24, maxZoom: 6 } : FIT_BOUNDS_OPTIONS),
        animate,
      });
    },
    [viewport.bounds],
  );

  useEffect(() => {
    if (shops.length === 0) {
      return;
    }
    const isInitial = prevShopKeyRef.current === null;
    if (prevShopKeyRef.current === shopKey) {
      return;
    }
    prevShopKeyRef.current = shopKey;
    // On first mount with a pre-selected shop, focus it at street zoom rather than zooming out to all shops.
    if (isInitial && selectedShop) {
      mapRef.current?.fitBounds?.(
        {
          north: selectedShop.lat,
          south: selectedShop.lat,
          east: selectedShop.lng,
          west: selectedShop.lng,
        },
        { ...FIT_BOUNDS_OPTIONS, animate: false },
      );
      return;
    }
    fitAllShops(!isInitial);
  }, [shopKey, shops.length, selectedShop, fitAllShops]);

  const handleMapSelect = useCallback(
    (id: string) => {
      if (id === selectedShopId) {
        onSelectShop(null);
        return;
      }
      onSelectShop(id);
      const target = shops.find((s) => s.id === id);
      if (target) {
        mapRef.current?.panTo([target.lat, target.lng], { animate: true });
      }
    },
    [selectedShopId, onSelectShop, shops],
  );

  return (
    <Box
      role="region"
      aria-label="食べた記録の地図"
      mb="16px"
      border="1px solid"
      borderColor="nm.line"
      borderRadius="nmMd"
      bg="nm.paper"
      overflow="hidden"
    >
      <Box
        display="flex"
        alignItems="center"
        justifyContent="space-between"
        flexWrap="wrap"
        gap="8px"
        px="12px"
        py="8px"
        borderBottom="1px solid"
        borderColor="nm.lineFaint"
        bg="nm.bgSoft"
      >
        <Box
          display="flex"
          alignItems="center"
          flexWrap="wrap"
          gap="8px"
          fontSize="12px"
          color="nm.inkMuted"
        >
          <Box as="span" fontWeight={700} color="nm.ink">
            地図表示({shops.length}軒)
          </Box>
          {venueOnlyCount > 0 && (
            <Box as="span">催事など店舗なし{venueOnlyCount}件</Box>
          )}
          {shops.length > 0 && (
            <Box as="span">ピンを選択すると店舗で絞り込み</Box>
          )}
        </Box>
        <Box display="flex" alignItems="center" gap="6px">
          {shops.length >= 2 && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => fitAllShops(true)}
            >
              <LuMaximize2 aria-hidden="true" />
              全体を表示
            </Button>
          )}
          <Button type="button" variant="ghost" size="xs" onClick={onClose}>
            <LuX aria-hidden="true" />
            地図を閉じる
          </Button>
        </Box>
      </Box>

      <Box position="relative" h={{ base: "300px", md: "380px" }} w="full">
        <NoodleMap
          ref={mapRef}
          initialCenter={viewport.center}
          initialZoom={viewport.zoom}
          shops={shops}
          selectedId={selectedShopId}
          onSelect={handleMapSelect}
          onMoveEnd={noopMoveEnd}
          cooperativeWheelZoom
        />
        {shops.length === 0 && (
          <Box
            position="absolute"
            inset={0}
            display="grid"
            placeItems="center"
            bg="nm.bg"
            opacity={0.9}
            pointerEvents="none"
            px="16px"
            textAlign="center"
            fontSize="13px"
            color="nm.inkMuted"
          >
            地図に表示できる店舗がありません
          </Box>
        )}
      </Box>
    </Box>
  );
}

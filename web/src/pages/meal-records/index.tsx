import { ApiErrorCode } from "@/components/api-error-code.tsx";
import { LazyBoundary } from "@/components/chunk-error-boundary.tsx";
import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import {
  SegmentedOption,
  SegmentedPicker,
} from "@/components/segmented-picker.tsx";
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
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { CATEGORY_OPTIONS } from "@/features/categories/categories.ts";
import { useAllMealRecords } from "@/features/meal-records/api/use-meal-records.ts";
import {
  type CategoryChoice,
  collectMealRecordShops,
  filterMealRecords,
  type MealRecordsOrder,
} from "@/features/meal-records/filter-meal-records.ts";
import { MealRecordGrid } from "@/features/meal-records/meal-record-grid.tsx";
import { mealRecordInputProps } from "@/features/meal-records/meal-record-input-props.ts";
import { MealRecordsLoadState } from "@/features/meal-records/meal-record-list.tsx";
import { RecordShopLink } from "@/features/meal-records/record-navigation.tsx";
import { BackToMapLink } from "@/features/search/search-navigation.tsx";
import { useShops } from "@/features/shops/api/use-shops.ts";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { useTransitionInput } from "@/utils/use-transition-input.ts";
import { Box, chakra, IconButton, Input, NativeSelect } from "@chakra-ui/react";
import {
  lazy,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  LuArrowRight,
  LuListFilter,
  LuMap,
  LuSearch,
  LuX,
} from "react-icons/lu";
import { useLocation, useNavigate, useSearchParams } from "react-router";

const LazyAddMealRecordDialog = lazy(() =>
  import("@/features/meal-records/add-meal-record-dialog.tsx").then((m) => ({
    default: m.AddMealRecordDialog,
  })),
);

const LazyMealRecordsMap = lazy(() =>
  import("@/features/meal-records/meal-records-map.tsx").then((m) => ({
    default: m.MealRecordsMap,
  })),
);

const CATEGORY_CHOICES: readonly SegmentedOption<CategoryChoice>[] = [
  { id: "all", label: "すべて" },
  ...CATEGORY_OPTIONS,
];
const ORDER_CHOICES: readonly SegmentedOption<MealRecordsOrder>[] = [
  { id: "desc", label: "新しい順" },
  { id: "asc", label: "古い順" },
];

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function MapPlaceholder() {
  return (
    <Box
      mb="16px"
      h={{ base: "300px", md: "380px" }}
      borderRadius="nmMd"
      border="1px solid"
      borderColor="nm.line"
      bg="nm.bgSoft"
      display="grid"
      placeItems="center"
      fontSize="13px"
      color="nm.inkMuted"
    >
      地図を読み込み中...
    </Box>
  );
}

export default function MealRecordsPage() {
  useDocumentTitle("食べた記録");
  const { data: complete, error, isValidating, mutate } = useAllMealRecords();
  const partial = !complete && !!error?.partialRecords;
  const data = complete ?? error?.partialRecords;
  const isAdmin = useCurrentUser().type === "admin";
  const [adding, setAdding] = useState(false);
  const [addDialogMounted, setAddDialogMounted] = useState(false);
  if (adding && !addDialogMounted) {
    setAddDialogMounted(true);
  }
  const {
    shops,
    error: shopsError,
    isValidating: shopsValidating,
    mutate: mutateShops,
  } = useShops();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const isPc = useIsPc();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const mapToggleRef = useRef<HTMLButtonElement>(null);
  // Composes rapid or transitioned search-param updates (e.g. typing ?q= right before clicking a filter).
  const pendingParamsRef = useRef<URLSearchParams | null>(null);
  useLayoutEffect(() => {
    pendingParamsRef.current = null;
  }, [params]);

  const rawCategory = params.get("category");
  const category: CategoryChoice =
    CATEGORY_OPTIONS.find((c) => c.id === rawCategory)?.id ?? "all";
  const order: MealRecordsOrder =
    params.get("order") === "asc" ? "asc" : "desc";
  const venueId = params.get("venue")?.toLowerCase() ?? "";
  const shopId = params.get("shop")?.toLowerCase() ?? "";
  const query = params.get("q") ?? "";
  const mapOpen = params.get("map") === "1";
  const dateParam = (key: string) => {
    const value = params.get(key) ?? "";
    return ISO_DATE.test(value) ? value : "";
  };
  const from = dateParam("from");
  const to = dateParam("to");

  const setParam = useCallback(
    (key: string, value: string | undefined) => {
      const next = new URLSearchParams(pendingParamsRef.current ?? params);
      if (value) {
        next.set(key, value);
      } else {
        next.delete(key);
      }
      pendingParamsRef.current = next;
      // Keeps the way back to the map (returnToSearch) across filter changes.
      void navigate(
        { search: next.toString(), hash: location.hash },
        { replace: true, state: location.state },
      );
    },
    [params, navigate, location.hash, location.state],
  );

  const handleQueryCommit = useCallback(
    (next: string) => setParam("q", next || undefined),
    [setParam],
  );
  const [localQuery, setLocalQuery] = useTransitionInput(
    query,
    handleQueryCommit,
  );

  const shopById = useMemo(
    () => shops && new Map(shops.map((shop) => [shop.id, shop])),
    [shops],
  );
  const waitingForCategoryShops = category !== "all" && !shopById;
  // Only venues some record names, so no choice ends in an empty list.
  const venues = useMemo(() => {
    const byId = new Map(
      data?.flatMap((record) =>
        record.venue ? [[record.venue.id, record.venue.name] as const] : [],
      ),
    );
    return [...byId].sort(([, a], [, b]) => a.localeCompare(b, "ja"));
  }, [data]);

  // Keep all matching shops visible on the map even while one shop pin is selected.
  const visibleWithoutShop = useMemo(() => {
    if (!data || waitingForCategoryShops) {
      return;
    }
    return filterMealRecords(
      data,
      { category, venueId, from, to, query, order },
      shopById,
    );
  }, [
    data,
    waitingForCategoryShops,
    category,
    venueId,
    from,
    to,
    query,
    order,
    shopById,
  ]);

  const visible = useMemo(() => {
    if (!visibleWithoutShop) {
      return;
    }
    if (!shopId) {
      return visibleWithoutShop;
    }
    return visibleWithoutShop.filter((record) =>
      record.shops.some((shop) => shop.id === shopId),
    );
  }, [visibleWithoutShop, shopId]);

  const mapSummary = useMemo(
    () => collectMealRecordShops(visibleWithoutShop ?? [], shopById),
    [visibleWithoutShop, shopById],
  );

  const selectedShopName = useMemo(() => {
    if (!shopId) {
      return;
    }
    const fromCatalog = shopById?.get(shopId)?.name;
    if (fromCatalog) {
      return fromCatalog;
    }
    for (const record of data ?? []) {
      const found = record.shops.find((s) => s.id === shopId);
      if (found) {
        return found.name;
      }
    }
    return shopId;
  }, [shopId, shopById, data]);

  // Phones keep the filters in a drawer so the album starts near the top.
  const activeFilterCount = [
    category !== "all",
    order === "asc",
    venueId,
    from,
    to,
  ].filter(Boolean).length;
  const filterControls = (
    <>
      <SegmentedPicker
        label="カテゴリ"
        variant="segment"
        options={CATEGORY_CHOICES}
        value={category}
        disabled={!shopById && category === "all"}
        onChange={(c) => setParam("category", c === "all" ? undefined : c)}
      />
      <SegmentedPicker
        label="並び順"
        variant="segment"
        options={ORDER_CHOICES}
        value={order}
        onChange={(o) => setParam("order", o === "asc" ? o : undefined)}
      />
      <NativeSelect.Root size="sm" width="auto" maxW="100%">
        <NativeSelect.Field
          aria-label="催事・出店先"
          bg="nm.paper"
          value={venueId}
          onChange={(e) => setParam("venue", e.target.value || undefined)}
        >
          <option value="">催事・出店先: すべて</option>
          {venues.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </NativeSelect.Field>
        <NativeSelect.Indicator />
      </NativeSelect.Root>
      <Box
        role="group"
        aria-label="食べた日"
        flex="1 1 auto"
        display="flex"
        alignItems="center"
        flexWrap="wrap"
        gap="6px"
        fontSize="12px"
        color="nm.inkMuted"
      >
        食べた日
        <Box
          display="inline-flex"
          alignItems="center"
          gap="2px"
          flex="1 1 0"
          minW="118px"
          maxW="176px"
        >
          <Input
            {...mealRecordInputProps}
            type="date"
            aria-label="食べた日（から）"
            flex="1 1 0"
            minW="118px"
            py="4px"
            fontFamily="mono"
            value={from}
            max={to || undefined}
            onChange={(e) => setParam("from", e.target.value || undefined)}
          />
          {from && (
            <IconButton
              type="button"
              variant="ghost"
              size="xs"
              flexShrink={0}
              color="nm.inkMuted"
              aria-label="食べた日(から)をクリア"
              onClick={() => setParam("from", undefined)}
            >
              <LuX size={14} aria-hidden="true" />
            </IconButton>
          )}
        </Box>
        〜
        <Box
          display="inline-flex"
          alignItems="center"
          gap="2px"
          flex="1 1 0"
          minW="118px"
          maxW="176px"
        >
          <Input
            {...mealRecordInputProps}
            type="date"
            aria-label="食べた日（まで）"
            flex="1 1 0"
            minW="118px"
            py="4px"
            fontFamily="mono"
            value={to}
            min={from || undefined}
            onChange={(e) => setParam("to", e.target.value || undefined)}
          />
          {to && (
            <IconButton
              type="button"
              variant="ghost"
              size="xs"
              flexShrink={0}
              color="nm.inkMuted"
              aria-label="食べた日(まで)をクリア"
              onClick={() => setParam("to", undefined)}
            >
              <LuX size={14} aria-hidden="true" />
            </IconButton>
          )}
        </Box>
      </Box>
    </>
  );

  return (
    <>
      <ScrollPage size="wide">
        {(scrollParent) => (
          <>
            <BackToMapLink />
            <Box
              display="flex"
              alignItems="center"
              justifyContent="space-between"
              gap="12px"
              mt="24px"
              mb="16px"
            >
              <Box display="flex" alignItems="baseline" gap="12px">
                <Box as="h1" fontSize="24px" fontWeight={700}>
                  食べた記録
                </Box>
                {data && visible && (
                  <Box
                    role="status"
                    fontFamily="mono"
                    fontSize="13px"
                    color="nm.inkMuted"
                  >
                    {partial
                      ? `読み込み済みのうち${visible.length}件`
                      : visible.length === data.length
                        ? `${data.length}件`
                        : `${visible.length}件 / 全${data.length}件`}
                  </Box>
                )}
              </Box>
              {isAdmin && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setAdding(true)}
                >
                  食べた記録を追加
                </Button>
              )}
            </Box>

            <Box
              display="flex"
              alignItems="center"
              gap="8px"
              mb={isPc ? "12px" : "10px"}
            >
              <Box position="relative" flex="1 1 auto" minW="0">
                <Box
                  position="absolute"
                  left="10px"
                  top="50%"
                  transform="translateY(-50%)"
                  color="nm.inkMuted"
                  pointerEvents="none"
                  display="flex"
                  alignItems="center"
                  zIndex={1}
                >
                  <LuSearch size={15} aria-hidden="true" />
                </Box>
                <Input
                  ref={searchInputRef}
                  {...mealRecordInputProps}
                  type="search"
                  aria-label="食べた記録を検索"
                  placeholder={
                    isAdmin
                      ? "メニュー･メモ(非公開含む)･店名･催事名で検索..."
                      : "メニュー･メモ･店名･催事名で検索..."
                  }
                  ps="32px"
                  pe={localQuery ? "32px" : "12px"}
                  h="36px"
                  fontSize="13px"
                  value={localQuery}
                  onChange={(e) => setLocalQuery(e.target.value)}
                />
                {localQuery && (
                  <IconButton
                    type="button"
                    aria-label="検索語をクリア"
                    variant="ghost"
                    size="xs"
                    position="absolute"
                    right="4px"
                    top="50%"
                    transform="translateY(-50%)"
                    // Keeps focus in the input so mobile keyboards stay open on clear.
                    onPointerDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setLocalQuery("");
                      searchInputRef.current?.focus();
                    }}
                  >
                    <LuX size={14} aria-hidden="true" />
                  </IconButton>
                )}
              </Box>
              <Button
                ref={mapToggleRef}
                type="button"
                variant={mapOpen ? "solid" : "outline"}
                size="sm"
                flexShrink={0}
                aria-pressed={mapOpen}
                onClick={() => setParam("map", mapOpen ? undefined : "1")}
              >
                <LuMap aria-hidden="true" />
                地図
              </Button>
            </Box>

            {isPc ? (
              <Box display="flex" gap="12px" flexWrap="wrap" mb="20px">
                {filterControls}
              </Box>
            ) : (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  mb="12px"
                  onClick={() => setFiltersOpen(true)}
                >
                  <LuListFilter aria-hidden="true" />
                  絞り込み{activeFilterCount > 0 && `（${activeFilterCount}）`}
                </Button>
                <DrawerRoot
                  open={filtersOpen}
                  onOpenChange={(details) => setFiltersOpen(details.open)}
                  placement="bottom"
                  lazyMount
                  unmountOnExit
                >
                  <DrawerBackdrop />
                  <DrawerContent borderTopRadius="nmLg">
                    <DrawerHeader>
                      <DrawerTitle>絞り込み</DrawerTitle>
                    </DrawerHeader>
                    <DrawerCloseTrigger />
                    <DrawerBody
                      display="flex"
                      flexDirection="column"
                      alignItems="flex-start"
                      gap="16px"
                      pb="calc(24px + env(safe-area-inset-bottom))"
                    >
                      {filterControls}
                    </DrawerBody>
                  </DrawerContent>
                </DrawerRoot>
              </>
            )}

            {shopId && (
              <Box
                display="flex"
                alignItems="center"
                justifyContent="space-between"
                flexWrap="wrap"
                gap="8px"
                px="12px"
                py="8px"
                mb="16px"
                borderRadius="nmMd"
                border="1px solid"
                borderColor="nm.line"
                bg="nm.bgSoft"
                fontSize="13px"
              >
                <Box display="flex" alignItems="center" gap="6px" minW="0">
                  <Box as="span" color="nm.inkMuted" flexShrink={0}>
                    店舗で絞り込み:
                  </Box>
                  <Box
                    as="span"
                    fontWeight={700}
                    color="nm.ink"
                    overflow="hidden"
                    textOverflow="ellipsis"
                    whiteSpace="nowrap"
                  >
                    {selectedShopName}
                  </Box>
                  {visible && (
                    <Box
                      as="span"
                      fontFamily="mono"
                      fontSize="12px"
                      color="nm.inkMuted"
                      flexShrink={0}
                    >
                      ({visible.length}件)
                    </Box>
                  )}
                </Box>
                <Box
                  display="flex"
                  alignItems="center"
                  gap="8px"
                  flexShrink={0}
                >
                  <chakra.a
                    asChild
                    display="inline-flex"
                    alignItems="center"
                    gap="4px"
                    whiteSpace="nowrap"
                    fontSize="12px"
                    fontWeight={600}
                    color="nm.shuDeep"
                    _hover={{ textDecoration: "underline" }}
                  >
                    <RecordShopLink shopId={shopId}>
                      店舗を見る
                      <LuArrowRight aria-hidden="true" />
                    </RecordShopLink>
                  </chakra.a>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setParam("shop", undefined)}
                  >
                    絞り込み解除
                  </Button>
                </Box>
              </Box>
            )}

            {mapOpen &&
              (shopsError && !shopById ? (
                <Box
                  mb="16px"
                  p="16px"
                  borderRadius="nmMd"
                  border="1px solid"
                  borderColor="nm.line"
                  bg="nm.paper"
                  display="flex"
                  alignItems="center"
                  justifyContent="space-between"
                  gap="12px"
                  fontSize="13px"
                  color="nm.inkMuted"
                >
                  <div>
                    <span>店舗の位置情報を読み込めませんでした</span>
                    <ApiErrorCode error={shopsError} />
                  </div>
                  <LoadableButton
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => mutateShops()}
                  >
                    再試行
                  </LoadableButton>
                </Box>
              ) : error && !data ? null : !shopById ||
                visibleWithoutShop === undefined ? (
                <MapPlaceholder />
              ) : (
                <LazyBoundary fallback={<MapPlaceholder />}>
                  <LazyMealRecordsMap
                    shops={mapSummary.shops}
                    selectedShopId={shopId || null}
                    venueOnlyCount={mapSummary.venueOnlyCount}
                    onSelectShop={(nextShopId) =>
                      setParam("shop", nextShopId ?? undefined)
                    }
                    onClose={() => {
                      setParam("map", undefined);
                      mapToggleRef.current?.focus();
                    }}
                  />
                </LazyBoundary>
              ))}

            <MealRecordsLoadState
              mealRecords={visible}
              partial={partial}
              error={
                waitingForCategoryShops
                  ? (shopsError ?? (data ? undefined : error))
                  : error
              }
              isValidating={
                isValidating || (waitingForCategoryShops && shopsValidating)
              }
              onRetry={() =>
                Promise.all([
                  error ? mutate() : undefined,
                  waitingForCategoryShops ? mutateShops() : undefined,
                ])
              }
              emptyMessage={
                partial
                  ? "読み込めた記録に条件と一致するものがありません"
                  : data?.length
                    ? "条件に合う食べた記録がありません"
                    : undefined
              }
            >
              {(records) => (
                <MealRecordGrid
                  mealRecords={records}
                  scrollParent={scrollParent}
                />
              )}
            </MealRecordsLoadState>
          </>
        )}
      </ScrollPage>
      {isAdmin && addDialogMounted && (
        <LazyBoundary>
          <LazyAddMealRecordDialog
            open={adding}
            onClose={() => setAdding(false)}
          />
        </LazyBoundary>
      )}
    </>
  );
}

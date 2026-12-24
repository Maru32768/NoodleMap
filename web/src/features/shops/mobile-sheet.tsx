import { CategoryBadge } from "@/components/category-badge.tsx";
import { LazyBoundary } from "@/components/chunk-error-boundary.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import { ShopThumb } from "@/components/shop-thumb.tsx";
import { Button } from "@/components/ui/button.tsx";
import { CloseButton } from "@/components/ui/close-button.tsx";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { ShopRating } from "@/features/meal-records/shop-rating.tsx";
import { PrivacyPolicyLink } from "@/features/search/search-navigation.tsx";
import type { ZineHeaderInfo } from "@/features/search/search-url.ts";
import { ZineBanner } from "@/features/search/zine-banner.tsx";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { BusinessHoursSummary } from "@/features/shops/business-hours-summary.tsx";
import { PreferenceGuideButton } from "@/features/shops/preference-guide.tsx";
import { PreferenceBadge } from "@/features/shops/rating-hearts.tsx";
import {
  ShopAddressLink,
  buildGoogleMapsUrl,
  shareShop,
} from "@/features/shops/shop-actions.tsx";
import { stationLabel } from "@/features/shops/shop-display.ts";
import { ShopLinkList } from "@/features/shops/shop-link-list.tsx";
import type { ShopPick } from "@/features/shops/shop-picks.ts";
import { ShopPicksStrip } from "@/features/shops/shop-picks-strip.tsx";
import { ShopsLoadState } from "@/features/shops/shops-load-state.tsx";
import {
  shopDisplaySystemTags,
  shopStatusLabel,
  temporaryClosureLabel,
} from "@/features/shops/status.ts";
import { SystemTagChips, TagChips } from "@/features/shops/tag-chips.tsx";
import { useLongPressCopy } from "@/features/shops/use-long-press-copy.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { Box } from "@chakra-ui/react";
import {
  lazy,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { LuSettings, LuShare2 } from "react-icons/lu";
import { Sheet, type SheetRef } from "react-modal-sheet";
import { Virtuoso } from "react-virtuoso";

const LazyShopMealRecordHistory = lazy(() =>
  import("@/features/meal-records/shop-meal-record-history.tsx").then((m) => ({
    default: m.ShopMealRecordHistory,
  })),
);

export interface MobileSheetProps {
  /** Kept mounted but hidden behind another page, so it keeps its height. */
  hidden?: boolean;
  shop: Shop | undefined;
  sortedShops: Shop[];
  picks?: readonly ShopPick[];
  totalFilteredCount?: number;
  unknownHoursCount?: number;
  onClearOpenAt?: () => void;
  inViewport?: boolean;
  onInViewportChange?: (value: boolean) => void;
  zine?: ZineHeaderInfo | null;
  onShareZine?: () => void;
  onExitZine?: () => void;
  onAdminEdit: (id: string) => void;
  onSelect: (id: string) => void;
  onClose: () => void;
}

// Peek heights are clamped so short and tall screens stay usable.
const PEEK = { minPx: 132, ratio: 0.205, maxPx: 144 };
// Collapsed: the drag handle and the 件 / SHOPS count row only.
const COLLAPSED_PX = 56;
const COLLAPSED_SNAP = 1;
const PEEK_SNAP = 2;
const FULL_SNAP = 3;

// The peek stays this tall above the footer, which covers the sheet's bottom.
function getPeekRatio(
  viewportHeight: number,
  config: { minPx: number; ratio: number; maxPx: number },
  footerHeight: number,
) {
  if (viewportHeight <= 0) {
    return config.ratio;
  }
  const height = Math.min(
    config.maxPx,
    Math.max(config.minPx, viewportHeight * config.ratio),
  );
  return (height + footerHeight) / viewportHeight;
}

const SHEET_VISIBLE_STYLE = { zIndex: 800 } as const;
const SHEET_HIDDEN_STYLE = { zIndex: 800, visibility: "hidden" } as const;
const SHEET_CONTAINER_STYLE = {
  backgroundColor: "var(--chakra-colors-nm-paper)",
  borderTopLeftRadius: "var(--chakra-radii-nmLg)",
  borderTopRightRadius: "var(--chakra-radii-nmLg)",
  boxShadow: "0 -10px 40px rgba(26,22,20,0.18)",
  overflow: "hidden",
} as const;
const headerButtonProps = {
  w: "30px",
  h: "30px",
  minW: "30px",
  minH: "30px",
  p: "0",
  borderRadius: "full",
  bg: "nm.bg",
  display: "grid",
  placeItems: "center",
  flexShrink: 0,
} as const;
const SHEET_CONTENT_STYLE = { paddingBottom: "var(--nm-footer-h)" } as const;
const VIRTUOSO_STYLE = {
  // The open sheet's height (react-modal-sheet's default) less
  // the drag handle and count row above, and the footer below.
  height:
    "calc(100dvh - env(safe-area-inset-top) - 34px - 50px - var(--nm-footer-h))",
} as const;
const disableSheetScroll = (state: { currentSnap?: number }) =>
  state.currentSnap !== FULL_SNAP;
const computeShopKey = (_index: number, shop: Shop) => shop.id;

interface MobileListContext {
  picks?: readonly ShopPick[];
  unknownHoursCount: number;
  onClearOpenAt?: () => void;
  zine: ZineHeaderInfo | null;
  onExitZine?: () => void;
  onShareZine?: () => void;
  shopCount: number;
  onSelect: (id: string) => void;
}

function MobileListHeader({ context }: { context?: MobileListContext }) {
  if (!context) {
    return null;
  }
  const {
    picks,
    unknownHoursCount,
    onClearOpenAt,
    zine,
    onExitZine,
    onShareZine,
    shopCount,
    onSelect,
  } = context;
  if (
    !(picks && picks.length > 0) &&
    unknownHoursCount === 0 &&
    !zine &&
    !onShareZine
  ) {
    return null;
  }
  return (
    <Box>
      {zine && onExitZine && (
        <ZineBanner
          zine={zine}
          shopCount={shopCount}
          onExit={onExitZine}
          compact
        />
      )}
      {unknownHoursCount > 0 && (
        <Box
          px="1rem"
          py="0.375rem"
          bg="nm.bg"
          borderBottom="1px solid"
          borderBottomColor="nm.lineFaint"
          display="flex"
          alignItems="center"
          justifyContent="space-between"
          fontSize="0.6875rem"
          color="nm.inkMuted"
        >
          <span>営業時間不明･不定休の{unknownHoursCount}軒を除外中</span>
          {onClearOpenAt && (
            <Button
              variant="plain"
              minW="auto"
              minH="auto"
              h="auto"
              p="0"
              fontSize="0.6875rem"
              fontWeight={600}
              color="nm.shu"
              onClick={onClearOpenAt}
            >
              解除
            </Button>
          )}
        </Box>
      )}
      {picks && picks.length > 0 && (
        <ShopPicksStrip picks={picks} selectedId={null} onSelect={onSelect} />
      )}
      {onShareZine && !zine && (
        <Box
          px="1rem"
          py="0.5rem"
          borderBottom="1px solid"
          borderBottomColor="nm.lineFaint"
          display="flex"
          justifyContent="flex-end"
        >
          <Button
            variant="outline"
            size="xs"
            borderColor="nm.lineStrong"
            color="nm.inkSoft"
            onClick={onShareZine}
          >
            今の地図を特集Zineとして共有
          </Button>
        </Box>
      )}
    </Box>
  );
}

const MOBILE_VIRTUOSO_COMPONENTS = {
  Header: MobileListHeader,
};

const MobileListItem = memo(function MobileListItem({
  shop,
  onSelect,
}: {
  shop: Shop;
  onSelect: (id: string) => void;
}) {
  const displaySystemTags = shopDisplaySystemTags(shop);
  const thumbUrl = shop.coverThumbUrl ?? shop.coverPhotoUrl;
  return (
    <Box
      display="flex"
      gap="0.75rem"
      px="1.125rem"
      py="0.75rem"
      borderBottom="1px solid"
      borderBottomColor="nm.lineFaint"
      opacity={shop.lifecycleStatus === "closed" ? 0.55 : 1}
      cursor="pointer"
      _active={{ bg: "nm.bg" }}
      onClick={() => onSelect(shop.id)}
    >
      <ShopThumb
        catType={shop.category}
        closed={shop.lifecycleStatus === "closed"}
        size="md"
        photo={thumbUrl ? { url: thumbUrl, alt: "" } : undefined}
      />
      <Box flex="1" minWidth="0">
        <Box
          fontFamily="display"
          fontSize="0.875rem"
          fontWeight={700}
          color="nm.ink"
          whiteSpace="nowrap"
          overflow="hidden"
          textOverflow="ellipsis"
        >
          {shop.name}
        </Box>
        <Box fontSize="0.6875rem" color="nm.inkMuted" mt="0.125rem">
          {shop.category === "udon" ? "うどん" : "ラーメン"} ·{" "}
          {stationLabel(shop) ?? `${shop.address.slice(0, 14)}...`}
        </Box>
        {shop.eaten && shop.lifecycleStatus !== "closed" && (
          <Box mt="0.25rem" display="flex" alignItems="center" gap="0.375rem">
            <PreferenceBadge rate={shop.rate} />
            <Box
              as="span"
              fontFamily="mono"
              fontSize="0.6875rem"
              color="nm.inkMuted"
            >
              {shop.mealRecordCount}件の記録
            </Box>
          </Box>
        )}
        {displaySystemTags.length > 0 && (
          <Box mt="0.375rem">
            <SystemTagChips tags={displaySystemTags} size="xs" />
          </Box>
        )}
        {shop.tags.length > 0 && (
          <Box mt="0.375rem">
            <TagChips tags={shop.tags} limit={3} size="xs" />
          </Box>
        )}
      </Box>
    </Box>
  );
});

export const MobileSheet = memo(function MobileSheet({
  hidden = false,
  shop,
  sortedShops,
  picks,
  unknownHoursCount = 0,
  onClearOpenAt,
  inViewport = false,
  onInViewportChange,
  zine = null,
  onShareZine,
  onExitZine,
  onAdminEdit,
  onSelect,
  onClose,
}: MobileSheetProps) {
  const currentUser = useCurrentUser();
  const isPc = useIsPc();
  const sheetRef = useRef<SheetRef>(null);
  const mapsUrl = shop ? buildGoogleMapsUrl(shop) : "";
  const copyNameProps = useLongPressCopy(shop?.name);
  const [viewportHeight, setViewportHeight] = useState(() =>
    typeof window === "undefined" ? 0 : window.innerHeight,
  );
  // --nm-footer-h includes the safe area, which only CSS knows; a probe measures it.
  const footerProbeRef = useRef<HTMLDivElement>(null);
  const [footerHeight, setFooterHeight] = useState(0);
  const footerHeightRef = useRef(0);
  // Skip mounting the virtualized list while the sheet starts collapsed so
  // startup and immediate search typing pay zero list/row rendering cost.
  const [listRevealed, setListRevealed] = useState(() => shop !== undefined);
  const openEndedRef = useRef(false);
  const settledRef = useRef(false);

  useLayoutEffect(() => {
    const fh = footerProbeRef.current?.offsetHeight ?? 0;
    footerHeightRef.current = fh;
    setFooterHeight(fh);
  }, []);

  useEffect(() => {
    const handleResize = () => {
      setViewportHeight(window.innerHeight);
      const fh = footerProbeRef.current?.offsetHeight ?? 0;
      footerHeightRef.current = fh;
      setFooterHeight(fh);
    };
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  const handleClose = useCallback(() => {
    onClose();
    sheetRef.current?.snapTo(COLLAPSED_SNAP);
  }, [onClose]);

  const revealList = useCallback(() => {
    setListRevealed(true);
  }, []);

  // The map's controls ride just above the sheet, up to its peek height.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) {
      return;
    }
    const root = document.documentElement;
    let lastPeek = "";
    const update = (visible: number) => {
      const peek = sheetRef.current?.snapPoints[PEEK_SNAP]?.snapValue;
      const next = `${peek === undefined ? visible : Math.min(visible, peek)}px`;
      if (next !== lastPeek) {
        lastPeek = next;
        root.style.setProperty("--nm-mobile-sheet-peek", next);
      }
      const isCollapsed = visible <= COLLAPSED_PX + footerHeightRef.current + 16;
      if (openEndedRef.current && isCollapsed) {
        settledRef.current = true;
      } else if (settledRef.current && !isCollapsed) {
        setListRevealed(true);
      }
    };
    update(sheet.yInverted.get());
    const unsubscribe = sheet.yInverted.on("change", update);
    return () => {
      unsubscribe();
      root.style.removeProperty("--nm-mobile-sheet-peek");
    };
  }, [isPc]);

  // A shop picked while the sheet is collapsed would show only its first line.
  const shopId = shop?.id;
  const shopSelectedRef = useRef(false);
  useEffect(() => {
    shopSelectedRef.current = shopId !== undefined;
    const sheet = sheetRef.current;
    if (
      shopId !== undefined &&
      sheet &&
      sheet.snapPoints.length > 0 &&
      (sheet.currentSnap ?? 0) < PEEK_SNAP
    ) {
      sheet.snapTo(PEEK_SNAP);
    }
  }, [shopId]);

  // The sheet opens before it has measured itself, which makes initialSnap
  // fall back to fully open; settle once the snap points exist.
  const handleOpenEnd = useCallback(() => {
    const settle = () => {
      const sheet = sheetRef.current;
      if (!sheet) {
        return;
      }
      if (sheet.snapPoints.length === 0) {
        requestAnimationFrame(settle);
        return;
      }
      openEndedRef.current = true;
      sheet.snapTo(shopSelectedRef.current ? PEEK_SNAP : COLLAPSED_SNAP);
      if (
        !shopSelectedRef.current &&
        sheet.yInverted.get() <= COLLAPSED_PX + footerHeightRef.current + 16
      ) {
        settledRef.current = true;
      }
    };
    settle();
  }, []);

  const snapPoints = useMemo(
    () => [
      0,
      getPeekRatio(
        viewportHeight,
        { minPx: COLLAPSED_PX, ratio: 0, maxPx: COLLAPSED_PX },
        footerHeight,
      ),
      getPeekRatio(viewportHeight, PEEK, footerHeight),
      1,
    ],
    [viewportHeight, footerHeight],
  );

  const renderListItem = useCallback(
    (_index: number, r: Shop) => (
      <MobileListItem shop={r} onSelect={onSelect} />
    ),
    [onSelect],
  );

  const mobileVirtuosoContext = useMemo<MobileListContext>(
    () => ({
      picks,
      unknownHoursCount,
      onClearOpenAt,
      zine,
      onExitZine,
      onShareZine,
      shopCount: sortedShops.length,
      onSelect,
    }),
    [
      picks,
      unknownHoursCount,
      onClearOpenAt,
      zine,
      onExitZine,
      onShareZine,
      sortedShops.length,
      onSelect,
    ],
  );

  if (isPc) {
    return null;
  }

  return (
    <>
      <Box
        ref={footerProbeRef}
        position="fixed"
        h="var(--nm-footer-h)"
        visibility="hidden"
        pointerEvents="none"
      />
      <Sheet
        ref={sheetRef}
        isOpen
        snapPoints={snapPoints}
        onClose={onClose}
        initialSnap={COLLAPSED_SNAP}
        onOpenEnd={handleOpenEnd}
        disableDismiss
        // The sheet is portalled, so hiding the page does not hide it.
        disableScrollLocking={hidden}
        // Hidden without display: none, which would measure the sheet as 0px and empty its snap points.
        // Spread only when hidden: a visibility key overrides the sheet's own.
        style={hidden ? SHEET_HIDDEN_STYLE : SHEET_VISIBLE_STYLE}
      >
        <Sheet.Container
          style={SHEET_CONTAINER_STYLE}
          onPointerDown={revealList}
        >
          <Sheet.Header>
            <Box
              display="flex"
              justifyContent="center"
              py="0.5rem"
              pb="0.25rem"
            >
              <Box w="36px" h="4px" bg="nm.inkFaint" borderRadius="2px" />
            </Box>
          </Sheet.Header>

          <Sheet.Content
            disableScroll={disableSheetScroll}
            style={SHEET_CONTENT_STYLE}
          >
            {shop ? (
              <Box px="1.125rem" pb="1.125rem">
                {/* Header row */}
                <Box display="flex" gap="0.75rem" alignItems="flex-start">
                  <ShopThumb
                    catType={shop.category}
                    closed={shop.lifecycleStatus === "closed"}
                    size="lg"
                    photo={
                      (shop.coverThumbUrl ?? shop.coverPhotoUrl)
                        ? {
                            url: (shop.coverThumbUrl ?? shop.coverPhotoUrl)!,
                            alt: `${shop.name}の代表写真`,
                          }
                        : undefined
                    }
                  />

                  <Box flex="1" minWidth="0">
                    <Box
                      as="h2"
                      fontFamily="display"
                      fontSize="1.125rem"
                      fontWeight={700}
                      lineHeight="1.3"
                      color="nm.ink"
                      {...copyNameProps}
                    >
                      {shop.name}
                    </Box>
                    <Box fontSize="0.6875rem" color="nm.inkMuted" mt="0.25rem">
                      <CategoryBadge catType={shop.category} />
                      <Box as="span" ml="0.5rem">
                        <ShopAddressLink
                          address={shop.address}
                          mapsUrl={mapsUrl}
                        />
                      </Box>
                    </Box>
                    {shop.eaten && (
                      <Box
                        mt="0.375rem"
                        display="flex"
                        alignItems="center"
                        gap="0.375rem"
                      >
                        <PreferenceBadge rate={shop.rate} />
                        <Box
                          as="span"
                          fontFamily="mono"
                          fontSize="0.6875rem"
                          color="nm.inkMuted"
                        >
                          {shop.mealRecordCount}件の記録
                        </Box>
                      </Box>
                    )}
                    {shopDisplaySystemTags(shop).length > 0 && (
                      <Box mt="0.5rem">
                        <SystemTagChips
                          tags={shopDisplaySystemTags(shop)}
                          size="xs"
                        />
                      </Box>
                    )}
                    {shop.tags.length > 0 && (
                      <Box mt="0.5rem">
                        <TagChips tags={shop.tags} limit={3} size="xs" />
                      </Box>
                    )}
                  </Box>

                  <Box display="flex" gap="0.5rem" flexShrink={0}>
                    <LoadableButton
                      {...headerButtonProps}
                      variant="ghost"
                      onClick={() => shareShop(shop)}
                      aria-label="共有"
                    >
                      <LuShare2 aria-hidden="true" />
                    </LoadableButton>
                    {currentUser.type === "admin" && (
                      <Button
                        {...headerButtonProps}
                        variant="ghost"
                        onClick={() => onAdminEdit(shop.id)}
                        aria-label="編集"
                      >
                        <LuSettings aria-hidden="true" />
                      </Button>
                    )}
                    <CloseButton
                      {...headerButtonProps}
                      onClick={handleClose}
                      aria-label="閉じる"
                    />
                  </Box>
                </Box>

                {shop.publicNote && (
                  <Box
                    bg="nm.bg"
                    borderRadius="nmMd"
                    px="1rem"
                    py="0.875rem"
                    mt="0.875rem"
                  >
                    <Box
                      fontFamily="mono"
                      fontSize="0.625rem"
                      letterSpacing="0.18em"
                      color="nm.inkMuted"
                      textTransform="uppercase"
                      mb="0.5rem"
                    >
                      公開メモ
                    </Box>
                    <Box
                      fontSize="0.8125rem"
                      color="nm.ink"
                      lineHeight="1.55"
                      whiteSpace="pre-wrap"
                      overflowWrap="anywhere"
                    >
                      {shop.publicNote}
                    </Box>
                  </Box>
                )}

                {shop.eaten && (
                  <Box
                    bg="nm.bg"
                    borderRadius="nmMd"
                    px="1rem"
                    py="0.875rem"
                    mt="0.875rem"
                  >
                    <Box
                      display="flex"
                      alignItems="center"
                      justifyContent="space-between"
                      mb="0.5rem"
                    >
                      <Box display="flex" alignItems="center" gap="0.25rem">
                        <Box
                          fontFamily="mono"
                          fontSize="0.625rem"
                          letterSpacing="0.18em"
                          color="nm.inkMuted"
                          textTransform="uppercase"
                        >
                          お気に入り度
                        </Box>
                        <PreferenceGuideButton />
                      </Box>
                      <Box fontSize="0.6875rem" color="nm.inkMuted">
                        {shop.mealRecordCount}件の記録
                      </Box>
                    </Box>
                    <ShopRating shop={shop} compact />
                  </Box>
                )}

                <Box mt="0.875rem" _empty={{ mt: "0" }}>
                  <ShopLinkList links={shop.links} />
                </Box>

                <Box mt="0.875rem" fontSize="0.8125rem">
                  {[
                    {
                      label: "ADDRESS",
                      value: (
                        <ShopAddressLink
                          address={shop.address}
                          mapsUrl={mapsUrl}
                        />
                      ),
                    },
                    ...[stationLabel(shop)]
                      .filter((label) => label !== null)
                      .map((value) => ({ label: "STATION", value })),
                    ...(shop.lifecycleStatus === "closed"
                      ? []
                      : [
                          {
                            label: "HOURS",
                            value: <BusinessHoursSummary shop={shop} />,
                          },
                        ]),
                    {
                      label: "STATUS",
                      value: shopStatusLabel(shop),
                    },
                    ...[temporaryClosureLabel(shop)]
                      .filter((label) => label !== null)
                      .map((value) => ({ label: "休業", value })),
                  ].map(({ label, value }) => (
                    <Box
                      key={label}
                      py="0.625rem"
                      borderBottom="1px dashed"
                      borderBottomColor="nm.lineFaint"
                      _last={{ borderBottom: "0" }}
                    >
                      <Box
                        fontFamily="mono"
                        fontSize="0.625rem"
                        letterSpacing="0.15em"
                        color="nm.inkMuted"
                        mb="0.125rem"
                      >
                        {label}
                      </Box>
                      <Box color="nm.ink">{value}</Box>
                    </Box>
                  ))}
                </Box>

                {shop.eaten && (
                  <Box mt="1rem">
                    <LazyBoundary>
                      <LazyShopMealRecordHistory shopId={shop.id} />
                    </LazyBoundary>
                  </Box>
                )}
              </Box>
            ) : (
              <ShopsLoadState>
                <Box
                  px="0.875rem"
                  pb="0.625rem"
                  display="flex"
                  alignItems="center"
                  flexWrap="nowrap"
                  gap="0.375rem"
                  borderBottom="1px solid"
                  borderBottomColor="nm.lineFaint"
                >
                  <Box
                    display="flex"
                    alignItems="baseline"
                    gap="0.25rem"
                    whiteSpace="nowrap"
                    flexShrink={0}
                  >
                    <Box
                      fontFamily="display"
                      fontSize="1.25rem"
                      fontWeight={700}
                      color="nm.ink"
                      lineHeight="1"
                    >
                      {sortedShops.length}
                    </Box>
                    <Box
                      fontSize="0.625rem"
                      color="nm.inkMuted"
                      letterSpacing="0.06em"
                    >
                      件 / SHOPS
                    </Box>
                  </Box>
                  <Box
                    ml="auto"
                    display="flex"
                    alignItems="center"
                    flexWrap="nowrap"
                    gap="0.375rem"
                    fontSize="0.625rem"
                    color="nm.inkMuted"
                    whiteSpace="nowrap"
                    flexShrink={0}
                    // Keep tapping the controls from bubbling into revealList on the sheet container.
                    onPointerDown={(e) => e.stopPropagation()}
                  >
                    {onInViewportChange && (
                      <Button
                        variant="plain"
                        minW="auto"
                        minH="auto"
                        h="auto"
                        px="0.5rem"
                        py="0.25rem"
                        borderRadius="full"
                        fontSize="0.625rem"
                        fontWeight={600}
                        whiteSpace="nowrap"
                        bg={inViewport ? "nm.bgSoft" : "transparent"}
                        border="1px solid"
                        borderColor={inViewport ? "nm.lineStrong" : "nm.line"}
                        color={inViewport ? "nm.ink" : "nm.inkMuted"}
                        aria-label="この地図範囲内"
                        aria-pressed={inViewport}
                        onClick={() => onInViewportChange(!inViewport)}
                      >
                        地図範囲内
                      </Button>
                    )}
                    <PrivacyPolicyLink />
                  </Box>
                </Box>
                {sortedShops.length === 0 ? (
                  <Box
                    textAlign="center"
                    px="1.25rem"
                    py="2rem"
                    color="nm.inkFaint"
                    fontSize="0.8125rem"
                  >
                    <Box
                      fontFamily="display"
                      fontSize="1.125rem"
                      color="nm.inkMuted"
                      mb="0.375rem"
                    >
                      該当なし
                    </Box>
                    <Box>条件を変えて再度お試しください</Box>
                  </Box>
                ) : listRevealed ? (
                  <Virtuoso
                    style={VIRTUOSO_STYLE}
                    data={sortedShops}
                    context={mobileVirtuosoContext}
                    components={MOBILE_VIRTUOSO_COMPONENTS}
                    computeItemKey={computeShopKey}
                    itemContent={renderListItem}
                  />
                ) : null}
              </ShopsLoadState>
            )}
          </Sheet.Content>
        </Sheet.Container>
      </Sheet>
    </>
  );
});

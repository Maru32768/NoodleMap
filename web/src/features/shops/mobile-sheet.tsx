import { CategoryBadge } from "@/components/category-badge.tsx";
import { LazyBoundary } from "@/components/chunk-error-boundary.tsx";
import { ShopThumb } from "@/components/shop-thumb.tsx";
import { Button } from "@/components/ui/button.tsx";
import { CloseButton } from "@/components/ui/close-button.tsx";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { ShopRating } from "@/features/meal-records/shop-rating.tsx";
import { AboutLink } from "@/features/search/search-navigation.tsx";
import { distanceLabel, type RankedShop } from "@/features/search/utils.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { BusinessHoursSummary } from "@/features/shops/business-hours-summary.tsx";
import {
  businessHoursHeadline,
  isOpenAt,
} from "@/features/shops/business-hours.ts";
import { PreferenceGuideButton } from "@/features/shops/preference-guide.tsx";
import { PreferenceBadge } from "@/features/shops/rating-hearts.tsx";
import {
  ShopActions,
  ShopAddressLink,
  buildGoogleMapsUrl,
  shopHeaderButtonProps,
} from "@/features/shops/shop-actions.tsx";
import { stationLabel } from "@/features/shops/shop-display.ts";
import { ShopLinkList } from "@/features/shops/shop-link-list.tsx";
import { ShopsLoadState } from "@/features/shops/shops-load-state.tsx";
import {
  shopDisplaySystemTags,
  shopStatusLabel,
  temporaryClosureLabel,
} from "@/features/shops/status.ts";
import { SystemTagChips, TagChips } from "@/features/shops/tag-chips.tsx";
import { UnknownHoursNotice } from "@/features/shops/unknown-hours-notice.tsx";
import { useLongPressCopy } from "@/features/shops/use-long-press-copy.ts";
import { useMobileSheetController } from "@/features/shops/use-mobile-sheet-controller.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { Box, chakra } from "@chakra-ui/react";
import dayjs from "dayjs";
import {
  lazy,
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";

const LazyShopMealRecordHistory = lazy(() =>
  import("@/features/meal-records/shop-meal-record-history.tsx").then((m) => ({
    default: m.ShopMealRecordHistory,
  })),
);

export interface MobileSheetProps {
  coverRef?: React.Ref<HTMLDivElement>;
  listDetent?: "full" | "half";
  /** Kept mounted but hidden behind another page, so it keeps its height. */
  hidden?: boolean;
  shop: Shop | undefined;
  sortedShops: RankedShop[];
  /** Distances count from the user's location rather than the map's center. */
  distanceFromLocation?: boolean;
  totalFilteredCount?: number;
  unknownHoursCount?: number;
  onClearOpenAt?: () => void;
  /** Matches left off the map by この地図の範囲内. */
  outsideCount?: number;
  onShowOutside?: () => void;
  inViewport?: boolean;
  onInViewportChange?: (value: boolean) => void;
  onAdminEdit?: (id: string) => void;
  onAddRecord?: (id: string) => void;
  onSelect: (id: string) => void;
  onClose: () => void;
  /** Map viewport wrapper containing leaf controls that ride above the sheet. */
  mapControlsHostRef?: RefObject<HTMLDivElement | null>;
}

const computeShopKey = (_index: number, { shop }: RankedShop) => shop.id;

// Leave room to scroll the last row above the footer without shrinking the viewport during a drag.
const listComponents = {
  Footer: () => <div style={{ height: "var(--nm-list-overhang, 0px)" }} />,
};

function getPeekHoursHeadline(shop: Shop | undefined) {
  if (!shop || shop.lifecycleStatus === "closed") {
    return null;
  }
  const now = dayjs();
  return {
    text: businessHoursHeadline(shop, now),
    open: isOpenAt(shop, now),
  };
}

const MobileListItem = memo(function MobileListItem({
  shop,
  distance,
  onSelect,
}: {
  shop: Shop;
  distance: string;
  onSelect: (id: string) => void;
}) {
  const displaySystemTags = shopDisplaySystemTags(shop);
  const thumbUrl = shop.coverThumbUrl ?? shop.coverPhotoUrl;
  return (
    <chakra.button
      type="button"
      w="100%"
      display="flex"
      gap="0.75rem"
      px="1.125rem"
      py="0.75rem"
      bg="transparent"
      border="none"
      borderBottom="1px solid"
      borderBottomColor="nm.lineFaint"
      textAlign="left"
      opacity={shop.lifecycleStatus === "closed" ? 0.55 : 1}
      cursor="pointer"
      _active={{ bg: "nm.bg" }}
      _focusVisible={{
        outline: "2px solid",
        outlineColor: "nm.shu",
        outlineOffset: "-2px",
      }}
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
        <Box
          display="flex"
          gap="0.5rem"
          fontSize="0.6875rem"
          color="nm.inkMuted"
          mt="0.125rem"
        >
          <Box
            as="span"
            flex="1"
            minW="0"
            overflow="hidden"
            textOverflow="ellipsis"
            whiteSpace="nowrap"
          >
            {shop.category === "udon" ? "うどん" : "ラーメン"} ·{" "}
            {stationLabel(shop) ?? `${shop.address.slice(0, 14)}...`}
          </Box>
          <Box as="span" flexShrink={0} whiteSpace="nowrap">
            {distance}
          </Box>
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
    </chakra.button>
  );
});

export const MobileSheet = memo(function MobileSheet({
  hidden = false,
  coverRef,
  listDetent,
  shop,
  sortedShops,
  distanceFromLocation = false,
  totalFilteredCount,
  unknownHoursCount = 0,
  onClearOpenAt,
  outsideCount = 0,
  onShowOutside,
  inViewport = false,
  onInViewportChange,
  onAdminEdit,
  onAddRecord,
  onSelect,
  onClose,
  mapControlsHostRef,
}: MobileSheetProps) {
  const currentUser = useCurrentUser();
  const addRecord = currentUser.type === "admin" ? onAddRecord : undefined;
  const isPc = useIsPc();
  const mapsUrl = shop ? buildGoogleMapsUrl(shop) : "";
  const copyNameProps = useLongPressCopy(shop?.name);
  const hoursHeadline = getPeekHoursHeadline(shop);
  const showOutside = outsideCount > 0 && onShowOutside !== undefined;
  // Skip mounting the virtualized list while the sheet starts collapsed so
  // startup and immediate search typing pay zero list/row rendering cost.
  const [listRevealed, setListRevealed] = useState(() => shop !== undefined);
  const listRef = useRef<VirtuosoHandle>(null);
  const [lastShopId, setLastShopId] = useState(shop?.id);

  const revealList = useCallback(() => {
    setListRevealed(true);
  }, []);

  const {
    sheetRef,
    headerRef,
    footerProbeRef,
    setDetailScrollerEl,
    setListScrollerEl,
    currentDetent,
    isFull,
    handleStepToggle,
    handleExpandFromCollapsed,
  } = useMobileSheetController({
    mode: shop ? "detail" : "list",
    shopId: shop?.id,
    returnDetent: listDetent,
    hidden,
    enabled: !isPc,
    mapControlsHostRef,
    onRevealList: revealList,
  });

  const returning =
    !shop &&
    lastShopId &&
    currentDetent !== "collapsed" &&
    sortedShops.length > 0;
  if (!returning && lastShopId !== shop?.id) {
    setLastShopId(shop?.id);
  }
  const returnIndex = returning
    ? sortedShops.findIndex(({ shop }) => shop.id === lastShopId)
    : -1;
  const consumeReturn = useCallback(() => setLastShopId(undefined), []);

  useLayoutEffect(() => {
    if (currentDetent !== "full") {
      listRef.current?.scrollTo({ top: 0 });
    }
  }, [currentDetent, sortedShops]);

  const handleCountBarClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (
        event.target instanceof Element &&
        event.target.closest("a, button")
      ) {
        return;
      }
      handleExpandFromCollapsed();
    },
    [handleExpandFromCollapsed],
  );

  const renderListItem = useCallback(
    (_index: number, { shop, distanceM }: RankedShop) => (
      <MobileListItem
        shop={shop}
        distance={distanceLabel(distanceM, distanceFromLocation)}
        onSelect={onSelect}
      />
    ),
    [onSelect, distanceFromLocation],
  );

  const virtuosoStyle = useMemo(
    () => ({
      flex: 1,
      minHeight: 0,
      // Virtuoso can position the returning row inside a half-open list only if it can scroll programmatically.
      overflowY: (isFull ? "auto" : "hidden") as "auto" | "hidden",
      overscrollBehaviorY: "none" as const,
    }),
    [isFull],
  );

  const setVirtuosoScroller = useCallback(
    (el: HTMLElement | Window | null) => {
      setListScrollerEl(el instanceof HTMLElement ? el : null);
    },
    [setListScrollerEl],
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
      {/* clip (not hidden) prevents browser scrollIntoView from scrolling this wrapper and desyncing translate3d */}
      <Box
        ref={coverRef}
        position="fixed"
        inset="0"
        zIndex={800}
        overflow="clip"
        pointerEvents="none"
        visibility={hidden ? "hidden" : "visible"}
      >
        <Box
          ref={sheetRef}
          data-map-cover="bottom"
          role="region"
          aria-label={shop ? shop.name : "店舗一覧"}
          data-mobile-sheet="container"
          data-detent={currentDetent}
          position="absolute"
          left="0"
          right="0"
          bottom="0"
          h="calc(100% - env(safe-area-inset-top) - 16px)"
          bg="nm.paper"
          borderTopLeftRadius="nmLg"
          borderTopRightRadius="nmLg"
          boxShadow="0 -2px 14px rgba(26,22,20,0.12), 0 -1px 0 rgba(26,22,20,0.06)"
          display="flex"
          flexDirection="column"
          overflow="hidden"
          pointerEvents={hidden ? "none" : "auto"}
          willChange="transform"
          css={{
            contain: "layout paint style",
          }}
        >
          <Box
            ref={headerRef}
            data-mobile-sheet="header"
            flexShrink={0}
            userSelect="none"
            css={{ touchAction: "none" }}
          >
            <chakra.button
              type="button"
              w="100%"
              display="flex"
              justifyContent="center"
              alignItems="center"
              pt="0.625rem"
              pb="0.5rem"
              bg="transparent"
              border="none"
              cursor="grab"
              _active={{ cursor: "grabbing" }}
              aria-label={isFull ? "パネルを下げる" : "パネルを広げる"}
              onClick={handleStepToggle}
            >
              <Box w="40px" h="4px" bg="nm.inkFaint" borderRadius="full" />
            </chakra.button>
          </Box>

          {shop ? (
            <Box
              ref={setDetailScrollerEl}
              data-mobile-sheet="scroller"
              flex="1"
              minH="0"
              overflowY={isFull ? "auto" : "clip"}
              overscrollBehaviorY="none"
              pb="var(--nm-footer-h)"
              css={{ WebkitOverflowScrolling: "touch" }}
            >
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
                    {hoursHeadline && (
                      <Box
                        fontSize="0.75rem"
                        fontWeight={600}
                        lineHeight="1.35"
                        color={hoursHeadline.open ? "nm.matcha" : "nm.inkMuted"}
                        mt="0.1875rem"
                      >
                        {hoursHeadline.text}
                      </Box>
                    )}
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
                    <ShopActions
                      shop={shop}
                      onAdminClick={
                        currentUser.type === "admin" && onAdminEdit
                          ? () => onAdminEdit(shop.id)
                          : undefined
                      }
                    />
                    <CloseButton
                      {...shopHeaderButtonProps}
                      onClick={onClose}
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

                {(shop.eaten || addRecord) && (
                  <Box mt="1rem">
                    <LazyBoundary>
                      <LazyShopMealRecordHistory
                        shopId={shop.id}
                        onAdd={addRecord}
                      />
                    </LazyBoundary>
                  </Box>
                )}
              </Box>
            </Box>
          ) : (
            <Box
              flex="1"
              minH="0"
              display="flex"
              flexDirection="column"
              pb="var(--nm-footer-h)"
            >
              <ShopsLoadState allowPartial>
                <Box
                  px="0.875rem"
                  pb="0.625rem"
                  display="flex"
                  alignItems="center"
                  flexWrap="nowrap"
                  gap="0.375rem"
                  borderBottom="1px solid"
                  borderBottomColor="nm.lineFaint"
                  flexShrink={0}
                  userSelect="none"
                  cursor={currentDetent === "collapsed" ? "pointer" : "grab"}
                  css={{ touchAction: "none" }}
                  onClick={handleCountBarClick}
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
                      {showOutside ? "件" : "件 / SHOPS"}
                    </Box>
                  </Box>
                  {/* In the count bar, not above the rows: a collapsed sheet shows nothing else, and its count alone would read as "not found". */}
                  {showOutside && (
                    <Button
                      variant="plain"
                      position="relative"
                      minW="auto"
                      minH="auto"
                      h="auto"
                      px="0.5rem"
                      py="0.25rem"
                      borderRadius="full"
                      fontSize="0.625rem"
                      fontWeight={600}
                      whiteSpace="nowrap"
                      border="1px solid"
                      borderColor="nm.shu"
                      color="nm.shu"
                      _after={{
                        content: '""',
                        position: "absolute",
                        top: "-1px",
                        bottom: "calc(-0.625rem - 1px)",
                        left: "calc(-0.1875rem - 1px)",
                        right: "calc(-0.1875rem - 1px)",
                      }}
                      aria-label={`地図の外に${outsideCount}件、地図を動かして表示`}
                      onClick={onShowOutside}
                    >
                      地図の外に{outsideCount}件
                    </Button>
                  )}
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
                  >
                    {onInViewportChange && (
                      <Button
                        variant="plain"
                        position="relative"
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
                        // Fills the count bar's height and no more: the rows and notices below keep their taps.
                        _after={{
                          content: '""',
                          position: "absolute",
                          top: "-1px",
                          bottom: "calc(-0.625rem - 1px)",
                          left: "calc(-0.1875rem - 1px)",
                          right: "calc(-0.1875rem - 1px)",
                        }}
                        aria-pressed={inViewport}
                        onClick={() => onInViewportChange(!inViewport)}
                      >
                        この地図の範囲内
                      </Button>
                    )}
                    {/* The bar cannot hold both at phone widths once the counts reach three digits. */}
                    {!showOutside && <AboutLink />}
                  </Box>
                </Box>
                <UnknownHoursNotice
                  count={unknownHoursCount}
                  onClearOpenAt={onClearOpenAt}
                  px="0.875rem"
                  borderPlacement="bottom"
                />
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
                    <Box>
                      {inViewport && (totalFilteredCount ?? 0) > 0
                        ? "地図を動かすか｢この地図の範囲内｣を外してみてください"
                        : "条件を変えて再度お試しください"}
                    </Box>
                  </Box>
                ) : listRevealed || currentDetent !== "collapsed" ? (
                  <Virtuoso
                    data-mobile-sheet="scroller"
                    // The rows sit below the screen edge here, and Tab would still reach them.
                    inert={currentDetent === "collapsed"}
                    scrollerRef={setVirtuosoScroller}
                    style={virtuosoStyle}
                    data={sortedShops}
                    ref={listRef}
                    components={listComponents}
                    initialTopMostItemIndex={Math.max(0, returnIndex)}
                    rangeChanged={returning ? consumeReturn : undefined}
                    defaultItemHeight={84}
                    increaseViewportBy={160}
                    computeItemKey={computeShopKey}
                    itemContent={renderListItem}
                  />
                ) : null}
              </ShopsLoadState>
            </Box>
          )}
        </Box>
      </Box>
    </>
  );
});

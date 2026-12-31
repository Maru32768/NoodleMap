import { CategoryBadge } from "@/components/category-badge.tsx";
import { LazyBoundary } from "@/components/chunk-error-boundary.tsx";
import { CloseButton } from "@/components/ui/close-button.tsx";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import { CategorySlug } from "@/features/categories/categories.ts";
import { CategoryIcon } from "@/features/map/category-icon.tsx";
import { ShopRating } from "@/features/meal-records/shop-rating.tsx";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { BusinessHoursSummary } from "@/features/shops/business-hours-summary.tsx";
import { PreferenceGuideButton } from "@/features/shops/preference-guide.tsx";
import {
  buildGoogleMapsUrl,
  ShopActions,
  ShopAddressLink,
} from "@/features/shops/shop-actions.tsx";
import { stationLabel } from "@/features/shops/shop-display.ts";
import { ShopLinkList } from "@/features/shops/shop-link-list.tsx";
import {
  formatShopDate,
  shopDisplaySystemTags,
  ShopEatenStatus,
  shopStatusLabel,
  temporaryClosureLabel,
} from "@/features/shops/status.ts";
import { SystemTagChips, TagChips } from "@/features/shops/tag-chips.tsx";
import { useLongPressCopy } from "@/features/shops/use-long-press-copy.ts";
import { Box, chakra, Image } from "@chakra-ui/react";
import {
  animate,
  motion,
  useDragControls,
  useMotionValue,
  type AnimationPlaybackControls,
  type PanInfo,
} from "motion/react";
import {
  lazy,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type MouseEvent,
} from "react";

const LazyShopMealRecordHistory = lazy(() =>
  import("@/features/meal-records/shop-meal-record-history.tsx").then((m) => ({
    default: m.ShopMealRecordHistory,
  })),
);

// The hero badge shows meal record status only; lifecycle/new are shown as system tag
// chips in the body.
const STATUS_TAG: Record<ShopEatenStatus, { bg: string; color: string }> = {
  eaten: { bg: "nm.matcha", color: "white" },
  uneaten: { bg: "nm.shu", color: "white" },
};

const HERO_BG: Record<CategorySlug, string> = {
  ramen:
    "repeating-linear-gradient(45deg, transparent 0 14px, rgba(0,0,0,0.04) 14px 15px), linear-gradient(135deg, #d4946d, #8c4a2e)",
  udon: "repeating-linear-gradient(45deg, transparent 0 14px, rgba(0,0,0,0.04) 14px 15px), linear-gradient(135deg, #ddc99c, #8c7341)",
};

const MotionPanel = chakra(motion.div);

const SWIPE_DISMISS_PX = 140;
// Speed alone must not dismiss a panel that hardly moved, such as after pulling left and back.
const SWIPE_MIN_PX = 40;
// How far ahead the release speed (px/s) carries the panel, so a flick needs less travel.
const SWIPE_PROJECTION_S = 0.2;

// Text stays selectable and controls stay clickable; the rest of the panel can be grabbed.
function isSwipeStart(event: MouseEvent<HTMLElement>): boolean {
  const { target, currentTarget, button, nativeEvent } = event;
  if (
    button !== 0 ||
    !(target instanceof Element) ||
    // React also bubbles events here from portals such as the photo lightbox.
    !currentTarget.contains(target) ||
    target.closest("a, button, input, select, textarea")
  ) {
    return false;
  }
  const onScrollbar =
    target.scrollHeight > target.clientHeight &&
    nativeEvent.offsetX >= target.clientWidth;
  const hasText = [...target.childNodes].some(
    (node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim(),
  );
  return !onScrollbar && !hasText;
}

export interface DetailPanelProps {
  coverRef?: React.Ref<HTMLDivElement>;
  shop: Shop;
  onAdminEdit?: (id: string) => void;
  onAddRecord?: (id: string) => void;
  onClose: () => void;
}

export function DetailPanel({
  shop,
  coverRef,
  onAdminEdit,
  onAddRecord,
  onClose,
}: DetailPanelProps) {
  const currentUser = useCurrentUser();
  const addRecord = currentUser.type === "admin" ? onAddRecord : undefined;
  const showTags = shop.tags.length > 0;
  const mapsUrl = buildGoogleMapsUrl(shop);
  const heroBg = HERO_BG[shop.category];
  const onCloseEvent = useEffectEvent(() => {
    onClose();
  });

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) {
        return;
      }

      onCloseEvent();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const dragControls = useDragControls();
  const x = useMotionValue(0);
  // Not left to x: motion's own drag-end animation, settling late, makes x forget this one.
  const slideRef = useRef<AnimationPlaybackControls | null>(null);
  // Another shop picked during a swipe must bring the panel back, not close it.
  const swipingShopRef = useRef(false);
  useEffect(
    () => () => {
      swipingShopRef.current = false;
      slideRef.current?.stop();
      slideRef.current = null;
      x.jump(0);
    },
    [shop.id, x],
  );

  const handleDragEnd = (_event: unknown, { offset, velocity }: PanInfo) => {
    const dismiss =
      swipingShopRef.current &&
      offset.x > SWIPE_MIN_PX &&
      offset.x + velocity.x * SWIPE_PROJECTION_S > SWIPE_DISMISS_PX;
    slideRef.current = animate(x, dismiss ? window.innerWidth : 0, {
      duration: 0.25,
      ease: "easeOut",
      onComplete: () => {
        slideRef.current = null;
        if (dismiss) {
          onClose();
        }
      },
    });
  };

  const [failedCoverUrl, setFailedCoverUrl] = useState<string>();
  const coverUrl =
    shop.coverPhotoUrl !== failedCoverUrl ? shop.coverPhotoUrl : undefined;
  const closed = shop.lifecycleStatus === "closed";

  const status = shop.eatenStatus;
  const statusTag = {
    ...STATUS_TAG[status],
    label: shopStatusLabel(shop),
  };
  const displaySystemTags = shopDisplaySystemTags(shop);
  const hasTagsBelow = displaySystemTags.length > 0 || showTags;
  const openedAtLabel = formatShopDate(shop.openedAt);
  const stationText = stationLabel(shop);
  const closedAtLabel = formatShopDate(shop.closedAt);
  const closureLabel = temporaryClosureLabel(shop);
  const copyNameProps = useLongPressCopy(shop.name);

  return (
    <MotionPanel
      ref={coverRef}
      drag="x"
      dragControls={dragControls}
      dragListener={false}
      dragConstraints={{ left: 0 }}
      dragElastic={0}
      dragMomentum={false}
      onDragEnd={handleDragEnd}
      onPointerDown={(event) => {
        if (
          event.pointerType === "mouse" &&
          slideRef.current === null &&
          isSwipeStart(event)
        ) {
          swipingShopRef.current = true;
          dragControls.start(event);
        }
      }}
      // Keeps the swipe from selecting text or starting a native image drag.
      onMouseDown={(event) => {
        if (isSwipeStart(event)) {
          event.preventDefault();
        }
      }}
      style={{ x }}
      data-map-cover="right"
      position="absolute"
      top="0.875rem"
      right="0.875rem"
      bottom="0.875rem"
      w="var(--nm-detail-width, 26.25rem)"
      maxW="calc(100% - 1.75rem)"
      bg="nm.paper"
      borderRadius="nmLg"
      boxShadow="nmLg"
      zIndex={700}
      display={{ base: "none", md: "flex" }}
      flexDirection="column"
      overflow="hidden"
      animation="nm-detail-in 0.25s cubic-bezier(0.2, 0.8, 0.2, 1)"
    >
      <CloseButton
        position="absolute"
        top="0.875rem"
        right="0.875rem"
        zIndex={10}
        w="32px"
        h="32px"
        minW="32px"
        minH="32px"
        p="0"
        bg="rgba(250, 246, 236, 0.9)"
        backdropFilter="blur(8px)"
        borderRadius="full"
        display="grid"
        placeItems="center"
        color="nm.ink"
        boxShadow="nmSm"
        _hover={{ bg: "nm.paper" }}
        onClick={onClose}
        aria-label="閉じる"
      />

      {/* Hero */}
      <Box
        h="220px"
        position="relative"
        overflow="hidden"
        flexShrink={0}
        bg="nm.bgSoft"
        cursor="grab"
        _active={{ cursor: "grabbing" }}
      >
        <Box
          position="absolute"
          inset="0"
          display="grid"
          placeItems="center"
          background={heroBg}
          fontFamily="mono"
          fontSize="0.6875rem"
          letterSpacing="0.15em"
          color="rgba(0,0,0,0.5)"
        >
          <Box
            display="flex"
            flexDirection="column"
            alignItems="center"
            gap="0.625rem"
            opacity={0.85}
          >
            <CategoryIcon
              category={shop.category}
              closed={shop.lifecycleStatus === "closed"}
              size={64}
              color="var(--chakra-colors-nm-paper)"
              strokeWidth={1.4}
            />
          </Box>
        </Box>
        {coverUrl && (
          <Image
            src={coverUrl}
            alt={`${shop.name}の代表写真`}
            // Visible as soon as the panel opens.
            loading="eager"
            decoding="async"
            position="absolute"
            inset="0"
            w="100%"
            h="100%"
            objectFit="cover"
            // The category art greys out a closed shop; so does its photo.
            filter={closed ? "grayscale(1)" : undefined}
            opacity={closed ? 0.75 : 1}
            // A broken photo leaves the category art.
            onError={() => setFailedCoverUrl(coverUrl)}
          />
        )}
        <Box
          position="absolute"
          top="0.875rem"
          left="0.875rem"
          display="flex"
          gap="0.375rem"
        >
          <Box
            as="span"
            px="0.625rem"
            py="0.25rem"
            bg={statusTag.bg}
            color={statusTag.color}
            backdropFilter="blur(6px)"
            borderRadius="999px"
            fontSize="0.6875rem"
            fontWeight={600}
            display="flex"
            alignItems="center"
            gap="0.3125rem"
          >
            {statusTag.label}
          </Box>
        </Box>
      </Box>

      {/* Body */}
      <Box flex="1" overflowY="auto" px="1.625rem" pt="1.375rem" pb="1.625rem">
        <Box display="flex" gap="0.75rem" alignItems="flex-start" mb="0.75rem">
          <Box
            as="h2"
            flex="1"
            minW="0"
            fontFamily="display"
            fontSize="1.5rem"
            fontWeight={700}
            color="nm.ink"
            lineHeight="1.25"
            letterSpacing="0.01em"
            {...copyNameProps}
          >
            {shop.name}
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
          </Box>
        </Box>

        <Box
          display="flex"
          alignItems="center"
          gap="0.625rem"
          fontSize="0.75rem"
          color="nm.inkMuted"
          mb={hasTagsBelow ? "0.75rem" : "1.125rem"}
        >
          <CategoryBadge catType={shop.category} />
        </Box>

        {displaySystemTags.length > 0 && (
          <Box mb="1.125rem">
            <SystemTagChips tags={displaySystemTags} />
          </Box>
        )}

        {showTags && (
          <Box mb="1.125rem">
            <TagChips tags={shop.tags} />
          </Box>
        )}

        {shop.publicNote && (
          <Box
            bg="nm.bg"
            borderRadius="nmMd"
            px="1rem"
            py="0.875rem"
            mb="1.125rem"
          >
            <Box
              fontFamily="mono"
              fontSize="0.6875rem"
              letterSpacing="0.18em"
              color="nm.inkMuted"
              textTransform="uppercase"
              mb="0.5rem"
            >
              公開メモ - Public Note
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
            mb="1.125rem"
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
                  fontSize="0.6875rem"
                  letterSpacing="0.18em"
                  color="nm.inkMuted"
                  textTransform="uppercase"
                >
                  お気に入り度 - Favorite
                </Box>
                <PreferenceGuideButton />
              </Box>
              <Box fontSize="0.75rem" color="nm.inkMuted">
                {shop.mealRecordCount}件の記録
              </Box>
            </Box>
            <ShopRating shop={shop} />
          </Box>
        )}

        <Box mb="0.75rem" _empty={{ mb: "0" }}>
          <ShopLinkList links={shop.links} />
        </Box>

        <Box mb="1.375rem">
          {[
            {
              label: "Address",
              value: (
                <ShopAddressLink address={shop.address} mapsUrl={mapsUrl} />
              ),
            },
            ...(stationText ? [{ label: "Station", value: stationText }] : []),
            ...(closed
              ? []
              : [
                  {
                    label: "Hours",
                    value: <BusinessHoursSummary shop={shop} />,
                  },
                ]),
            ...(openedAtLabel
              ? [{ label: "Opened", value: openedAtLabel }]
              : []),
            ...(closedAtLabel
              ? [{ label: "Closed", value: closedAtLabel }]
              : []),
            ...(closureLabel ? [{ label: "休業", value: closureLabel }] : []),
          ].map(({ label, value }) => (
            <Box
              key={label}
              display="grid"
              gridTemplateColumns="5rem 1fr"
              gap="0.75rem"
              alignItems="start"
              fontSize="0.8125rem"
              py="0.625rem"
              borderBottom="1px dashed"
              borderBottomColor="nm.lineFaint"
            >
              <Box
                as="span"
                fontFamily="mono"
                fontSize="0.6875rem"
                letterSpacing="0.15em"
                color="nm.inkMuted"
                textTransform="uppercase"
                pt="0.125rem"
              >
                {label}
              </Box>
              <Box as="span" color="nm.ink" lineHeight="1.55">
                {value}
              </Box>
            </Box>
          ))}
        </Box>

        {(shop.eaten || addRecord) && (
          <Box mt="1.375rem">
            <LazyBoundary>
              <LazyShopMealRecordHistory shopId={shop.id} onAdd={addRecord} />
            </LazyBoundary>
          </Box>
        )}
      </Box>
    </MotionPanel>
  );
}

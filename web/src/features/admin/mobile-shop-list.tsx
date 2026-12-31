import { needsCheck } from "@/features/admin/meal-record-filter.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { favToHearts } from "@/features/shops/shop-display.ts";
import {
  shopDisplaySystemTags,
  ShopEatenStatus,
  shopStatusLabel,
} from "@/features/shops/status.ts";
import { SystemTagChips, TagChips } from "@/features/shops/tag-chips.tsx";
import { Box } from "@chakra-ui/react";
import { memo, useCallback, useEffect, useRef } from "react";
import { Virtuoso, VirtuosoHandle } from "react-virtuoso";

interface MobileShopListProps {
  shops: Shop[];
  selectedId: string | null;
  onEdit: (id: string) => void;
}

function MiniHearts({ rate }: { rate: number | undefined }) {
  const n = favToHearts(rate);
  return (
    <Box as="span" display="inline-flex" gap="1px">
      {[1, 2, 3, 4, 5].map((i) => (
        <svg
          key={i}
          viewBox="0 0 24 24"
          fill="currentColor"
          width="11"
          height="11"
          style={{
            color:
              i <= n
                ? "var(--chakra-colors-nm-shu)"
                : "var(--chakra-colors-nm-ink-faint)",
            opacity: i <= n ? 1 : 0.35,
          }}
        >
          <path d="M12 21s-7-4.35-9.5-9C1 8.5 3 5 6.5 5 8.5 5 10.5 6 12 8c1.5-2 3.5-3 5.5-3C21 5 23 8.5 21.5 12 19 16.65 12 21 12 21z" />
        </svg>
      ))}
    </Box>
  );
}

const THUMB_BG: Record<Shop["category"], string> = {
  ramen: "linear-gradient(135deg, #d4946d, #8c4a2e)",
  udon: "linear-gradient(135deg, #ddc99c, #8c7341)",
};

// Pill shows eat status only; lifecycle/new are shown as system tag chips.
const PILL: Record<ShopEatenStatus, { bg: string; color: string }> = {
  eaten: { bg: "nm.matcha", color: "nm.onAccent" },
  uneaten: { bg: "nm.bg", color: "nm.inkMuted" },
};

const MOBILE_LIST_STYLE = { height: "100%" } as const;
const computeMobileShopKey = (_index: number, shop: Shop) => shop.id;

const MobileShopListItem = memo(function MobileShopListItem({
  shop,
  selected,
  onEdit,
}: {
  shop: Shop;
  selected: boolean;
  onEdit: (id: string) => void;
}) {
  const catLabel = shop.category === "udon" ? "うどん" : "ラーメン";
  const status = shop.eatenStatus;
  const pill = PILL[status];
  const displaySystemTags = shopDisplaySystemTags(shop);

  return (
    <Box
      display="flex"
      gap="12px"
      alignItems="flex-start"
      px="14px"
      py="12px"
      borderBottom="1px solid"
      borderBottomColor="nm.lineFaint"
      cursor="pointer"
      transition="background 0.1s"
      bg={selected ? "nm.bg" : undefined}
      _hover={{ bg: "nm.bg" }}
      _active={{ bg: "nm.bgSoft" }}
      onClick={() => onEdit(shop.id)}
    >
      {/* Thumb */}
      <Box
        w="48px"
        h="48px"
        borderRadius="nmMd"
        flexShrink={0}
        background={THUMB_BG[shop.category]}
        filter={shop.lifecycleStatus === "closed" ? "grayscale(1)" : undefined}
        display="grid"
        placeItems="center"
        fontFamily="display"
        fontSize="18px"
        color="rgba(255,255,255,0.9)"
      >
        {shop.category === "udon" ? "饂" : "麺"}
      </Box>

      {/* Info */}
      <Box flex="1" minW="0">
        <Box
          fontWeight={600}
          fontSize="14px"
          color="nm.ink"
          overflow="hidden"
          textOverflow="ellipsis"
          whiteSpace="nowrap"
        >
          {shop.name}
        </Box>
        <Box
          display="flex"
          alignItems="center"
          gap="6px"
          mt="3px"
          fontSize="12px"
          color="nm.inkMuted"
        >
          <Box as="span">{catLabel}</Box>
          <Box
            as="span"
            w="3px"
            h="3px"
            borderRadius="full"
            bg="nm.inkFaint"
            flexShrink={0}
          />
          {shop.eaten ? (
            <>
              <MiniHearts rate={shop.rate} />
              <Box as="span">{shop.mealRecordCount}件の記録</Box>
            </>
          ) : (
            <Box as="span" color="nm.inkMuted">
              {shopStatusLabel(shop)}
            </Box>
          )}
        </Box>
        <Box
          mt="2px"
          fontSize="12px"
          color="nm.inkMuted"
          overflow="hidden"
          textOverflow="ellipsis"
          whiteSpace="nowrap"
        >
          {shop.address}
        </Box>
        {needsCheck(shop) && shop.publicNote && (
          <Box mt="4px" fontSize="12px" color="nm.inkMuted">
            {shop.publicNote}
          </Box>
        )}
        <Box mt="5px">
          <Box
            as="span"
            display="inline-block"
            px="7px"
            py="2px"
            bg={pill.bg}
            color={pill.color}
            borderRadius="nmSm"
            fontSize="11px"
            fontFamily="mono"
            letterSpacing="0.08em"
          >
            {shopStatusLabel(shop)}
          </Box>
        </Box>
        {displaySystemTags.length > 0 && (
          <Box mt="6px">
            <SystemTagChips tags={displaySystemTags} size="xs" />
          </Box>
        )}
        {shop.tags.length > 0 && (
          <Box mt="6px">
            <TagChips tags={shop.tags} limit={3} size="xs" />
          </Box>
        )}
      </Box>
    </Box>
  );
});

export function MobileShopList({
  shops,
  selectedId,
  onEdit,
}: MobileShopListProps) {
  const listRef = useRef<VirtuosoHandle>(null);
  const lastScrolledIdRef = useRef<string | null>(null);
  const renderItem = useCallback(
    (_index: number, shop: Shop) => (
      <MobileShopListItem
        shop={shop}
        selected={shop.id === selectedId}
        onEdit={onEdit}
      />
    ),
    [selectedId, onEdit],
  );

  useEffect(() => {
    if (!selectedId) {
      lastScrolledIdRef.current = null;
      return;
    }
    if (lastScrolledIdRef.current === selectedId) {
      return;
    }

    const selectedIndex = shops.findIndex((shop) => shop.id === selectedId);
    if (selectedIndex === -1) {
      return;
    }

    lastScrolledIdRef.current = selectedId;
    listRef.current?.scrollToIndex({
      index: selectedIndex,
      align: "center",
      behavior: "smooth",
    });
  }, [selectedId, shops]);

  return (
    <Box h="100%">
      {shops.length === 0 && (
        <Box
          display="grid"
          placeItems="center"
          h="160px"
          color="nm.inkMuted"
          fontSize="13px"
        >
          該当する店舗がありません
        </Box>
      )}
      {shops.length > 0 && (
        <Virtuoso
          ref={listRef}
          style={MOBILE_LIST_STYLE}
          data={shops}
          computeItemKey={computeMobileShopKey}
          itemContent={renderItem}
        />
      )}
    </Box>
  );
}

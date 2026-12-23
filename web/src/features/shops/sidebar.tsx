import { ShopThumb } from "@/components/shop-thumb.tsx";
import { UnderlineLink } from "@/components/underline-link.tsx";
import { Button } from "@/components/ui/button.tsx";
import { AccountLink } from "@/features/auth/account-link.tsx";
import { MealRecordsPageLink } from "@/features/meal-records/record-navigation.tsx";
import {
  favToHearts,
  SearchFilters,
  stationLabel,
  toggleWishLevel,
} from "@/features/search/utils.ts";
import { Shop, Tag, useTags } from "@/features/shops/api/use-shops.ts";
import { HeartIcon, MiniHearts } from "@/features/shops/rating-hearts.tsx";
import { ShopsLoadState } from "@/features/shops/shops-load-state.tsx";
import {
  DEFAULT_SYSTEM_TAG_SELECTION,
  shopDisplaySystemTags,
  ShopEatenStatus,
  shopStatusLabel,
  SYSTEM_TAGS,
  SystemTagDef,
  WISH_LEVEL_LABEL,
  WISH_LEVELS,
} from "@/features/shops/status.ts";
import {
  getTagTextColor,
  SystemTagChips,
  TagChips,
} from "@/features/shops/tag-chips.tsx";
import { PRIVACY_PATH } from "@/utils/path.ts";
import { useTransitionInput } from "@/utils/use-transition-input.ts";
import { Box, Input } from "@chakra-ui/react";
import dayjs from "dayjs";
import { isEqual } from "es-toolkit";
import { memo, useCallback } from "react";
import { LuX } from "react-icons/lu";
import { Virtuoso } from "react-virtuoso";

const STATUS_PILL: Record<
  ShopEatenStatus,
  { bg: string; color: string; border?: string }
> = {
  eaten: { bg: "nm.matcha", color: "white" },
  uneaten: { bg: "nm.bgSoft", color: "nm.inkMuted", border: "1px solid" },
};

function StatusPill({ shop }: { shop: Shop }) {
  // The pill shows meal record status only; lifecycle/new are shown as system tag
  // chips in the card body.
  const status = shop.eatenStatus;
  const props = {
    ...STATUS_PILL[status],
    label: shopStatusLabel(shop),
  };

  return (
    <Box
      position="absolute"
      top="0.75rem"
      right="0.625rem"
      fontFamily="mono"
      fontSize="0.5625rem"
      letterSpacing="0.1em"
      px="0.375rem"
      py="0.125rem"
      borderRadius="3px"
      textTransform="uppercase"
      bg={props.bg}
      color={props.color}
      border={props.border}
      borderColor={props.border ? "nm.line" : undefined}
    >
      {props.label}
    </Box>
  );
}

const SIDEBAR_VIRTUOSO_STYLE = { flex: 1 } as const;
const computeSidebarShopKey = (_index: number, shop: Shop) => shop.id;

const ShopCard = memo(function ShopCard({
  shop,
  active,
  onSelect,
}: {
  shop: Shop;
  active: boolean;
  onSelect: (id: string) => void;
}) {
  const displaySystemTags = shopDisplaySystemTags(shop);
  return (
    <Box
      display="flex"
      gap="0.75rem"
      px="0.625rem"
      py="0.75rem"
      borderRadius="nmMd"
      cursor="pointer"
      transition="background 0.15s"
      position="relative"
      borderBottom="1px solid"
      borderBottomColor="nm.lineFaint"
      bg={active ? "nm.bg" : "transparent"}
      boxShadow={
        active ? "inset 3px 0 0 var(--chakra-colors-nm-shu)" : undefined
      }
      opacity={shop.lifecycleStatus === "closed" ? 0.55 : 1}
      _hover={{ bg: "nm.bg" }}
      onClick={() => onSelect(shop.id)}
    >
      <ShopThumb
        catType={shop.category}
        closed={shop.lifecycleStatus === "closed"}
        size="md"
      />

      <Box flex="1" minWidth="0">
        <Box
          fontSize="0.84375rem"
          fontWeight={600}
          color="nm.ink"
          mb="0.125rem"
          whiteSpace="nowrap"
          overflow="hidden"
          textOverflow="ellipsis"
        >
          {shop.name}
        </Box>
        <Box
          display="flex"
          alignItems="center"
          gap="0.375rem"
          fontSize="0.6875rem"
          color="nm.inkMuted"
          mb="0.25rem"
        >
          <Box as="span">
            {shop.category === "udon" ? "うどん" : "ラーメン"}
          </Box>
          <Box as="span" w="3px" h="3px" borderRadius="full" bg="nm.inkFaint" />
          <Box as="span">
            {stationLabel(shop) ?? `${shop.address.slice(0, 10)}...`}
          </Box>
        </Box>
        {shop.eatenStatus === "eaten" && <MiniHearts rate={shop.rate} />}
        {displaySystemTags.length > 0 && (
          <Box mt="0.25rem">
            <SystemTagChips tags={displaySystemTags} size="xs" />
          </Box>
        )}
        {shop.tags.length > 0 && (
          <Box mt="0.375rem">
            <TagChips tags={shop.tags} limit={3} size="xs" />
          </Box>
        )}
      </Box>

      <StatusPill shop={shop} />
    </Box>
  );
});

const WALK_MAX_OPTIONS = [0, 5, 10, 15] as const;

function Chip({
  active,
  color = "ink",
  disabled = false,
  ariaLabel,
  onClick,
  children,
}: {
  active: boolean;
  color?: "shu" | "matcha" | "kincha" | "ink";
  dot?: boolean;
  // Accessible name when the visible text alone would be ambiguous.
  ariaLabel?: string;
  // The enclosing group dims itself, so the chip keeps full opacity.
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const activeBg =
    color === "shu"
      ? "nm.shu"
      : color === "matcha"
        ? "nm.matcha"
        : color === "kincha"
          ? "nm.kincha"
          : "nm.ink";

  return (
    <Button
      variant="plain"
      display="inline-flex"
      alignItems="center"
      gap="0.375rem"
      minW="auto"
      minH="auto"
      px="0.75rem"
      py="0.4375rem"
      bg={active ? activeBg : "nm.bg"}
      border="1px solid"
      borderColor={active ? activeBg : "nm.line"}
      borderRadius="full"
      fontSize="0.75rem"
      fontWeight={500}
      color={active ? "nm.paper" : "nm.inkMuted"}
      transition="all 0.15s"
      userSelect="none"
      _hover={
        !active && !disabled
          ? { borderColor: "nm.lineStrong", color: "nm.ink" }
          : {}
      }
      _disabled={{ cursor: "not-allowed", opacity: 1 }}
      disabled={disabled}
      aria-label={ariaLabel}
      aria-pressed={active}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function TagFilterChip({
  tag,
  active,
  onClick,
}: {
  tag: Tag;
  active: boolean;
  onClick: () => void;
}) {
  const categoryColor =
    tag.category === "ramen"
      ? "nm.shu"
      : tag.category === "udon"
        ? "nm.kincha"
        : "nm.inkMuted";

  return (
    <Button
      variant="plain"
      display="inline-flex"
      alignItems="center"
      gap="0.375rem"
      minW="auto"
      minH="auto"
      px="0.75rem"
      py="0.4375rem"
      bg={active ? tag.color : "nm.bg"}
      border="1px solid"
      borderColor={active ? tag.color : "nm.line"}
      borderRadius="999px"
      fontSize="0.75rem"
      fontWeight={active ? 600 : 500}
      color={active ? getTagTextColor(tag.color) : "nm.inkMuted"}
      transition="all 0.15s"
      userSelect="none"
      _hover={!active ? { borderColor: tag.color, color: "nm.ink" } : {}}
      onClick={onClick}
    >
      <Box
        as="span"
        w="7px"
        h="14px"
        borderRadius="full"
        bg={categoryColor}
        boxShadow={active ? "0 0 0 1px currentColor" : undefined}
        flexShrink={0}
      />
      {tag.label}
    </Button>
  );
}

// System tags render in the same Tags section as user tags but are visually
// distinguished (dashed border + a sparkle marker) to signal they are
// auto-computed and not user-editable.
function SystemTagFilterChip({
  tag,
  active,
  onClick,
}: {
  tag: SystemTagDef;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <Button
      variant="plain"
      display="inline-flex"
      alignItems="center"
      gap="0.375rem"
      minW="auto"
      minH="auto"
      px="0.75rem"
      py="0.4375rem"
      bg={active ? tag.color : "nm.bg"}
      border="1px dashed"
      borderColor={active ? tag.color : "nm.lineStrong"}
      borderRadius="full"
      fontSize="0.75rem"
      fontWeight={active ? 600 : 500}
      color={active ? getTagTextColor(tag.color) : "nm.inkMuted"}
      transition="all 0.15s"
      userSelect="none"
      _hover={!active ? { borderColor: tag.color, color: "nm.ink" } : {}}
      onClick={onClick}
    >
      <Box as="span" fontSize="md" color={active ? "currentColor" : tag.color}>
        ✦
      </Box>
      {tag.label}
    </Button>
  );
}

function HeartFilter({
  value,
  onChange,
}: {
  value: number;
  onChange: (n: number) => void;
}) {
  const hearts = favToHearts(value);
  return (
    <Box display="flex" alignItems="center" gap="0.5rem">
      <Box position="relative" display="flex" gap="0.25rem" alignItems="center">
        {[1, 2, 3, 4, 5].map((i) => {
          const state =
            i <= hearts ? "full" : i - 0.5 <= hearts ? "half" : "empty";
          return (
            <Box
              key={i}
              w="28px"
              h="28px"
              display="grid"
              placeItems="center"
              color={state !== "empty" ? "nm.shu" : "nm.inkFaint"}
              opacity={state === "empty" ? 0.4 : 1}
              transition="color 0.15s, opacity 0.15s"
              pointerEvents="none"
            >
              <Box w="18px" h="18px">
                <HeartIcon state={state} />
              </Box>
            </Box>
          );
        })}
        <input
          type="range"
          aria-label="お気に入り度"
          min={0}
          max={100}
          step={10}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{
            position: "absolute",
            inset: 0,
            width: "100%",
            height: "100%",
            opacity: 0,
            cursor: "pointer",
            margin: 0,
          }}
        />
      </Box>
      {value > 0 && (
        <Button
          variant="plain"
          ml="auto"
          minW="auto"
          minH="auto"
          p="0"
          fontSize="0.6875rem"
          color="nm.inkFaint"
          fontFamily="mono"
          letterSpacing="0.05em"
          _hover={{ color: "nm.inkMuted" }}
          onClick={() => onChange(0)}
        >
          CLEAR
        </Button>
      )}
    </Box>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <Box
      fontFamily="mono"
      fontSize="0.625rem"
      letterSpacing="0.2em"
      color="nm.inkMuted"
      textTransform="uppercase"
      mb="0.625rem"
      display="flex"
      alignItems="center"
      gap="0.5rem"
      _after={{
        content: '""',
        flex: "1",
        h: "1px",
        bg: "nm.lineFaint",
        display: "block",
      }}
    >
      {children}
    </Box>
  );
}

export interface SidebarProps {
  // undefined until the shop list has loaded.
  allShops: Shop[] | undefined;
  sortedShops: Shop[];
  query: string;
  onQueryChange: (q: string) => void;
  filters: SearchFilters;
  onFilterChange: <K extends keyof SearchFilters>(
    key: K,
    value: SearchFilters[K],
  ) => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export type ShopFiltersProps = Pick<SidebarProps, "filters" | "onFilterChange">;

export const ShopFilters = memo(function ShopFilters({
  filters,
  onFilterChange,
}: ShopFiltersProps) {
  const { tags } = useTags();
  const toggleTag = (id: string) => {
    onFilterChange(
      "tagIds",
      filters.tagIds.includes(id)
        ? filters.tagIds.filter((tagId) => tagId !== id)
        : [...filters.tagIds, id],
    );
  };
  const isCustomTagSelection = !isEqual(
    filters.tagIds,
    DEFAULT_SYSTEM_TAG_SELECTION,
  );
  const visibleTags =
    tags?.filter((tag) => {
      if (filters.tagIds.includes(tag.id)) {
        return true;
      }
      if (!tag.category) {
        return true;
      }
      if (filters.ramen && filters.udon) {
        return true;
      }
      if (filters.ramen && tag.category === "ramen") {
        return true;
      }
      if (filters.udon && tag.category === "udon") {
        return true;
      }
      return false;
    }) ?? [];

  return (
    <Box px="1.25rem" pt="0.25rem" pb="1rem" overflowY="auto">
      <Box pt="0.875rem" pb="0.625rem">
        <SectionLabel>カテゴリ — Category</SectionLabel>
        <Box display="flex" flexWrap="wrap" gap="0.375rem">
          <Chip
            color="shu"
            active={filters.ramen}
            onClick={() => onFilterChange("ramen", !filters.ramen)}
          >
            ラーメン
          </Chip>
          <Chip
            color="kincha"
            active={filters.udon}
            onClick={() => onFilterChange("udon", !filters.udon)}
          >
            うどん
          </Chip>
        </Box>
      </Box>

      <Box pt="0.875rem" pb="0.625rem">
        <SectionLabel>記録の有無 — Records</SectionLabel>
        <Box display="flex" flexWrap="wrap" gap="0.375rem">
          <Chip
            color="matcha"
            dot
            active={filters.eaten}
            onClick={() => onFilterChange("eaten", !filters.eaten)}
          >
            食べた
          </Chip>
          <Chip
            color="kincha"
            dot
            active={filters.wish}
            onClick={() => {
              onFilterChange("wish", !filters.wish);
              // Off disables 気になる度; clearing it keeps turning 気になる back
              // on from silently restoring the old narrowing.
              if (filters.wish) {
                onFilterChange("wishLevels", []);
              }
            }}
          >
            気になる
          </Chip>
        </Box>
        <Box
          aria-hidden
          fontSize="0.6875rem"
          color="nm.inkMuted"
          mt="0.75rem"
          mb="0.375rem"
          opacity={filters.wish ? undefined : 0.45}
        >
          気になる度
        </Box>
        {/* Only shops not eaten yet are narrowed, so it does nothing while 気になる is off. */}
        <Box
          role="group"
          aria-label="気になる度"
          aria-disabled={!filters.wish || undefined}
          display="flex"
          flexWrap="wrap"
          gap="0.375rem"
          opacity={filters.wish ? undefined : 0.45}
          transition="opacity 0.15s"
        >
          {WISH_LEVELS.map((level) => (
            <Chip
              key={level}
              color="kincha"
              active={filters.wishLevels.includes(level)}
              disabled={!filters.wish}
              ariaLabel={`気になる度: ${WISH_LEVEL_LABEL[level]}`}
              onClick={() =>
                onFilterChange(
                  "wishLevels",
                  toggleWishLevel(filters.wishLevels, level),
                )
              }
            >
              {WISH_LEVEL_LABEL[level]}
            </Chip>
          ))}
        </Box>
      </Box>

      <Box pt="0.875rem" pb="0.625rem">
        <SectionLabel>お気に入り度 — Favorite</SectionLabel>
        <HeartFilter
          value={filters.favMin}
          onChange={(n) => onFilterChange("favMin", n)}
        />
        <Box
          mt="0.375rem"
          fontSize="0.6875rem"
          color="nm.inkMuted"
          fontFamily="mono"
        >
          {filters.favMin > 0 ? `${filters.favMin} 以上のみ表示` : "指定なし"}
        </Box>
      </Box>

      <Box pt="0.875rem" pb="0.625rem">
        <SectionLabel>駅徒歩 — Station</SectionLabel>
        <Box
          role="group"
          aria-label="駅徒歩"
          display="flex"
          flexWrap="wrap"
          gap="0.375rem"
        >
          {WALK_MAX_OPTIONS.map((minutes) => (
            <Chip
              key={minutes}
              active={filters.walkMax === minutes}
              onClick={() => onFilterChange("walkMax", minutes)}
            >
              {minutes === 0 ? "指定なし" : `${minutes}分以内`}
            </Chip>
          ))}
        </Box>
        <Box mt="0.375rem" fontSize="0.6875rem" color="nm.inkMuted">
          最寄駅からの直線距離による目安。出典: 国土数値情報（鉄道データ）を加工
        </Box>
      </Box>

      <Box pt="0.875rem" pb="0.625rem">
        <SectionLabel>営業時間 — Hours</SectionLabel>
        <Box
          role="group"
          aria-label="営業時間"
          display="flex"
          flexWrap="wrap"
          gap="0.375rem"
        >
          <Chip
            active={filters.openAt === null}
            onClick={() => onFilterChange("openAt", null)}
          >
            指定なし
          </Chip>
          <Chip
            active={filters.openAt === "now"}
            onClick={() => onFilterChange("openAt", "now")}
          >
            今営業中
          </Chip>
          <Chip
            active={filters.openAt !== null && filters.openAt !== "now"}
            onClick={() => {
              // Clicking it again keeps the chosen date and time.
              if (filters.openAt === null || filters.openAt === "now") {
                onFilterChange("openAt", dayjs().format("YYYY-MM-DDTHH:mm"));
              }
            }}
          >
            日時を指定
          </Chip>
        </Box>
        {filters.openAt !== null && filters.openAt !== "now" && (
          <Input
            aria-label="営業中か調べる日時"
            type="datetime-local"
            value={filters.openAt}
            onChange={(e) =>
              e.target.value && onFilterChange("openAt", e.target.value)
            }
            mt="0.5rem"
            size="sm"
            fontFamily="mono"
            bg="nm.bg"
            borderColor="nm.line"
          />
        )}
        {filters.openAt !== null && (
          <Box mt="0.375rem" fontSize="0.6875rem" color="nm.inkMuted">
            営業時間が分かっていて、その時刻に開いている店だけを表示します
          </Box>
        )}
      </Box>

      <Box pt="0.875rem" pb="0.625rem">
        <SectionLabel>タグ — Tags</SectionLabel>
        <Box display="flex" flexWrap="wrap" gap="0.375rem">
          {visibleTags.map((tag) => (
            <TagFilterChip
              key={tag.id}
              tag={tag}
              active={filters.tagIds.includes(tag.id)}
              onClick={() => toggleTag(tag.id)}
            />
          ))}
          {SYSTEM_TAGS.map((tag) => (
            <SystemTagFilterChip
              key={tag.slug}
              tag={tag}
              active={filters.tagIds.includes(tag.slug)}
              onClick={() => toggleTag(tag.slug)}
            />
          ))}
        </Box>
        {isCustomTagSelection && (
          <Button
            variant="plain"
            minW="auto"
            minH="auto"
            h="auto"
            mt="0.625rem"
            p="0"
            fontSize="0.6875rem"
            color="nm.inkFaint"
            fontFamily="mono"
            letterSpacing="0.05em"
            _hover={{ color: "nm.inkMuted" }}
            onClick={() =>
              onFilterChange("tagIds", DEFAULT_SYSTEM_TAG_SELECTION)
            }
          >
            RESET TAGS
          </Button>
        )}
      </Box>
    </Box>
  );
});

const SidebarSearchInput = memo(function SidebarSearchInput({
  query,
  onQueryChange,
}: {
  query: string;
  onQueryChange: (q: string) => void;
}) {
  const [localQuery, handleLocalQueryChange] = useTransitionInput(
    query,
    onQueryChange,
  );

  return (
    <Box px="1.25rem" pt="0.5rem" pb="0.75rem">
      <Box position="relative">
        <Box
          position="absolute"
          left="0.75rem"
          top="50%"
          transform="translateY(-50%)"
          w="16px"
          h="16px"
          color="nm.inkMuted"
          pointerEvents="none"
          zIndex={1}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            style={{ width: "100%", height: "100%" }}
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
        </Box>
        <Input
          w="100%"
          pl="2.375rem"
          pr={localQuery ? "2.25rem" : "0.875rem"}
          py="0.6875rem"
          h="auto"
          bg="nm.bg"
          border="1px solid"
          borderColor="nm.line"
          borderRadius="nmMd"
          fontSize="0.875rem"
          color="nm.ink"
          outline="none"
          transition="border-color 0.15s, background 0.15s"
          _focus={{ borderColor: "nm.shu", bg: "white" }}
          _placeholder={{ color: "nm.inkFaint" }}
          placeholder="店名・読み・エリア・タグで検索..."
          value={localQuery}
          onChange={(e) => handleLocalQueryChange(e.target.value)}
        />
        {localQuery && (
          <Button
            variant="plain"
            position="absolute"
            right="0.5rem"
            top="50%"
            transform="translateY(-50%)"
            w="22px"
            h="22px"
            minW="22px"
            minH="22px"
            p="0"
            borderRadius="full"
            bg="nm.inkFaint"
            color="nm.paper"
            display="grid"
            placeItems="center"
            opacity={0.7}
            _hover={{ opacity: 1 }}
            onClick={() => handleLocalQueryChange("")}
          >
            <LuX style={{ width: 12, height: 12 }} />
          </Button>
        )}
      </Box>
    </Box>
  );
});

export const Sidebar = memo(function Sidebar({
  allShops,
  sortedShops,
  query,
  onQueryChange,
  filters,
  onFilterChange,
  selectedId,
  onSelect,
}: SidebarProps) {
  const renderShopItem = useCallback(
    (_index: number, r: Shop) => (
      <Box px="0.75rem" pb="0">
        <ShopCard shop={r} active={r.id === selectedId} onSelect={onSelect} />
      </Box>
    ),
    [selectedId, onSelect],
  );

  return (
    <Box
      as="aside"
      bg="nm.paper"
      borderRight="1px solid"
      borderRightColor="nm.line"
      display={{ base: "none", md: "flex" }}
      flexDirection="column"
      overflow="hidden"
      position="relative"
      zIndex={500}
      h="100%"
      w="23.75rem"
      maxW="100%"
      flexShrink={0}
    >
      {/* Brand */}
      <Box
        px="1.625rem"
        pt="1.375rem"
        pb="1.125rem"
        borderBottom="1px solid"
        borderBottomColor="nm.line"
        display="flex"
        alignItems="center"
        gap="0.875rem"
      >
        <Box
          w="44px"
          h="44px"
          borderRadius="full"
          bg="nm.shu"
          display="grid"
          placeItems="center"
          position="relative"
          flexShrink={0}
          boxShadow="inset 0 0 0 2px rgba(255,255,255,0.18), 0 2px 6px rgba(140, 46, 33, 0.3)"
          _before={{
            content: '""',
            position: "absolute",
            inset: "0.375rem",
            borderRadius: "full",
            bg: "nm.paper",
          }}
          _after={{
            content: '"麺"',
            position: "relative",
            fontFamily: "display",
            fontWeight: "700",
            fontSize: "1.25rem",
            color: "nm.shuDeep",
            lineHeight: "1",
          }}
          aria-hidden={true}
        />
        <Box display="flex" flexDirection="column" lineHeight="1.15">
          <Box
            as="span"
            fontFamily="display"
            fontSize="1.125rem"
            fontWeight={700}
            color="nm.ink"
            letterSpacing="0.01em"
          >
            Maru&apos;s Noodle Map
          </Box>
          <Box
            as="span"
            fontFamily="mono"
            fontSize="0.625rem"
            letterSpacing="0.18em"
            color="nm.inkMuted"
            textTransform="uppercase"
            mt="0.125rem"
          >
            Ramen &amp; Udon Log
          </Box>
        </Box>
        <Box ml="auto" display="flex">
          <AccountLink />
        </Box>
      </Box>

      <Box px="1.25rem" pt="0.75rem">
        <MealRecordsPageLink />
      </Box>

      {/* Search */}
      <SidebarSearchInput query={query} onQueryChange={onQueryChange} />

      {/* Count */}
      <Box
        px="1.25rem"
        pb="0.75rem"
        display="flex"
        alignItems="baseline"
        gap="0.5rem"
      >
        <Box
          as="span"
          fontFamily="display"
          fontSize="1.75rem"
          fontWeight={700}
          color="nm.ink"
          lineHeight="1"
        >
          {allShops ? sortedShops.length : "–"}
        </Box>
        <Box
          as="span"
          fontSize="0.6875rem"
          color="nm.inkMuted"
          letterSpacing="0.1em"
        >
          件 / SHOPS
        </Box>
        <Box
          as="span"
          fontFamily="mono"
          fontSize="0.6875rem"
          color="nm.inkFaint"
          ml="auto"
        >
          of {allShops?.length ?? "–"}
        </Box>
      </Box>

      <Box height="full" overflow="auto">
        <ShopFilters filters={filters} onFilterChange={onFilterChange} />
      </Box>

      {/* List */}
      <Box
        overflow="hidden"
        display="flex"
        flexDirection="column"
        minHeight="240px"
        maxHeight="240px"
        borderTop="1px solid"
        borderTopColor="nm.line"
      >
        <Box
          px="1.25rem"
          pt="0.625rem"
          pb="0.375rem"
          display="flex"
          alignItems="baseline"
          justifyContent="space-between"
          flexShrink={0}
        >
          <Box
            as="span"
            fontFamily="mono"
            fontSize="0.625rem"
            letterSpacing="0.2em"
            color="nm.inkMuted"
            textTransform="uppercase"
          >
            結果 — Results
          </Box>
        </Box>

        <ShopsLoadState>
          {sortedShops.length === 0 ? (
            <Box
              textAlign="center"
              px="1.25rem"
              py="2.5rem"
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
          ) : (
            <Virtuoso
              style={SIDEBAR_VIRTUOSO_STYLE}
              data={sortedShops}
              computeItemKey={computeSidebarShopKey}
              itemContent={renderShopItem}
              overscan={200}
            />
          )}
        </ShopsLoadState>
      </Box>
      <Box
        px="1.25rem"
        py="0.5rem"
        borderTop="1px solid"
        borderTopColor="nm.lineFaint"
        fontSize="0.6875rem"
        color="nm.inkMuted"
        flexShrink={0}
      >
        <UnderlineLink to={PRIVACY_PATH}>プライバシーポリシー</UnderlineLink>
      </Box>
    </Box>
  );
});

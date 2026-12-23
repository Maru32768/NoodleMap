import {
  SegmentedOption,
  SegmentedPicker,
  SegmentedToggles,
} from "@/components/segmented-picker.tsx";
import { Button } from "@/components/ui/button.tsx";
import type { MealRecordFilter } from "@/features/admin/meal-record-filter.ts";
import type { CategoryType } from "@/features/categories/categories.ts";
import { toggleWishLevel } from "@/features/search/utils.ts";
import {
  WISH_LEVEL_LABEL,
  WISH_LEVELS,
  WishLevel,
} from "@/features/shops/status.ts";
import { Box } from "@chakra-ui/react";
import { useCallback } from "react";

interface AdminFiltersProps {
  categoryFilter: CategoryType;
  setCategoryFilter: (v: CategoryType) => void;
  mealRecordFilter: MealRecordFilter;
  setMealRecordFilter: (v: MealRecordFilter) => void;
  wishLevels: WishLevel[];
  setWishLevels: (v: WishLevel[]) => void;
  // undefined until the shop list has loaded.
  filteredCount: number | undefined;
  totalCount: number | undefined;
  onClearAll: () => void;
}

const CATEGORY_OPTIONS: readonly SegmentedOption<CategoryType>[] = [
  { id: "all", label: "すべて" },
  { id: "ramen", label: "ラーメン" },
  { id: "udon", label: "うどん" },
];

const MEAL_RECORD_OPTIONS: readonly SegmentedOption<MealRecordFilter>[] = [
  { id: "all", label: "全て" },
  { id: "eaten", label: "食べた" },
  { id: "wish", label: "気になる" },
  { id: "needsCheck", label: "要確認" },
  { id: "temporarilyClosed", label: "臨時休業" },
  { id: "closed", label: "閉店" },
];

// Visual only: each group carries its own accessible name. On mobile only the
// labels telling apart the two tracks with a 気になる segment stay.
function GroupLabel({
  children,
  ml,
  dimmed = false,
  showOnMobile = false,
}: {
  children: React.ReactNode;
  ml?: string;
  dimmed?: boolean;
  showOnMobile?: boolean;
}) {
  return (
    <Box
      as="span"
      aria-hidden
      display={{ base: showOnMobile ? "inline" : "none", md: "inline" }}
      flexShrink={0}
      whiteSpace="nowrap"
      fontFamily="mono"
      fontSize={{ base: "9px", md: "9.5px" }}
      letterSpacing="0.18em"
      color="nm.inkMuted"
      textTransform="uppercase"
      ml={ml}
      mr="2px"
      opacity={dimmed ? 0.45 : undefined}
    >
      {children}
    </Box>
  );
}

export function AdminFilters({
  categoryFilter,
  setCategoryFilter,
  mealRecordFilter,
  setMealRecordFilter,
  wishLevels,
  setWishLevels,
  filteredCount,
  totalCount,
  onClearAll,
}: AdminFiltersProps) {
  const hasFilters =
    categoryFilter !== "all" ||
    mealRecordFilter !== "all" ||
    wishLevels.length > 0;

  const toggleLevel = useCallback(
    (level: WishLevel) => setWishLevels(toggleWishLevel(wishLevels, level)),
    [wishLevels, setWishLevels],
  );
  // 食べた disables 気になる度; clearing it keeps a later 全て from silently
  // restoring the old narrowing.
  const changeMealRecordFilter = useCallback(
    (value: MealRecordFilter) => {
      setMealRecordFilter(value);
      if (value === "eaten") {
        setWishLevels([]);
      }
    },
    [setMealRecordFilter, setWishLevels],
  );

  return (
    <>
      <Box
        display="flex"
        flexWrap={{ base: "nowrap", md: "wrap" }}
        gap={{ base: "6px", md: "8px" }}
        alignItems="center"
        p={{ base: "8px 12px", md: "10px 18px" }}
        borderBottom="1px solid"
        borderBottomColor="nm.lineFaint"
        overflowX={{ base: "auto", md: "visible" }}
      >
        <GroupLabel>カテゴリ</GroupLabel>
        <SegmentedPicker
          label="カテゴリ"
          variant="segment"
          options={CATEGORY_OPTIONS}
          value={categoryFilter}
          onChange={setCategoryFilter}
        />

        <Box
          display={{ base: "none", md: "block" }}
          w="1px"
          h="20px"
          bg="nm.line"
          mx="2px"
        />

        <GroupLabel showOnMobile>状態</GroupLabel>
        <SegmentedPicker
          label="状態"
          variant="segment"
          options={MEAL_RECORD_OPTIONS}
          value={mealRecordFilter}
          onChange={changeMealRecordFilter}
        />

        <GroupLabel ml="6px" dimmed={mealRecordFilter === "eaten"} showOnMobile>
          気になる度
        </GroupLabel>
        {/* Eaten shops are never narrowed by 気になる度, so 食べた leaves it nothing to do. */}
        <SegmentedToggles
          label="気になる度"
          options={WISH_LEVELS}
          labels={WISH_LEVEL_LABEL}
          value={wishLevels}
          onToggle={toggleLevel}
          disabled={mealRecordFilter === "eaten"}
        />

        <Box flex="1" />
        {hasFilters && (
          <Button
            variant="plain"
            px="8px"
            py="4px"
            minH="auto"
            h="auto"
            fontSize="11px"
            fontFamily="mono"
            letterSpacing="0.08em"
            color="nm.inkMuted"
            textTransform="uppercase"
            _hover={{ color: "nm.shuDeep" }}
            onClick={onClearAll}
          >
            × クリア
          </Button>
        )}
      </Box>

      <Box
        display="flex"
        alignItems="center"
        gap="12px"
        p={{ base: "6px 12px", md: "6px 18px" }}
        bg="nm.bg"
        borderBottom="1px solid"
        borderBottomColor="nm.line"
        fontSize="12px"
        color="nm.inkMuted"
      >
        <Box
          as="span"
          fontFamily="display"
          fontSize="15px"
          fontWeight="700"
          color="nm.ink"
        >
          {filteredCount ?? "–"}
        </Box>
        <Box as="span">件</Box>
        <Box as="span" fontFamily="mono" color="nm.inkFaint">
          / {totalCount ?? "–"}
        </Box>
        <Box as="span" flex="1" />
      </Box>
    </>
  );
}

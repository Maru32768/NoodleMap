import { FieldError, FormField } from "@/components/form-field.tsx";
import { Button } from "@/components/ui/button.tsx";
import type { MenuItemInput } from "@/features/meal-records/api/use-meal-records.ts";
import { mealRecordInputProps } from "@/features/meal-records/meal-record-input-props.ts";
import { formatPrice } from "@/features/meal-records/meal-record-list.tsx";
import {
  filterSuggestionsByQuery,
  type MenuSuggestion,
} from "@/features/meal-records/menu-suggestions.ts";
import type { FieldErrorType } from "@/features/shops/shop-field-errors.ts";
import { exceedsMealTextLimit, trimMealText } from "@/utils/text-limit.ts";
import {
  MENU_ITEM_NAME_MAX_LENGTH,
  MENU_ITEM_PRICE_MAX,
  MENU_ITEMS_MAX,
  menuItemFieldErrorMessage,
} from "@/utils/toast.ts";
import { Box, Input, Switch } from "@chakra-ui/react";
import { RefCallback, useEffect, useRef, useState } from "react";

/** One 食べたメニュー as typed; the price stays a string so a cleared input stays blank. */
export interface MenuItemRow {
  // Stable across reordering, for React keys and per-row errors.
  rowId: number;
  name: string;
  isLimited: boolean;
  price: string;
}

export type MenuItemErrors = Partial<Record<"name" | "price", FieldErrorType>>;

let nextRowId = 0;
export const newMenuItemRow = (item?: MenuItemInput): MenuItemRow => ({
  rowId: nextRowId++,
  name: item?.name ?? "",
  isLimited: item?.isLimited ?? false,
  price: item?.price?.toString() ?? "",
});

// 限定 alone is content too: it needs a name like a price does.
const isBlankRow = (row: MenuItemRow, priceUnparsable: boolean) =>
  trimMealText(row.name) === "" &&
  row.price.trim() === "" &&
  !row.isLimited &&
  !priceUnparsable;

function priceError(
  price: string,
  unparsable: boolean,
): FieldErrorType | undefined {
  if (unparsable) {
    return "invalid_format";
  }
  if (price.trim() === "") {
    return undefined;
  }
  const n = Number(price);
  if (!Number.isInteger(n)) {
    return "invalid_format";
  }
  return n < 0 || n > MENU_ITEM_PRICE_MAX ? "out_of_range" : undefined;
}

/**
 * Errors per row id. A row without name, price and 限定 is dropped on save;
 * a price or 限定 without a name is not. `unparsable` holds the rows whose price input
 * the browser could not read.
 */
export function validateMenuItems(
  rows: readonly MenuItemRow[],
  unparsable: ReadonlySet<number>,
): Record<number, MenuItemErrors> {
  const errors: Record<number, MenuItemErrors> = {};
  for (const row of rows) {
    const bad = unparsable.has(row.rowId);
    if (isBlankRow(row, bad)) {
      continue;
    }
    const rowErrors: MenuItemErrors = {};
    if (trimMealText(row.name) === "") {
      rowErrors.name = "required";
    } else if (exceedsMealTextLimit(row.name, MENU_ITEM_NAME_MAX_LENGTH)) {
      rowErrors.name = "too_long";
    }
    const price = priceError(row.price, bad);
    if (price) {
      rowErrors.price = price;
    }
    if (rowErrors.name || rowErrors.price) {
      errors[row.rowId] = rowErrors;
    }
  }
  return errors;
}

/** The rows to save, blank ones dropped. Run after `validateMenuItems` found nothing. */
export function toMenuItemInputs(
  rows: readonly MenuItemRow[],
): MenuItemInput[] {
  return rows
    .filter((row) => !isBlankRow(row, false))
    .map((row) => ({
      name: trimMealText(row.name),
      isLimited: row.isLimited,
      price: row.price.trim() === "" ? undefined : Number(row.price),
    }));
}

/** The mealRecord's price as typed so far: the sum of the valid prices, or undefined without any. */
export function menuItemsTotal(
  rows: readonly MenuItemRow[],
): number | undefined {
  const prices = rows
    .filter((row) => !priceError(row.price, false) && row.price.trim() !== "")
    .map((row) => Number(row.price));
  return prices.length > 0 ? prices.reduce((a, b) => a + b, 0) : undefined;
}

const rowButtonProps = {
  variant: "plain",
  px: "8px",
  py: "6px",
  h: "auto",
  minH: "auto",
  minW: "auto",
  fontSize: "12px",
  color: "nm.inkMuted",
  border: "1px solid",
  borderColor: "nm.line",
  rounded: "nmMd",
  _hover: { borderColor: "nm.ink", color: "nm.ink" },
} as const;

type MoveDirection = "up" | "down";

const INITIAL_VISIBLE_SUGGESTIONS = 8;
const EMPTY_SUGGESTIONS: readonly MenuSuggestion[] = [];

interface AutoFilledFields {
  price?: string;
  isLimited?: boolean;
  manualLimited?: boolean;
}

/**
 * Edits a meal record's 食べたメニュー: rows of name, 限定 and price that can be
 * added (up to 10), removed and reordered, with their total below.
 * When `suggestions` are provided from the shop's past meal records, renders an
 * inline tap-to-pick chip tray that also live-filters while typing a menu name.
 */
export function MenuItemsEditor({
  rows,
  errors,
  listError,
  suggestions = EMPTY_SUGGESTIONS,
  onChange,
  priceRef,
}: {
  rows: readonly MenuItemRow[];
  errors: Readonly<Record<number, MenuItemErrors>>;
  // A server error on the list as a whole.
  listError?: string;
  suggestions?: readonly MenuSuggestion[];
  // `field` is the part of the row that changed, so its error can be cleared.
  onChange: (
    rows: MenuItemRow[],
    edited?: { rowId: number; field: keyof MenuItemErrors },
  ) => void;
  // Registers each price input (its row id in `data-price-row`), to read
  // whether the browser could parse it.
  priceRef: RefCallback<HTMLInputElement>;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const pendingFocus = useRef<{ rowId: number; dir: MoveDirection } | null>(
    null,
  );
  const [autoFilled, setAutoFilled] = useState<
    Record<number, AutoFilledFields>
  >({});
  const [activeRowId, setActiveRowId] = useState<number | null>(null);
  const [filterRowId, setFilterRowId] = useState<number | null>(null);
  const [showAllSuggestions, setShowAllSuggestions] = useState(false);

  // Keep focus on the moved row; at the top/bottom its pressed arrow is
  // disabled, so fall back to the other one.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) {
      return;
    }
    pendingFocus.current = null;
    const row = listRef.current?.querySelector(
      `[data-row-id="${target.rowId}"]`,
    );
    const same = row?.querySelector<HTMLButtonElement>(
      `[data-move="${target.dir}"]`,
    );
    const other = row?.querySelector<HTMLButtonElement>(
      `[data-move="${target.dir === "up" ? "down" : "up"}"]`,
    );
    (same && !same.disabled ? same : other)?.focus();
  });

  const filterRow =
    filterRowId !== null
      ? rows.find((r) => r.rowId === filterRowId)
      : undefined;
  const query = trimMealText(filterRow?.name ?? "");
  const filteredSuggestions = filterSuggestionsByQuery(
    suggestions,
    (s) => s.name,
    query,
  );
  const addedNames = new Set(
    rows.map((r) => trimMealText(r.name)).filter(Boolean),
  );

  const update = (i: number, row: MenuItemRow, field?: keyof MenuItemErrors) =>
    onChange(
      rows.map((r, j) => (j === i ? row : r)),
      field && { rowId: row.rowId, field },
    );
  const move = (i: number, dir: MoveDirection) => {
    const to = dir === "up" ? i - 1 : i + 1;
    const next = [...rows];
    [next[i], next[to]] = [next[to], next[i]];
    pendingFocus.current = { rowId: rows[i].rowId, dir };
    onChange(next);
  };
  const total = menuItemsTotal(rows);

  const capped = query === "" && !showAllSuggestions;
  const visibleSuggestions = capped
    ? filteredSuggestions.slice(0, INITIAL_VISIBLE_SUGGESTIONS)
    : filteredSuggestions;
  const hiddenSuggestionCount =
    filteredSuggestions.length - visibleSuggestions.length;

  const targetRowIndex = (() => {
    if (filterRowId !== null) {
      const idx = rows.findIndex((r) => r.rowId === filterRowId);
      if (idx !== -1) {
        return idx;
      }
    }
    if (activeRowId !== null) {
      const idx = rows.findIndex((r) => r.rowId === activeRowId);
      if (idx !== -1 && isBlankRow(rows[idx], false)) {
        return idx;
      }
    }
    return rows.findIndex((r) => isBlankRow(r, false));
  })();
  const canPickSuggestion =
    targetRowIndex !== -1 || rows.length < MENU_ITEMS_MAX;

  const pickSuggestion = (suggestion: MenuSuggestion) => {
    const suggestedPrice = suggestion.price?.toString() ?? "";
    if (targetRowIndex !== -1) {
      const row = rows[targetRowIndex];
      const prevAuto = autoFilled[row.rowId];
      const useAutoPrice =
        row.price.trim() === "" || prevAuto?.price === row.price;
      const useAutoLimited =
        !prevAuto?.manualLimited &&
        (!row.isLimited || prevAuto?.isLimited === row.isLimited);
      const nextPrice = useAutoPrice ? suggestedPrice : row.price;
      const nextLimited = useAutoLimited ? suggestion.isLimited : row.isLimited;
      setAutoFilled((prev) => ({
        ...prev,
        [row.rowId]: {
          price: useAutoPrice ? nextPrice : undefined,
          isLimited: useAutoLimited ? nextLimited : undefined,
          manualLimited: prevAuto?.manualLimited,
        },
      }));
      update(
        targetRowIndex,
        {
          ...row,
          name: suggestion.name,
          price: nextPrice,
          isLimited: nextLimited,
        },
        "name",
      );
      setFilterRowId(null);
      return;
    }
    if (rows.length >= MENU_ITEMS_MAX) {
      return;
    }
    const created = newMenuItemRow({
      name: suggestion.name,
      price: suggestion.price,
      isLimited: suggestion.isLimited,
    });
    setAutoFilled((prev) => ({
      ...prev,
      [created.rowId]: {
        price: created.price,
        isLimited: created.isLimited,
      },
    }));
    onChange([...rows, created]);
    setFilterRowId(null);
  };

  return (
    <Box ref={listRef} display="flex" flexDirection="column" gap="8px">
      {rows.map((row, i) => {
        const rowErrors = errors[row.rowId] ?? {};
        return (
          <Box
            key={row.rowId}
            data-row-id={row.rowId}
            role="group"
            aria-label={`メニュー ${i + 1}`}
            display="flex"
            flexWrap="wrap"
            gap="6px"
            alignItems="flex-start"
          >
            <Box flex="2 1 180px">
              <FormField
                error={
                  rowErrors.name &&
                  menuItemFieldErrorMessage("name", rowErrors.name)
                }
              >
                <Input
                  {...mealRecordInputProps}
                  aria-label="メニュー名"
                  placeholder="メニュー名"
                  value={row.name}
                  onFocus={() => {
                    setActiveRowId(row.rowId);
                    if (filterRowId !== row.rowId) {
                      setFilterRowId(null);
                    }
                  }}
                  onChange={(e) => {
                    setActiveRowId(row.rowId);
                    setFilterRowId(
                      e.target.value.trim() === "" ? null : row.rowId,
                    );
                    update(i, { ...row, name: e.target.value }, "name");
                  }}
                />
              </FormField>
            </Box>
            <Box flex="1 1 110px">
              <FormField
                error={
                  rowErrors.price &&
                  menuItemFieldErrorMessage("price", rowErrors.price)
                }
              >
                <Input
                  {...mealRecordInputProps}
                  type="number"
                  min={0}
                  step={1}
                  fontFamily="mono"
                  aria-label="価格"
                  placeholder="価格（円）"
                  data-price-row={row.rowId}
                  ref={priceRef}
                  value={row.price}
                  onChange={(e) => {
                    if (autoFilled[row.rowId]?.price !== undefined) {
                      setAutoFilled((prev) => ({
                        ...prev,
                        [row.rowId]: {
                          ...prev[row.rowId],
                          price: undefined,
                        },
                      }));
                    }
                    update(i, { ...row, price: e.target.value }, "price");
                  }}
                />
              </FormField>
            </Box>
            <Switch.Root
              alignSelf="center"
              checked={row.isLimited}
              onCheckedChange={(e) => {
                setAutoFilled((prev) => ({
                  ...prev,
                  [row.rowId]: {
                    ...prev[row.rowId],
                    isLimited: undefined,
                    manualLimited: true,
                  },
                }));
                update(i, { ...row, isLimited: e.checked });
              }}
              size="sm"
            >
              <Switch.HiddenInput />
              <Switch.Control />
              <Switch.Label fontSize="13px">限定</Switch.Label>
            </Switch.Root>
            <Box display="flex" gap="4px" alignSelf="center">
              <Button
                {...rowButtonProps}
                aria-label="上へ"
                data-move="up"
                disabled={i === 0}
                onClick={() => move(i, "up")}
              >
                ↑
              </Button>
              <Button
                {...rowButtonProps}
                aria-label="下へ"
                data-move="down"
                disabled={i === rows.length - 1}
                onClick={() => move(i, "down")}
              >
                ↓
              </Button>
              <Button
                {...rowButtonProps}
                aria-label="メニューを削除"
                onClick={() => {
                  if (row.rowId in autoFilled) {
                    setAutoFilled((prev) => {
                      const next = { ...prev };
                      delete next[row.rowId];
                      return next;
                    });
                  }
                  if (activeRowId === row.rowId) {
                    setActiveRowId(null);
                  }
                  if (filterRowId === row.rowId) {
                    setFilterRowId(null);
                  }
                  onChange(rows.filter((_, j) => j !== i));
                }}
              >
                削除
              </Button>
            </Box>
          </Box>
        );
      })}
      <FieldError error={listError} />
      <Box display="flex" alignItems="center" gap="8px">
        <Button
          {...rowButtonProps}
          disabled={rows.length >= MENU_ITEMS_MAX}
          onClick={() => {
            const created = newMenuItemRow();
            setFilterRowId(null);
            setActiveRowId(created.rowId);
            onChange([...rows, created]);
          }}
        >
          ＋ メニューを追加
        </Button>
        {total !== undefined && (
          <Box ml="auto" fontSize="13px" color="nm.ink">
            合計{" "}
            <Box as="span" fontFamily="mono">
              {formatPrice(total)}
            </Box>
          </Box>
        )}
      </Box>
      {suggestions.length > 0 && (
        <Box
          role="group"
          aria-label="過去のメニュー候補"
          p="8px"
          bg="nm.paper"
          border="1px solid"
          borderColor="nm.line"
          borderRadius="nmMd"
        >
          <Box
            display="flex"
            alignItems="center"
            justifyContent="space-between"
            gap="8px"
            mb="6px"
          >
            <Box fontSize="12px" color="nm.inkMuted">
              {query === ""
                ? "過去のメニュー(タップで入力)"
                : visibleSuggestions.length > 0
                  ? `｢${query}｣に一致する過去メニュー`
                  : `｢${query}｣に一致する過去メニューはありません`}
            </Box>
            {query !== "" && (
              <Button
                type="button"
                variant="plain"
                px="6px"
                py="2px"
                h="auto"
                minH="auto"
                minW="auto"
                fontSize="12px"
                color="nm.inkMuted"
                _hover={{ color: "nm.ink" }}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setFilterRowId(null)}
              >
                すべて表示
              </Button>
            )}
          </Box>
          {visibleSuggestions.length > 0 && (
            <Box display="flex" flexWrap="wrap" gap="6px">
              {visibleSuggestions.map((suggestion) => {
                const added = addedNames.has(suggestion.name);
                return (
                  <Button
                    key={suggestion.name}
                    type="button"
                    variant="plain"
                    disabled={!canPickSuggestion}
                    px="10px"
                    py="6px"
                    h="auto"
                    minH="34px"
                    minW="0"
                    maxW="100%"
                    fontSize="12px"
                    fontWeight={added ? 600 : 400}
                    lineHeight="1.3"
                    whiteSpace="normal"
                    textAlign="left"
                    color="nm.ink"
                    bg={added ? "nm.bgSoft" : "nm.bg"}
                    border="1px solid"
                    borderColor={added ? "nm.shuSoft" : "nm.line"}
                    rounded="nmMd"
                    display="inline-flex"
                    alignItems="center"
                    justifyContent="flex-start"
                    flexWrap="wrap"
                    gap="6px"
                    _hover={{ borderColor: "nm.ink", bg: "nm.bgSoft" }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => pickSuggestion(suggestion)}
                  >
                    {added && (
                      <Box
                        as="span"
                        aria-hidden="true"
                        color="nm.shu"
                        fontSize="11px"
                      >
                        ✓
                      </Box>
                    )}
                    <Box as="span" minW="0" overflowWrap="anywhere">
                      {suggestion.name}
                    </Box>
                    {suggestion.isLimited && (
                      <Box
                        as="span"
                        flexShrink={0}
                        px="5px"
                        py="1px"
                        bg="nm.shu"
                        color="nm.onAccent"
                        borderRadius="nmSm"
                        fontSize="11px"
                        fontWeight={600}
                      >
                        限定
                      </Box>
                    )}
                    {suggestion.price !== undefined && (
                      <Box
                        as="span"
                        flexShrink={0}
                        fontFamily="mono"
                        fontSize="12px"
                        color="nm.inkMuted"
                      >
                        {formatPrice(suggestion.price)}
                      </Box>
                    )}
                  </Button>
                );
              })}
              {hiddenSuggestionCount > 0 && (
                <Button
                  type="button"
                  variant="plain"
                  px="10px"
                  py="6px"
                  h="auto"
                  minH="34px"
                  minW="auto"
                  fontSize="12px"
                  color="nm.inkMuted"
                  border="1px dashed"
                  borderColor="nm.lineStrong"
                  rounded="nmMd"
                  _hover={{ borderColor: "nm.ink", color: "nm.ink" }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setShowAllSuggestions(true)}
                >
                  他{hiddenSuggestionCount}件を表示
                </Button>
              )}
              {query === "" &&
                showAllSuggestions &&
                filteredSuggestions.length > INITIAL_VISIBLE_SUGGESTIONS && (
                  <Button
                    type="button"
                    variant="plain"
                    px="10px"
                    py="6px"
                    h="auto"
                    minH="34px"
                    minW="auto"
                    fontSize="12px"
                    color="nm.inkMuted"
                    border="1px dashed"
                    borderColor="nm.lineStrong"
                    rounded="nmMd"
                    _hover={{ borderColor: "nm.ink", color: "nm.ink" }}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => setShowAllSuggestions(false)}
                  >
                    折りたたむ
                  </Button>
                )}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}

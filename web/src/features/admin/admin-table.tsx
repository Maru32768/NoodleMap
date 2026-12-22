import {
  ListTable,
  ListTableColumnProps,
  useSortableListTableHeader,
} from "@/components/list-table.tsx";
import { Button } from "@/components/ui/button.tsx";
import { Tooltip } from "@/components/ui/tooltip.tsx";
import { needsCheck } from "@/features/admin/meal-record-filter.ts";
import { CategoryIcon } from "@/features/map/category-icon.tsx";
import { favToHearts } from "@/features/search/utils.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { buildGoogleMapsUrl } from "@/features/shops/shop-actions.tsx";
import {
  shopDisplaySystemTags,
  shopStatusLabel,
} from "@/features/shops/status.ts";
import { SystemTagChips, TagChips } from "@/features/shops/tag-chips.tsx";
import { Box, Link } from "@chakra-ui/react";
import React, { useEffect, useMemo, useRef } from "react";
import { TableVirtuosoHandle } from "react-virtuoso";

interface AdminTableProps {
  shops: Shop[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onEdit: (id: string, tab?: "mealRecord") => void;
}

type AdminTableRow = Shop & {
  categorySort: string;
  favoriteSort: number;
  closedSort: boolean;
};

const NAME_COLUMN_MIN_WIDTH = 200;
const ADDRESS_COLUMN_PERCENT = 22;
const FIXED_COLUMN_WIDTHS = {
  category: 82,
  tags: 180,
  eaten: 96,
  favorite: 120,
  closed: 60,
  actions: 100,
} as const;
const FIXED_COLUMNS_TOTAL_WIDTH = Object.values(FIXED_COLUMN_WIDTHS).reduce(
  (sum, width) => sum + width,
  0,
);
// With table-layout: fixed, an auto column's min-width is ignored unless the
// table itself has enough minimum width to leave room after fixed and % columns.
const TABLE_MIN_WIDTH = Math.ceil(
  (FIXED_COLUMNS_TOTAL_WIDTH + NAME_COLUMN_MIN_WIDTH) /
    (1 - ADDRESS_COLUMN_PERCENT / 100),
);

function MiniHearts({ rate }: { rate: number | undefined }) {
  const n = favToHearts(rate);
  return (
    <Box display="flex" gap="1px" alignItems="center">
      {[1, 2, 3, 4, 5].map((i) => (
        <Box
          key={i}
          w="11px"
          h="11px"
          color={i <= n ? "nm.shu" : "nm.inkFaint"}
          opacity={i <= n ? 1 : 0.35}
          lineHeight="0"
        >
          <svg viewBox="0 0 24 24" fill="currentColor" width="11" height="11">
            <path d="M12 21s-7-4.35-9.5-9C1 8.5 3 5 6.5 5 8.5 5 10.5 6 12 8c1.5-2 3.5-3 5.5-3C21 5 23 8.5 21.5 12 19 16.65 12 21 12 21z" />
          </svg>
        </Box>
      ))}
    </Box>
  );
}

function CheckDot({
  on,
  variant,
}: {
  on: boolean;
  variant: "eaten" | "closed";
}) {
  const activeColor = variant === "eaten" ? "nm.matcha" : "nm.ink";
  return (
    <Box
      boxSize="20px"
      rounded="full"
      mx="auto"
      display="grid"
      placeItems="center"
      border="1.5px solid"
      borderColor={on ? activeColor : "nm.lineStrong"}
      bg={on ? activeColor : "nm.paper"}
      color={on ? "white" : "nm.ink"}
    >
      {on && (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          width="10"
          height="10"
        >
          <path d="M5 12l5 5L20 7" />
        </svg>
      )}
    </Box>
  );
}

function RowActionButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  children: React.ReactNode;
}) {
  return (
    <Button
      variant="plain"
      title={title}
      w="28px"
      h="28px"
      minW="28px"
      p="0"
      display="grid"
      placeItems="center"
      color="nm.inkMuted"
      rounded="4px"
      transition="all 0.1s"
      _hover={{ bg: "nm.bgSoft", color: "nm.ink" }}
      _icon={{ w: "14px", h: "14px" }}
      onClick={onClick}
    >
      {children}
    </Button>
  );
}

function RowActionLink({
  title,
  href,
  onClick,
  children,
}: {
  title: string;
  href: string;
  onClick: React.MouseEventHandler<HTMLAnchorElement>;
  children: React.ReactNode;
}) {
  return (
    <Link
      title={title}
      target="_blank"
      rel="noopener noreferrer"
      href={href}
      w="28px"
      h="28px"
      display="grid"
      placeItems="center"
      color="nm.inkMuted"
      rounded="4px"
      transition="all 0.1s"
      textDecoration="none"
      _hover={{ bg: "nm.bgSoft", color: "nm.ink", textDecoration: "none" }}
      css={{ "& svg": { width: "14px", height: "14px" } }}
      onClick={onClick}
    >
      {children}
    </Link>
  );
}

export function AdminTable({
  shops,
  selectedId,
  onSelect,
  onEdit,
}: AdminTableProps) {
  const tableRef = useRef<TableVirtuosoHandle>(null);
  const lastScrolledIdRef = useRef<string | null>(null);
  const rows = useMemo(
    () =>
      shops.map((shop) => ({
        ...shop,
        categorySort: shop.category,
        favoriteSort: shop.rate ?? 0,
        closedSort: shop.lifecycleStatus === "closed",
      })),
    [shops],
  );

  // Leave the default order to the caller (nearest to the user's location).
  const { sortedData, createSortableColumn } =
    useSortableListTableHeader<AdminTableRow>(rows);

  useEffect(() => {
    if (!selectedId) {
      lastScrolledIdRef.current = null;
      return;
    }
    if (lastScrolledIdRef.current === selectedId) {
      return;
    }

    const selectedIndex = sortedData.findIndex(
      (shop) => shop.id === selectedId,
    );
    if (selectedIndex === -1) {
      return;
    }

    lastScrolledIdRef.current = selectedId;
    tableRef.current?.scrollToIndex({
      index: selectedIndex,
      align: "center",
      behavior: "smooth",
    });
  }, [selectedId, sortedData]);

  const columns: ListTableColumnProps<AdminTableRow>[] = [
    createSortableColumn({
      property: "categorySort",
      header: "カテゴリ",
      width: `${FIXED_COLUMN_WIDTHS.category}px`,
      render: (_categorySort, shop) => {
        const catLabel = shop.category === "udon" ? "うどん" : "ラーメン";
        const bg = shop.category === "udon" ? "nm.kincha" : "nm.shu";
        return (
          <Box
            as="span"
            display="inline-flex"
            alignItems="center"
            gap="4px"
            px="6px"
            py="2px"
            bg={bg}
            color="white"
            borderRadius="nmSm"
            fontSize="10px"
            fontFamily="mono"
            letterSpacing="0.1em"
            whiteSpace="nowrap"
          >
            <CategoryIcon
              category={shop.category}
              size={10}
              strokeWidth={1.8}
            />
            {catLabel}
          </Box>
        );
      },
    }),
    createSortableColumn({
      property: "name",
      header: "店名",
      width: "auto",
      headerProps: { minW: `${NAME_COLUMN_MIN_WIDTH}px` },
      render: (name, shop) => {
        const publicNote = needsCheck(shop) ? shop.publicNote : undefined;
        return (
          <Tooltip
            content={
              publicNote ? (
                <Box>
                  <Box>{name}</Box>
                  <Box mt="2px" fontSize="11px" opacity={0.85} lineClamp={4}>
                    {publicNote}
                  </Box>
                </Box>
              ) : (
                name
              )
            }
            openDelay={200}
            positioning={{ placement: "top-start" }}
            portalled
            showArrow
          >
            <Box>
              <Box
                overflow="hidden"
                textOverflow="ellipsis"
                whiteSpace="nowrap"
              >
                {name}
              </Box>
              {publicNote && (
                <Box
                  mt="4px"
                  fontSize="11px"
                  color="nm.inkMuted"
                  overflow="hidden"
                  textOverflow="ellipsis"
                  whiteSpace="nowrap"
                >
                  {publicNote}
                </Box>
              )}
            </Box>
          </Tooltip>
        );
      },
    }),
    {
      property: undefined,
      header: "タグ",
      width: `${FIXED_COLUMN_WIDTHS.tags}px`,
      render: (shop) => (
        <Box display="flex" flexDirection="column" gap="4px">
          <SystemTagChips tags={shopDisplaySystemTags(shop)} size="xs" />
          <TagChips tags={shop.tags} limit={3} size="xs" />
        </Box>
      ),
    },
    createSortableColumn({
      property: "address",
      header: "住所",
      width: `${ADDRESS_COLUMN_PERCENT}%`,
      render: (address) => <Box>{address}</Box>,
    }),
    createSortableColumn({
      property: "mealRecordCount",
      header: "食べた",
      width: `${FIXED_COLUMN_WIDTHS.eaten}px`,
      render: (mealRecordCount, shop) =>
        shop.eaten ? (
          <Box display="flex" alignItems="center" gap="4px">
            <CheckDot on variant="eaten" />
            <Box as="span" fontSize="11px" color="nm.inkMuted">
              {mealRecordCount}件
            </Box>
          </Box>
        ) : (
          <Box as="span" fontSize="11px" color="nm.inkMuted">
            {shopStatusLabel(shop)}
          </Box>
        ),
    }),
    createSortableColumn({
      property: "favoriteSort",
      header: "お気に入り度",
      width: `${FIXED_COLUMN_WIDTHS.favorite}px`,
      render: (_favoriteSort, shop) => <MiniHearts rate={shop.rate} />,
    }),
    createSortableColumn({
      property: "closedSort",
      header: "閉店",
      width: `${FIXED_COLUMN_WIDTHS.closed}px`,
      render: (closedSort) => <CheckDot on={closedSort} variant="closed" />,
    }),
    {
      property: undefined,
      header: "操作",
      width: `${FIXED_COLUMN_WIDTHS.actions}px`,
      render: (shop) => {
        const shopUrl = buildGoogleMapsUrl(shop);
        return (
          <Box display="inline-flex" gap="2px" justifyContent="flex-end">
            <RowActionButton
              title="編集"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(shop.id);
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 113 3L7 19l-4 1 1-4z" />
              </svg>
            </RowActionButton>
            <RowActionButton
              title="食べた記録・画像"
              onClick={(e) => {
                e.stopPropagation();
                onEdit(shop.id, "mealRecord");
              }}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="3" width="18" height="18" rx="2" />
                <circle cx="8.5" cy="8.5" r="1.5" />
                <path d="M21 15l-5-5L5 21" />
              </svg>
            </RowActionButton>
            <RowActionLink
              title="Google Maps"
              href={shopUrl}
              onClick={(e) => e.stopPropagation()}
            >
              <svg
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth={1.8}
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0118 0z" />
                <circle cx="12" cy="10" r="3" />
              </svg>
            </RowActionLink>
          </Box>
        );
      },
    },
  ];

  const getRowProps = (shop: AdminTableRow) => ({
    bg: shop.id === selectedId ? "nm.bg" : undefined,
    opacity: shop.closedSort ? 0.55 : 1,
    cursor: "pointer",
    transition: "background 0.1s",
    _hover: { bg: "nm.bgSoft" },
    onClick: () => onSelect(shop.id),
    onDoubleClick: () => onEdit(shop.id),
  });

  return (
    <Box h="100%" overflow="hidden">
      <ListTable
        virtuosoRef={tableRef}
        data={sortedData}
        columns={columns}
        tableMinWidth={`${TABLE_MIN_WIDTH}px`}
        emptyMessage="該当する店舗がありません"
        getRowProps={getRowProps}
      />
    </Box>
  );
}

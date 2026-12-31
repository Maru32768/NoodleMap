import {
  percentile,
  RouteRequestCount,
  tallyTotal,
} from "@/features/admin/request-buckets.ts";
import { useSort } from "@/utils/array.ts";
import { Box } from "@chakra-ui/react";
import { useMemo } from "react";

const COLUMNS = [
  { key: "total", label: "件数", latency: false },
  { key: "clientErrors", label: "4xx", latency: false },
  { key: "serverErrors", label: "5xx", latency: false },
  { key: "p50", label: "p50", latency: true },
  { key: "p90", label: "p90", latency: true },
  { key: "p99", label: "p99", latency: true },
] as const;

/** The route as the page shows it: every counted route is under /api/v1. */
export function routeName(route: string) {
  return route === "unmatched"
    ? "ルートなし"
    : route.replace(" /api/v1/", " /");
}

/** The endpoints of the range, busiest first. Choosing one narrows the charts to it. */
export function RequestRoutes({
  routes,
  boundsMs,
  selected,
  onSelect,
  formatCount,
  formatMs,
}: {
  routes: readonly RouteRequestCount[];
  boundsMs: readonly number[];
  selected: string | undefined;
  onSelect: (route: string | undefined) => void;
  formatCount: (value: number) => string;
  formatMs: (value: number | undefined) => string;
}) {
  const rows = useMemo(
    () =>
      routes.map((route) => ({
        route: route.route,
        total: tallyTotal(route),
        clientErrors: route.clientErrors,
        serverErrors: route.serverErrors,
        p50: percentile(route.latency, boundsMs, 0.5),
        p90: percentile(route.latency, boundsMs, 0.9),
        p99: percentile(route.latency, boundsMs, 0.99),
      })),
    [routes, boundsMs],
  );
  const { sortedData, sortKey, setSortKey, sortOrder, setSortOrder } = useSort(
    rows,
    "total",
    "DESC",
  );

  return (
    <Box
      as="section"
      aria-label="エンドポイント別"
      bg="nm.paper"
      border="1px solid"
      borderColor="nm.line"
      rounded="nmLg"
      p="16px"
      overflowX="auto"
    >
      <Box
        as="table"
        w="100%"
        borderCollapse="collapse"
        fontSize="12px"
        color="nm.ink"
        whiteSpace="nowrap"
        css={{
          "& th, & td": {
            padding: "5px 8px",
            textAlign: "right",
            borderBottom: "1px solid var(--chakra-colors-nm-line-faint)",
            fontWeight: 400,
          },
          "& th:first-of-type": { textAlign: "left", paddingLeft: 0 },
          "& thead th": { color: "var(--chakra-colors-nm-ink-muted)" },
        }}
      >
        <thead>
          <tr>
            <th scope="col">エンドポイント</th>
            {COLUMNS.map(({ key, label }) => {
              const sorted = sortKey === key;
              return (
                <th
                  key={key}
                  scope="col"
                  aria-sort={
                    !sorted
                      ? undefined
                      : sortOrder === "ASC"
                        ? "ascending"
                        : "descending"
                  }
                >
                  <Box
                    as="button"
                    cursor="pointer"
                    _focusVisible={{
                      outline: "2px solid",
                      outlineColor: "nm.ink",
                      outlineOffset: "2px",
                    }}
                    color={sorted ? "nm.ink" : undefined}
                    fontWeight={sorted ? 700 : undefined}
                    onClick={() => {
                      setSortKey(key);
                      setSortOrder(
                        sorted && sortOrder === "DESC" ? "ASC" : "DESC",
                      );
                    }}
                  >
                    {label}
                    {sorted && (sortOrder === "ASC" ? " ↑" : " ↓")}
                  </Box>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedData.map((row) => (
            <Box
              as="tr"
              key={row.route}
              bg={row.route === selected ? "nm.bg" : undefined}
            >
              <th scope="row">
                <Box
                  as="button"
                  cursor="pointer"
                  _focusVisible={{
                    outline: "2px solid",
                    outlineColor: "nm.ink",
                    outlineOffset: "2px",
                  }}
                  fontFamily="mono"
                  textDecoration="underline"
                  textDecorationColor="nm.lineStrong"
                  textUnderlineOffset="3px"
                  fontWeight={row.route === selected ? 700 : undefined}
                  aria-pressed={row.route === selected}
                  onClick={() =>
                    onSelect(row.route === selected ? undefined : row.route)
                  }
                >
                  {routeName(row.route)}
                </Box>
              </th>
              {COLUMNS.map((column) => (
                <td key={column.key}>
                  {column.latency
                    ? formatMs(row[column.key])
                    : formatCount(row[column.key])}
                </td>
              ))}
            </Box>
          ))}
        </tbody>
      </Box>
    </Box>
  );
}

import { AXIS_LINES, axisStep } from "@/features/admin/request-buckets.ts";
import { Box } from "@chakra-ui/react";
import type { ComponentProps } from "react";

export interface ChartSeries {
  label: string;
  /** A colour token, such as nm.shu. */
  color: string;
  /** One value per column; undefined where there was nothing to measure. */
  values: readonly (number | undefined)[];
  /**
   * Puts a dot on every value above zero: a few among lines far taller would not lift this line
   * off the baseline.
   */
  marked?: boolean;
}

export interface ChartColumn {
  start: number;
  label: string;
  /** Set on the columns that carry an axis label. */
  tick?: string;
}

const PLOT_HEIGHT = "180px";

/** The look of a panel of the dashboard. */
export const PANEL = {
  bg: "nm.paper",
  border: "1px solid",
  borderColor: "nm.line",
  rounded: "nmLg",
  p: "16px",
  display: "flex",
  flexDirection: "column",
  gap: "14px",
} as const;

/** The headline numbers of a panel. */
export function Tiles({
  tiles,
}: {
  tiles: readonly { label: string; value: string }[];
}) {
  return (
    <Box as="dl" display="flex" flexWrap="wrap" gap="8px 28px" m="0">
      {tiles.map((tile) => (
        <Box key={tile.label}>
          <Box as="dt" fontSize="11px" color="nm.inkMuted">
            {tile.label}
          </Box>
          <Box
            as="dd"
            m="0"
            fontSize="22px"
            fontWeight={700}
            lineHeight="1.3"
            color="nm.ink"
          >
            {tile.value}
          </Box>
        </Box>
      ))}
    </Box>
  );
}

/** The line through the values that exist, in a box one unit wide per column and one unit tall. */
function linePath(values: ChartSeries["values"], ceiling: number) {
  let path = "";
  let drawing = false;
  values.forEach((value, index) => {
    if (value !== undefined) {
      path += `${drawing ? "L" : "M"}${index + 0.5} ${1 - value / ceiling}`;
    }
    drawing = value !== undefined;
  });
  return path;
}

function Dot({ color, share }: { color: string; share: number }) {
  return (
    <Box
      position="absolute"
      left="50%"
      bottom={`${share * 100}%`}
      boxSize="8px"
      transform="translate(-50%, 50%)"
      rounded="full"
      bg={color}
      // A ring of the surface keeps the dot apart from the lines it sits on.
      boxShadow="0 0 0 2px {colors.nm.paper}"
    />
  );
}

/**
 * Lines over time. Pointing at a column shows its values beside the legend; the caller holds the
 * column pointed at, so that charts over the same columns can show the same one.
 */
export function RequestChart({
  title,
  unit,
  tiles,
  columns,
  series,
  format,
  top,
  active,
  onActive,
}: {
  title: string;
  /** What a column covers; it heads the table's first column. */
  unit: string;
  /** The headline numbers of the whole range. */
  tiles: ComponentProps<typeof Tiles>["tiles"];
  columns: readonly ChartColumn[];
  series: readonly ChartSeries[];
  format: (value: number) => string;
  /** The value of the top axis line, for a scale with an end; it follows the values without one. */
  top?: number;
  active: number | undefined;
  onActive: (index: number) => void;
}) {
  const shown = active === undefined ? undefined : columns[active];
  const step =
    top === undefined
      ? axisStep(
          Math.max(
            0,
            ...series.flatMap(({ values }) => values.map((v) => v ?? 0)),
          ),
        )
      : top / AXIS_LINES;
  const ceiling = step * AXIS_LINES;
  const text = (value: number | undefined) =>
    value === undefined ? "–" : format(value);

  return (
    <Box as="section" aria-label={title} {...PANEL}>
      <Tiles tiles={tiles} />

      <Box
        role="status"
        display="flex"
        flexWrap="wrap"
        alignItems="center"
        gap="2px 14px"
        minH="20px"
        fontSize="12px"
        color="nm.inkMuted"
      >
        {series.map(({ label, color, values }) => (
          <Box key={label} display="flex" alignItems="center" gap="5px">
            <Box w="12px" h="2px" rounded="full" bg={color} />
            {label}
            {shown && (
              <Box as="span" color="nm.ink" fontWeight={600}>
                {text(values[active!])}
              </Box>
            )}
          </Box>
        ))}
        {shown && <Box ml="auto">{shown.label}</Box>}
      </Box>

      <Box display="flex" gap="6px">
        <Box
          aria-hidden="true"
          position="relative"
          flexShrink={0}
          h={PLOT_HEIGHT}
          fontSize="11px"
          lineHeight="1"
          color="nm.inkMuted"
        >
          {Array.from({ length: AXIS_LINES + 1 }, (_, line) => (
            <Box key={line}>
              {/* Reserves the width of the longest label; the labels themselves sit on their lines. */}
              <Box visibility="hidden" h="0">
                {format(step * line)}
              </Box>
              <Box
                position="absolute"
                right="0"
                bottom={`${(line * 100) / AXIS_LINES}%`}
                transform="translateY(50%)"
              >
                {format(step * line)}
              </Box>
            </Box>
          ))}
        </Box>
        <Box flex="1" minW="0">
          <Box
            role="group"
            aria-label={`${title}のグラフ`}
            position="relative"
            display="flex"
            h={PLOT_HEIGHT}
            borderBottom="1px solid"
            borderBottomColor="nm.lineStrong"
          >
            {Array.from({ length: AXIS_LINES }, (_, line) => (
              <Box
                key={line}
                position="absolute"
                insetX="0"
                bottom={`${((line + 1) * 100) / AXIS_LINES}%`}
                borderTop="1px solid"
                borderTopColor="nm.lineFaint"
              />
            ))}
            {/* Stretched to the plot, so the strokes keep their width with non-scaling-stroke. */}
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${columns.length} 1`}
              preserveAspectRatio="none"
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
                overflow: "visible",
              }}
            >
              {/* The first series is drawn last: where the lines run together, it is the one on top. */}
              {series.toReversed().map(({ label, color, values }) => (
                <Box as="g" key={label} color={color}>
                  <path
                    d={linePath(values, ceiling)}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </Box>
              ))}
            </svg>
            {columns.map((column, index) => (
              <Box
                key={column.start}
                role="img"
                aria-label={[
                  column.label,
                  ...series.map(
                    ({ label, values }) => `${label}が${text(values[index])}`,
                  ),
                ].join("、")}
                position="relative"
                flex="1"
                minW="0"
                onPointerEnter={() => onActive(index)}
              >
                {index === active && (
                  <Box mx="auto" w="1px" h="100%" bg="nm.lineStrong" />
                )}
                {series.toReversed().map(({ label, color, values, marked }) => {
                  const value = values[index];
                  // A value between two gaps has no line to show it.
                  const alone =
                    values[index - 1] === undefined &&
                    values[index + 1] === undefined;
                  return (
                    value !== undefined &&
                    (index === active || alone || (marked && value > 0)) && (
                      <Dot key={label} color={color} share={value / ceiling} />
                    )
                  );
                })}
              </Box>
            ))}
          </Box>
          <Box
            aria-hidden="true"
            display="flex"
            h="14px"
            mt="5px"
            fontSize="11px"
            lineHeight="1"
            color="nm.inkMuted"
          >
            {columns.map((column) => (
              <Box key={column.start} position="relative" flex="1" minW="0">
                {column.tick && (
                  <Box
                    position="absolute"
                    left="50%"
                    transform="translateX(-50%)"
                    whiteSpace="nowrap"
                  >
                    {column.tick}
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        </Box>
      </Box>

      <Box as="details" fontSize="12px" color="nm.ink">
        <Box as="summary" cursor="pointer" color="nm.inkMuted">
          表で見る
        </Box>
        <Box
          as="table"
          mt="8px"
          w="100%"
          borderCollapse="collapse"
          css={{
            "& th, & td": {
              padding: "3px 8px",
              textAlign: "right",
              borderBottom: "1px solid var(--chakra-colors-nm-line-faint)",
              fontWeight: 400,
            },
            "& th:first-of-type": { textAlign: "left" },
            "& thead th": { color: "var(--chakra-colors-nm-ink-muted)" },
          }}
        >
          <thead>
            <tr>
              <th scope="col">{unit}</th>
              {series.map(({ label }) => (
                <th key={label} scope="col">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {columns.map((column, index) => (
              <tr key={column.start}>
                <th scope="row">{column.label}</th>
                {series.map(({ label, values }) => (
                  <td key={label}>{text(values[index])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </Box>
      </Box>
    </Box>
  );
}

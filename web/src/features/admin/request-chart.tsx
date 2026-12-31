import {
  axisStep,
  bucketTotal,
  MIN_SHARE,
  RequestBucket,
  stackShares,
} from "@/features/admin/request-buckets.ts";
import { Box } from "@chakra-ui/react";
import { useState } from "react";

// Bottom of the stack first. The errors sit on the darkest ink, which they differ from in
// lightness as well as hue; a mid gray is as dark as nm.shu.
const SERIES = [
  { key: "succeeded", label: "成功", color: "nm.ink" },
  { key: "clientErrors", label: "4xx", color: "nm.kincha" },
  { key: "serverErrors", label: "5xx", color: "nm.shu" },
] as const;

const AXIS_LINES = 4;
const PLOT_HEIGHT = "180px";

function format(count: number) {
  return count.toLocaleString("ja-JP");
}

function sum(
  buckets: readonly RequestBucket[],
  key: (typeof SERIES)[number]["key"],
) {
  return buckets.reduce((total, bucket) => total + bucket[key], 0);
}

/** Stacked columns of request counts. Pointing at a column shows its numbers beside the legend. */
export function RequestChart({
  title,
  unit,
  buckets,
}: {
  title: string;
  /** What a column covers; it heads the table's first column. */
  unit: string;
  buckets: readonly RequestBucket[];
}) {
  const [active, setActive] = useState<number>();
  const shown = active === undefined ? undefined : buckets[active];
  const total = buckets.reduce((all, bucket) => all + bucketTotal(bucket), 0);
  const step = axisStep(Math.max(...buckets.map(bucketTotal)));
  const ceiling = step * AXIS_LINES;

  return (
    <Box
      as="section"
      aria-label={title}
      bg="nm.paper"
      border="1px solid"
      borderColor="nm.line"
      rounded="nmLg"
      p="16px"
      display="flex"
      flexDirection="column"
      gap="14px"
    >
      <Box as="dl" display="flex" gap="28px" m="0">
        {[
          { label: "合計", value: total },
          { label: "4xx", value: sum(buckets, "clientErrors") },
          { label: "5xx", value: sum(buckets, "serverErrors") },
        ].map((tile) => (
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
              {format(tile.value)}
            </Box>
          </Box>
        ))}
      </Box>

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
        {SERIES.map((series) => (
          <Box key={series.key} display="flex" alignItems="center" gap="5px">
            <Box boxSize="10px" rounded="2px" bg={series.color} />
            {series.label}
            {shown && (
              <Box as="span" color="nm.ink" fontWeight={600}>
                {format(shown[series.key])}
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
          fontSize="10px"
          lineHeight="1"
          color="nm.inkMuted"
        >
          {/* Reserves the width of the longest label; the labels themselves sit on their lines. */}
          <Box visibility="hidden">{format(ceiling)}</Box>
          {Array.from({ length: AXIS_LINES + 1 }, (_, line) => (
            <Box
              key={line}
              position="absolute"
              right="0"
              bottom={`${(line * 100) / AXIS_LINES}%`}
              transform="translateY(50%)"
            >
              {format(step * line)}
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
            {buckets.map((bucket, index) => {
              const segments = SERIES.filter((series) => bucket[series.key]);
              const shares = stackShares(bucket, ceiling);
              return (
                <Box
                  key={bucket.start}
                  role="img"
                  aria-label={[
                    bucket.label,
                    ...SERIES.map(
                      (series) =>
                        `${series.label}が${format(bucket[series.key])}件`,
                    ),
                  ].join("、")}
                  position="relative"
                  flex="1"
                  minW="0"
                  h="100%"
                  display="flex"
                  flexDirection="column-reverse"
                  alignItems="center"
                  bg={index === active ? "nm.lineFaint" : undefined}
                  onPointerEnter={() => setActive(index)}
                >
                  {segments.map((series, position) => (
                    <Box
                      key={series.key}
                      flexShrink={0}
                      w="calc(100% - 2px)"
                      maxW="24px"
                      h={`${shares[series.key] * 100}%`}
                      bg={series.color}
                      // The surface shows through between two series, unless that would hide a sliver.
                      borderBottom={
                        position && shares[series.key] >= MIN_SHARE
                          ? "2px solid"
                          : undefined
                      }
                      borderBottomColor="nm.paper"
                      borderTopRadius={
                        position === segments.length - 1 ? "4px" : undefined
                      }
                    />
                  ))}
                </Box>
              );
            })}
          </Box>
          <Box
            aria-hidden="true"
            display="flex"
            h="14px"
            mt="5px"
            fontSize="10px"
            lineHeight="1"
            color="nm.inkMuted"
          >
            {buckets.map((bucket) => (
              <Box key={bucket.start} position="relative" flex="1" minW="0">
                {bucket.tick && (
                  <Box
                    position="absolute"
                    left="50%"
                    transform="translateX(-50%)"
                    whiteSpace="nowrap"
                  >
                    {bucket.tick}
                  </Box>
                )}
              </Box>
            ))}
          </Box>
        </Box>
      </Box>

      {total === 0 && (
        <Box fontSize="12px" color="nm.inkMuted">
          この期間のリクエストはまだ記録されていません
        </Box>
      )}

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
              {SERIES.map((series) => (
                <th key={series.key} scope="col">
                  {series.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {buckets.map((bucket) => (
              <tr key={bucket.start}>
                <th scope="row">{bucket.label}</th>
                {SERIES.map((series) => (
                  <td key={series.key}>{format(bucket[series.key])}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </Box>
      </Box>
    </Box>
  );
}

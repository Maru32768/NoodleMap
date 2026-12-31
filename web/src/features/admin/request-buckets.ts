import type { components } from "@/generated/api.ts";
import dayjs from "dayjs";

export type RequestCount = components["schemas"]["RequestCount"];
export type RequestRange = "day" | "month";

export interface RequestBucket {
  label: string;
  /** Set on the columns that carry an axis label. */
  tick?: string;
  succeeded: number;
  clientErrors: number;
  serverErrors: number;
}

const HOUR_MS = 60 * 60 * 1000;

const RANGES = {
  day: { columns: 24, tickEvery: 6 },
  month: { columns: 30, tickEvery: 7 },
} as const;

export function validRequestCounts(
  counts: RequestCount[] | undefined,
): counts is RequestCount[] {
  return (
    Array.isArray(counts) &&
    counts.every(
      (count) =>
        typeof count?.hour === "string" &&
        Number.isFinite(Date.parse(count.hour)) &&
        [count.succeeded, count.clientErrors, count.serverErrors].every(
          (n) => Number.isSafeInteger(n) && n >= 0,
        ),
    )
  );
}

/** The last 24 hours by hour, or the last 30 days by the browser's local day, oldest first, with empty columns filled in. */
export function requestBuckets(
  counts: readonly RequestCount[],
  range: RequestRange,
  now: number,
): RequestBucket[] {
  const { columns, tickEvery } = RANGES[range];
  const keyOf =
    range === "day"
      ? (time: number) => Math.floor(time / HOUR_MS)
      : (time: number) => dayjs(time).format("YYYY-MM-DD");
  const totals = new Map<string | number, RequestBucket>();
  const buckets = Array.from({ length: columns }, (_, i) => {
    const back = columns - 1 - i;
    const start =
      range === "day"
        ? dayjs(Math.floor(now / HOUR_MS) * HOUR_MS).subtract(back, "hour")
        : dayjs(now).startOf("day").subtract(back, "day");
    const bucket: RequestBucket = {
      label: start.format(range === "day" ? "M/D H:mm" : "M/D"),
      tick:
        back % tickEvery === 0
          ? start.format(range === "day" ? "H:mm" : "M/D")
          : undefined,
      succeeded: 0,
      clientErrors: 0,
      serverErrors: 0,
    };
    totals.set(keyOf(start.valueOf()), bucket);
    return bucket;
  });
  for (const count of counts) {
    const bucket = totals.get(keyOf(Date.parse(count.hour)));
    if (bucket) {
      bucket.succeeded += count.succeeded;
      bucket.clientErrors += count.clientErrors;
      bucket.serverErrors += count.serverErrors;
    }
  }
  return buckets;
}

export function bucketTotal(bucket: RequestBucket) {
  return bucket.succeeded + bucket.clientErrors + bucket.serverErrors;
}

const MIN_SHARE = 0.03;

/**
 * Each series' share of the plot height in one column. A few errors among thousands of requests
 * would round down to nothing, so a series is never thinner than `MIN_SHARE`; the largest series
 * gives that height back, so the column still ends at its total.
 */
export function stackShares(bucket: RequestBucket, ceiling: number) {
  const shares = { succeeded: 0, clientErrors: 0, serverErrors: 0 };
  let largest: keyof typeof shares = "succeeded";
  for (const key of ["succeeded", "clientErrors", "serverErrors"] as const) {
    if (bucket[key]) {
      shares[key] = Math.max(bucket[key] / ceiling, MIN_SHARE);
    }
    if (bucket[key] > bucket[largest]) {
      largest = key;
    }
  }
  if (bucket[largest]) {
    const others =
      shares.succeeded +
      shares.clientErrors +
      shares.serverErrors -
      shares[largest];
    shares[largest] = Math.max(
      MIN_SHARE,
      bucketTotal(bucket) / ceiling - others,
    );
  }
  return shares;
}

/** The gap between axis lines, so that four of them reach the tallest column. */
export function axisStep(max: number) {
  for (let magnitude = 1; ; magnitude *= 10) {
    for (const step of [1, 2, 5]) {
      if (step * magnitude * 4 >= max) {
        return step * magnitude;
      }
    }
  }
}

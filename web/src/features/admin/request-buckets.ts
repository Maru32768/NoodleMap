import type { components } from "@/generated/api.ts";
import dayjs from "dayjs";

export type RequestCount = components["schemas"]["RequestCount"];
export type RequestRange = "day" | "month";

export interface RequestBucket {
  /** Start of the hour or day. Two hours can share a label when the clocks go back. */
  start: number;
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
      start: start.valueOf(),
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
  // shortcut: the server counts by the UTC hour, so where local time is offset by a part of an hour
  // a day's column takes up to that part from its neighbour; count by the quarter hour if that matters.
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

const SERIES = ["succeeded", "clientErrors", "serverErrors"] as const;

/** The least share of the plot height a series is drawn at, where its column has the room. */
export const MIN_SHARE = 0.03;

/**
 * Each series' share of the plot height in one column. A few errors among thousands of requests
 * would round down to nothing, so a small series is drawn at a least height and the larger ones
 * share what is left. The column itself keeps the height of its total, so a taller column always
 * has more requests.
 */
export function stackShares(bucket: RequestBucket, ceiling: number) {
  const shares = { succeeded: 0, clientErrors: 0, serverErrors: 0 };
  const drawn = SERIES.filter((key) => bucket[key]).sort(
    (a, b) => bucket[a] - bucket[b],
  );
  let count = bucketTotal(bucket);
  let height = count && Math.max(count / ceiling, MIN_SHARE);
  const least = Math.min(MIN_SHARE, height / drawn.length);
  // Smallest first, so that what a small series gains comes out of the larger ones.
  for (const key of drawn) {
    shares[key] = Math.max(least, (bucket[key] / count) * height);
    height -= shares[key];
    count -= bucket[key];
  }
  return shares;
}

/** The lines above the baseline; the top one is the plot's ceiling. */
export const AXIS_LINES = 4;

/** The gap between axis lines, so that the top one reaches the tallest column. */
export function axisStep(max: number) {
  for (let magnitude = 1; ; magnitude *= 10) {
    for (const step of [1, 2, 5]) {
      if (step * magnitude * AXIS_LINES >= max) {
        return step * magnitude;
      }
    }
  }
}

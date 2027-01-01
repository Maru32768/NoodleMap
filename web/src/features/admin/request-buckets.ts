import type { components } from "@/generated/api.ts";
import dayjs, { type Dayjs } from "dayjs";

export type RequestCount = components["schemas"]["RequestCount"];
export type RouteRequestCount = components["schemas"]["RouteRequestCount"];
export type RequestCountsResponse =
  components["schemas"]["RequestCountsResponse"];
type RequestTally = components["schemas"]["RequestTally"];

export type RequestRange = "day" | "week" | "month";

export interface RequestBucket extends RequestTally {
  /** Start of the hour or day. Two hours can share a label when the clocks go back. */
  start: number;
  label: string;
  /** Set on the columns that carry an axis label. */
  tick?: string;
}

const HOUR_MS = 60 * 60 * 1000;

// A column is an hour, or a day in the browser's time zone. `tick` names the columns that get an axis label.
const RANGES: Record<
  RequestRange,
  {
    columns: number;
    unit: "hour" | "day";
    label: string;
    tick: (start: Dayjs, back: number) => string | false;
  }
> = {
  day: {
    columns: 24,
    unit: "hour",
    label: "M/D H:mm",
    tick: (start) => start.hour() % 6 === 0 && start.format("H:mm"),
  },
  week: {
    columns: 7 * 24,
    unit: "hour",
    label: "M/D H:mm",
    tick: (start) => start.hour() === 0 && start.format("M/D"),
  },
  month: {
    columns: 30,
    unit: "day",
    label: "M/D",
    tick: (start, back) => back % 7 === 0 && start.format("M/D"),
  },
};

function firstStart(range: RequestRange, now: number) {
  const { columns, unit } = RANGES[range];
  return unit === "hour"
    ? dayjs(Math.floor(now / HOUR_MS) * HOUR_MS).subtract(columns - 1, "hour")
    : dayjs(now)
        .startOf("day")
        .subtract(columns - 1, "day");
}

/**
 * The first and last hour to ask the server for: the hours that the columns of `range` take in, so
 * that its routes add up to what the columns show whatever the server's clock says.
 */
export function rangeWindow(range: RequestRange, now: number) {
  const hour = (time: number) => new Date(time * HOUR_MS).toISOString();
  return {
    // The server counts by the UTC hour, and a column takes an hour in by its start.
    since: hour(Math.ceil(firstStart(range, now).valueOf() / HOUR_MS)),
    until: hour(Math.floor(now / HOUR_MS)),
  };
}

export function isCount(value: unknown) {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

export function isTime(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function validRequestCounts(
  data: RequestCountsResponse | undefined,
): data is RequestCountsResponse {
  const bounds = data?.latencyBoundsMs;
  if (
    !data ||
    !Array.isArray(bounds) ||
    !Array.isArray(data.requestCounts) ||
    !Array.isArray(data.routes)
  ) {
    return false;
  }
  const tally = (counts: RequestTally | undefined) =>
    !!counts &&
    [counts.succeeded, counts.clientErrors, counts.serverErrors].every(
      isCount,
    ) &&
    Array.isArray(counts.latency) &&
    counts.latency.length === bounds.length + 1 &&
    counts.latency.every(isCount);
  return (
    bounds.length > 0 &&
    bounds.every(
      (bound, index) => isCount(bound) && bound > (bounds[index - 1] ?? 0),
    ) &&
    data.requestCounts.every((count) => isTime(count?.hour) && tally(count)) &&
    data.routes.every(
      (route) => typeof route?.route === "string" && tally(route),
    )
  );
}

/**
 * The columns of `range` ending at `now`, oldest first, and the index of the column that takes an
 * hour in, undefined for an hour outside them.
 */
export function rangeColumns(range: RequestRange, now: number) {
  const { columns, unit, label, tick } = RANGES[range];
  const keyOf =
    unit === "hour"
      ? (time: number) => Math.floor(time / HOUR_MS)
      : (time: number) => dayjs(time).format("YYYY-MM-DD");
  const indexes = new Map<string | number, number>();
  const first = firstStart(range, now);
  return {
    columns: Array.from({ length: columns }, (_, index) => {
      const start = first.add(index, unit);
      indexes.set(keyOf(start.valueOf()), index);
      return {
        start: start.valueOf(),
        label: start.format(label),
        tick: tick(start, columns - 1 - index) || undefined,
      };
    }),
    // shortcut: the server counts by the UTC hour, so where local time is offset by a part of an hour
    // a day's column takes up to that part from its neighbour; count by the quarter hour if that matters.
    indexOf: (hour: string) => indexes.get(keyOf(Date.parse(hour))),
  };
}

/** The columns of `range` ending at `now`, oldest first, with the hours that had no request filled in. */
export function requestBuckets(
  {
    requestCounts,
    latencyBoundsMs,
  }: Pick<RequestCountsResponse, "requestCounts" | "latencyBoundsMs">,
  range: RequestRange,
  now: number,
): RequestBucket[] {
  const { columns, indexOf } = rangeColumns(range, now);
  const result = columns.map<RequestBucket>((column) => ({
    ...column,
    succeeded: 0,
    clientErrors: 0,
    serverErrors: 0,
    latency: new Array<number>(latencyBoundsMs.length + 1).fill(0),
  }));
  for (const count of requestCounts) {
    const bucket = result[indexOf(count.hour) ?? -1];
    if (bucket) {
      bucket.succeeded += count.succeeded;
      bucket.clientErrors += count.clientErrors;
      bucket.serverErrors += count.serverErrors;
      count.latency.forEach((responses, index) => {
        bucket.latency[index] += responses;
      });
    }
  }
  return result;
}

export function tallyTotal(counts: RequestTally) {
  return counts.succeeded + counts.clientErrors + counts.serverErrors;
}

/** The latency buckets of several tallies added up, for the percentiles of all of them together. */
export function mergedLatency(tallies: readonly RequestTally[]) {
  return tallies.reduce<number[]>(
    (merged, { latency }) =>
      latency.map((responses, index) => responses + (merged[index] ?? 0)),
    [],
  );
}

/**
 * The latency in milliseconds that the share `quantile` of the responses stayed within, read off the
 * buckets as if the responses of a bucket were spread evenly over it. Undefined without a response;
 * the last bound when the answer lies beyond it.
 */
export function percentile(
  latency: readonly number[],
  boundsMs: readonly number[],
  quantile: number,
) {
  const rank =
    latency.reduce((sum, responses) => sum + responses, 0) * quantile;
  let below = 0;
  for (const [index, responses] of latency.entries()) {
    if (responses && below + responses >= rank) {
      const lower = boundsMs[index - 1] ?? 0;
      const upper = boundsMs[index] ?? lower;
      return lower + ((upper - lower) * (rank - below)) / responses;
    }
    below += responses;
  }
  return undefined;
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

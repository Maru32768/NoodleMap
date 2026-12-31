import {
  axisStep,
  mergedLatency,
  percentile,
  rangeWindow,
  requestBuckets,
  validRequestCounts,
} from "@/features/admin/request-buckets.ts";
import { describe, expect, it } from "vitest";

// Built from local time, so the expectations hold in any time zone with whole-hour offsets.
const now = new Date(2026, 11, 31, 15, 40).getTime();

const BOUNDS = [10, 100, 1000];

/** Every response of the hour took between 10 and 100 ms unless `latency` says otherwise. */
function count(
  time: Date,
  succeeded: number,
  clientErrors = 0,
  serverErrors = 0,
  latency = [0, succeeded + clientErrors + serverErrors, 0, 0],
) {
  return {
    hour: time.toISOString(),
    succeeded,
    clientErrors,
    serverErrors,
    latency,
  };
}

function buckets(
  requestCounts: ReturnType<typeof count>[],
  range: Parameters<typeof requestBuckets>[1],
) {
  return requestBuckets({ requestCounts, latencyBoundsMs: BOUNDS }, range, now);
}

describe("requestBuckets", () => {
  it("lays the last 24 hours out by hour, filling the hours without a request", () => {
    const day = buckets(
      [
        count(new Date(2026, 11, 30, 15), 99),
        count(new Date(2026, 11, 30, 16), 7, 2, 1, [4, 3, 2, 1]),
        count(new Date(2026, 11, 31, 15), 3),
      ],
      "day",
    );

    expect(day).toHaveLength(24);
    expect(day[0]).toEqual({
      start: new Date(2026, 11, 30, 16).getTime(),
      label: "12/30 16:00",
      tick: undefined,
      succeeded: 7,
      clientErrors: 2,
      serverErrors: 1,
      latency: [4, 3, 2, 1],
    });
    expect(day[1]).toMatchObject({
      label: "12/30 17:00",
      succeeded: 0,
      latency: [0, 0, 0, 0],
    });
    expect(day[23]).toMatchObject({ label: "12/31 15:00", succeeded: 3 });
    expect(day.flatMap((bucket) => bucket.tick ?? [])).toEqual([
      "18:00",
      "0:00",
      "6:00",
      "12:00",
    ]);
  });

  it("lays the last 7 days out by hour, with a label at each midnight", () => {
    const week = buckets(
      [
        count(new Date(2026, 11, 24, 15), 99),
        count(new Date(2026, 11, 24, 16), 2),
        count(new Date(2026, 11, 31, 15), 3),
      ],
      "week",
    );

    expect(week).toHaveLength(7 * 24);
    expect(week[0]).toMatchObject({ label: "12/24 16:00", succeeded: 2 });
    expect(week[167]).toMatchObject({ label: "12/31 15:00", succeeded: 3 });
    expect(week.flatMap((bucket) => bucket.tick ?? [])).toEqual([
      "12/25",
      "12/26",
      "12/27",
      "12/28",
      "12/29",
      "12/30",
      "12/31",
    ]);
  });

  it("sums the last 30 days by local day", () => {
    const month = buckets(
      [
        count(new Date(2026, 11, 1, 23), 99),
        count(new Date(2026, 11, 2, 0), 1),
        count(new Date(2026, 11, 2, 23), 2, 1, 0, [3, 0, 0, 0]),
        count(new Date(2026, 11, 31, 0), 4, 0, 5),
        count(new Date(2026, 11, 31, 15), 6),
      ],
      "month",
    );

    expect(month).toHaveLength(30);
    expect(month[0]).toMatchObject({
      label: "12/2",
      succeeded: 3,
      clientErrors: 1,
      serverErrors: 0,
      latency: [3, 1, 0, 0],
    });
    expect(month[29]).toMatchObject({
      label: "12/31",
      tick: "12/31",
      succeeded: 10,
      serverErrors: 5,
    });
    expect(month.flatMap((bucket) => bucket.tick ?? [])).toEqual([
      "12/3",
      "12/10",
      "12/17",
      "12/24",
      "12/31",
    ]);
  });
});

describe("rangeWindow", () => {
  it.each([
    ["day", new Date(2026, 11, 30, 16)],
    ["week", new Date(2026, 11, 24, 16)],
    ["month", new Date(2026, 11, 2)],
  ] as const)(
    "asks for the hours the columns of %s take in",
    (range, since) => {
      expect(rangeWindow(range, now)).toEqual({
        since: since.toISOString(),
        until: new Date(2026, 11, 31, 15).toISOString(),
      });
    },
  );
});

describe("percentile", () => {
  it("has no answer without a response", () => {
    expect(percentile([0, 0, 0, 0], BOUNDS, 0.5)).toBeUndefined();
    expect(percentile(mergedLatency([]), BOUNDS, 0.5)).toBeUndefined();
  });

  it("reads the place within the bucket as if its responses were spread evenly", () => {
    expect(percentile([4, 0, 0, 0], BOUNDS, 0.5)).toBe(5);
    expect(percentile([0, 10, 0, 0], BOUNDS, 0.5)).toBe(55);
    expect(percentile([0, 10, 0, 0], BOUNDS, 0.9)).toBe(91);
  });

  it("crosses the buckets below the answer", () => {
    const latency = [90, 9, 1, 0];

    expect(percentile(latency, BOUNDS, 0.5)).toBeCloseTo(50 / 9);
    expect(percentile(latency, BOUNDS, 0.9)).toBe(10);
    expect(percentile(latency, BOUNDS, 0.99)).toBe(100);
    expect(percentile(latency, BOUNDS, 1)).toBe(1000);
  });

  it("answers with the last bound for the responses slower than it", () => {
    expect(percentile([0, 0, 0, 4], BOUNDS, 0.5)).toBe(1000);
  });
});

describe("mergedLatency", () => {
  it("adds the buckets up", () => {
    expect(
      mergedLatency([
        count(new Date(now), 4, 0, 0, [1, 2, 0, 1]),
        count(new Date(now), 3, 0, 0, [0, 1, 2, 0]),
      ]),
    ).toEqual([1, 3, 2, 1]);
  });
});

describe("axisStep", () => {
  it.each([
    [0, 1],
    [0.4, 1],
    [4, 1],
    [5, 2],
    [8, 2],
    [9, 5],
    [20, 5],
    [21, 10],
    [45, 20],
    [4000, 1000],
    [4001, 2000],
  ])("reaches %d with four lines %d apart", (max, step) => {
    expect(axisStep(max)).toBe(step);
  });
});

describe("validRequestCounts", () => {
  const hour = count(new Date(now), 1, 2, 3);
  const route = { ...hour, hour: undefined, route: "GET /api/v1/shops" };
  const response = (changes: object) => ({
    latencyBoundsMs: BOUNDS,
    requestCounts: [hour],
    routes: [route],
    ...changes,
  });

  it.each([
    [undefined],
    [response({ latencyBoundsMs: undefined })],
    [response({ latencyBoundsMs: [] })],
    [response({ latencyBoundsMs: [10, 10, 1000] })],
    [response({ latencyBoundsMs: [0, 100, 1000] })],
    [response({ routes: undefined })],
    [response({ requestCounts: [null] })],
    [response({ requestCounts: [{ ...hour, hour: "soon" }] })],
    [response({ requestCounts: [{ ...hour, succeeded: -1 }] })],
    [response({ requestCounts: [{ ...hour, clientErrors: 1.5 }] })],
    [response({ requestCounts: [{ ...hour, serverErrors: undefined }] })],
    [response({ requestCounts: [{ ...hour, latency: [6, 0, 0] }] })],
    [response({ requestCounts: [{ ...hour, latency: [6, 0, 0, -1] }] })],
    [response({ routes: [{ ...route, route: undefined }] })],
    [response({ routes: [{ ...route, latency: undefined }] })],
  ])("refuses %j", (data) => {
    expect(validRequestCounts(data as never)).toBe(false);
  });

  it("accepts whole counts, and a range without a request", () => {
    expect(validRequestCounts(response({}))).toBe(true);
    expect(
      validRequestCounts(response({ requestCounts: [], routes: [] })),
    ).toBe(true);
  });
});

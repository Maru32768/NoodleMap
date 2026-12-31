import {
  axisStep,
  requestBuckets,
  stackShares,
  validRequestCounts,
} from "@/features/admin/request-buckets.ts";
import { describe, expect, it } from "vitest";

// Built from local time, so the expectations hold in any time zone with whole-hour offsets.
const now = new Date(2026, 11, 31, 15, 40).getTime();

function count(
  time: Date,
  succeeded: number,
  clientErrors = 0,
  serverErrors = 0,
) {
  return { hour: time.toISOString(), succeeded, clientErrors, serverErrors };
}

describe("requestBuckets", () => {
  it("lays the last 24 hours out by hour, filling the hours without a request", () => {
    const buckets = requestBuckets(
      [
        count(new Date(2026, 11, 30, 15), 99),
        count(new Date(2026, 11, 30, 16), 7, 2, 1),
        count(new Date(2026, 11, 31, 15), 3),
      ],
      "day",
      now,
    );

    expect(buckets).toHaveLength(24);
    expect(buckets[0]).toEqual({
      start: new Date(2026, 11, 30, 16).getTime(),
      label: "12/30 16:00",
      tick: undefined,
      succeeded: 7,
      clientErrors: 2,
      serverErrors: 1,
    });
    expect(buckets[1]).toMatchObject({ label: "12/30 17:00", succeeded: 0 });
    expect(buckets[23]).toMatchObject({
      label: "12/31 15:00",
      tick: "15:00",
      succeeded: 3,
    });
    expect(buckets.flatMap((bucket) => bucket.tick ?? [])).toEqual([
      "21:00",
      "3:00",
      "9:00",
      "15:00",
    ]);
  });

  it("sums the last 30 days by local day", () => {
    const buckets = requestBuckets(
      [
        count(new Date(2026, 11, 1, 23), 99),
        count(new Date(2026, 11, 2, 0), 1),
        count(new Date(2026, 11, 2, 23), 2, 1),
        count(new Date(2026, 11, 31, 0), 4, 0, 5),
        count(new Date(2026, 11, 31, 15), 6),
      ],
      "month",
      now,
    );

    expect(buckets).toHaveLength(30);
    expect(buckets[0]).toMatchObject({
      label: "12/2",
      succeeded: 3,
      clientErrors: 1,
      serverErrors: 0,
    });
    expect(buckets[29]).toMatchObject({
      label: "12/31",
      tick: "12/31",
      succeeded: 10,
      serverErrors: 5,
    });
    expect(buckets.flatMap((bucket) => bucket.tick ?? [])).toEqual([
      "12/3",
      "12/10",
      "12/17",
      "12/24",
      "12/31",
    ]);
  });
});

describe("stackShares", () => {
  const bucket = (
    succeeded: number,
    clientErrors: number,
    serverErrors: number,
  ) => ({ start: 0, label: "", succeeded, clientErrors, serverErrors });

  it("keeps a few errors visible without making the column taller than its total", () => {
    const shares = stackShares(bucket(1960, 30, 10), 2000);

    expect(shares.clientErrors).toBe(0.03);
    expect(shares.serverErrors).toBe(0.03);
    expect(shares.succeeded).toBeCloseTo(0.94);
  });

  it("takes the height from the larger series in proportion, whichever they are", () => {
    const shares = stackShares(bucket(1, 190, 9), 200);

    expect(shares.succeeded).toBe(0.03);
    expect(shares.serverErrors).toBeCloseTo((9 / 199) * 0.97);
    expect(shares.clientErrors).toBeCloseTo((190 / 199) * 0.97);
  });

  it("never draws a column with fewer requests taller", () => {
    const height = (...counts: [number, number, number]) =>
      Object.values(stackShares(bucket(...counts), 4000)).reduce(
        (sum, share) => sum + share,
        0,
      );

    expect(height(1, 1, 1)).toBeCloseTo(0.03);
    expect(height(40, 35, 1)).toBeCloseTo(0.03);
    expect(height(200, 0, 0)).toBeCloseTo(0.05);
    expect(stackShares(bucket(1, 1, 1), 4000).serverErrors).toBeCloseTo(0.01);
  });

  it("keeps a larger series at least as tall as a smaller one", () => {
    const shares = stackShares(bucket(40, 35, 1), 1000);

    expect(shares.serverErrors).toBeCloseTo(0.076 / 3);
    expect(shares.clientErrors).toBeGreaterThanOrEqual(shares.serverErrors);
    expect(shares.succeeded).toBeGreaterThanOrEqual(shares.clientErrors);
    expect(
      shares.succeeded + shares.clientErrors + shares.serverErrors,
    ).toBeCloseTo(0.076);
  });

  it("draws nothing for a series without a request, and a lone request at the least height", () => {
    expect(stackShares(bucket(0, 0, 0), 4)).toEqual({
      succeeded: 0,
      clientErrors: 0,
      serverErrors: 0,
    });
    expect(stackShares(bucket(0, 1, 0), 4000)).toEqual({
      succeeded: 0,
      clientErrors: 0.03,
      serverErrors: 0,
    });
  });
});

describe("axisStep", () => {
  it.each([
    [0, 1],
    [4, 1],
    [5, 2],
    [8, 2],
    [9, 5],
    [20, 5],
    [21, 10],
    [45, 20],
    [4000, 1000],
    [4001, 2000],
  ])("reaches %i with four lines %i apart", (max, step) => {
    expect(axisStep(max)).toBe(step);
  });
});

describe("validRequestCounts", () => {
  it.each([
    [undefined],
    [[null]],
    [[{ hour: "soon", succeeded: 0, clientErrors: 0, serverErrors: 0 }]],
    [[count(new Date(now), -1)]],
    [[count(new Date(now), 1.5)]],
    [[{ hour: new Date(now).toISOString(), succeeded: 1, clientErrors: 0 }]],
  ])("refuses %j", (counts) => {
    expect(validRequestCounts(counts as never)).toBe(false);
  });

  it("accepts an empty list and whole counts", () => {
    expect(validRequestCounts([])).toBe(true);
    expect(validRequestCounts([count(new Date(now), 1, 2, 3)])).toBe(true);
  });
});

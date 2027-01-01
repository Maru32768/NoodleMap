import {
  incidentsBetween,
  siteChecksIn,
  usageLine,
  validMonitoring,
} from "@/features/admin/monitoring.ts";
import { describe, expect, it } from "vitest";

const HOURS = ["2027-01-01T00:00:00Z", "2027-01-01T01:00:00Z"];
// Two columns, one for each of HOURS.
const indexOf = (hour: string) => {
  const index = HOURS.indexOf(hour);
  return index < 0 ? undefined : index;
};

function usage(
  hour: string,
  metric: "cpu" | "memory",
  samples: number,
  average: number,
  peak: number,
) {
  return { hour, metric, samples, average, peak };
}

describe("usageLine", () => {
  it("gives each column its mean and peak, and leaves a column without a sample undefined", () => {
    expect(
      usageLine([usage(HOURS[1], "cpu", 60, 12.5, 90)], "cpu", 2, indexOf),
    ).toEqual({
      averages: [undefined, 12.5],
      peaks: [undefined, 90],
      average: 12.5,
      peak: 90,
      latest: 12.5,
    });
  });

  it("weighs the hours of a column by their samples", () => {
    const line = usageLine(
      [
        usage(HOURS[0], "cpu", 60, 10, 40),
        usage(HOURS[1], "cpu", 20, 30, 35),
        usage(HOURS[1], "memory", 60, 99, 99),
        usage("2026-12-31T23:00:00Z", "cpu", 60, 100, 100),
      ],
      "cpu",
      1,
      (hour) => (HOURS.includes(hour) ? 0 : undefined),
    );

    expect(line.averages).toEqual([15]);
    expect(line.peaks).toEqual([40]);
    expect(line.average).toBe(15);
  });

  it("reads the whole range by its samples and its highest peak, and the latest hour that has one", () => {
    const line = usageLine(
      [usage(HOURS[0], "cpu", 60, 10, 40), usage(HOURS[1], "cpu", 20, 30, 35)],
      "cpu",
      3,
      indexOf,
    );

    expect(line.average).toBe(15);
    expect(line.peak).toBe(40);
    expect(line.latest).toBe(30);
  });

  it("gives the latest hour, not the mean of the day it is in", () => {
    const line = usageLine(
      [usage(HOURS[1], "cpu", 60, 90, 90), usage(HOURS[0], "cpu", 60, 40, 40)],
      "cpu",
      1,
      () => 0,
    );

    expect(line.averages).toEqual([65]);
    expect(line.latest).toBe(90);
  });

  it("has nothing to say of a metric that was never sampled", () => {
    expect(usageLine([], "cpu", 2, indexOf)).toEqual({
      averages: [undefined, undefined],
      peaks: [undefined, undefined],
      average: undefined,
      peak: undefined,
      latest: undefined,
    });
  });
});

const history = {
  incidents: [
    { id: "boot", message: "起動した", from: HOURS[0], to: HOURS[0] },
    { id: "swap", message: "スワップ", from: "2026-12-01T00:00:00Z" },
    {
      id: "site",
      message: "応答しない",
      from: "2026-12-31T23:50:00Z",
      to: "2027-01-01T00:10:00Z",
    },
    {
      id: "disk-root",
      message: "ディスク",
      from: "2026-12-31T22:00:00Z",
      to: "2026-12-31T23:59:59Z",
    },
  ],
  siteChecks: [
    { hour: "2026-12-31T23:00:00Z", total: 12, failed: 12 },
    { hour: HOURS[0], total: 12, failed: 1 },
    { hour: HOURS[1], total: 3, failed: 0 },
  ],
};

describe("siteChecksIn", () => {
  it("adds up the checks of the hours on screen", () => {
    expect(siteChecksIn(history, indexOf)).toEqual({ total: 15, failed: 1 });
    expect(siteChecksIn(history, () => undefined)).toEqual({
      total: 0,
      failed: 0,
    });
  });
});

describe("incidentsBetween", () => {
  it("keeps what had not ended by the start, newest first", () => {
    expect(
      incidentsBetween(history, Date.parse(HOURS[0]), Date.parse(HOURS[1])).map(
        ({ id }) => id,
      ),
    ).toEqual(["boot", "site", "swap"]);
  });

  it("leaves out what began after the columns were read", () => {
    expect(
      incidentsBetween(
        history,
        Date.parse("2026-12-01T00:00:00Z"),
        Date.parse("2026-12-31T23:50:00Z"),
      ).map(({ id }) => id),
    ).toEqual(["site", "disk-root", "swap"]);
  });
});

describe("validMonitoring", () => {
  const valid = { hostUsage: [usage(HOURS[0], "cpu", 60, 10, 40)] };

  it("takes an answer with or without the monitor's history", () => {
    expect(validMonitoring(valid)).toBe(true);
    expect(validMonitoring({ ...valid, monitor: history })).toBe(true);
    expect(validMonitoring({ hostUsage: [] })).toBe(true);
  });

  it.each([
    ["no body", undefined],
    ["no usage", {}],
    [
      "a usage without a time",
      { hostUsage: [{ ...valid.hostUsage[0], hour: "soon" }] },
    ],
    [
      "a usage without a sample",
      { hostUsage: [{ ...valid.hostUsage[0], samples: 0 }] },
    ],
    [
      "a negative mean",
      { hostUsage: [{ ...valid.hostUsage[0], average: -1 }] },
    ],
    [
      "a peak that is not a number",
      { hostUsage: [{ ...valid.hostUsage[0], peak: "40" }] },
    ],
    ["a history that is null", { ...valid, monitor: null }],
    ["a history without checks", { ...valid, monitor: { incidents: [] } }],
    [
      "an incident without a message",
      {
        ...valid,
        monitor: {
          incidents: [{ id: "site", from: HOURS[0] }],
          siteChecks: [],
        },
      },
    ],
    [
      "an incident that ended at no time",
      {
        ...valid,
        monitor: {
          incidents: [
            { id: "site", message: "応答しない", from: HOURS[0], to: "later" },
          ],
          siteChecks: [],
        },
      },
    ],
    [
      "more failed checks than checks",
      {
        ...valid,
        monitor: {
          incidents: [],
          siteChecks: [{ hour: HOURS[0], total: 1, failed: 2 }],
        },
      },
    ],
  ])("refuses %s", (_, data) => {
    expect(validMonitoring(data as never)).toBe(false);
  });
});

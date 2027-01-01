import type { components } from "@/generated/api.ts";

export type MonitoringResponse = components["schemas"]["MonitoringResponse"];
export type MonitorHistory = components["schemas"]["MonitorHistory"];
export type MonitorIncident = components["schemas"]["MonitorIncident"];
type HostMetric = components["schemas"]["HostMetric"];
type HostUsage = components["schemas"]["HostUsage"];

/** The column that takes an hour in, as `rangeColumns` gives it. */
type IndexOf = (hour: string) => number | undefined;

function isTime(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isAmount(value: unknown, whole: boolean) {
  return (
    (whole ? Number.isSafeInteger(value) : Number.isFinite(value)) &&
    (value as number) >= 0
  );
}

export function validMonitoring(
  data: MonitoringResponse | undefined,
): data is MonitoringResponse {
  const monitor = data?.monitor;
  return (
    !!data &&
    Array.isArray(data.hostUsage) &&
    data.hostUsage.every(
      (usage) =>
        isTime(usage?.hour) &&
        typeof usage.metric === "string" &&
        isAmount(usage.samples, true) &&
        usage.samples > 0 &&
        isAmount(usage.average, false) &&
        isAmount(usage.peak, false),
    ) &&
    (monitor === undefined ||
      (Array.isArray(monitor?.incidents) &&
        Array.isArray(monitor.siteChecks) &&
        monitor.incidents.every(
          (incident) =>
            typeof incident?.id === "string" &&
            typeof incident.message === "string" &&
            isTime(incident.from) &&
            (incident.to === undefined || isTime(incident.to)),
        ) &&
        monitor.siteChecks.every(
          (checks) =>
            isTime(checks?.hour) &&
            isAmount(checks.total, true) &&
            isAmount(checks.failed, true) &&
            checks.failed <= checks.total,
        )))
  );
}

export interface UsageLine {
  /** Each column's mean in percent; undefined where no sample was taken. */
  averages: (number | undefined)[];
  /** Each column's highest sample. */
  peaks: (number | undefined)[];
  /** The mean and the highest sample of all columns together. */
  average: number | undefined;
  peak: number | undefined;
  /** The mean of the last hour that has a sample, also where a column is a day. */
  latest: number | undefined;
}

/** One metric over `columns` columns; a day's column weighs its hours by their samples. */
export function usageLine(
  hostUsage: readonly HostUsage[],
  metric: HostMetric,
  columns: number,
  indexOf: IndexOf,
): UsageLine {
  const samples = new Array<number>(columns).fill(0);
  const totals = new Array<number>(columns).fill(0);
  const peaks = new Array<number | undefined>(columns).fill(undefined);
  let latest: { at: number; average: number } | undefined;
  for (const usage of hostUsage) {
    if (usage.metric !== metric) {
      continue;
    }
    const index = indexOf(usage.hour);
    if (index !== undefined) {
      samples[index] += usage.samples;
      totals[index] += usage.average * usage.samples;
      peaks[index] = Math.max(peaks[index] ?? 0, usage.peak);
      const at = Date.parse(usage.hour);
      if (!latest || at >= latest.at) {
        latest = { at, average: usage.average };
      }
    }
  }
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  const averages = totals.map((total, index) =>
    samples[index] ? total / samples[index] : undefined,
  );
  const measured = peaks.filter((peak) => peak !== undefined);
  return {
    averages,
    peaks,
    average: sum(samples) ? sum(totals) / sum(samples) : undefined,
    peak: measured.length ? Math.max(...measured) : undefined,
    latest: latest?.average,
  };
}

/** The monitor's checks of the site in the hours that the columns take in. */
export function siteChecksIn({ siteChecks }: MonitorHistory, indexOf: IndexOf) {
  const shown = siteChecks.filter(({ hour }) => indexOf(hour) !== undefined);
  return {
    total: shown.reduce((sum, checks) => sum + checks.total, 0),
    failed: shown.reduce((sum, checks) => sum + checks.failed, 0),
  };
}

/**
 * The incidents that had not ended by `since` and had begun by `until`, newest first: those of the
 * time that the columns cover, whatever the monitor has recorded since.
 */
export function incidentsBetween(
  { incidents }: MonitorHistory,
  since: number,
  until: number,
) {
  return incidents
    .filter(
      ({ from, to }) =>
        Date.parse(from) <= until &&
        (to === undefined || Date.parse(to) >= since),
    )
    .toSorted((a, b) => Date.parse(b.from) - Date.parse(a.from));
}

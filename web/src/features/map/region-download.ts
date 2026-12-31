import {
  OFFLINE_REGIONS,
  type OfflineRegionId,
  RegionStoreUnavailableError,
  removeRegion,
  storeRegion,
} from "@/features/map/offline-region.ts";

const REGION_LOCK = "noodle-map:offline-region";

// Tabs share the stored region, so a save in one and a delete in another must not interleave.
function withRegionLock<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  return navigator.locks
    ? navigator.locks.request(REGION_LOCK, { signal }, task)
    : task();
}

export type RegionDownloadState =
  | { status: "idle" }
  | { status: "preparing"; regionId: OfflineRegionId }
  | {
      status: "downloading";
      regionId: OfflineRegionId;
      done: number;
      total: number;
    }
  | {
      status: "failed";
      regionId: OfflineRegionId;
      reason: "quota" | "unavailable" | "network";
    };

let downloadState: RegionDownloadState = { status: "idle" };
const listeners = new Set<() => void>();
let controller: AbortController | undefined;
let running: Promise<void> | undefined;

function setDownloadState(next: RegionDownloadState) {
  downloadState = next;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeRegionDownload(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export const regionDownloadState = () => downloadState;

function failureReason(error: unknown) {
  if (error instanceof DOMException && error.name === "QuotaExceededError") {
    return "quota";
  }
  if (error instanceof RegionStoreUnavailableError) {
    return "unavailable";
  }
  return "network";
}

/**
 * Saves `regionId` of `archive` on this device in place of any other region,
 * continuing a download stopped before. One download runs at a time; it goes on while the app stays open.
 */
export function saveRegion(archive: string, regionId: OfflineRegionId) {
  if (running) {
    return running;
  }
  const region = OFFLINE_REGIONS.find((r) => r.id === regionId);
  if (!region) {
    return Promise.resolve();
  }
  controller = new AbortController();
  const { signal } = controller;
  setDownloadState({ status: "preparing", regionId });
  running = (async () => {
    try {
      // Without this, iOS may clear script storage of a site left unused for a week.
      navigator.storage?.persist?.().catch(() => {});
      await withRegionLock(
        () =>
          storeRegion(archive, region, signal, (done, total) =>
            setDownloadState({ status: "downloading", regionId, done, total }),
          ),
        signal,
      );
      setDownloadState({ status: "idle" });
    } catch (error) {
      setDownloadState(
        signal.aborted
          ? { status: "idle" }
          : { status: "failed", regionId, reason: failureReason(error) },
      );
    } finally {
      controller = undefined;
      running = undefined;
    }
  })();
  return running;
}

export function cancelRegionDownload() {
  controller?.abort();
}

export async function deleteSavedRegion() {
  controller?.abort();
  // A batch still being written would land after the clear.
  await running;
  await withRegionLock(removeRegion);
  setDownloadState({ status: "idle" });
}

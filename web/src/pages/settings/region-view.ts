import {
  OFFLINE_REGIONS,
  type OfflineRegionId,
  type SavedRegion,
} from "@/features/map/offline-region.ts";
import type { RegionDownloadState } from "@/features/map/region-download.ts";

export const NONE = "none";
export type RegionChoice = OfflineRegionId | typeof NONE;

export type RegionAction =
  | { kind: "cancel" }
  | { kind: "delete" }
  | {
      kind: "save";
      regionId: OfflineRegionId;
      label: "保存する" | "続きを保存" | "保存し直す";
    };

export interface RegionView {
  selected: RegionChoice;
  busy: boolean;
  /** How far the download is while busy; null until that is known. */
  percent: number | null;
  status: string | null;
  action: RegionAction | null;
}

const FAILURE_MESSAGES: Record<
  Extract<RegionDownloadState, { status: "failed" }>["reason"],
  string
> = {
  quota: "端末の空き容量が足りないため、保存できませんでした。",
  unavailable: "このブラウザでは地図を保存できません。",
  network: "保存できませんでした。通信状況を確かめて、もう一度お試しください。",
};

export function megabytes(bytes: number) {
  const value = bytes / 1_000_000;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}MB`;
}

export const regionLabel = (id: OfflineRegionId) =>
  OFFLINE_REGIONS.find((r) => r.id === id)?.label ?? id;

/**
 * What the 地図の保存 section shows, from the running download, the region
 * saved on this device, the region the user picked (if any) and the current basemap.
 */
export function regionView(
  download: RegionDownloadState,
  saved: SavedRegion | null | undefined,
  choice: RegionChoice | undefined,
  archive: string,
): RegionView {
  const busy =
    download.status === "preparing" || download.status === "downloading";
  const selected = choice ?? (busy ? download.regionId : saved?.id) ?? NONE;
  if (busy) {
    const percent =
      download.status === "downloading" && download.total > 0
        ? Math.floor((download.done / download.total) * 100)
        : null;
    return {
      selected,
      busy,
      percent,
      status:
        download.status === "preparing"
          ? `${regionLabel(download.regionId)}の保存を準備しています`
          : `${regionLabel(download.regionId)}を保存しています(${percent ?? 0}%)`,
      action: { kind: "cancel" },
    };
  }
  const idle = { selected, busy, percent: null };
  const region = OFFLINE_REGIONS.find((r) => r.id === selected);
  if (!region) {
    return saved
      ? {
          ...idle,
          status: `保存している${regionLabel(saved.id)}の地図を削除します。`,
          action: { kind: "delete" },
        }
      : { ...idle, status: null, action: null };
  }
  // Saved for an older basemap, the tiles no longer match what the map asks for.
  const current = saved?.archive === archive ? saved : undefined;
  if (current?.id === region.id && current.complete) {
    return {
      ...idle,
      status: `保存済み(${megabytes(current.bytes)})`,
      action: null,
    };
  }
  const failed =
    download.status === "failed" && download.regionId === region.id
      ? FAILURE_MESSAGES[download.reason]
      : undefined;
  if (current?.id === region.id) {
    return {
      ...idle,
      status: failed ?? "途中まで保存しています。",
      action: { kind: "save", regionId: region.id, label: "続きを保存" },
    };
  }
  if (saved?.id === region.id) {
    return {
      ...idle,
      status: "地図が新しくなったため、保存し直してください。",
      action: { kind: "save", regionId: region.id, label: "保存し直す" },
    };
  }
  return {
    ...idle,
    status:
      failed ??
      (saved
        ? `保存している${regionLabel(saved.id)}の地図は削除します。`
        : null),
    action: { kind: "save", regionId: region.id, label: "保存する" },
  };
}

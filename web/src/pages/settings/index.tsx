import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import {
  type SegmentedOption,
  SegmentedPicker,
} from "@/components/segmented-picker.tsx";
import { Button } from "@/components/ui/button.tsx";
import { ProgressBar, ProgressRoot } from "@/components/ui/progress.tsx";
import { basemapArchiveUrl } from "@/features/map/basemap-archive.ts";
import {
  cancelRegionDownload,
  deleteSavedRegion,
  OFFLINE_REGIONS,
  type OfflineRegionId,
  readSavedRegion,
  type RegionDownloadState,
  regionDownloadState,
  saveRegion,
  subscribeRegionDownload,
} from "@/features/map/offline-region.ts";
import {
  clearViewedTiles,
  VIEWED_TILES_LIMIT_BYTES,
  viewedTilesBytes,
} from "@/features/map/tile-cache.ts";
import { BackToMapLink } from "@/features/search/search-navigation.tsx";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { toastError } from "@/utils/toast.ts";
import { Box, Heading } from "@chakra-ui/react";
import {
  type ReactNode,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import useSWR from "swr";

const SAVED_REGION_KEY = ["device", "offline-region"];
const VIEWED_BYTES_KEY = ["device", "viewed-tiles-bytes"];
const NONE = "none";
type RegionChoice = OfflineRegionId | typeof NONE;

const FAILURE_MESSAGES: Record<
  Extract<RegionDownloadState, { status: "failed" }>["reason"],
  string
> = {
  quota: "端末の空き容量が足りないため、保存できませんでした。",
  unavailable: "このブラウザでは地図を保存できません。",
  network: "保存できませんでした。通信状況を確かめて、もう一度お試しください。",
};

function megabytes(bytes: number) {
  const value = bytes / 1_000_000;
  return `${value < 10 ? value.toFixed(1) : Math.round(value)}MB`;
}

const regionLabel = (id: OfflineRegionId) =>
  OFFLINE_REGIONS.find((r) => r.id === id)?.label ?? id;

const REGION_OPTIONS: SegmentedOption<RegionChoice>[] = [
  { id: NONE, label: "保存しない" },
  ...OFFLINE_REGIONS.map((r) => ({
    id: r.id,
    label: `${r.label}(約${megabytes(r.approxBytes)})`,
  })),
];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Box as="section" display="flex" flexDirection="column" gap="12px">
      <Heading as="h2" fontSize="20px" color="nm.ink">
        {title}
      </Heading>
      {children}
    </Box>
  );
}

function OfflineRegionSection({ archive }: { archive: string }) {
  const download = useSyncExternalStore(
    subscribeRegionDownload,
    regionDownloadState,
  );
  const { data: saved, mutate } = useSWR(SAVED_REGION_KEY, readSavedRegion);
  useEffect(() => {
    void mutate();
  }, [download.status, mutate]);
  const [choice, setChoice] = useState<RegionChoice>();
  const busy =
    download.status === "preparing" || download.status === "downloading";
  const selected = choice ?? (busy ? download.regionId : saved?.id) ?? NONE;
  const region = OFFLINE_REGIONS.find((r) => r.id === selected);
  // Saved for an older basemap, the tiles no longer match what the map asks for.
  const current = saved?.archive === archive ? saved : undefined;

  let status: ReactNode = null;
  let action: ReactNode = null;
  if (busy) {
    const percent =
      download.status === "downloading" && download.total > 0
        ? Math.floor((download.done / download.total) * 100)
        : null;
    status = (
      <>
        <span>
          {download.status === "preparing"
            ? `${regionLabel(download.regionId)}の保存を準備しています`
            : `${regionLabel(download.regionId)}を保存しています(${percent ?? 0}%)`}
        </span>
        <ProgressRoot value={percent} size="sm" colorPalette="orange">
          <ProgressBar />
        </ProgressRoot>
      </>
    );
    action = (
      <Button size="sm" variant="outline" onClick={cancelRegionDownload}>
        中止
      </Button>
    );
  } else if (!region) {
    if (saved) {
      status = `保存している${regionLabel(saved.id)}の地図を削除します。`;
      action = (
        <LoadableButton
          size="sm"
          variant="outline"
          onClick={() =>
            deleteSavedRegion().then(
              () => mutate(),
              () => toastError({ title: "削除できませんでした" }),
            )
          }
        >
          削除する
        </LoadableButton>
      );
    }
  } else if (current?.id === region.id && current.complete) {
    status = `保存済み(${megabytes(current.bytes)})`;
  } else {
    const failed =
      download.status === "failed" && download.regionId === region.id
        ? FAILURE_MESSAGES[download.reason]
        : undefined;
    if (current?.id === region.id) {
      status = failed ?? "途中まで保存しています。";
    } else if (saved?.id === region.id) {
      status = "地図が新しくなったため、保存し直してください。";
    } else {
      status =
        failed ??
        (saved
          ? `保存している${regionLabel(saved.id)}の地図は削除します。`
          : null);
    }
    action = (
      <Button size="sm" onClick={() => void saveRegion(archive, region.id)}>
        {current?.id === region.id
          ? "続きを保存"
          : saved?.id === region.id
            ? "保存し直す"
            : "保存する"}
      </Button>
    );
  }

  return (
    <Section title="地図の保存">
      <p>
        選んだ地域の地図をこの端末に保存すると、電波の弱い場所や圏外でも地図を表示できます。Wi-Fiにつないで保存することをおすすめします。
      </p>
      <SegmentedPicker
        label="保存する地域"
        options={REGION_OPTIONS}
        value={selected}
        onChange={setChoice}
        disabled={busy}
      />
      {(status || action) && (
        <Box display="flex" flexDirection="column" gap="8px">
          {status && <Box color="nm.inkMuted">{status}</Box>}
          {action && <Box>{action}</Box>}
        </Box>
      )}
    </Section>
  );
}

function ViewedTilesSection() {
  const { data: bytes, mutate } = useSWR(VIEWED_BYTES_KEY, viewedTilesBytes);
  return (
    <Section title="表示した地図">
      <p>
        表示した地図は{megabytes(VIEWED_TILES_LIMIT_BYTES)}
        までこの端末に残し、次からは通信せずに表示します。上限を超えると、表示してから時間のたったものから消します。
      </p>
      <Box display="flex" alignItems="center" gap="12px">
        <span>
          使用中: {bytes === undefined ? "-" : megabytes(bytes)} /{" "}
          {megabytes(VIEWED_TILES_LIMIT_BYTES)}
        </span>
        <LoadableButton
          size="sm"
          variant="outline"
          disabled={!bytes}
          onClick={() =>
            clearViewedTiles().then(
              () => mutate(),
              () => toastError({ title: "消去できませんでした" }),
            )
          }
        >
          消去
        </LoadableButton>
      </Box>
    </Section>
  );
}

export default function SettingsPage() {
  useDocumentTitle("設定");
  const archive = basemapArchiveUrl();
  return (
    <ScrollPage
      size="narrow"
      contentProps={{
        display: "flex",
        flexDirection: "column",
        gap: "24px",
        fontSize: "14px",
        lineHeight: "1.8",
        color: "nm.ink",
      }}
    >
      <BackToMapLink />
      <Heading as="h1" fontFamily="display" fontSize="24px" color="nm.ink">
        設定
      </Heading>
      {archive ? (
        <>
          <OfflineRegionSection archive={archive} />
          <ViewedTilesSection />
        </>
      ) : (
        <p>この環境では地図を保存できません。</p>
      )}
    </ScrollPage>
  );
}

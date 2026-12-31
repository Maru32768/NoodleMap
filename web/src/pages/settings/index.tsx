import { ScrollPage } from "@/components/layout/scroll-page.tsx";
import { LoadableButton } from "@/components/loadable-button.tsx";
import {
  type SegmentedOption,
  SegmentedPicker,
} from "@/components/segmented-picker.tsx";
import { Button } from "@/components/ui/button.tsx";
import { ProgressBar, ProgressRoot } from "@/components/ui/progress.tsx";
import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import {
  promptInstall,
  SHARE_MENU_STEP,
  useHomeScreenWay,
} from "@/features/home-screen/home-screen.ts";
import { basemapArchiveUrl } from "@/features/map/basemap-archive.ts";
import {
  OFFLINE_REGIONS,
  readSavedRegion,
} from "@/features/map/offline-region.ts";
import {
  cancelRegionDownload,
  deleteSavedRegion,
  regionDownloadState,
  saveRegion,
  subscribeRegionDownload,
} from "@/features/map/region-download.ts";
import {
  clearViewedTiles,
  VIEWED_TILES_LIMIT_BYTES,
  viewedTilesBytes,
} from "@/features/map/tile-cache.ts";
import { BackToMapLink } from "@/features/search/search-navigation.tsx";
import {
  megabytes,
  NONE,
  type RegionChoice,
  regionView,
} from "@/pages/settings/region-view.ts";
import { useDocumentTitle } from "@/utils/document-title.ts";
import { LOGIN_PATH } from "@/utils/path.ts";
import { toastError } from "@/utils/toast.ts";
import { useIsPc } from "@/utils/use-is-pc.ts";
import { Box, Heading } from "@chakra-ui/react";
import {
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { useNavigate } from "react-router";
import useSWR from "swr";

const LOGIN_TAP_COUNT = 5;
const LOGIN_TAP_WINDOW_MS = 3_000;

const SAVED_REGION_KEY = ["device", "offline-region"];
const VIEWED_BYTES_KEY = ["device", "viewed-tiles-bytes"];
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

function HomeScreenNote() {
  const isPc = useIsPc();
  const way = useHomeScreenWay();
  if (isPc || !way) {
    return null;
  }
  return (
    <Box
      display="flex"
      flexDirection="column"
      alignItems="flex-start"
      gap="8px"
    >
      <p>
        ホーム画面に追加したアプリから保存すると、地図が消えにくくなります。
        {way === "share" &&
          `${SHARE_MENU_STEP}Safariで保存した地図は、アプリには引き継がれません。`}
      </p>
      {way === "prompt" && (
        <Button size="sm" variant="outline" onClick={promptInstall}>
          ホーム画面に追加
        </Button>
      )}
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
  const view = regionView(download, saved, choice, archive);
  const { action } = view;

  let button: ReactNode = null;
  if (action?.kind === "cancel") {
    button = (
      <Button size="sm" variant="outline" onClick={cancelRegionDownload}>
        中止
      </Button>
    );
  } else if (action?.kind === "delete") {
    button = (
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
  } else if (action?.kind === "save") {
    button = (
      <Button
        size="sm"
        onClick={() => void saveRegion(archive, action.regionId)}
      >
        {action.label}
      </Button>
    );
  }

  return (
    <Section title="地図の保存">
      <p>
        選んだ地域の地図をこの端末に保存すると、電波の弱い場所や圏外でも地図を表示できます。Wi-Fiにつないで保存することをおすすめします。
      </p>
      <HomeScreenNote />
      <SegmentedPicker
        label="保存する地域"
        options={REGION_OPTIONS}
        value={view.selected}
        onChange={setChoice}
        disabled={view.busy}
      />
      {(view.status || button) && (
        <Box display="flex" flexDirection="column" gap="8px">
          {view.status && (
            <Box color="nm.inkMuted">
              <span>{view.status}</span>
              {view.busy && (
                <ProgressRoot
                  value={view.percent}
                  size="sm"
                  colorPalette="orange"
                >
                  <ProgressBar />
                </ProgressRoot>
              )}
            </Box>
          )}
          {button && <Box>{button}</Box>}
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
  const currentUser = useCurrentUser();
  const navigate = useNavigate();
  const tapTimestampsRef = useRef<number[]>([]);

  const handleHeadingClick = () => {
    // Until /auth/me answers, a signed-in admin also reads as a guest.
    if (currentUser.type !== "guest" || currentUser.authPending) {
      return;
    }
    const now = Date.now();
    const recent = tapTimestampsRef.current.filter(
      (timestamp) => now - timestamp <= LOGIN_TAP_WINDOW_MS,
    );
    recent.push(now);
    if (recent.length >= LOGIN_TAP_COUNT) {
      tapTimestampsRef.current = [];
      void navigate(LOGIN_PATH);
      return;
    }
    tapTimestampsRef.current = recent;
  };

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
      <Heading
        as="h1"
        fontFamily="display"
        fontSize="24px"
        color="nm.ink"
        userSelect="none"
        onClick={handleHeadingClick}
      >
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

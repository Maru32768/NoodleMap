import type { SavedRegion } from "@/features/map/offline-region.ts";
import type { RegionDownloadState } from "@/features/map/region-download.ts";
import { describe, expect, it } from "vitest";
import { type RegionChoice, regionView } from "./region-view.ts";

const ARCHIVE = "https://tiles.example/v2.pmtiles";
const IDLE: RegionDownloadState = { status: "idle" };
const tokyo = (saved: Partial<SavedRegion> = {}): SavedRegion => ({
  id: "tokyo23",
  archive: ARCHIVE,
  complete: true,
  bytes: 23_000_000,
  ...saved,
});

describe("regionView", () => {
  it.each<{
    name: string;
    download?: RegionDownloadState;
    saved?: SavedRegion | null;
    choice?: RegionChoice;
    expected: Partial<ReturnType<typeof regionView>>;
  }>([
    {
      name: "a download being prepared shows its region, whatever is saved",
      download: { status: "preparing", regionId: "capital" },
      saved: tokyo(),
      expected: {
        selected: "capital",
        busy: true,
        percent: null,
        status: "1都3県の保存を準備しています",
        action: { kind: "cancel" },
      },
    },
    {
      name: "a download in progress shows how far it is",
      download: {
        status: "downloading",
        regionId: "tokyo23",
        done: 5,
        total: 20,
      },
      expected: {
        busy: true,
        percent: 25,
        status: "東京23区を保存しています(25%)",
      },
    },
    {
      name: "nothing to download yet counts as 0%",
      download: {
        status: "downloading",
        regionId: "tokyo23",
        done: 0,
        total: 0,
      },
      expected: { percent: null, status: "東京23区を保存しています(0%)" },
    },
    {
      name: "nothing saved and nothing picked offers nothing",
      saved: null,
      expected: { selected: "none", status: null, action: null },
    },
    {
      name: "picking 保存しない offers to delete the saved region",
      saved: tokyo(),
      choice: "none",
      expected: {
        status: "保存している東京23区の地図を削除します。",
        action: { kind: "delete" },
      },
    },
    {
      name: "a complete region of this basemap is selected and saved",
      saved: tokyo(),
      expected: {
        selected: "tokyo23",
        status: "保存済み(23MB)",
        action: null,
      },
    },
    {
      name: "a region stopped part way offers to continue",
      saved: tokyo({ complete: false }),
      expected: {
        status: "途中まで保存しています。",
        action: { kind: "save", regionId: "tokyo23", label: "続きを保存" },
      },
    },
    {
      name: "a region whose download failed says why",
      download: { status: "failed", regionId: "tokyo23", reason: "quota" },
      saved: tokyo({ complete: false }),
      expected: {
        status: "端末の空き容量が足りないため、保存できませんでした。",
      },
    },
    {
      name: "a region of an older basemap offers to save it again",
      saved: tokyo({ archive: "https://tiles.example/v1.pmtiles" }),
      expected: {
        status: "地図が新しくなったため、保存し直してください。",
        action: { kind: "save", regionId: "tokyo23", label: "保存し直す" },
      },
    },
    {
      name: "picking another region warns that the saved one goes",
      saved: tokyo(),
      choice: "kanto",
      expected: {
        selected: "kanto",
        status: "保存している東京23区の地図は削除します。",
        action: { kind: "save", regionId: "kanto", label: "保存する" },
      },
    },
    {
      name: "a failure of the picked region wins over that warning",
      download: { status: "failed", regionId: "kanto", reason: "network" },
      saved: tokyo(),
      choice: "kanto",
      expected: {
        status:
          "保存できませんでした。通信状況を確かめて、もう一度お試しください。",
      },
    },
    {
      name: "a failure of another region is not shown",
      download: { status: "failed", regionId: "capital", reason: "network" },
      saved: null,
      choice: "kanto",
      expected: {
        status: null,
        action: expect.objectContaining({ label: "保存する" }),
      },
    },
  ])("$name", ({ download = IDLE, saved, choice, expected }) => {
    expect(regionView(download, saved, choice, ARCHIVE)).toMatchObject(
      expected,
    );
  });
});

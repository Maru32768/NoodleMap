import { renderWithProviders } from "@/test/render.tsx";
import { writeKv } from "@/utils/device-store.ts";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "fake-indexeddb/auto";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import SettingsPage from "./index.tsx";

const ARCHIVE = "https://tiles.example/settings.pmtiles";

beforeEach(async () => {
  vi.stubEnv("VITE_BASEMAP_PMTILES_URL", ARCHIVE);
  await writeKv("offlineRegion", null);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function renderPage() {
  renderWithProviders(
    <MemoryRouter>
      <SettingsPage />
    </MemoryRouter>,
  );
}

it("offers a region to save and says it replaces the saved one", async () => {
  await writeKv("offlineRegion", {
    id: "tokyo23",
    archive: ARCHIVE,
    complete: true,
    bytes: 23_100_000,
  });
  renderPage();

  expect(await screen.findByText("保存済み(23MB)")).toBeVisible();
  expect(screen.getByRole("radio", { name: /東京23区/ })).toBeChecked();

  await userEvent.click(screen.getByRole("radio", { name: /1都3県/ }));

  expect(
    screen.getByText("保存している東京23区の地図は削除します。"),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "保存する" })).toBeEnabled();
});

it("asks to save again a region kept for an older basemap", async () => {
  await writeKv("offlineRegion", {
    id: "kanto",
    archive: "https://tiles.example/older.pmtiles",
    complete: true,
    bytes: 269_000_000,
  });
  renderPage();

  expect(
    await screen.findByText("地図が新しくなったため、保存し直してください。"),
  ).toBeVisible();
  expect(screen.getByRole("button", { name: "保存し直す" })).toBeVisible();
});

it("says the map cannot be saved without a basemap", () => {
  vi.stubEnv("VITE_BASEMAP_PMTILES_URL", "");
  renderPage();

  expect(screen.getByText("この環境では地図を保存できません。")).toBeVisible();
});

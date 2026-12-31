import {
  type CurrentUser,
  CurrentUserProvider,
  GUEST_USER,
  PENDING_GUEST_USER,
} from "@/features/auth/use-current-user.ts";
import { startHomeScreenHint } from "@/features/home-screen/home-screen.ts";
import { stubPcWidth } from "@/test/media.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { writeKv } from "@/utils/device-store.ts";
import { LOGIN_PATH, SETTINGS_PATH } from "@/utils/path.ts";
import { act, fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "fake-indexeddb/auto";
import { MemoryRouter, Route, Routes } from "react-router";
import { afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest";
import SettingsPage from "./index.tsx";

const ARCHIVE = "https://tiles.example/settings.pmtiles";

beforeAll(() => {
  startHomeScreenHint();
});

beforeEach(async () => {
  vi.stubEnv("VITE_BASEMAP_PMTILES_URL", ARCHIVE);
  await writeKv("offlineRegion", null);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  window.dispatchEvent(new Event("appinstalled"));
});

function renderPage(user: CurrentUser = GUEST_USER) {
  renderWithProviders(
    <CurrentUserProvider value={user}>
      <MemoryRouter initialEntries={[SETTINGS_PATH]}>
        <Routes>
          <Route path={SETTINGS_PATH} element={<SettingsPage />} />
          <Route path={LOGIN_PATH} element={<div>ログイン画面</div>} />
        </Routes>
      </MemoryRouter>
    </CurrentUserProvider>,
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

it("tells iPhone Safari how to keep the saved map from the home screen", async () => {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  );
  renderPage();

  expect(
    await screen.findByText(
      "ホーム画面に追加したアプリから保存すると、地図が消えにくくなります。共有メニューから｢ホーム画面に追加｣を選んでください。Safariで保存した地図は、アプリには引き継がれません。",
    ),
  ).toBeVisible();
});

it("opens the browser's install dialog from the saved map section", async () => {
  renderPage();
  expect(
    screen.queryByRole("button", { name: "ホーム画面に追加" }),
  ).not.toBeInTheDocument();

  const prompt = vi.fn(() => Promise.resolve());
  act(() => {
    window.dispatchEvent(
      Object.assign(new Event("beforeinstallprompt"), { prompt }),
    );
  });
  await userEvent.click(
    await screen.findByRole("button", { name: "ホーム画面に追加" }),
  );

  expect(prompt).toHaveBeenCalledTimes(1);
  expect(
    screen.queryByRole("button", { name: "ホーム画面に追加" }),
  ).not.toBeInTheDocument();
});

it("leaves the home screen out on a PC", async () => {
  stubPcWidth();
  renderPage();
  act(() => {
    window.dispatchEvent(
      Object.assign(new Event("beforeinstallprompt"), {
        prompt: () => Promise.resolve(),
      }),
    );
  });

  expect(
    await screen.findByText(/選んだ地域の地図をこの端末に保存すると/),
  ).toBeVisible();
  expect(screen.queryByText(/ホーム画面/)).not.toBeInTheDocument();
});

it("navigates to /login when a guest taps the 設定 heading 5 times within 3 seconds", () => {
  let now = 1_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  renderPage();

  const heading = screen.getByRole("heading", { level: 1, name: "設定" });
  expect(heading).toHaveStyle({ userSelect: "none" });

  for (const timestamp of [1_000, 1_500, 2_000, 3_000]) {
    now = timestamp;
    fireEvent.click(heading);
  }
  expect(screen.queryByText("ログイン画面")).not.toBeInTheDocument();

  now = 4_000;
  fireEvent.click(heading);
  expect(screen.getByText("ログイン画面")).toBeVisible();
});

it("does not navigate when the 5th tap arrives after the 3-second window", () => {
  let now = 1_000;
  vi.spyOn(Date, "now").mockImplementation(() => now);
  renderPage();

  const heading = screen.getByRole("heading", { level: 1, name: "設定" });
  for (const timestamp of [1_000, 1_200, 1_400, 1_600, 4_001]) {
    now = timestamp;
    fireEvent.click(heading);
  }
  expect(screen.queryByText("ログイン画面")).not.toBeInTheDocument();
  expect(heading).toBeVisible();
});

it("does nothing while the sign-in state is still being read", () => {
  vi.spyOn(Date, "now").mockReturnValue(1_000);
  renderPage(PENDING_GUEST_USER);

  const heading = screen.getByRole("heading", { level: 1, name: "設定" });
  for (let i = 0; i < 5; i++) {
    fireEvent.click(heading);
  }
  expect(screen.queryByText("ログイン画面")).not.toBeInTheDocument();
});

it.each(["admin", "normal"] as const)(
  "does nothing when a signed-in %s user taps the 設定 heading 5 times",
  (userType) => {
    vi.spyOn(Date, "now").mockReturnValue(1_000);
    renderPage({
      id: "00000000-0000-4000-8000-000000000001",
      email: "user@example.test",
      type: userType,
    });

    const heading = screen.getByRole("heading", { level: 1, name: "設定" });
    for (let i = 0; i < 5; i++) {
      fireEvent.click(heading);
    }
    expect(screen.queryByText("ログイン画面")).not.toBeInTheDocument();
    expect(heading).toBeVisible();
  },
);

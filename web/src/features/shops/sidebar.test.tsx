import { DEFAULT_FILTERS } from "@/features/search/search-state-storage.ts";
import type { SearchFilters } from "@/features/search/utils.ts";
import { ShopFilters, Sidebar } from "@/features/shops/sidebar.tsx";
import { makeShop, rankShops } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { VirtuosoMockContext } from "react-virtuoso";
import { describe, expect, it, vi } from "vitest";

function renderFilters(filters: Partial<SearchFilters>) {
  server.use(http.get("/api/v1/tags", () => HttpResponse.json({ tags: [] })));
  const onFilterChange = vi.fn();
  renderWithProviders(
    <ShopFilters
      filters={{ ...DEFAULT_FILTERS, ...filters }}
      onFilterChange={onFilterChange}
    />,
  );
  const group = screen.getByRole("group", { name: "気になる度" });
  const level = (label: string) =>
    within(group).getByRole("button", { name: `気になる度: ${label}` });
  const mealRecordChip = (name: string) => screen.getByRole("button", { name });
  return { onFilterChange, group, level, mealRecordChip };
}

describe("ShopFilters 気になる度", () => {
  it("offers the three levels, none pressed by default, without すべて", () => {
    const { group, level } = renderFilters({});
    expect(
      within(group)
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["ちょっと行きたい", "行きたい", "絶対行きたい"]);
    for (const name of ["ちょっと行きたい", "行きたい", "絶対行きたい"]) {
      expect(level(name)).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("presses the selected levels and toggles each independently", async () => {
    const { onFilterChange, level } = renderFilters({
      wishLevels: ["medium", "high"],
    });
    expect(level("ちょっと行きたい")).toHaveAttribute("aria-pressed", "false");
    expect(level("行きたい")).toHaveAttribute("aria-pressed", "true");
    expect(level("絶対行きたい")).toHaveAttribute("aria-pressed", "true");

    await userEvent.click(level("ちょっと行きたい"));
    expect(onFilterChange).toHaveBeenLastCalledWith("wishLevels", [
      "low",
      "medium",
      "high",
    ]);
    await userEvent.click(level("行きたい"));
    expect(onFilterChange).toHaveBeenLastCalledWith("wishLevels", ["high"]);
  });

  it("is disabled while the 気になる meal record filter is off", () => {
    const { group, level } = renderFilters({ wish: false });
    expect(group).toHaveAttribute("aria-disabled", "true");
    expect(level("行きたい")).toBeDisabled();
  });

  it("clears the levels when the 気になる meal record filter is turned off", async () => {
    const { onFilterChange, mealRecordChip } = renderFilters({
      wishLevels: ["high"],
    });
    await userEvent.click(mealRecordChip("気になる"));
    expect(onFilterChange).toHaveBeenCalledWith("wish", false);
    expect(onFilterChange).toHaveBeenCalledWith("wishLevels", []);
  });

  it("leaves the levels alone when the 気になる meal record filter is turned on", async () => {
    const { onFilterChange, mealRecordChip } = renderFilters({ wish: false });
    await userEvent.click(mealRecordChip("気になる"));
    expect(onFilterChange).toHaveBeenCalledWith("wish", true);
    expect(onFilterChange).not.toHaveBeenCalledWith(
      "wishLevels",
      expect.anything(),
    );
  });

  it("names the level toggles apart from the meal record chips", () => {
    const { mealRecordChip } = renderFilters({ eaten: true, wish: false });
    expect(mealRecordChip("食べた")).toHaveAttribute("aria-pressed", "true");
    expect(mealRecordChip("気になる")).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByRole("button", { name: "気になる度: 行きたい" }),
    ).toHaveTextContent("行きたい");
  });
});

describe("Sidebar quick lenses, viewport sync, and thumbnails", () => {
  it("renders shop thumbnail photos, toggles quick lenses, and toggles viewport sync", async () => {
    const onFilterChange = vi.fn();
    const onInViewportChange = vi.fn();
    const shop = makeShop({
      name: "麺笑巧真",
      rate: 90,
      mealRecordCount: 77,
      coverPhotoUrl: "https://img.example/full.jpg",
      coverThumbUrl: "https://img.example/thumb.jpg",
    });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
      http.get("/api/v1/tags", () => HttpResponse.json({ tags: [] })),
    );

    const { container } = renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 800, itemHeight: 100 }}
        >
          <Sidebar
            allShops={[shop]}
            sortedShops={rankShops([shop])}
            totalFilteredCount={10}
            inViewport
            onInViewportChange={onInViewportChange}
            query=""
            onQueryChange={vi.fn()}
            filters={DEFAULT_FILTERS}
            onFilterChange={onFilterChange}
            selectedId={null}
            onSelect={vi.fn()}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>,
    );

    expect(await screen.findByText("麺笑巧真")).toBeInTheDocument();
    const thumb = container.querySelector(
      'img[src="https://img.example/thumb.jpg"]',
    );
    expect(thumb).toBeInTheDocument();
    expect(thumb).toHaveAttribute("alt", "");
    expect(screen.getByText("推し90")).toBeInTheDocument();
    expect(screen.getByText("77件の記録")).toBeInTheDocument();

    const quickBar = screen.getByRole("group", {
      hidden: true,
      name: "クイックフィルター",
    });
    await userEvent.click(
      within(quickBar).getByRole("button", { hidden: true, name: "80+" }),
      { pointerEventsCheck: 0 },
    );
    expect(onFilterChange).toHaveBeenCalledWith("favMin", 80);

    await userEvent.click(
      screen.getByRole("button", { hidden: true, name: "この地図の範囲内" }),
      { pointerEventsCheck: 0 },
    );
    expect(onInViewportChange).toHaveBeenCalledWith(false);
  });

  it("shows each row's distance and, for matches off the map, one row that asks to show them", async () => {
    const onShowOutside = vi.fn();
    const shop = makeShop({ name: "中華そば 近所" });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
      http.get("/api/v1/tags", () => HttpResponse.json({ tags: [] })),
    );
    const sidebar = (outsideCount: number, distanceFromLocation: boolean) => (
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 800, itemHeight: 100 }}
        >
          <Sidebar
            allShops={[shop]}
            sortedShops={rankShops([shop], 1234)}
            distanceFromLocation={distanceFromLocation}
            outsideCount={outsideCount}
            onShowOutside={onShowOutside}
            inViewport
            onInViewportChange={vi.fn()}
            query="中華そば"
            onQueryChange={vi.fn()}
            filters={DEFAULT_FILTERS}
            onFilterChange={vi.fn()}
            selectedId={null}
            onSelect={vi.fn()}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>
    );

    const { rerender } = renderWithProviders(sidebar(3, false));

    expect(await screen.findByText("地図の中心から1.2km")).toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", {
        hidden: true,
        name: "地図の外に3件地図を動かして表示",
      }),
      { pointerEventsCheck: 0 },
    );
    expect(onShowOutside).toHaveBeenCalledOnce();

    rerender(sidebar(0, true));
    expect(screen.getByText("現在地から1.2km")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { hidden: true, name: /地図の外に/ }),
    ).toBeNull();
  });

  it("renders sidebar shop cards as keyboard-accessible buttons supporting Enter and Space", async () => {
    const onSelect = vi.fn();
    const first = makeShop({ name: "中華そば 壱" });
    const second = makeShop({ name: "つけ麺 弐" });
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [first, second] }),
      ),
      http.get("/api/v1/tags", () => HttpResponse.json({ tags: [] })),
    );

    const { container } = renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 800, itemHeight: 100 }}
        >
          <Sidebar
            allShops={[first, second]}
            sortedShops={rankShops([first, second])}
            query=""
            onQueryChange={vi.fn()}
            filters={DEFAULT_FILTERS}
            onFilterChange={vi.fn()}
            selectedId={first.id}
            onSelect={onSelect}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>,
    );

    // jsdom ignores media queries so Sidebar's `display={{ base: "none", md: "flex" }}` hides it.
    container.querySelector<HTMLElement>("aside")!.style.display = "flex";

    const firstCard = await screen.findByRole("button", {
      name: /中華そば 壱/,
    });
    const secondCard = screen.getByRole("button", {
      name: /つけ麺 弐/,
    });
    expect(firstCard.tagName).toBe("BUTTON");
    expect(firstCard).toHaveAttribute("type", "button");
    expect(firstCard).toHaveAttribute("aria-current", "true");
    expect(secondCard).not.toHaveAttribute("aria-current");
    expect(firstCard.querySelector("button, a")).toBeNull();

    firstCard.focus();
    expect(firstCard).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    expect(onSelect).toHaveBeenLastCalledWith(first.id);

    await userEvent.tab();
    expect(secondCard).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(onSelect).toHaveBeenLastCalledWith(second.id);
  });
});

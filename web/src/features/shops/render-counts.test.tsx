import { DEFAULT_FILTERS } from "@/features/search/search-state-storage.ts";
import { filterShops, type SearchFilters } from "@/features/search/utils.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { MobileSheet } from "@/features/shops/mobile-sheet.tsx";
import { Sidebar } from "@/features/shops/sidebar.tsx";
import { makeShop, makeTag, rankShops } from "@/test/fixtures.ts";
import {
  assertMounted,
  expectZeroRenders,
  installRenderProbe,
  measureRenders,
  mountedComponents,
} from "@/test/render-counts.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { act, fireEvent, screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { useCallback, useMemo, useState } from "react";
import { MemoryRouter } from "react-router";
import { VirtuosoMockContext } from "react-virtuoso";
import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";

const SAMPLE_TAGS = [
  makeTag({ label: "煮干し", slug: "niboshi", category: "ramen" }),
  makeTag({ label: "讃岐", slug: "sanuki", category: "udon" }),
];

const SAMPLE_SHOPS: Shop[] = [
  makeShop({ name: "中華そば 一番", tags: [SAMPLE_TAGS[0]] }),
  makeShop({ name: "煮干しラーメン 二番", tags: [SAMPLE_TAGS[0]] }),
  makeShop({
    name: "讃岐うどん 三番",
    category: "udon",
    tags: [SAMPLE_TAGS[1]],
  }),
  makeShop({ name: "家系ラーメン 四番" }),
  makeShop({ name: "つけ麺 五番" }),
];

function SidebarHarness() {
  const [query, setQuery] = useState("");
  const [filters, setFilters] = useState<SearchFilters>(DEFAULT_FILTERS);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const handleFilterChange = useCallback(
    <K extends keyof SearchFilters>(key: K, value: SearchFilters[K]) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const sortedShops = useMemo(
    () => rankShops(filterShops(SAMPLE_SHOPS, { query, filters })),
    [query, filters],
  );

  return (
    <MemoryRouter initialEntries={["/search"]}>
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 1000, itemHeight: 100 }}
      >
        <Sidebar
          allShops={SAMPLE_SHOPS}
          sortedShops={sortedShops}
          query={query}
          onQueryChange={setQuery}
          filters={filters}
          onFilterChange={handleFilterChange}
          selectedId={selectedId}
          onSelect={setSelectedId}
        />
      </VirtuosoMockContext.Provider>
    </MemoryRouter>
  );
}

describe("search component render-count contracts", () => {
  beforeEach(() => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: SAMPLE_SHOPS }),
      ),
      http.get("/api/v1/tags", () => HttpResponse.json({ tags: SAMPLE_TAGS })),
    );
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    return () => vi.unstubAllGlobals();
  });

  it("typing in SidebarSearchInput never re-renders ShopFilters", async () => {
    installRenderProbe();
    const { container } = renderWithProviders(<SidebarHarness />);
    await screen.findByText("中華そば 一番");
    assertMounted(container, [
      "Sidebar",
      "SidebarSearchInput",
      "ShopFilters",
      "ShopCard",
    ]);

    const input =
      screen.getByPlaceholderText("店名・読み・エリア・タグで検索...");
    const report = await measureRenders(() => {
      act(() => {
        fireEvent.change(input, { target: { value: "煮干し" } });
      });
    });

    expect(report.counts.SidebarSearchInput ?? 0).toBeGreaterThan(0);
    expectZeroRenders(report, ["ShopFilters"], "typing in SidebarSearchInput");
    expect(screen.getByText("煮干しラーメン 二番")).toBeInTheDocument();
  });

  it("selecting a ShopCard only re-renders the affected rows and never ShopFilters or SidebarSearchInput", async () => {
    installRenderProbe();
    const { container } = renderWithProviders(<SidebarHarness />);
    await screen.findByText("中華そば 一番");
    assertMounted(container, [
      "Sidebar",
      "SidebarSearchInput",
      "ShopFilters",
      "ShopCard",
    ]);

    const firstSelect = await measureRenders(() => {
      act(() => {
        fireEvent.click(screen.getByText("中華そば 一番"));
      });
    });
    expect(firstSelect.counts.ShopCard).toBe(1);
    expectZeroRenders(
      firstSelect,
      ["ShopFilters", "SidebarSearchInput"],
      "selecting first shop",
    );

    const secondSelect = await measureRenders(() => {
      act(() => {
        fireEvent.click(screen.getByText("讃岐うどん 三番"));
      });
    });
    expect(secondSelect.counts.ShopCard).toBe(2);
    expectZeroRenders(
      secondSelect,
      ["ShopFilters", "SidebarSearchInput"],
      "switching selected shop",
    );
  });

  it("MobileSheet skips mounting MobileListItem rows while initially collapsed", async () => {
    // An opening sheet polls `document` for up to 1 s, even once unmounted, which throws if jsdom is
    // torn down in the meantime.
    const intervals = vi.spyOn(globalThis, "setInterval");
    onTestFinished(() => {
      intervals.mock.results.forEach(({ value }) => clearInterval(value));
      intervals.mockRestore();
    });
    installRenderProbe();
    const { container } = renderWithProviders(
      <MemoryRouter initialEntries={["/search"]}>
        <VirtuosoMockContext.Provider
          value={{ viewportHeight: 800, itemHeight: 100 }}
        >
          <MobileSheet
            shop={undefined}
            sortedShops={rankShops(SAMPLE_SHOPS)}
            onAdminEdit={() => {}}
            onSelect={() => {}}
            onClose={() => {}}
          />
        </VirtuosoMockContext.Provider>
      </MemoryRouter>,
    );

    await screen.findByText(/件 \/ SHOPS/);
    const mounted = mountedComponents(container);
    expect(mounted.MobileSheet ?? 0).toBeGreaterThan(0);
    expect(mounted.MobileListItem ?? 0).toBe(0);
  });
});

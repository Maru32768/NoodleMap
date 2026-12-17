import { expect, test, uid } from "../../support/fixtures.ts";
import {
  assertMounted,
  expectZeroRenders,
  installRenderProbe,
  measureRenders,
  mountedComponents,
} from "../../support/render-counts.ts";

test.describe("desktop render-count contracts", () => {
  test("typing in SidebarSearchInput never re-renders ShopFilters and selecting a shop updates only affected ShopCards", async ({
    page,
    api,
  }) => {
    const id = uid();
    const first = await api.createShop({ name: `${id} 醤油一番` });
    const second = await api.createShop({ name: `${id} 塩二番` });
    await api.createShop({ name: `${id} 味噌三番` });

    await page.goto("/search");

    const sidebar = page.getByRole("complementary");
    const searchInput = sidebar.getByPlaceholder(
      "店名・読み・エリア・タグで検索...",
    );
    await searchInput.fill(id);
    await expect(sidebar.getByText(first.name, { exact: true })).toBeVisible();
    await expect(sidebar.getByText(second.name, { exact: true })).toBeVisible();
    await expect(page.locator(".maplibregl-map")).toBeVisible();

    await installRenderProbe(page);
    await assertMounted(page, [
      "SearchPage",
      "Sidebar",
      "SidebarSearchInput",
      "ShopFilters",
      "ShopCard",
      "Map",
    ]);

    const initialMounted = await mountedComponents(page);
    expect(initialMounted.MobileSearchBar ?? 0).toBe(0);
    expect(initialMounted.MobileSheet ?? 0).toBe(0);

    const typeReport = await measureRenders(page, async () => {
      await searchInput.fill(`${id} 醤油`);
      await expect(sidebar.getByText(/^1\s*件 \/ SHOPS/)).toBeVisible();
    });
    expect(typeReport.counts.SidebarSearchInput ?? 0).toBeGreaterThan(0);
    await expectZeroRenders(
      page,
      typeReport,
      ["ShopFilters"],
      "typing in desktop search input",
    );

    await searchInput.fill(id);
    await expect(sidebar.getByText(/^3\s*件 \/ SHOPS/)).toBeVisible();

    const selectFirst = await measureRenders(page, async () => {
      await sidebar.getByText(first.name, { exact: true }).click();
      await expect(page.getByRole("button", { name: "閉じる" })).toBeVisible();
    });
    expect(selectFirst.counts.ShopCard ?? 0).toBeGreaterThan(0);
    expect(selectFirst.counts.ShopCard ?? 0).toBeLessThanOrEqual(2);
    await expectZeroRenders(
      page,
      selectFirst,
      ["ShopFilters", "SidebarSearchInput"],
      "selecting a shop card",
    );

    const selectSecond = await measureRenders(page, async () => {
      await sidebar.getByText(second.name, { exact: true }).click();
      await expect(
        page.getByRole("heading", { name: second.name }),
      ).toBeVisible();
    });
    expect(selectSecond.counts.ShopCard ?? 0).toBeGreaterThan(0);
    expect(selectSecond.counts.ShopCard ?? 0).toBeLessThanOrEqual(2);
    await expectZeroRenders(
      page,
      selectSecond,
      ["ShopFilters", "SidebarSearchInput"],
      "switching selected shop card",
    );
  });
});

test.describe("mobile render-count contracts", () => {
  test.use({ viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true });

  test("mobile startup keeps desktop UI and collapsed list unmounted, and filter drawer toggles never re-render Map or MobileSheet", async ({
    page,
    api,
  }) => {
    const id = uid();
    await api.createShop({ name: `${id} 煮干しそば` });

    await page.goto("/search");

    const input = page
      .getByPlaceholder("店名・読み・エリア・タグで検索...")
      .filter({ visible: true });
    await expect(input).toBeVisible();
    await expect(
      page.getByText(/件 \/ SHOPS$/).filter({ visible: true }),
    ).toBeVisible();
    await expect(page.locator(".maplibregl-map")).toBeVisible();

    await installRenderProbe(page);
    await assertMounted(page, [
      "SearchPage",
      "MobileSearchBar",
      "MobileSheet",
      "Map",
    ]);

    const mounted = await mountedComponents(page);
    expect(mounted.Sidebar ?? 0).toBe(0);
    expect(mounted.DetailPanel ?? 0).toBe(0);
    expect(mounted.ShopFilters ?? 0).toBe(0);
    expect(mounted.MobileListItem ?? 0).toBe(0);

    const openDrawer = await measureRenders(page, async () => {
      await page.getByRole("button", { name: "フィルター" }).click();
      await expect(
        page.getByRole("dialog", { name: "フィルター" }),
      ).toBeVisible();
    });
    expect(openDrawer.counts.SearchPage ?? 0).toBeGreaterThan(0);
    await expectZeroRenders(
      page,
      openDrawer,
      ["Map", "MobileSearchBar", "MobileSheet"],
      "opening mobile filter drawer",
    );

    const closeDrawer = await measureRenders(page, async () => {
      await page.keyboard.press("Escape");
      await expect(
        page.getByRole("dialog", { name: "フィルター" }),
      ).toBeHidden();
    });
    expect(closeDrawer.counts.SearchPage ?? 0).toBeGreaterThan(0);
    await expectZeroRenders(
      page,
      closeDrawer,
      ["Map", "MobileSearchBar", "MobileSheet"],
      "closing mobile filter drawer",
    );
  });
});

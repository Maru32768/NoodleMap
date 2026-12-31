import { expect, test, uid } from "../../support/fixtures.ts";
import { exposeMap } from "../../support/map.ts";

// web/src/theme.ts: nm.bg and nm.paper, and the offline basemap's background.
const LIGHT = { bg: "rgb(244, 237, 224)", paper: "rgb(250, 246, 236)", map: "#f5efe6" };
const DARK = { bg: "rgb(29, 26, 22)", paper: "rgb(40, 36, 32)", map: "#1f1b17" };

test.use({ colorScheme: "dark" });

test("the search page follows the OS color scheme while it stays open, keeping the selection and the camera", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} 夜の中華そば` });
  await page.goto(`/search?shop=${shop.id}`);
  const heading = page.getByRole("heading", { name: shop.name });
  await expect(heading).toBeVisible();
  const sidebar = page.getByRole("complementary");
  const panel = page.locator('[data-map-cover="right"]');
  const background = (locator: typeof sidebar) => locator.evaluate((el) => getComputedStyle(el).backgroundColor);

  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  await expect.poll(() => background(page.locator("body"))).toBe(DARK.bg);
  await expect.poll(() => background(sidebar)).toBe(DARK.paper);
  await expect.poll(() => background(panel)).toBe(DARK.paper);
  await expect(heading).toHaveCSS("color", "rgb(239, 230, 214)");

  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  await exposeMap(page);
  // getFilter and getPaintProperty throw for a layer the style does not have yet, and expect.poll does not retry a callback that throws.
  const mapState = () =>
    page.evaluate((id) => {
      const map = (window as unknown as Record<string, any>).__testMap;
      const ready = Boolean(map.getLayer("shop-pins") && map.getLayer("shop-selected"));
      const pin = ready
        ? map.querySourceFeatures("shops").find((feature: any) => feature.properties.id === id)
        : undefined;
      return {
        background: map.getLayer("background") && map.getPaintProperty("background", "background-color"),
        selected: ready && JSON.stringify(map.getFilter("shop-selected")).includes(id),
        pinImage: pin !== undefined && map.hasImage(String(pin.properties.icon)),
        center: map.getCenter().toArray() as [number, number],
        zoom: map.getZoom() as number,
      };
    }, shop.id);
  const expectMap = async (background: string, camera?: { center: [number, number]; zoom: number }) => {
    await expect
      .poll(async () => {
        const state = await mapState();
        return { background: state.background, selected: state.selected, pinImage: state.pinImage };
      })
      .toEqual({ background, selected: true, pinImage: true });
    if (camera) {
      const state = await mapState();
      expect(state.zoom).toBe(camera.zoom);
      expect(state.center[0]).toBeCloseTo(camera.center[0], 6);
      expect(state.center[1]).toBeCloseTo(camera.center[1], 6);
    }
  };

  await expectMap(DARK.map);
  const camera = await mapState();

  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect.poll(() => background(page.locator("body"))).toBe(LIGHT.bg);
  await expect.poll(() => background(sidebar)).toBe(LIGHT.paper);
  await expectMap(LIGHT.map, camera);
  await expect(heading).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`shop=${shop.id}`));

  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(() => background(panel)).toBe(DARK.paper);
  await expectMap(DARK.map, camera);
});

test("a dark OS gets the dark ground from React's first commit", async ({ page }) => {
  await page.addInitScript(() => {
    // The observer runs before the browser paints the first commit, ahead of next-themes' effect.
    new MutationObserver((_, observer) => {
      if (document.getElementById("root")?.firstChild) {
        (window as unknown as Record<string, unknown>).__firstBodyBackground = getComputedStyle(
          document.body,
        ).backgroundColor;
        observer.disconnect();
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("/search");

  await expect
    .poll(() => page.evaluate(() => (window as unknown as Record<string, unknown>).__firstBodyBackground))
    .toBe(DARK.bg);
});

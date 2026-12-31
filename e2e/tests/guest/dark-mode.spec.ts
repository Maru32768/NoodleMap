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
  const mapState = () =>
    page.evaluate((id) => {
      const map = (window as unknown as Record<string, any>).__testMap;
      const pins = map.querySourceFeatures("shops");
      return {
        background: map.getPaintProperty("background", "background-color"),
        selected: JSON.stringify(map.getFilter("shop-selected")).includes(id),
        pinImage: pins.length > 0 && map.hasImage(String(pins[0].properties.icon)),
        center: map.getCenter().toArray(),
        zoom: map.getZoom(),
      };
    }, shop.id);
  await expect.poll(async () => (await mapState()).background).toBe(DARK.map);
  await expect.poll(async () => (await mapState()).pinImage).toBe(true);
  const before = await mapState();
  expect(before.selected).toBe(true);

  await page.emulateMedia({ colorScheme: "light" });
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  await expect.poll(() => background(page.locator("body"))).toBe(LIGHT.bg);
  await expect.poll(() => background(sidebar)).toBe(LIGHT.paper);
  await expect.poll(async () => (await mapState()).background).toBe(LIGHT.map);
  const after = await mapState();
  expect(after).toMatchObject({ selected: true, pinImage: true, zoom: before.zoom });
  expect(after.center[0]).toBeCloseTo(before.center[0], 6);
  expect(after.center[1]).toBeCloseTo(before.center[1], 6);
  await expect(heading).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`shop=${shop.id}`));

  await page.emulateMedia({ colorScheme: "dark" });
  await expect.poll(async () => (await mapState()).background).toBe(DARK.map);
  await expect.poll(() => background(panel)).toBe(DARK.paper);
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

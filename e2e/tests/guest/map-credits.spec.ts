import type { Page } from "@playwright/test";
import { MAP_ATTRIBUTION } from "../../../web/src/features/map/map-attribution.ts";
import { expect, test, uid } from "../../support/fixtures.ts";
import { exposeMap, nextFrames } from "../../support/map.ts";

async function showMapCredits(page: Page) {
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  await exposeMap(page);
  await page.evaluate(async (text) => {
    const map = (window as unknown as Record<string, any>).__testMap;
    if (!map.isStyleLoaded()) await map.once("idle");
    // The offline basemap has no sources. Match production attribution without requesting tiles.
    map.addSource("test-credits", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
      attribution: text,
    });
    map.addLayer({ id: "test-credits", type: "circle", source: "test-credits" });
  }, MAP_ATTRIBUTION);
}

for (const selected of [false, true]) {
  test(`map credits and location button stay usable across breakpoints (shop selected: ${selected})`, async ({
    page,
    api,
  }) => {
    const shop = selected ? await api.createShop({ name: `${uid()} 出典確認` }) : null;
    await page.goto(shop ? `/search?shop=${shop.id}` : "/search");
    await showMapCredits(page);
    for (const [width, height] of [
      [1440, 780],
      [1280, 780],
      [1279, 780],
      [1024, 360],
      [1023, 780],
      [768, 780],
      [767, 780],
      [320, 780],
      [320, 480],
      [320, 360],
      [320, 320],
      [480, 320],
      [568, 320],
      [568, 300],
      [640, 280],
      [667, 375],
      [768, 360],
      [768, 780],
    ] as const) {
      await page.setViewportSize({ width, height });
      await checkMapSpace(page, width, selected);
    }
    if (shop) {
      await page.locator("#root").getByRole("button", { name: "閉じる", exact: true }).click();
      await expect(page.getByRole("complementary")).toBeVisible();
      await checkMapSpace(page, 768, false);
    }
    // The credits were shown above, so a control re-added by a breakpoint change must not open over the legend.
    const attrib = page.locator(".maplibregl-ctrl-bottom-right .maplibregl-ctrl-attrib");
    await page.setViewportSize({ width: 1440, height: 780 });
    await expect(attrib).not.toHaveClass(/maplibregl-compact/);
    await page.setViewportSize({ width: 1279, height: 780 });
    await expect(attrib).toHaveClass(/maplibregl-compact/);
    await expect(attrib).not.toHaveClass(/maplibregl-compact-show/);
    await expect(page.getByRole("group", { name: "地図の凡例" })).toBeVisible();
  });
}

type Rect = { x: number; y: number; width: number; height: number };

function overlaps(a: Rect, b: Rect) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function checkMapSpace(page: Page, width: number, detail: boolean) {
  const mobile = width < 768;
  const sheet = page.locator('[data-mobile-sheet="container"]');
  const button = page.getByRole("button", { name: "Current location" });
  const credits = page.locator(
    `.maplibregl-ctrl-bottom-${mobile ? "left" : "right"} .maplibregl-ctrl-attrib`,
  );
  const panel = page
    .locator("#root")
    .getByRole("button", { name: "閉じる", exact: true })
    .locator("..");
  const sidebar = page.locator("aside");
  const legend = page.getByRole("group", { name: "地図の凡例" });
  const searchBar = page.getByRole("button", { name: "フィルター", exact: true }).locator("..");
  if (mobile) {
    await expect(sheet).toBeVisible();
    await expect(searchBar).toBeVisible();
    await expect(sidebar).toHaveCount(0);
  } else {
    await expect(sheet).toHaveCount(0);
    await expect(sidebar).toBeAttached();
    if (!detail || width >= 1024) await expect(sidebar).toBeVisible();
    if (detail) await expect(panel).toBeVisible();
  }
  await expect(credits).toBeVisible();
  // Chromium serializes translucent sRGB colors as rgba(). Pins must not show through the text.
  await expect(credits).toHaveCSS("background-color", /^rgb\(/);
  const link = credits.getByRole("link", { name: "国土地理院" });
  await expect(credits.locator("a")).toHaveCount(4);
  const compact = await credits.evaluate((el) => el.classList.contains("maplibregl-compact"));
  // Opened compact credits replace the legend on PC, so the closed state is checked against the legend.
  for (const open of !mobile && compact ? [false, true] : [true]) {
    if ((await link.isVisible()) !== open) await credits.locator("summary").click();
    await expect(link).toBeVisible({ visible: open });
    if (!mobile) await expect(legend).toBeVisible({ visible: !(compact && open) });
    await nextFrames(page, 2);
    await checkBoxes();
  }
  for (const source of await credits.getByRole("link").all()) {
    await source.click({ trial: true });
  }
  await button.click({ trial: true });
  if (mobile) await searchBar.getByRole("button", { name: "フィルター" }).click({ trial: true });

  async function checkBoxes() {
    await expect
      .poll(
        async () => {
          const info = (await credits.boundingBox())!;
          const fly = (await button.boundingBox())!;
          const right = !mobile && detail ? (await panel.boundingBox())!.x : width;
          const left = (await sidebar.isVisible()) ? (await sidebar.boundingBox())!.width : 0;
          const bottom = mobile ? (await sheet.boundingBox())!.y : page.viewportSize()!.height;
          const boxes: [string, Rect][] = [
            ["credits", info],
            ["location", fly],
          ];
          if (mobile) boxes.push(["search", (await searchBar.boundingBox())!]);
          else if (await legend.isVisible()) boxes.push(["legend", (await legend.boundingBox())!]);
          const issues: string[] = [];
          if (!mobile && info.y + info.height < page.viewportSize()!.height / 2) {
            issues.push("credits left the bottom of the map");
          }
          if (
            mobile &&
            (await credits
              .locator(".maplibregl-ctrl-attrib-inner")
              .evaluate((el) => el.scrollHeight > el.clientHeight + 1))
          ) {
            issues.push("attribution text clipped");
          }
          for (const [index, [name, box]] of boxes.entries()) {
            if (
              box.x < left - 1 ||
              box.x + box.width > right + 1 ||
              box.y < 0 ||
              box.y + box.height > bottom + 1
            ) {
              issues.push(`${name}: ${JSON.stringify({ box, left, right, bottom })}`);
            }
            for (const [other, rect] of boxes.slice(index + 1)) {
              if (overlaps(box, rect)) issues.push(`${name} overlaps ${other}`);
            }
          }
          return issues;
        },
        { message: `map controls at ${width}×${page.viewportSize()!.height}` },
      )
      .toEqual([]);
  }
}

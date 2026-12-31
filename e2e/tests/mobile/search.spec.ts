import { readFile } from "node:fs/promises";
import { ADMIN_STATE } from "../../support/env.ts";
import { expect, test, uid } from "../../support/fixtures.ts";
import {
  exposeMap,
  nextFrames,
  pauseMapClock,
  readSavedView,
} from "../../support/map.ts";
import { waitForSheetPeek } from "../../support/mobile-sheet.ts";

test("a partial catalog still lets a guest open a valid shop from the sheet", async ({ page, api }) => {
  const shop = await api.createShop({ name: `${uid()} 一覧から開く店` });
  await page.route("**/api/v1/shops", (route) =>
    route.fulfill({ json: { shops: [null, shop] } }),
  );
  await page.goto("/search?from=shared#menu");
  const sheet = page.getByRole("region", { name: "店舗一覧" });
  await expect(sheet.getByRole("alert")).toContainText("HTTP 200 · INVALID_RESPONSE");
  await sheet.getByRole("button", { name: "パネルを広げる" }).click();
  await page.getByPlaceholder("店名・読み・エリア・タグで検索...").filter({ visible: true }).fill(shop.name);
  const row = sheet.getByText(shop.name, { exact: true });
  await expect(row).toBeInViewport();
  await row.click();
  await expect(page.getByRole("region", { name: shop.name })).toBeVisible();
  await expect(page).toHaveURL(`/search?from=shared&shop=${shop.id}#menu`);
});

test("guest searches, filters and opens a shop from the mobile sheet", async ({
  page,
  api,
}) => {
  const id = uid();
  const ramen = await api.createShop({
    name: `${id} 煮干しそば`,
    eaten: true,
    rate: 60,
  });
  const udon = await api.createShop({
    name: `${id} 釜玉うどん`,
    category: "udon",
  });

  await page.goto("/search");
  await expect(page.getByRole("complementary")).toBeHidden();

  const countLabel = (n: number) =>
    page.getByText(new RegExp(`^${n}\\s*件 / SHOPS$`));
  await page
    .getByPlaceholder("店名・読み・エリア・タグで検索...")
    .filter({ visible: true })
    .fill(id);
  await expect(countLabel(2)).toBeVisible();

  await page.getByRole("button", { name: "フィルター" }).click();
  const filters = page.getByRole("dialog", { name: "フィルター" });
  await expect(filters.getByRole("group", { name: "地図の凡例" })).toBeVisible();
  const clearFilters = filters.getByRole("button", { name: "条件をクリア" });
  await expect(clearFilters).toHaveAttribute("aria-disabled", "true");
  await filters.getByRole("button", { name: "うどん", exact: true }).click();
  await expect(clearFilters).toHaveAttribute("aria-disabled", "false");
  await page.keyboard.press("Escape");
  await expect(filters).toBeHidden();
  await expect(countLabel(1)).toBeVisible();
  await expect(page.getByRole("button", { name: "フィルター(1件適用中)" })).toBeVisible();

  // The sheet rests at a peek height; drag its handle up to reveal the list.
  const handle = await countLabel(1).boundingBox();
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y);
  await page.mouse.down();
  await page.mouse.move(handle!.x + handle!.width / 2, 120, { steps: 10 });
  await page.mouse.up();

  const sheetBottom = async () => {
    const bounds = await page
      .locator('[data-mobile-sheet="container"]')
      .boundingBox();
    return bounds === null ? 0 : bounds.y + bounds.height;
  };
  await expect.poll(sheetBottom).toBeCloseTo(page.viewportSize()!.height, 0);

  await page.getByText(ramen.name, { exact: true }).click();
  await expect(page.getByRole("button", { name: "閉じる" })).toBeVisible();
  await waitForSheetPeek(page);
  await expect(page.getByText(udon.name)).toHaveCount(0);
});

test("guest opens a shared shop URL in the mobile sheet", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} 共有まぜそば` });

  await page.goto(`/search?shop=${shop.id}`);
  // The desktop detail panel is in the DOM too, hidden by a media query.
  await expect(
    page.getByText(shop.name, { exact: true }).filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "閉じる" })).toBeVisible();
});

test("guest scrolls details without dismissal and pulls down from the top", async ({
  page,
  api,
}, testInfo) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { get: () => "iPhone" });
    Object.defineProperty(navigator, "userAgentData", { get: () => undefined });
  });
  const shop = await api.createShop({
    name: `${uid()} 訪問履歴のある店舗`,
    address: "東京都新宿区新宿１丁目１６−１０ カテリーナ・ネオハイツ 103",
    eaten: true,
    rate: 85,
  });
  await api.updateShop(shop, {
    links: Array.from({ length: 10 }, (_, i) => ({
      type: "other",
      url: `https://example.com/shop/${i}`,
      label: `店舗リンク ${i + 1} の詳しい情報を確認する`,
    })),
  });

  for (const height of [640, 844]) {
    await page.emulateMedia({
      reducedMotion: height === 844 ? "reduce" : "no-preference",
    });
    await page.setViewportSize({ width: 390, height });
    await page.goto(`/search?shop=${shop.id}`);
    const header = page.locator('[data-mobile-sheet="header"]');
    await expect(header).toBeVisible();
    const scroller = page.locator('[data-mobile-sheet="scroller"]');
    const share = scroller.getByRole("button", { name: "共有" });
    // Reachable at the peek, without lifting or scrolling the sheet.
    const footer = page.getByRole("navigation", { name: "メインメニュー" });
    await waitForSheetPeek(page);
    const shareBox = (await share.boundingBox())!;
    expect(shareBox.y + shareBox.height).toBeLessThanOrEqual(
      (await footer.boundingBox())!.y,
    );
    await page.screenshot({
      path: testInfo.outputPath(`peek-${height}.png`),
    });
    const handle = await header.boundingBox();
    expect(handle).not.toBeNull();
    await page.mouse.move(195, handle!.y + handle!.height / 2);
    await page.mouse.down();
    await page.mouse.move(195, height * 0.12, { steps: 30 });
    await page.mouse.up();

    await expect(share).toBeVisible();
    await expect(scroller).toHaveCSS("overflow-y", "auto");
    await expect
      .poll(async () => {
        const bounds = await page
          .locator('[data-mobile-sheet="container"]')
          .boundingBox();
        return bounds === null ? 0 : bounds.y + bounds.height;
      })
      .toBeCloseTo(height, 0);
    const mealRecords = scroller.getByRole("list", { name: "食べた記録" });
    await expect
      .poll(async () => {
        await scroller.evaluate((el) => {
          el.scrollTop = el.scrollHeight;
        });
        const bounds = await mealRecords.boundingBox();
        return bounds !== null && bounds.y + bounds.height <= height;
      })
      .toBe(true);
    // The address is the sheet's way to Google Maps: in the header and in the ADDRESS row.
    const addresses = scroller.getByRole("link", { name: shop.address });
    await expect(addresses).toHaveCount(2);
    for (const address of await addresses.all()) {
      await expect(address).toHaveAttribute(
        "href",
        /^https:\/\/www\.google\.com\/maps\/search\//,
      );
    }
    await page.screenshot({
      path: testInfo.outputPath(`details-${height}.png`),
    });

    const touch = await page.context().newCDPSession(page);
    const swipe = async (positions: number[]) => {
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchStart",
        touchPoints: [{ x: 375, y: positions[0], id: 1 }],
      });
      for (const y of positions.slice(1)) {
        await touch.send("Input.dispatchTouchEvent", {
          type: "touchMove",
          touchPoints: [{ x: 375, y, id: 1 }],
        });
        await page.evaluate(
          () =>
            new Promise<void>((resolve) => {
              requestAnimationFrame(() => resolve());
            }),
        );
      }
      await touch.send("Input.dispatchTouchEvent", {
        type: "touchEnd",
        touchPoints: [],
      });
    };

    const expandedTop = (await header.boundingBox())!.y;
    await swipe([
      250, 270, 290, 310, 330, 350, 370, 390, 410, 430, 410, 390, 370, 350, 330,
    ]);
    await expect(share).toBeVisible();
    await expect
      .poll(async () => (await header.boundingBox())?.y)
      .toBeCloseTo(expandedTop, 0);

    const scrollStart = await scroller.evaluate((el) => el.scrollTop);
    await swipe([500, 480, 460, 440, 420, 400, 380, 360, 340, 320, 300]);
    await expect
      .poll(() => scroller.evaluate((el) => el.scrollTop))
      .toBeGreaterThan(scrollStart);
    await expect(share).toBeVisible();

    await scroller.evaluate((el) => {
      el.scrollTop = 0;
    });
    await expect(scroller).toHaveCSS("touch-action", "pan-down");
    const boundaryGestures = await scroller.evaluate((el) => {
      const target = el.firstElementChild;
      if (!target) throw new Error("Shop detail content is missing");
      const dispatch = (type: string, y: number) => {
        const touch = new Touch({
          identifier: 1,
          target,
          pageX: 375,
          pageY: y,
        });
        return target.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: type === "touchend" ? [] : [touch],
            changedTouches: [touch],
          }),
        );
      };
      dispatch("touchstart", 250);
      const downwardScrollAllowed = dispatch("touchmove", 270);
      dispatch("touchend", 270);
      dispatch("touchstart", 250);
      const upwardScrollAllowed = dispatch("touchmove", 230);
      dispatch("touchend", 230);
      return { downwardScrollAllowed, upwardScrollAllowed };
    });
    expect(boundaryGestures).toEqual({
      downwardScrollAllowed: false,
      upwardScrollAllowed: true,
    });
    const sheet = page.locator('[data-mobile-sheet="container"]');
    await swipe([
      250, 270, 290, 310, 330, 350, 370, 390, 410, 430, 450, 470, 490, 510, 530,
      550,
    ]);
    if (height === 844) {
      await expect(sheet).toHaveAttribute("data-detent", "half");
      await expect
        .poll(() => sheet.evaluate((el) => el.getAnimations().length))
        .toBe(0);
      await expect
        .poll(async () => (await header.boundingBox())?.y ?? 0)
        .toBeGreaterThan(height * 0.45);
      await expect(share).toBeInViewport({ ratio: 1 });
      await expect(mealRecords).not.toBeInViewport();
      await sheet.evaluate((el) => {
        const orig = el.animate.bind(el);
        (
          window as unknown as {
            __sheetReducedMotionAnim?: {
              keyframeCount: number;
              duration: number;
              startTransform: string;
              endTransform: string;
            } | null;
          }
        ).__sheetReducedMotionAnim = null;
        el.animate = ((
          keyframes: Keyframe[] | PropertyIndexedKeyframes | null,
          options?: number | KeyframeAnimationOptions,
        ) => {
          if (Array.isArray(keyframes) && keyframes.length > 0) {
            const duration =
              typeof options === "number"
                ? options
                : Number(options?.duration ?? 0);
            (
              window as unknown as {
                __sheetReducedMotionAnim?: {
                  keyframeCount: number;
                  duration: number;
                  startTransform: string;
                  endTransform: string;
                };
              }
            ).__sheetReducedMotionAnim = {
              keyframeCount: keyframes.length,
              duration,
              startTransform: String(keyframes[0]?.transform ?? ""),
              endTransform: String(
                keyframes[keyframes.length - 1]?.transform ?? "",
              ),
            };
          }
          return orig(keyframes, options);
        }) as typeof el.animate;
      });
      const halfY = (await header.boundingBox())!.y;
      await swipe([halfY + 40, halfY + 80, halfY + 130, halfY + 180]);
      // Record-at-call avoids real-time race conditions on slow CI runners while
      // proving prefers-reduced-motion still runs a multi-frame compositor glide.
      const recordedAnim = await page.evaluate(
        () =>
          (
            window as unknown as {
              __sheetReducedMotionAnim?: {
                keyframeCount: number;
                duration: number;
                startTransform: string;
                endTransform: string;
              } | null;
            }
          ).__sheetReducedMotionAnim ?? null,
      );
      expect(recordedAnim).not.toBeNull();
      expect(recordedAnim!.keyframeCount).toBeGreaterThan(10);
      expect(recordedAnim!.duration).toBeGreaterThan(100);
      expect(recordedAnim!.startTransform).not.toBe(recordedAnim!.endTransform);
    }
    await expect(sheet).toHaveAttribute("data-detent", "peek");
    await expect
      .poll(async () => (await header.boundingBox())?.y ?? 0)
      .toBeGreaterThan(height * 0.7);
    await expect(share).toBeInViewport({ ratio: 1 });
    await expect(mealRecords).not.toBeInViewport();

    // Grabbing the sheet while its snap animation still runs leaves it collapsed.
    let previousY: number | undefined;
    await expect
      .poll(
        async () => {
          const y = (await header.boundingBox())?.y;
          const settled = y !== undefined && y === previousY;
          previousY = y;
          return settled;
        },
        { intervals: [100] },
      )
      .toBe(true);
    const collapsed = await header.boundingBox();
    await page.mouse.move(195, collapsed!.y + collapsed!.height / 2);
    await page.mouse.down();
    await page.mouse.move(195, 35, { steps: 30 });
    await page.mouse.up();
    await expect(scroller).toHaveCSS("overflow-y", "auto");
    await expect
      .poll(async () => (await header.boundingBox())?.y ?? height)
      .toBeLessThan(height * 0.1);
    await expect(share).toBeAttached();
    await touch.detach();
  }
});

test("a shop opened from a 食べた記録 album tile lifts the sheet to its peek", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} アルバムの店` });
  // Dated tomorrow, the latest day the server takes, so it leads the newest-first album
  // even after other tests saved records dated today.
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);
  await api.addMealRecord({ shopIds: [shop.id], eatenOn: tomorrow });

  await page.goto("/search");
  await expect(
    page.getByText(/件 \/ SHOPS$/).filter({ visible: true }),
  ).toBeVisible();
  // The sheet stays mounted, hidden, while the album is shown.
  await page
    .getByRole("navigation", { name: "メインメニュー" })
    .getByRole("link", { name: "食べた記録" })
    .click();
  await page.getByRole("button", { name: shop.name, exact: true }).click();
  await page.getByRole("link", { name: shop.name, exact: true }).click();

  await expect(page).toHaveURL(new RegExp(`shop=${shop.id}`));
  // Collapsed shows 56px over the 56px footer; the peek is about 190px.
  const sheet = page.locator('[data-mobile-sheet="container"]');
  await expect
    .poll(
      async () =>
        page.viewportSize()!.height -
        ((await sheet.boundingBox())?.y ?? page.viewportSize()!.height),
    )
    .toBeGreaterThan(150);
});

test("guest long-presses a shop name in the mobile sheet to copy it", async ({
  page,
  context,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} モバイルコピー店` });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await page.goto(`/search?shop=${shop.id}`);
  const heading = page
    .locator('[data-mobile-sheet="container"]')
    .getByRole("heading", { name: shop.name });
  await expect(heading).toBeVisible();
  const box = await heading.boundingBox();
  expect(box).not.toBeNull();
  const x = Math.round(box!.x + box!.width / 2);
  const y = Math.round(box!.y + box!.height / 2);

  // Real touch pointer events: Chromium copies while the finger is still down.
  const cdp = await context.newCDPSession(page);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x, y }],
  });
  await expect(page.getByText("店名をコピーしました")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    shop.name,
  );
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await cdp.detach();

  await expect(page.getByText("店名をコピーしました")).toHaveCount(1);
});

test("map restores double tap after catching a glide while holding the sheet", async ({
  page,
  context,
}) => {
  await page.clock.install();
  await page.goto("/search");
  await expect(page.locator(".maplibregl-canvas")).toBeVisible();
  await expect(page.getByText(/件 \/ SHOPS$/).filter({ visible: true })).toBeVisible();
  const header = page.locator('[data-mobile-sheet="header"]');
  await expect(header).toBeVisible();
  await nextFrames(page, 6);
  await exposeMap(page);
  const clock = await pauseMapClock(page);
  const sheet = await header.boundingBox();
  const x = Math.round(page.viewportSize()!.width / 2);
  const y = Math.round(page.viewportSize()!.height / 3);
  const onMap = { x, y, id: 1 };
  const onSheet = { x, y: Math.round(sheet!.y + 12), id: 2 };
  const zoomEnabled = () =>
    page.evaluate(() => {
      const map = (window as unknown as Record<string, any>).__testMap;
      return map.doubleClickZoom.isEnabled() as boolean;
    });
  const cdp = await context.newCDPSession(page);
  const touch = (
    type: "touchStart" | "touchMove" | "touchEnd",
    ...touchPoints: (typeof onMap)[]
  ) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints });

  expect(await zoomEnabled()).toBe(true);
  await touch("touchStart", { ...onMap, x: x + 120 });
  for (const next of [x, x - 120]) {
    await touch("touchMove", { ...onMap, x: next });
    await clock.frames(1);
  }
  await touch("touchEnd");
  await clock.frames(2);

  await touch("touchStart", onMap);
  expect(await zoomEnabled()).toBe(false);
  await touch("touchStart", onMap, onSheet);
  await touch("touchEnd", onMap);
  expect(await zoomEnabled()).toBe(true);
  await touch("touchEnd");
  await clock.settle();
  await expect(page).toHaveURL(/\/search$/);
});

test("map swipe glides with Google Maps-like inertia, stops on hold, and catches mid-glide without accidental pin selection", async ({
  page,
  context,
  api,
}, testInfo) => {
  const id = uid();
  // Overlapping horizontal strip of 38px-wide pins (~32.6px apart at zoom 13) so any
  // tap along the center latitude within [0..1450px] East lands directly on a shop pin.
  for (let i = 0; i < 45; i++) {
    await api.createShop({
      name: `${id} 慣性テスト店${i}`,
      lat: 35.6895315,
      lng: 139.7005 + i * 0.0028,
    });
  }

  await page.clock.install();
  await page.goto("/search");
  const input = page
    .getByPlaceholder("店名・読み・エリア・タグで検索...")
    .filter({ visible: true });
  await input.fill(id);
  // この地図の範囲内 lists the strip's visible part, and the button beside the count has the rest.
  const listed = page.getByText(/^\d+\s*件$/).filter({ visible: true });
  const offMap = page.getByRole("button", { name: /^地図の外に\d+件/ });
  await expect
    .poll(async () => {
      if (!(await listed.isVisible()) || !(await offMap.isVisible())) return null;
      const shown = Number((await listed.textContent())!.match(/^\d+/)![0]);
      const rest = Number((await offMap.textContent())!.match(/地図の外に(\d+)件/)![1]);
      return shown + rest;
    })
    .toBe(45);

  const canvas = page.locator(".maplibregl-canvas");
  await expect(canvas).toBeVisible();

  const readSavedLng = async () => (await readSavedView(page))?.lng ?? null;

  // Wait for pins to finish decoding and rendering on the WebGL canvas.
  await nextFrames(page, 6);
  const clock = await pauseMapClock(page);

  const viewport = page.viewportSize()!;
  const centerX = Math.round(viewport.width / 2);
  const pinHitY = Math.round(viewport.height / 2) - 18;
  const swipeY = Math.round(viewport.height / 2) - 90;

  const cdp = await context.newCDPSession(page);
  const swipeHorizontal = async (
    fromX: number,
    toX: number,
    holdBeforeReleaseMs: number,
  ) => {
    const steps = 2;
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: fromX, y: swipeY, id: 1 }],
    });
    for (let i = 1; i <= steps; i++) {
      const x = Math.round(fromX + ((toX - fromX) * i) / steps);
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y: swipeY, id: 1 }],
      });
      await clock.frames(1);
    }
    await clock.hold(holdBeforeReleaseMs);
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  };

  const startLng = 139.700492;

  // 1. Drag 240 px left + stationary hold (>= 115 ms) stops dead with zero glide
  // (~0.0206 deg at zoom 13; an upper bound ensures no extra coasting occurred).
  await swipeHorizontal(330, 90, 150);
  await clock.settle();
  await expect
    .poll(async () => ((await readSavedLng()) ?? startLng) - startLng)
    .toBeGreaterThan(0.015);
  const afterHoldLng = (await readSavedLng())!;
  const heldDelta = afterHoldLng - startLng;
  expect(heldDelta).toBeLessThan(0.025);

  // 2. Same 240 px swipe released in motion coasts smoothly far past the 1:1 drag distance.
  await swipeHorizontal(330, 90, 0);
  await clock.settle();
  await expect
    .poll(async () => ((await readSavedLng()) ?? 0) - afterHoldLng)
    .toBeGreaterThan(heldDelta * 1.8);
  const afterFlickLng = (await readSavedLng())!;
  const fullFlickDelta = afterFlickLng - afterHoldLng;

  // 3. Flick back Westward into the middle of the pin strip and tap on top of the pins
  // mid-glide: catches and stops early without opening a shop.
  await swipeHorizontal(90, 330, 0);
  await clock.frames(2);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: centerX, y: pinHitY, id: 1 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });

  // 4. Immediate vertical drag (< 500 ms, same point) pans instead of triggering
  // MapLibre's 1-finger TapDragZoom, shifting the pin strip down by 60 px.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: centerX, y: pinHitY, id: 1 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: centerX, y: pinHitY + 30, id: 1 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: centerX, y: pinHitY + 60, id: 1 }],
  });
  await clock.frames(1);
  await clock.hold(150);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await clock.settle();

  await expect
    .poll(async () => (await readSavedView(page))?.lat ?? 0)
    .toBeGreaterThan(35.691);
  const afterCatchView = (await readSavedView(page))!;
  expect(afterCatchView.zoom).toBeCloseTo(13, 3);
  const caughtDelta = afterFlickLng - afterCatchView.lng;
  expect(caughtDelta).toBeGreaterThan(heldDelta * 1.05);
  expect(caughtDelta).toBeLessThan(fullFlickDelta * 0.85);
  await expect(page).toHaveURL(/\/search$/);

  const screenshotPath = testInfo.outputPath("mobile-map-swipe.png");
  await page.screenshot({ path: screenshotPath });

  // 5. Stationary tap on the shifted pin strip opens the shop under the finger.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: centerX, y: pinHitY + 60, id: 1 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });

  await expect(page).toHaveURL(/\?shop=/);
  await cdp.detach();
});

test("map pinch-in and pinch-out track fine spread changes, coast smoothly around the focal point, catch mid-zoom, and scale 1:1 on trackpad pinch", async ({
  page,
  context,
  api,
}, testInfo) => {
  const id = uid();
  const pinLat = 35.6895315;
  const pinLngs = Array.from({ length: 15 }, (_, i) => 139.69 + i * 0.002);
  for (const [i, lng] of pinLngs.entries()) {
    await api.createShop({ name: `${id} ピンチテスト店${i}`, lat: pinLat, lng });
  }

  await page.clock.install();
  await page.goto("/search");
  const input = page
    .getByPlaceholder("店名・読み・エリア・タグで検索...")
    .filter({ visible: true });
  await input.fill(id);
  await expect(
    page.getByText(/^15\s*件 \/ SHOPS$/).filter({ visible: true }),
  ).toBeVisible();

  const canvas = page.locator(".maplibregl-canvas");
  await expect(canvas).toBeVisible();

  await nextFrames(page, 6);
  await exposeMap(page);
  const clock = await pauseMapClock(page);

  const viewport = page.viewportSize()!;
  const centerX = Math.round(viewport.width / 2);
  const pinHitY = Math.round(viewport.height / 2) - 18;
  const cdp = await context.newCDPSession(page);

  // 1. Fine 5% pinch-out (160 px -> 168 px, below MapLibre's default 7.2% dead-zone)
  // with slight common downward drift and a stationary hold zooms ~0.07 levels cleanly
  // without being hijacked into 3D pitch or overshooting on release.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: centerX - 80, y: pinHitY, id: 1 },
      { x: centerX + 80, y: pinHitY, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: centerX - 82, y: pinHitY + 4, id: 1 },
      { x: centerX + 82, y: pinHitY + 4, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: centerX - 84, y: pinHitY + 8, id: 1 },
      { x: centerX + 84, y: pinHitY + 8, id: 2 },
    ],
  });
  await clock.frames(1);
  await clock.hold(150);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });

  await clock.settle();
  await expect
    .poll(async () => (await readSavedView(page))?.zoom ?? 13)
    .toBeGreaterThan(13.04);
  const afterFinePinch = (await readSavedView(page))!;
  expect(afterFinePinch.zoom).toBeLessThan(13.11);

  // 2. Brisk 2x pinch-out (120 px -> 240 px, +1.0 direct zoom) around an East-of-center
  // focal point with a staggered two-finger lift coasts smoothly past +1.0 zoom.
  // No frame passes until both fingers are up, so the map sees it all in one.
  const focalX = centerX + 60;
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: focalX - 60, y: pinHitY, id: 1 },
      { x: focalX + 60, y: pinHitY, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: focalX - 90, y: pinHitY, id: 1 },
      { x: focalX + 90, y: pinHitY, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: focalX - 120, y: pinHitY, id: 1 },
      { x: focalX + 120, y: pinHitY, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [{ x: focalX + 120, y: pinHitY, id: 2 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });

  await clock.settle();
  await expect
    .poll(async () => (await readSavedView(page))?.zoom ?? 0)
    .toBeGreaterThan(afterFinePinch.zoom + 1.25);
  const afterFlickPinchOut = (await readSavedView(page))!;
  const fullPinchOutDelta = afterFlickPinchOut.zoom - afterFinePinch.zoom;
  expect(afterFlickPinchOut.lng).toBeGreaterThan(afterFinePinch.lng + 0.002);

  // 3. Brisk 0.5x pinch-in (260 px -> 130 px, -1.0 direct zoom) caught mid-glide
  // by tapping on the pin band stops zooming early without opening a shop.
  const pinBandY = pinHitY + 8;
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: centerX - 130, y: pinBandY, id: 1 },
      { x: centerX + 130, y: pinBandY, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: centerX - 95, y: pinBandY, id: 1 },
      { x: centerX + 95, y: pinBandY, id: 2 },
    ],
  });
  await clock.frames(1);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: centerX - 65, y: pinBandY, id: 1 },
      { x: centerX + 65, y: pinBandY, id: 2 },
    ],
  });
  await clock.frames(1);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await clock.frames(2);
  const pinOnScreen = await page.evaluate(
    ({ x, lat, lngs }) => {
      const map = (window as unknown as Record<string, any>).__testMap;
      const rect = map.getCanvas().getBoundingClientRect();
      const [pin] = lngs
        .map((lng) => map.project([lng, lat]))
        .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x));
      const hit = map.queryRenderedFeatures([pin.x, pin.y - 18]);
      return {
        x: rect.left + pin.x,
        y: rect.top + pin.y - 18,
        onPin: hit.some((feature: any) => feature.properties.id),
      };
    },
    { x: centerX, lat: pinLat, lngs: pinLngs },
  );
  expect(pinOnScreen.onPin).toBe(true);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ x: pinOnScreen.x, y: pinOnScreen.y, id: 1 }],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });

  await clock.settle();
  await expect
    .poll(
      async () =>
        afterFlickPinchOut.zoom -
        ((await readSavedView(page))?.zoom ?? afterFlickPinchOut.zoom),
    )
    .toBeGreaterThan(1.03);
  const afterCaughtPinchIn = (await readSavedView(page))!;
  expect(afterFlickPinchOut.zoom - afterCaughtPinchIn.zoom).toBeLessThan(
    fullPinchOutDelta * 0.85,
  );
  await expect(page).toHaveURL(/\/search$/);

  // 4. Symmetric pinch followed by lifting only one finger preserves TouchPanHandler
  // so the remaining finger can immediately continue panning the map.
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: centerX - 70, y: pinBandY, id: 1 },
      { x: centerX + 70, y: pinBandY, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: centerX - 85, y: pinBandY, id: 1 },
      { x: centerX + 85, y: pinBandY, id: 2 },
    ],
  });
  await clock.frames(1);
  // Lift finger 2, keep finger 1 down, and pan 90 px Westward (moving finger right).
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [{ x: centerX + 85, y: pinBandY, id: 2 }],
  });
  await clock.frames(1);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: centerX + 5, y: pinBandY, id: 1 }],
  });
  await clock.frames(1);
  await clock.hold(150);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });

  await clock.settle();
  await expect
    .poll(async () => {
      const view = await readSavedView(page);
      if (!view) return 0;
      const pxPerDegree = (512 * 2 ** view.zoom) / 360;
      return (afterCaughtPinchIn.lng - view.lng) * pxPerDegree;
    })
    .toBeGreaterThan(80);
  const afterRemainingFingerPan = (await readSavedView(page))!;
  const heldRemainingFingerDeltaLng =
    afterCaughtPinchIn.lng - afterRemainingFingerPan.lng;

  // 4b. Pinch followed by lifting one finger, waiting past the 140 ms multi-touch
  // cooldown, and flicking the remaining finger 80 px coasts significantly farther
  // than Step 4's held 80 px pan (resuming 1-finger drag inertia).
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [
      { x: centerX - 70, y: pinBandY, id: 1 },
      { x: centerX + 70, y: pinBandY, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: centerX - 85, y: pinBandY, id: 1 },
      { x: centerX + 85, y: pinBandY, id: 2 },
    ],
  });
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [
      { x: centerX - 70, y: pinBandY, id: 1 },
      { x: centerX + 70, y: pinBandY, id: 2 },
    ],
  });
  await clock.frames(1);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [{ x: centerX + 70, y: pinBandY, id: 2 }],
  });
  await clock.frames(1);
  await clock.hold(160);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: centerX - 30, y: pinBandY, id: 1 }],
  });
  await clock.frames(1);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchMove",
    touchPoints: [{ x: centerX + 10, y: pinBandY, id: 1 }],
  });
  await clock.frames(1);
  await cdp.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
  });
  await clock.settle();
  await expect
    .poll(
      async () =>
        afterRemainingFingerPan.lng -
        ((await readSavedView(page))?.lng ?? afterRemainingFingerPan.lng),
    )
    .toBeGreaterThan(heldRemainingFingerDeltaLng * 1.35);
  const afterPostPinchPanGlide = (await readSavedView(page))!;
  expect(afterPostPinchPanGlide.lng).toBeLessThan(afterRemainingFingerPan.lng);

  const screenshotPath = testInfo.outputPath("mobile-map-pinch.png");
  await page.screenshot({ path: screenshotPath });
  await cdp.detach();

  // 5. Brisk trackpad pinch (ctrlKey pixel-mode wheel events, |deltaY| >= 4) scales
  // 1:1 (+1.0 zoom for cumulative deltaY = -100 * ln 2) without mouse-wheel throttling.
  await page.evaluate(
    ({ x, y }) => {
      const target = document.querySelector(".maplibregl-canvas")!;
      const stepDeltaY = (-100 * Math.LN2) / 4;
      for (let i = 0; i < 4; i++) {
        target.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            deltaMode: WheelEvent.DOM_DELTA_PIXEL,
            deltaY: stepDeltaY,
            clientX: x,
            clientY: y,
          }),
        );
      }
    },
    { x: centerX, y: pinBandY },
  );

  await clock.settle();
  await expect
    .poll(async () => (await readSavedView(page))?.zoom ?? 0)
    .toBeGreaterThan(afterPostPinchPanGlide.zoom + 0.9);
  expect((await readSavedView(page))!.zoom).toBeCloseTo(
    afterPostPinchPanGlide.zoom + 1,
    1,
  );
});

test("mobile sheet responds lightly across peek, half, and full detents and scrolls the shop list without dragging down", async ({
  page,
  context,
  api,
}, testInfo) => {
  const id = uid();
  const shops = [];
  for (let i = 0; i < 16; i++) {
    shops.push(
      await api.createShop({
        name: `${id} テスト麺屋${String(i).padStart(2, "0")}`,
        address: `東京都八王子市明神町4-27-${i + 1}`,
        eaten: i === 0,
        rate: i === 0 ? 75 : undefined,
      }),
    );
  }
  await api.updateShop(shops[0], {
    links: [
      { type: "official", url: "https://example.com/official", label: "公式サイト" },
      { type: "tabelog", url: "https://example.com/tabelog", label: "食べログ" },
    ],
  });

  // Match iPhone SE (375x667) where small screen height makes sheet ergonomics critical.
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto("/search");

  const searchInput = page
    .getByPlaceholder("店名・読み・エリア・タグで検索...")
    .filter({ visible: true });
  await searchInput.fill(id);
  await expect(
    page.getByText(/^16\s*件 \/ SHOPS$/).filter({ visible: true }),
  ).toBeVisible();

  const sheet = page.locator('[data-mobile-sheet="container"]');
  const header = page.locator('[data-mobile-sheet="header"]');
  const footer = page.getByRole("navigation", { name: "メインメニュー" });
  const flyToBtn = page.getByRole("button", { name: "現在地を表示" });

  await expect(sheet).toHaveAttribute("data-detent", "collapsed");
  expect(
    await page.evaluate(() =>
      document.documentElement.style.getPropertyValue("--nm-mobile-sheet-offset"),
    ),
  ).toBe("");
  const collapsedHeaderBox = (await header.boundingBox())!;
  const flyToCollapsedBox = (await flyToBtn.boundingBox())!;
  expect(flyToCollapsedBox.y + flyToCollapsedBox.height).toBeLessThanOrEqual(
    collapsedHeaderBox.y + 1,
  );
  await page.screenshot({
    path: testInfo.outputPath("sheet-list-collapsed.png"),
  });

  await page.getByText(/^16\s*件 \/ SHOPS$/).click();
  await expect(sheet).toHaveAttribute("data-detent", "half");
  await expect(page.getByText(shops[0].name, { exact: true })).toBeVisible();
  await expect
    .poll(async () => {
      const y = (await header.boundingBox())?.y ?? 999;
      return y > 200 && y < 400;
    })
    .toBe(true);
  await page.screenshot({ path: testInfo.outputPath("sheet-list-half.png") });

  await page.getByRole("button", { name: "パネルを広げる" }).click();
  await expect(sheet).toHaveAttribute("data-detent", "full");
  const listScroller = page.locator('[data-mobile-sheet="scroller"]');
  await expect(listScroller).toHaveCSS("overflow-y", "auto");
  await expect
    .poll(() =>
      sheet.evaluate(
        (el) => new DOMMatrixReadOnly(getComputedStyle(el).transform).m42,
      ),
    )
    .toBe(0);
  expect((await header.boundingBox())!.y).toBeLessThan(40);

  await listScroller.evaluate((el) => {
    el.scrollTop = 300;
  });
  await expect
    .poll(() => listScroller.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(100);

  const cdp = await context.newCDPSession(page);
  const touchSwipe = async (
    positions: number[],
    {
      x = 188,
      advanceStep = () => nextFrames(page, 1),
    }: { x?: number; advanceStep?: () => Promise<void> } = {},
  ) => {
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x, y: positions[0], id: 1 }],
    });
    for (const y of positions.slice(1)) {
      await cdp.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ x, y, id: 1 }],
      });
      await advanceStep();
    }
    await cdp.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
  };

  const fullHeaderY = (await header.boundingBox())!.y;
  const beforeScrollUp = await listScroller.evaluate((el) => el.scrollTop);
  await touchSwipe([300, 320, 340, 360, 380, 400]);
  await expect
    .poll(() => listScroller.evaluate((el) => el.scrollTop))
    .toBeLessThan(beforeScrollUp);
  await expect(sheet).toHaveAttribute("data-detent", "full");
  expect((await header.boundingBox())!.y).toBeCloseTo(fullHeaderY, 0);

  // Selecting a shop from the expanded Virtuoso list must keep detail content scrollable.
  await listScroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await page.getByText(shops[0].name, { exact: true }).click();
  await expect(page.getByRole("button", { name: "閉じる" })).toBeVisible();
  await waitForSheetPeek(page);
  for (const detent of ["half", "full"]) {
    await sheet.getByRole("button", { name: "パネルを広げる" }).click();
    await expect(sheet).toHaveAttribute("data-detent", detent);
    await expect.poll(() => sheet.evaluate(el => el.getAnimations().length)).toBe(0);
  }
  const detailScrollerFromList = page.locator('[data-mobile-sheet="scroller"]');
  await expect(sheet).toHaveAttribute("data-detent", "full");
  await touchSwipe([480, 440, 400, 360, 320, 280]);
  await expect
    .poll(() => detailScrollerFromList.evaluate((el) => el.scrollTop))
    .toBeGreaterThan(0);

  await page.clock.install();
  await page.goto(`/search?shop=${shops[0].id}`);
  await expect(sheet).toHaveAttribute("data-detent", "peek");
  await waitForSheetPeek(page);
  const peekHeaderBox = (await header.boundingBox())!;
  const flyToPeekBox = (await flyToBtn.boundingBox())!;
  expect(flyToPeekBox.y + flyToPeekBox.height).toBeLessThanOrEqual(
    peekHeaderBox.y + 1,
  );
  const shareBtn = page.getByRole("button", { name: "共有" });
  const sharePeekBox = (await shareBtn.boundingBox())!;
  expect(sharePeekBox.y + sharePeekBox.height).toBeLessThanOrEqual(
    (await footer.boundingBox())!.y,
  );
  await page.screenshot({ path: testInfo.outputPath("sheet-detail-peek.png") });

  // Pause page clock so touch release velocity (~500 px/s) is deterministic across runner speeds.
  const clock = await pauseMapClock(page);
  const advanceTwoFrames = () => clock.frames(2);

  await touchSwipe(
    [peekHeaderBox.y + 30, peekHeaderBox.y + 80, peekHeaderBox.y + 130],
    { advanceStep: advanceTwoFrames },
  );
  await clock.settle();
  await expect(sheet).toHaveAttribute("data-detent", "peek");
  await waitForSheetPeek(page);

  const peekStartY = peekHeaderBox.y + 40;
  await touchSwipe(
    [
      peekStartY,
      peekStartY - 16,
      peekStartY - 32,
      peekStartY - 48,
      peekStartY - 64,
      peekStartY - 80,
    ],
    { advanceStep: advanceTwoFrames },
  );
  await clock.settle();
  await expect(sheet).toHaveAttribute("data-detent", "half");
  await expect
    .poll(async () => {
      const y = (await header.boundingBox())?.y ?? 0;
      return y > 180 && y < 400;
    })
    .toBe(true);
  await expect(page.getByText("お気に入り度")).toBeInViewport();
  await page.screenshot({ path: testInfo.outputPath("sheet-detail-half.png") });

  const halfHeaderBox = (await header.boundingBox())!;
  const halfStartY = halfHeaderBox.y + 40;
  await touchSwipe(
    [
      halfStartY,
      halfStartY - 16,
      halfStartY - 32,
      halfStartY - 48,
      halfStartY - 64,
      halfStartY - 80,
    ],
    { advanceStep: advanceTwoFrames },
  );
  await clock.settle();
  await expect(sheet).toHaveAttribute("data-detent", "full");
  await expect
    .poll(async () => (await header.boundingBox())?.y ?? 999)
    .toBeLessThan(40);
  await page.screenshot({ path: testInfo.outputPath("sheet-detail-full.png") });

  // A short, fast downward flick (~72 px in 32 ms = ~2250 px/s) from full must
  // step cleanly to half instead of collapsing all the way down to peek.
  const detailFullHeaderBox = (await header.boundingBox())!;
  const pullStartY = detailFullHeaderBox.y + 12;
  await touchSwipe(
    [pullStartY, pullStartY + 36, pullStartY + 75],
    { advanceStep: () => clock.frames(1) },
  );
  await clock.settle();
  await expect(sheet).toHaveAttribute("data-detent", "half");
  await clock.resume();

  await cdp.detach();
});

test("typing and the quick filters move neither the map nor the sheet; 地図の外に fits the map to every match", async ({
  page,
  api,
}) => {
  const id = uid();
  const near = await api.createShop({ name: `${id} 近所の店` });
  const far = await api.createShop({ name: `${id} 大阪の店`, lat: 34.7025, lng: 135.4959 });
  await page.goto("/search");
  const sheet = page.locator('[data-mobile-sheet="container"]');
  await expect(sheet).toHaveAttribute("data-detent", "collapsed");
  await exposeMap(page);
  const center = () =>
    page.evaluate(() => (window as unknown as Record<string, any>).__testMap.getCenter().toArray() as number[]);
  const before = await center();

  await page.getByPlaceholder("店名・読み・エリア・タグで検索...").filter({ visible: true }).fill(id);
  await expect(page.getByText(/^1\s*件$/)).toBeVisible();
  const quick = page.getByRole("group", { name: "クイックフィルター" });
  await quick.getByRole("button", { name: "80+" }).click();
  // 条件をクリア empties the badge and keeps the focus, so the drawer still closes from the keyboard.
  await page.getByRole("button", { name: "フィルター(1件適用中)" }).click();
  const drawer = page.getByRole("dialog", { name: "フィルター" });
  const clearFilters = drawer.getByRole("button", { name: "条件をクリア" });
  await clearFilters.click();
  await expect(clearFilters).toHaveAttribute("aria-disabled", "true");
  await expect(clearFilters).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(page.getByRole("button", { name: "フィルター", exact: true })).toBeVisible();
  await expect(page.getByText(/^1\s*件$/)).toBeVisible();
  await nextFrames(page, 3);
  expect(await center()).toEqual(before);
  await expect(sheet).toHaveAttribute("data-detent", "collapsed");

  // The collapsed sheet offers the match off the map, and pressing it leaves the sheet as it is.
  await sheet.getByRole("button", { name: /^地図の外に1件/ }).click();
  await expect(page.getByText(/^2\s*件 \/ SHOPS$/)).toBeVisible();
  expect(await center()).not.toEqual(before);
  await expect(sheet).toHaveAttribute("data-detent", "collapsed");
  await sheet.getByRole("button", { name: "パネルを広げる" }).click();
  await expect(sheet.getByText(near.name, { exact: true })).toBeVisible();
  await expect(sheet.getByText(far.name, { exact: true })).toBeVisible();
});

test("small controls take taps around them without taking their neighbours' taps", async ({ page, api }) => {
  const shop = await api.createShop({ name: `${uid()} 当たり判定の店` });
  // Off the map, so the query also brings up 地図の外に1件 in the count bar.
  await api.createShop({ name: `${shop.name} 遠方`, lat: 34.7025, lng: 135.4959 });
  // The label of the control a tap at this point would reach, or null on plain content.
  const tapTarget = (x: number, y: number) =>
    page.evaluate(
      ([px, py]) => {
        const el = document.elementFromPoint(px, py)?.closest("button, a, input");
        return el?.getAttribute("aria-label") ?? el?.getAttribute("placeholder") ?? el?.textContent ?? null;
      },
      [x, y] as const,
    );
  const boxOf = async (name: string, role: "button" | "link" = "button") => {
    const box = await page.getByRole(role, { name, exact: true }).filter({ visible: true }).boundingBox();
    if (!box) throw new Error(`${name} is not on screen`);
    return { ...box, right: box.x + box.width, bottom: box.y + box.height, midX: box.x + box.width / 2 };
  };

  await page.goto("/search");
  const placeholder = "店名・読み・エリア・タグで検索...";
  const search = page.getByPlaceholder(placeholder).filter({ visible: true });
  await search.fill(shop.name);
  await expect(page.getByText(/^1\s*件$/)).toBeVisible();

  const input = (await search.boundingBox())!;
  const clear = await boxOf("検索語をクリア");
  const filter = await boxOf("フィルター");
  const barMidY = clear.y + clear.height / 2;
  expect(await tapTarget(input.x + input.width - 1, barMidY)).toBe(placeholder);
  expect(await tapTarget(clear.x - 7, barMidY)).toBe("検索語をクリア");
  expect(await tapTarget(clear.right + 7, barMidY)).toBe("検索語をクリア");
  expect(await tapTarget(clear.midX, clear.y - 7)).toBe("検索語をクリア");
  expect(await tapTarget(filter.x + 1, barMidY)).toBe("フィルター");
  expect(await tapTarget(filter.right + 9, barMidY)).toBe("フィルター");
  expect(await tapTarget(filter.midX, filter.bottom + 4)).toBe("フィルター");

  // The quick filter chips: 44px tall without reaching the search bar, each keeping to its half of the gap.
  const bar = (await page.locator(".nm-mobile-search").boundingBox())!;
  const open = await boxOf("今営業中");
  const top80 = await boxOf("80+");
  const walk = await boxOf("徒歩10分");
  const chipMidY = top80.y + top80.height / 2;
  expect(await tapTarget(top80.midX, top80.y - 2)).toBe("80+");
  expect(await tapTarget(top80.midX, top80.bottom + 12)).toBe("80+");
  expect(await tapTarget(top80.midX, top80.bottom + 16)).toBeNull();
  expect(await tapTarget(top80.midX, bar.y + bar.height - 1)).not.toBe("80+");
  expect(await tapTarget(open.right + 2, chipMidY)).toBe("今営業中");
  expect(await tapTarget(top80.x - 2, chipMidY)).toBe("80+");
  expect(await tapTarget(top80.right + 2, chipMidY)).toBe("80+");
  expect(await tapTarget(walk.x - 2, chipMidY)).toBe("徒歩10分");
  // Past the last chip, the map takes the taps.
  const last = await boxOf("未食");
  expect(await tapTarget(last.right + 8, chipMidY)).toBeNull();

  // While matches are off the map, the count bar offers them in place of the about link.
  const outsideLabel = "地図の外に1件、地図を動かして表示";
  const outside = await boxOf(outsideLabel);
  const scoped = await boxOf("この地図の範囲内");
  const countBarMidY = outside.y + outside.height / 2;
  await expect(page.getByRole("link", { name: "このサイトについて" }).filter({ visible: true })).toHaveCount(0);
  expect(await tapTarget(outside.x - 6, countBarMidY)).toBeNull();
  expect(await tapTarget(outside.x - 3, countBarMidY)).toBe(outsideLabel);
  expect(await tapTarget(outside.right + 2, countBarMidY)).toBe(outsideLabel);
  expect(await tapTarget(outside.midX, outside.bottom + 3)).toBe(outsideLabel);
  expect(await tapTarget(scoped.x - 3, countBarMidY)).toBe("この地図の範囲内");
  expect(await tapTarget(scoped.midX, scoped.bottom + 3)).toBe("この地図の範囲内");

  // With この地図の範囲内 off nothing is left off the list, and the about link is back.
  await page.getByRole("button", { name: "この地図の範囲内" }).filter({ visible: true }).click();
  await expect(page.getByText(/^2\s*件 \/ SHOPS$/)).toBeVisible();
  const toggle = await boxOf("この地図の範囲内");
  const about = await boxOf("このサイトについて", "link");
  expect(await tapTarget(toggle.midX, toggle.bottom + 3)).toBe("この地図の範囲内");
  expect(await tapTarget(about.midX, toggle.y + 2)).toBe("このサイトについて");
  expect(await tapTarget(about.right + 6, toggle.y + toggle.height / 2)).toBe("このサイトについて");

  // With the list open, the first row keeps the taps on its own top edge.
  const sheet = page.locator('[data-mobile-sheet="container"]');
  await sheet.getByRole("button", { name: "パネルを広げる" }).click();

  await expect
    .poll(() =>
      page.evaluate(() => {
        const about = [...document.querySelectorAll("a")].find(
          (a) => a.textContent === "このサイトについて" && a.getClientRects().length > 0,
        );
        const row = document.querySelector('[data-mobile-sheet="scroller"] button');
        if (!about || !row) return null;
        const link = about.getBoundingClientRect();
        const top = row.getBoundingClientRect().top;
        return document.elementFromPoint(link.left + link.width / 2, top + 4)?.closest("button, a")?.textContent ?? null;
      }),
    )
    .toContain(shop.name);

  await page.goto(`/search?shop=${shop.id}`);
  await waitForSheetPeek(page);
  const share = await boxOf("共有");
  const close = await boxOf("閉じる");
  const belowButtons = share.bottom + 10;
  expect(await tapTarget(share.x - 4, belowButtons)).toBe("共有");
  expect(await tapTarget(close.x - 2, belowButtons)).toBe("共有");
  expect(await tapTarget(close.x + 1, belowButtons)).toBe("閉じる");
  expect(await tapTarget(close.right + 12, belowButtons)).toBe("閉じる");

  const { cookies } = JSON.parse(await readFile(ADMIN_STATE, "utf8"));
  await page.context().addCookies(cookies);
  await page.reload();
  await waitForSheetPeek(page);
  for (const detent of ["half", "full"]) {
    await sheet.getByRole("button", { name: "パネルを広げる" }).click();
    await expect(sheet).toHaveAttribute("data-detent", detent);
    await expect.poll(() => sheet.evaluate(el => el.getAnimations().length)).toBe(0);
  }
  await page.getByRole("button", { name: "この店で記録" }).scrollIntoViewIfNeeded();
  const add = await boxOf("この店で記録");
  expect(await tapTarget(add.midX, add.y - 5)).toBe("この店で記録");
  expect(await tapTarget(add.midX, add.bottom + 5)).toBe("この店で記録");
  expect(await tapTarget(add.midX, add.bottom + 9)).not.toBe("この店で記録");
  expect(await tapTarget(add.x - 5, add.y + 4)).not.toBe("この店で記録");
});

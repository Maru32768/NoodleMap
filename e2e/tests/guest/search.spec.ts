import { expect, test, uid } from "../../support/fixtures.ts";
import {
  SEARCH_STATE_STORAGE_KEY,
  exposeMap,
  exposeMapHandle,
  nextFrames,
  pauseMapClock,
  readSavedView,
} from "../../support/map.ts";

test("guest searches, filters and opens a shop on the search page", async ({
  page,
  api,
}) => {
  const id = uid();
  const tag = await api.addTag({
    label: `${id}-tag`,
    slug: `${id}-tag`,
    category: "ramen",
  });
  const eatenRamen = await api.createShop({
    name: `${id} 中華そば`,
    eaten: true,
    rate: 80,
    tagIds: [tag.id],
  });
  const wishRamen = await api.createShop({ name: `${id} 家系ラーメン` });
  const wishUdon = await api.createShop({
    name: `${id} 讃岐うどん`,
    category: "udon",
  });

  await page.goto("/");
  await expect(page).toHaveURL(/\/search$/);

  const sidebar = page.getByRole("complementary");
  const card = (name: string) => sidebar.getByText(name, { exact: true });
  const countLabel = (n: number) =>
    sidebar.getByText(new RegExp(`^${n}\\s*件\\s*/`));

  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
  await expect(countLabel(3)).toBeVisible();
  for (const shop of [eatenRamen, wishRamen, wishUdon]) {
    await expect(card(shop.name)).toBeVisible();
  }

  const chip = (name: string) =>
    sidebar.getByRole("button", { name, exact: true });

  await sidebar.getByRole("button", { name: /^絞り込み/ }).click();

  await chip("食べた").click();
  await expect(countLabel(2)).toBeVisible();
  await expect(card(eatenRamen.name)).toBeHidden();
  await chip("食べた").click();

  // 絶対行きたい alone keeps only the eaten shop (eaten shops are never
  // narrowed); adding 気になる ORs in the unset ones, which count as 行きたい.
  // Every step changes the count, so a stale render cannot pass.
  const wishLevel = sidebar.getByRole("group", { name: "気になる度" });
  const level = (label: string) =>
    wishLevel.getByRole("button", {
      name: `気になる度: ${label}`,
      exact: true,
    });
  const toggleLevel = async (label: string, pressed: boolean) => {
    await level(label).click();
    await expect(level(label)).toHaveAttribute("aria-pressed", String(pressed));
  };
  await toggleLevel("絶対行きたい", true);
  await expect(countLabel(1)).toBeVisible();
  await expect(card(eatenRamen.name)).toBeVisible();
  await toggleLevel("行きたい", true);
  await expect(countLabel(3)).toBeVisible();
  await toggleLevel("行きたい", false);
  await expect(countLabel(1)).toBeVisible();
  await toggleLevel("絶対行きたい", false);
  await expect(countLabel(3)).toBeVisible();

  await chip("うどん").click();
  await expect(countLabel(2)).toBeVisible();
  await expect(card(wishUdon.name)).toBeHidden();
  await chip("うどん").click();

  await chip(tag.label).click();
  await expect(countLabel(1)).toBeVisible();
  await expect(card(eatenRamen.name)).toBeVisible();
  await chip(tag.label).click();

  await sidebar
    .getByPlaceholder("店名・読み・エリア・タグで検索...")
    .fill(`${id} 讃岐`);
  await expect(countLabel(1)).toBeVisible();
  await expect(card(wishUdon.name)).toBeVisible();

  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
  await card(eatenRamen.name).click();
  const rating = page.getByText("お気に入り度 - Favorite");
  await expect(rating).toBeVisible();
  await expect(page.getByRole("button", { name: "編集", exact: true })).toHaveCount(0);

  await page.locator("#root").getByRole("button", { name: "閉じる" }).click();
  await expect(rating).toBeHidden();
});

test("guest opens a shared shop URL even when filters hide the shop", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({
    name: `${uid()} 共有ラーメン`,
    eaten: true,
    rate: 80,
  });

  // Persist a filter that hides every ramen shop.
  await page.goto("/search");
  await page
    .getByRole("complementary")
    .getByRole("button", { name: /^絞り込み/ })
    .click();
  await page
    .getByRole("complementary")
    .getByRole("button", { name: "ラーメン", exact: true })
    .click();
  await expect
    .poll(() =>
      page.evaluate(
        (key) => localStorage.getItem(key),
        SEARCH_STATE_STORAGE_KEY,
      ),
    )
    .toContain('"ramen":false');

  await page.goto(`/search?shop=${shop.id}`);
  const detail = page
    .locator("#root")
    .getByRole("button", { name: "閉じる" })
    .locator("..");
  await expect(detail.getByText(shop.name, { exact: true })).toBeVisible();
  await expect(page.getByText("お気に入り度 - Favorite")).toBeVisible();

  await page.locator("#root").getByRole("button", { name: "閉じる" }).click();
  await expect(page.getByText(shop.name, { exact: true })).toBeHidden();
  await expect(page).toHaveURL(/\/search$/);
});

test("guest swipes the desktop detail panel away with the mouse", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} スワイプ軒` });
  await page.goto(`/search?shop=${shop.id}`);
  const panel = page
    .locator("#root")
    .getByRole("button", { name: "閉じる" })
    .locator("..");
  const heading = panel.getByRole("heading", { name: shop.name });
  await expect(heading).toBeVisible();
  const panelLeft = async () => (await panel.boundingBox())!.x;
  // The entrance animation has to settle before positions are compared.
  await panel.evaluate((el) =>
    Promise.all(el.getAnimations().map((animation) => animation.finished)),
  );
  const restLeft = await panelLeft();
  const { x, y } = (await panel.boundingBox())!;
  const grab = { x: x + 100, y: y + 110 };

  // A short drag follows the pointer, then returns.
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 60, grab.y, { steps: 6 });
  await expect.poll(panelLeft).toBeCloseTo(restLeft + 60, 0);
  // Holding still first releases without a flick.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
  await page.mouse.up();
  await expect.poll(panelLeft).toBeCloseTo(restLeft, 0);
  await expect(page).toHaveURL(new RegExp(`\\?shop=${shop.id}$`));

  // It does not follow to the left.
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x - 80, grab.y, { steps: 6 });
  expect(await panelLeft()).toBeCloseTo(restLeft, 0);
  await page.mouse.up();

  // Pulling left and snapping back is fast to the right, but moved the panel nowhere.
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x - 400, grab.y, { steps: 4 });
  // The release speed covers the last 100 ms, so the pull must be older than that.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 200)));
  await page.mouse.move(grab.x, grab.y, { steps: 4 });
  await page.mouse.up();
  // Longer than the slide, which would close the panel at its end.
  await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
  await expect(page).toHaveURL(new RegExp(`\\?shop=${shop.id}$`));
  expect(await panelLeft()).toBeCloseTo(restLeft, 0);

  // Dragging across text selects it instead.
  const text = (await heading.boundingBox())!;
  const textY = text.y + text.height / 2;
  await page.mouse.move(text.x + 2, textY);
  await page.mouse.down();
  await page.mouse.move(text.x + 200, textY, { steps: 6 });
  expect(await panelLeft()).toBeCloseTo(restLeft, 0);
  await page.mouse.up();
  expect(
    await page.evaluate(() => getSelection()!.toString()),
  ).not.toBe("");

  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 220, grab.y, { steps: 10 });
  await page.mouse.up();
  await expect(heading).toBeHidden();
  await expect(page).toHaveURL(/\/search$/);
});

for (const moment of ["drag", "slide"] as const) {
  test(`a shop picked during the ${moment} of a panel swipe stays open`, async ({
    page,
    api,
  }) => {
    const id = uid();
    const swiped = await api.createShop({ name: `${id} 去る店` });
    const picked = await api.createShop({
      name: `${id} 来る店`,
      lat: swiped.lat,
      lng: swiped.lng + 0.001,
    });
    await page.goto(`/search?shop=${swiped.id}`);
    const panel = page
      .locator("#root")
      .getByRole("button", { name: "閉じる" })
      .locator("..");
    const pickedHeading = panel.getByRole("heading", { name: picked.name });
    await expect(
      panel.getByRole("heading", { name: swiped.name }),
    ).toBeVisible();
    const sidebar = page.getByRole("complementary");
    await sidebar
      .getByPlaceholder("店名・読み・エリア・タグで検索...")
      .fill(id);
    const card = sidebar.getByText(picked.name, { exact: true });
    await expect(card).toBeVisible();
    await panel.evaluate((el) =>
      Promise.all(el.getAnimations().map((animation) => animation.finished)),
    );
    const { x, y } = (await panel.boundingBox())!;

    await page.mouse.move(x + 100, y + 110);
    await page.mouse.down();
    await page.mouse.move(x + 320, y + 110, { steps: 10 });
    if (moment === "drag") {
      await card.evaluate((el) => (el as HTMLElement).click());
      await expect(pickedHeading).toBeVisible();
    } else {
      // Picked inside the page: a round trip from here can outlast the slide.
      const cardHandle = await card.elementHandle();
      await panel.evaluate(
        (el, { cardEl, slideFrom }) => {
          const clickOnceSliding = () => {
            if (el.getBoundingClientRect().x > slideFrom) {
              (cardEl as HTMLElement).click();
            } else {
              requestAnimationFrame(clickOnceSliding);
            }
          };
          clickOnceSliding();
        },
        { cardEl: cardHandle, slideFrom: x + 240 },
      );
    }
    await page.mouse.up();

    await expect(pickedHeading).toBeVisible();
    // Longer than the slide, which would close the panel at its end.
    await page.evaluate(() => new Promise((done) => setTimeout(done, 500)));
    await expect(page).toHaveURL(new RegExp(`\\?shop=${picked.id}$`));
    expect((await panel.boundingBox())!.x).toBeCloseTo(x, 0);
  });
}

test("partial meal histories show public notes and recover without losing the share URL", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 記録を読む店` });
  const record = await api.addMealRecord({
    shopIds: [shop.id],
    venueName: `${id} 物産展`,
    publicNote: `${id} 味噌`,
    privateNote: `${id} 次回の予算`,
  });
  const venue = record.venue!;
  expect(record.privateNote).toBe(`${id} 次回の予算`);
  const refreshed = { ...record, publicNote: `${id} 白味噌` };
  const suffix = "via=one&via=two#album";
  for (const [path, endpoint, list] of [
    [`/meal-records?${suffix}`, "/api/v1/meal-records", true],
    [`/venues/${venue.id}?${suffix}`, `/api/v1/venues/${venue.id}/meal-records`, true],
    [`/search?shop=${shop.id}&${suffix}`, `/api/v1/shops/${shop.id}/meal-records`, false],
  ] as const) {
    let ready = false;
    await page.route(`**${endpoint}`, (route) =>
      route.fulfill({ json: { venue, mealRecords: ready ? [refreshed] : [record, null] } }),
    );
    await page.goto(path);
    const alert = page.getByRole("alert").filter({ hasText: "一部の食べた記録を読み込めませんでした" });
    await expect(alert).toContainText("HTTP 200 · INVALID_RESPONSE");
    const expectPublicOnly = async (note: string) => {
      if (list) {
        await page.getByTitle(shop.name, { exact: true }).click();
        await expect(page.getByRole("dialog")).toContainText(note);
      } else {
        await expect(page.getByText(note, { exact: true })).toBeVisible();
      }
      await expect(page.getByText(record.privateNote!, { exact: true })).toHaveCount(0);
      if (list) {
        await page.keyboard.press("Escape");
        await expect(page.getByRole("dialog")).toBeHidden();
      }
    };
    await expectPublicOnly(record.publicNote!);
    ready = true;
    await alert.getByRole("button", { name: "再試行" }).click();
    await expect(alert).toHaveCount(0);
    await expectPublicOnly(refreshed.publicNote);
    await expect(page).toHaveURL(path);
  }
});

for (const path of ["/MEAL-RECORDS/", "/meal-records"]) {
  test(`guest keeps a meal search and fragment through the map tab from ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 700 });
    const footer = page.getByRole("navigation", { name: "メインメニュー" });
    const query = page.getByRole("searchbox", { name: "食べた記録を検索" });
    const initial = "?q=shio&via=one&via=two&from=2024-03-01#album";
    await page.goto(path + initial);
    await expect(query).toHaveValue("shio");
    if (path === "/meal-records") {
      await query.fill("白 味噌");
      await expect(page).toHaveURL("/meal-records" + initial.replace("shio", "%E7%99%BD+%E5%91%B3%E5%99%8C"));
    }
    const { search, hash } = new URL(page.url());
    await footer.getByRole("link", { name: "地図" }).click();
    await expect(page).toHaveURL(/\/search$/);
    await footer.getByRole("link", { name: "食べた記録" }).click();
    await expect(page).toHaveURL("/meal-records" + search + hash);
    await expect(query).toHaveValue(path === "/meal-records" ? "白 味噌" : "shio");
  });
}

test("guest opens a shared search URL with trailing slashes and preserves other query values and hash", async ({ page, api }) => {
  const shop = await api.createShop({ name: `${uid()} 共有軒` });
  const query = "?q=ramen&q=shio&from=%2Fadmin";
  const hash = "#memo";
  const url = `${query}&shop=${shop.id.toUpperCase()}${hash}`;
  await page.goto(`/SEARCH/${url}`);
  await expect(page).toHaveURL(`/search${url}`);
  const close = page.locator("#root").getByRole("button", { name: "閉じる" });
  await expect(close.locator("..").getByText(shop.name, { exact: true })).toBeVisible();
  await close.click();
  await expect(page).toHaveURL(`/search${query}${hash}`);

  await page.goto(`/search/${query}&shop=unknown${hash}`);
  await expect(page).toHaveURL(`/search${query}${hash}`);
});

test("guest sees shops on both sides of the antimeridian in the current map area", async ({ page, api }) => {
  const east = await api.createShop({ name: `${uid()} 東経`, lat: 0, lng: 179.99 });
  const west = await api.createShop({ name: `${uid()} 西経`, lat: 0, lng: -179.99 });
  const distant = await api.createShop({ name: `${uid()} 範囲外`, lat: 0, lng: 150 });
  await page.goto("/search");
  const sidebar = page.getByRole("complementary");
  const toggle = sidebar.getByRole("button", { name: "この地図の範囲内" });
  await expect(toggle).toBeVisible();
  await exposeMap(page);
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  for (const center of [179.99, -179.99]) {
    await page.evaluate((lng) => {
      const map = (window as unknown as Record<string, any>).__testMap;
      map.jumpTo({ center: [lng, 0], zoom: 10 });
    }, center);
    await nextFrames(page, 3);
    await expect(sidebar.getByText(east.name, { exact: true })).toBeVisible();
    await expect(sidebar.getByText(west.name, { exact: true })).toBeVisible();
    await expect(sidebar.getByText(distant.name, { exact: true })).toHaveCount(0);
  }
});

test("guest can retry a failed or malformed shop list without losing the shared URL", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} 再試行` });
  const link = `/search?shop=${shop.id}&from=shared#memo`;
  let stage: "unavailable" | "malformed" | "ready" = "unavailable";
  await page.route("**/api/v1/shops", (route) => {
    if (stage === "ready") {
      return route.continue();
    }
    if (stage === "malformed") {
      return route.fulfill({ json: { shops: [null] } });
    }
    return route.fulfill({
      status: 503,
      json: { type: "unrecognized", message: "private-detail" },
    });
  });

  await page.goto(link);
  const sidebar = page.getByRole("complementary");
  const alert = sidebar.getByRole("alert");
  const retry = alert.getByRole("button", { name: "再試行" });
  await expect(alert).toContainText("店舗一覧を読み込めませんでした");
  await expect(alert).toContainText("HTTP 503");
  await expect(alert).not.toContainText(/private-detail|unrecognized/);
  await expect(page).toHaveURL(link);

  stage = "malformed";
  await retry.click();
  await expect(alert).toContainText("HTTP 200 · INVALID_RESPONSE");
  await expect(page).toHaveURL(link);

  stage = "ready";
  await retry.click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("heading", { name: shop.name, exact: true })).toBeVisible();
  await expect(page.locator("#root").getByRole("button", { name: "閉じる", exact: true })).toBeVisible();
  await expect(page).toHaveURL(link);

  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(shop.name);
  await expect(sidebar.getByText(shop.name, { exact: true })).toBeVisible();
});

test("a partial catalog keeps a shared shop URL until the damaged row recovers", async ({ page, api }) => {
  const shop = await api.createShop({ name: `${uid()} 再取得で開く店` });
  const other = await api.createShop({ name: `${uid()} 地図に残る店` });
  let ready = false;
  await page.route("**/api/v1/shops", (route) =>
    route.fulfill({ json: { shops: [ready ? shop : { ...shop, lat: 91 }, other] } }),
  );
  const url = `/search?from=shared&shop=${shop.id}&lang=ja#memo`;
  await page.goto(url);
  const sidebar = page.getByRole("complementary");
  const alert = sidebar.getByRole("alert");
  await expect(alert).toContainText("一部の店舗を読み込めませんでした");
  await expect(alert).toContainText("HTTP 200 · INVALID_RESPONSE");
  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(other.name);
  await expect(sidebar.getByText(other.name, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(url);
  ready = true;
  await alert.getByRole("button", { name: "再試行" }).click();
  await expect(alert).toHaveCount(0);
  await expect(page.getByRole("heading", { name: shop.name, exact: true })).toBeVisible();
  await expect(page).toHaveURL(url);
});

test("guest drops an unknown shop id from the URL", async ({ page }) => {
  await page.goto("/search?shop=00000000-0000-4000-8000-000000000000");
  await expect(page).toHaveURL(/\/search$/);
});

test("guest copies a shop's share URL", async ({ page, api, baseURL }) => {
  const shop = await api.createShop({ name: `${uid()} 共有つけ麺` });
  await page.addInitScript(() => {
    // Desktop copies the URL instead of sharing; record what gets copied.
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          (window as unknown as { copied: string }).copied = text;
        },
      },
    });
  });

  await page.goto("/search");
  const sidebar = page.getByRole("complementary");
  await sidebar
    .getByPlaceholder("店名・読み・エリア・タグで検索...")
    .fill(shop.name);
  await sidebar.getByText(shop.name, { exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/search\\?shop=${shop.id}$`));

  await page.locator("#root").getByRole("button", { name: "共有", exact: true }).click();
  await expect(page.getByText("URLをコピーしました")).toBeVisible();
  expect(
    await page.evaluate(() => (window as unknown as { copied: string }).copied),
  ).toBe(`${baseURL}/search?shop=${shop.id}`);
});

test("desktop map responds on the first frame to mouse wheel zoom, tracks fine 2px mouse drags, coalesces hover hit-tests, and opens pins on click", async ({
  page,
  api,
}) => {
  const id = uid();
  const centerShop = await api.createShop({
    name: `${id} PC操作テスト店`,
    lat: 35.6895315,
    lng: 139.700492,
  });

  await page.clock.install();
  await page.goto("/search");
  const sidebar = page.getByRole("complementary");
  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
  await expect(sidebar.getByText(/^1\s*件\s*\//)).toBeVisible();

  const canvas = page.locator(".maplibregl-canvas");
  await expect(canvas).toBeVisible();

  const holdForMs = (durationMs: number) =>
    page.evaluate(
      (ms) =>
        new Promise<void>((resolve) => {
          const start = performance.now();
          const tick = () => {
            if (performance.now() - start >= ms) {
              resolve();
              return;
            }
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
      durationMs,
    );

  await nextFrames(page, 6);

  const box = (await canvas.boundingBox())!;
  const mapX = Math.round(box.x + box.width * 0.65);
  const mapY = Math.round(box.y + box.height * 0.5);

  // 1. Mouse wheel notch zooms on the very next animation frame (without MapLibre's
  // 40 ms classification freeze) around an East-of-center cursor focal point.
  await exposeMap(page);
  const clock = await pauseMapClock(page);
  const readZoom = () =>
    page.evaluate(
      () =>
        (window as unknown as Record<string, any>).__testMap.getZoom() as number,
    );
  const zoomBeforeWheel = await readZoom();
  await page.evaluate(
    ({ x, y }) => {
      const map = (window as unknown as Record<string, any>).__testMap;
      map.getCanvasContainer().dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaMode: WheelEvent.DOM_DELTA_PIXEL,
          deltaY: -100,
          clientX: x,
          clientY: y,
        }),
      );
    },
    { x: mapX, y: mapY },
  );
  await clock.frames(1);
  const firstFrameZoomDelta = (await readZoom()) - zoomBeforeWheel;
  expect(firstFrameZoomDelta).toBeGreaterThan(0.05);

  // Long enough for the zoom to settle, short enough to flick within the 440 ms below.
  await clock.frames(19);
  await expect
    .poll(async () => (await readSavedView(page))?.zoom ?? 13)
    .toBeGreaterThan(13.38);
  const afterWheelIn = (await readSavedView(page))!;
  expect(afterWheelIn.zoom).toBeLessThan(13.55);
  expect(afterWheelIn.lng).toBeGreaterThan(139.701);

  // 2. Immediately after wheel zoom, a brisk mouse flick coasts with inertia
  // (not locked out by MapLibre ScrollZoomHandler's 440 ms zooming state), and
  // a fine 2 px mouse drag tracks immediately without a 3 px touch dead-zone.
  const flickStartX = Math.round(box.x + box.width * 0.45);
  await page.mouse.move(flickStartX, mapY);
  await page.mouse.down();
  for (let i = 1; i <= 5; i++) {
    await page.mouse.move(flickStartX + i * 20, mapY);
    await clock.frames(1);
  }
  const releaseLng = await page.evaluate(
    () =>
      (
        window as unknown as {
          __testMap: { getCenter: () => { lng: number } };
        }
      ).__testMap.getCenter().lng,
  );
  await page.mouse.up();
  await clock.settle();
  await clock.resume();
  await expect
    .poll(async () => (await readSavedView(page))?.lng ?? releaseLng)
    .toBeLessThan(releaseLng - 0.0005);

  const beforeFineDragLng = await page.evaluate(
    () =>
      (window as unknown as Record<string, any>).__testMap.getCenter()
        .lng as number,
  );
  await page.mouse.move(mapX, mapY);
  await page.mouse.down();
  await page.mouse.move(mapX - 2, mapY);
  await nextFrames(page, 2);
  const duringFineDragShiftPx = await page.evaluate((startLng) => {
    const map = (window as unknown as Record<string, any>).__testMap;
    const currentLat = map.getCenter().lat;
    return (
      map.project([startLng, currentLat]).x -
      map.project([map.getCenter().lng, currentLat]).x
    );
  }, beforeFineDragLng);
  expect(duringFineDragShiftPx).toBeLessThan(-1.5);
  await holdForMs(140);
  await page.mouse.up();
  await nextFrames(page, 3);

  // 3. Burst of 6 raw mousemove events within one animation frame runs at most
  // 1 queryRenderedFeatures hover check instead of 2 per event (12 total), and
  // 1 more for the name of the pin the hover lands on.
  const hoverResult = await page.evaluate(async () => {
    const map = (window as unknown as Record<string, any>).__testMap;
    const pinScreen = map.project([139.700492, 35.6895315]);
    const rect = map.getCanvas().getBoundingClientRect();
    let qrfCount = 0;
    const origQrf = map.queryRenderedFeatures.bind(map);
    map.queryRenderedFeatures = (...args: unknown[]) => {
      qrfCount += 1;
      return origQrf(...args);
    };
    try {
      const container = map.getCanvasContainer();
      for (let i = 0; i < 6; i++) {
        container.dispatchEvent(
          new MouseEvent("mousemove", {
            bubbles: true,
            clientX: rect.left + pinScreen.x + (i < 5 ? 40 - i * 8 : 0),
            clientY: rect.top + pinScreen.y - 18,
          }),
        );
      }
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      return {
        qrfCount,
        cursor: map.getCanvas().style.cursor as string,
      };
    } finally {
      map.queryRenderedFeatures = origQrf;
    }
  });
  expect(hoverResult.qrfCount).toBeLessThanOrEqual(2);
  expect(hoverResult.cursor).toBe("pointer");

  // 4. Clicking the hovered pin with a 2 px hand wobble during press still opens
  // the desktop detail panel (1 px pan onset does not eat <3 px clicks), and
  // interrupting an animated programmatic move with wheel zoom does not swallow
  // the next manual drag's saved-view persistence.
  const pinClient = await page.evaluate(() => {
    const map = (window as unknown as Record<string, any>).__testMap;
    const p = map.project([139.700492, 35.6895315]);
    const rect = map.getCanvas().getBoundingClientRect();
    return { x: rect.left + p.x, y: rect.top + p.y - 18 };
  });
  await page.mouse.move(pinClient.x, pinClient.y);
  await page.mouse.down();
  await page.mouse.move(pinClient.x + 2, pinClient.y);
  await page.mouse.up();
  await expect(page).toHaveURL(new RegExp(`\\?shop=${centerShop.id}$`));

  // Trigger a programmatic easeTo via sidebar re-selection after panning away,
  // interrupt it mid-flight with a wheel notch, and verify the next manual drag saves.
  await exposeMapHandle(page);
  await page.evaluate(
    ({ x, y }) => {
      const map = (window as unknown as Record<string, any>).__testMap;
      const handle = (window as unknown as Record<string, any>).__testMapHandle;
      handle.panTo([35.695, 139.71], { duration: 450 });
      map.getCanvasContainer().dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          deltaMode: WheelEvent.DOM_DELTA_PIXEL,
          deltaY: -100,
          clientX: x,
          clientY: y,
        }),
      );
    },
    { x: mapX, y: mapY },
  );
  await nextFrames(page, 16);

  const beforePostInterruptDrag = (await readSavedView(page))!;
  await page.mouse.move(mapX, mapY);
  await page.mouse.down();
  await page.mouse.move(mapX - 60, mapY);
  await nextFrames(page, 2);
  await holdForMs(140);
  await page.mouse.up();
  await expect
    .poll(
      async () =>
        (await readSavedView(page))?.lng ?? beforePostInterruptDrag.lng,
    )
    .toBeGreaterThan(beforePostInterruptDrag.lng + 0.0002);
});

test("a query keeps この地図の範囲内, and only pressing 地図の外に moves the map to the other matches", async ({
  page,
  api,
}) => {
  const id = uid();
  const near = await api.createShop({ name: `${id} 近所` });
  const osaka = await api.createShop({ name: `${id} 大阪`, lat: 34.7025, lng: 135.4959 });
  const fukuoka = await api.createShop({ name: `${id} 福岡`, lat: 33.5902, lng: 130.4017 });
  await page.goto("/search");
  const sidebar = page.getByRole("complementary");
  await expect(sidebar.getByRole("button", { name: "この地図の範囲内" })).toHaveAttribute("aria-pressed", "true");
  await exposeMap(page);
  const camera = () =>
    page.evaluate(() => {
      const map = (window as unknown as Record<string, any>).__testMap;
      const { lat, lng } = map.getCenter();
      return { lat, lng, zoom: map.getZoom() as number };
    });
  const before = await camera();
  const savedBefore = await readSavedView(page);

  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
  await expect(sidebar.getByText(/^1\s*件\s*\//)).toBeVisible();
  await expect(sidebar.getByText(near.name, { exact: true })).toBeVisible();
  const outside = sidebar.getByRole("button", { name: /^地図の外に2件/ });
  await expect(outside).toContainText("地図を動かして表示");
  await sidebar.getByRole("group", { name: "クイックフィルター" }).getByRole("button", { name: "未食" }).click();
  await sidebar.getByRole("group", { name: "クイックフィルター" }).getByRole("button", { name: "未食" }).click();
  await nextFrames(page, 3);
  expect(await camera()).toEqual(before);
  expect(await readSavedView(page)).toEqual(savedBefore);

  await outside.click();
  await expect(sidebar.getByText(/^3\s*件\s*\//)).toBeVisible();
  for (const shop of [near, osaka, fukuoka]) {
    await expect(sidebar.getByText(shop.name, { exact: true })).toBeVisible();
  }
  await expect(outside).toHaveCount(0);
  // The fit counts as the user's own move: it is saved, and the list measures from its center.
  await expect.poll(async () => (await camera()).zoom).toBeLessThan(before.zoom);
  await expect
    .poll(async () => {
      const [saved, now] = [await readSavedView(page), await camera()];
      return saved !== null && Math.abs(saved.zoom - now.zoom) < 0.01 && Math.abs(saved.lat - now.lat) < 0.001;
    })
    .toBe(true);
  await expect(sidebar.getByRole("button", { name: new RegExp(id) }).first()).toContainText(/中心から\d+km/);
});

test("the list measures from the user's location while following it, and from the map's center otherwise", async ({
  page,
  context,
  api,
}) => {
  const id = uid();
  const tokyo = await api.createShop({ name: `${id} 東京の店` });
  const osaka = await api.createShop({ name: `${id} 大阪の店`, lat: 34.7025, lng: 135.4959 });
  // Measured from where the shop landed: the fixture moves it off a spot an earlier test took.
  const northOfOsaka = (degrees: number) => ({ latitude: osaka.lat + degrees, longitude: osaka.lng });
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation(northOfOsaka(0.0005));
  await page.goto("/search");
  const sidebar = page.getByRole("complementary");
  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
  await sidebar.getByRole("button", { name: "この地図の範囲内" }).click();
  const rows = sidebar.getByRole("button", { name: new RegExp(id) });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(tokyo.name);
  await expect(rows.nth(0)).toContainText(/中心から[\d.]+k?m/);

  await page.getByRole("button", { name: "現在地を表示" }).click();
  await expect(rows.nth(0)).toContainText(osaka.name);
  await expect(rows.nth(0)).toContainText("現在地から60m");
  await expect(rows.nth(1)).toContainText(/現在地から\d+km/);

  // A fix a few meters off is GPS jitter: the map follows it, the list keeps its distances.
  await exposeMap(page);
  const mapLat = () => page.evaluate(() => (window as unknown as Record<string, any>).__testMap.getCenter().lat);
  await context.setGeolocation(northOfOsaka(0.0007));
  await expect.poll(mapLat).toBeCloseTo(osaka.lat + 0.0007, 4);
  await expect(rows.nth(0)).toContainText("現在地から60m");
  // A walk down the street is not.
  await context.setGeolocation(northOfOsaka(0.002));
  await expect(rows.nth(0)).toContainText("現在地から220m");

  // Dragging the map ends following, and the list measures from where the map stopped.
  const startX = (await sidebar.boundingBox())!.width + 150;
  const startY = page.viewportSize()!.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX - 40, startY, { steps: 6 });
  await page.mouse.up();
  await expect(rows.nth(0)).toContainText(osaka.name);
  await expect(rows.nth(0)).toContainText(/中心から[\d.]+k?m/);

  // A selection puts the shop in the middle of the map left beside the detail panel, and the list measures from
  // there, not from the camera's center under the panel's edge.
  const camera = () =>
    page.evaluate(() => {
      const map = (window as unknown as Record<string, any>).__testMap;
      return { lng: map.getCenter().lng as number, moving: map.isMoving() as boolean };
    });
  await expect.poll(async () => (await camera()).moving).toBe(false);
  // Observe the row before the selection's moveend handler can update it.
  await rows.nth(1).evaluate(el => {
    const state = window as unknown as Record<string, any>;
    state.__testMap.once("moveend", () => { state.__distanceAtStop = el.textContent; });
  });
  await rows.nth(1).click();
  await expect(page.getByRole("heading", { name: tokyo.name })).toBeVisible();
  await expect(rows.nth(0)).toContainText(tokyo.name);
  await expect(rows.nth(0)).toContainText("中心から0m");
  await expect.poll(() => page.evaluate(() => (window as unknown as Record<string, any>).__distanceAtStop)).toContain("中心から0m");
  await expect.poll(async () => (await camera()).moving).toBe(false);
  const settled = (await camera()).lng;
  expect(Math.abs(settled - tokyo.lng)).toBeGreaterThan(0.0005);

  // A drag keeps to the same middle: the shop is now as far from it as the map moved, glide included.
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX - 20, startY, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await camera()).moving).toBe(false);
  const moved = Math.abs((await camera()).lng - settled) * 111195 * Math.cos((tokyo.lat * Math.PI) / 180);
  expect(moved).toBeGreaterThan(15);
  const tens = Math.round(moved / 10);
  await expect(rows.nth(0)).toContainText(
    new RegExp(`中心から(?:${[tens - 1, tens, tens + 1].map((n) => `${n * 10}m`).join("|")})`),
  );
});

test("a hovered pin's name enlarges with it, and a photo enlarges in place of the pin it covers", async ({
  page,
  api,
  baseURL,
}) => {
  const id = uid();
  const plain = await api.createShop({ name: `${id} 店名`, lat: 35.6895315, lng: 139.700492 });
  // Far enough apart that neither name nor pin lies across the other shop's.
  const photo = await api.createShop({
    name: `${id} 写真`,
    lat: plain.lat + 0.006,
    lng: plain.lng + 0.006,
    eaten: true,
    rate: 90,
  });
  await page.route("**/api/v1/shops", async (route) => {
    const response = await route.fetch();
    const { shops } = (await response.json()) as { shops: { id: string }[] };
    const coverThumbUrl = new URL("/favicon.png", baseURL).href;
    await route.fulfill({
      response,
      json: { shops: shops.map((shop) => (shop.id === photo.id ? { ...shop, coverThumbUrl } : shop)) },
    });
  });

  await page.goto("/search");
  const sidebar = page.getByRole("complementary");
  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
  await expect(sidebar.getByText(/^2\s*件\s*\//)).toBeVisible();
  await expect(page.locator(".nm-photo-pin")).toBeVisible();
  await exposeMap(page);

  const near = (shop: { lat: number; lng: number }, dx: number, dy: number) =>
    page.evaluate(
      ({ lat, lng, dx, dy }) => {
        const map = (window as unknown as Record<string, any>).__testMap;
        const rect = map.getCanvas().getBoundingClientRect();
        const pin = map.project([lng, lat]);
        return { x: rect.left + pin.x + dx, y: rect.top + pin.y + dy };
      },
      { lat: shop.lat, lng: shop.lng, dx, dy },
    );
  const expectHover = async (
    { x, y }: { x: number; y: number },
    expected: { cursor: string; enlargedPin: boolean; enlargedPhotos: number; enlargedNames: string[] },
  ) => {
    await page.mouse.move(x, y);
    await expect
      .poll(() =>
        page.evaluate(
          (names) => {
            const map = (window as unknown as Record<string, any>).__testMap;
            return {
              cursor: map.getCanvas().style.cursor as string,
              enlargedPin: document.querySelector<HTMLElement>(".nm-hover-pin")?.style.opacity === "1",
              enlargedPhotos: document.querySelectorAll(".nm-photo-pin-wrap--hover").length,
              enlargedNames: Object.keys(names).filter(
                (name) => map.getFeatureState({ source: "shops", id: names[name] }).hovered,
              ),
            };
          },
          { plain: plain.id, photo: photo.id } as Record<string, string>,
        ),
      )
      .toEqual(expected);
  };
  const onPhoto = { cursor: "pointer", enlargedPin: false, enlargedPhotos: 1, enlargedNames: ["photo"] };

  // Above the photo, where only the pin drawn under it takes the pointer.
  await expectHover(await near(photo, -8, -41), onPhoto);
  await expectHover(await near(photo, 0, -18), onPhoto);

  // Round the photo's edge, over the pin beside it, its border and its picture: the hover never lets go.
  await page.evaluate(() => {
    const wrap = document.querySelector(".nm-photo-pin-wrap")!;
    const seen = ((window as unknown as Record<string, any>).__hoverLost = { count: 0 });
    new MutationObserver(() => {
      seen.count += wrap.classList.contains("nm-photo-pin-wrap--hover") ? 0 : 1;
    }).observe(wrap, { attributeFilter: ["class"] });
  });
  for (const [dx, dy] of [[-17, -33], [-18.5, -18], [-12, -18], [-8, -41], [0, -37], [15, -5], [0, -18]]) {
    const { x, y } = await near(photo, dx, dy);
    await page.mouse.move(x, y, { steps: 6 });
    await nextFrames(page, 2);
  }
  expect(await page.evaluate(() => (window as unknown as Record<string, any>).__hoverLost.count)).toBe(0);
  await expectHover(await near(plain, 0, -18), {
    cursor: "pointer",
    enlargedPin: true,
    enlargedPhotos: 0,
    enlargedNames: ["plain"],
  });
  await expectHover(await near(plain, 150, 60), { cursor: "", enlargedPin: false, enlargedPhotos: 0, enlargedNames: [] });
});

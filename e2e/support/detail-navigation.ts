import type { Locator } from "@playwright/test";
import { ADMIN_STATE } from "./env.ts";
import { expect, test, uid, type Shop } from "./fixtures.ts";
import { exposeMap, measurePin as measure, nextFrames, readSavedView } from "./map.ts";
import { waitForSheetPeek } from "./mobile-sheet.ts";

async function waitForSheetToSettle(sheet: Locator) {
  await expect.poll(() => sheet.evaluate(el => el.getAnimations().length)).toBe(0);
}

export function detailNavigationTests(mobile: boolean) {
  test.use({ viewport: mobile ? { width: 412, height: 915 } : { width: 1280, height: 800 } });

  test("detail navigation centers a list pick, keeps visible pins still and restores the list", async ({ page, api }, info) => {
    const id = uid();
    const a = await api.createShop({ name: `${id} 中華そば`, lat: 35.6901, lng: 139.7005 });
    const b = await api.createShop({ name: `${id} 釜揚げ`, category: "udon", lat: a.lat, lng: a.lng + 0.002 });
    await page.goto("/about");
    const url = "/search?from=list#menu";
    await page.goto(url);
    await page.getByPlaceholder("店名・読み・エリア・タグで検索...").filter({ visible: true }).fill(id);
    const sheet = page.locator('[data-mobile-sheet="container"]');
    if (mobile) await sheet.getByRole("button", { name: "パネルを広げる" }).click();
    const row = (shop: Shop) => page.getByRole("button", { name: new RegExp(shop.name) });
    await expect(row(a)).toBeInViewport();
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
    await exposeMap(page);
    const sheetTop = () => sheet.evaluate(el => el.getBoundingClientRect().top);
    if (mobile) await waitForSheetToSettle(sheet);
    const top = mobile ? await sheetTop() : 0;
    expect((await measure(page, a)).view.zoom).toBeLessThan(14);
    const detail = async (shop: Shop) => {
      await expect(page).toHaveURL(`/search?from=list&shop=${shop.id}#menu`);
      await expect(page.getByRole("heading", { name: shop.name })).toBeVisible();
      if (mobile) await waitForSheetToSettle(sheet);
      await expect(page.getByRole("button", { name: "この店で記録" })).toHaveCount(0);
    };
    const centered = async (shop: Shop) => {
      await detail(shop);
      await expect.poll(async () => (await measure(page, shop)).error).toBeLessThan(2);
      await expect.poll(async () => (await measure(page, shop)).moving).toBe(false);
      const { view } = await measure(page, shop);
      expect(view.zoom).toBe(15);
      await expect.poll(() => readSavedView(page)).toEqual(view);
    };
    const list = async (shop: Shop) => {
      await expect(page).toHaveURL(url);
      if (mobile) {
        await waitForSheetToSettle(sheet);
        await expect.poll(sheetTop).toBeCloseTo(top, 0);
      }
      await expect(row(shop)).toBeInViewport();
    };
    const still = async (shop: Shop, view: Awaited<ReturnType<typeof measure>>["view"]) => {
      await detail(shop);
      await nextFrames(page, 3);
      expect(await measure(page, shop)).toMatchObject({ view, moving: false });
    };
    const tapB = async () => {
      const { x, y, view } = await measure(page, b);
      if (mobile) await page.touchscreen.tap(x, y - 15);
      else await page.mouse.click(x, y - 15);
      await still(b, view);
    };
    await row(a).click();
    await centered(a);
    if (mobile) await expect(sheet).toHaveAttribute("data-detent", "half");
    await page.screenshot({ scale: "css", path: info.outputPath("selected.png") });
    await tapB();
    await page.screenshot({ scale: "css", path: info.outputPath("second.png") });
    // Zoomed out, a step through the history that zoomed in like a list pick would show.
    await page.evaluate(
      ({ lat, lng }) => (window as unknown as Record<string, any>).__testMap.zoomTo(13, { around: [lng, lat], duration: 0 }),
      a,
    );
    const zoomedOut = (await measure(page, a)).view;
    expect(zoomedOut.zoom).toBe(13);
    await page.goBack();
    await still(a, zoomedOut);
    await page.goBack();
    await list(a);
    await page.goForward();
    await still(a, zoomedOut);
    await page.goForward();
    await still(b, zoomedOut);
    await page.reload();
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
    await exposeMap(page);
    await centered(b);
    await page.getByRole("button", { name: "閉じる", exact: true }).click();
    await list(b);
    await row(a).click();
    await centered(a);
    await tapB();
    const beforeClose = (await measure(page, b)).view;
    await page.getByRole("button", { name: "閉じる", exact: true }).evaluate((el: HTMLButtonElement) => {
      el.click();
      el.click();
    });
    await list(b);
    expect((await measure(page, b)).view).toEqual(beforeClose);
    await page.screenshot({ scale: "css", path: info.outputPath("closed.png") });
    await page.goBack();
    await expect(page).toHaveURL("/about");
  });

  test("detail navigation reveals an offscreen row on close", async ({ page, api }) => {
    const id = uid();
    const last = await api.createShop({ name: `${id} 未訪問`, lat: 35.6896, lng: 139.7005 });
    for (let i = 0; i < 10; i++) {
      await api.createShop({
        name: `${id} 訪問済み${i}`, lat: last.lat + 0.004, lng: last.lng - 0.002 + i * 0.0004,
        eaten: true, rate: 80,
      });
    }
    await page.goto("/search");
    await page.getByPlaceholder("店名・読み・エリア・タグで検索...").filter({ visible: true }).fill(id);
    const sheet = page.locator('[data-mobile-sheet="container"]');
    if (mobile) {
      await sheet.getByRole("button", { name: "パネルを広げる" }).click();
      await waitForSheetToSettle(sheet);
    }
    await expect(page.getByRole("button", { name: /訪問済み/ }).first()).toBeInViewport();
    const row = page.getByRole("button", { name: new RegExp(last.name) });
    await expect(row).not.toBeInViewport();
    await exposeMap(page);
    const tapPin = async () => {
      const { x, y } = await measure(page, last);
      await expect.poll(() => page.evaluate(({x, y, id}) => {
        const map = (window as unknown as Record<string, any>).__testMap;
        return map.queryRenderedFeatures([x, y - 15]).some((f: any) => f.properties.id === id);
      }, { x, y, id: last.id })).toBe(true);
      if (mobile) await page.touchscreen.tap(x, y - 15);
      else await page.mouse.click(x, y - 15);
    };
    await tapPin();
    await expect(page.getByRole("heading", { name: last.name })).toBeVisible();
    if (mobile) await expect(sheet).toHaveAttribute("data-detent", "half");
    await page.getByRole("button", { name: "閉じる", exact: true }).click();
    await expect(row).toBeInViewport({ ratio: 0.95 });
    if (mobile) {
      const query = page.getByPlaceholder("店名・読み・エリア・タグで検索...").filter({ visible: true });
      const scroller = sheet.locator('[data-mobile-sheet="scroller"]');
      await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
      await query.fill(id + " 訪問済み");
      await expect(row).toHaveCount(0);
      await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(0);
      await query.fill(id);
      await expect(sheet.getByText(/^11\s*件$/)).toBeVisible();
      await page.goForward();
      await expect(page.getByRole("heading", { name: last.name })).toBeVisible();
      await expect.poll(async () => (await measure(page, last)).error).toBeLessThan(2);
      await expect.poll(async () => (await measure(page, last)).moving).toBe(false);
      await page.getByRole("button", { name: "閉じる", exact: true }).click();
      await expect(row).toBeInViewport({ ratio: 0.95 });
      await query.fill(id + " 該当なし");
      await expect(sheet.getByText("該当なし")).toBeVisible();
      await query.fill(id);
      await expect(sheet.getByRole("button", { name: /訪問済み/ }).first()).toBeInViewport();
      await expect(row).not.toBeInViewport();
      await expect.poll(() => scroller.evaluate(el => el.scrollTop)).toBe(0);
      await sheet.getByRole("button", { name: "パネルを広げる" }).click();
      await waitForSheetToSettle(sheet);
      await sheet.getByRole("button", { name: "パネルを下げる" }).click();
      await expect(sheet).toHaveAttribute("data-detent", "collapsed");
      await waitForSheetToSettle(sheet);
      await tapPin();
      await waitForSheetPeek(page);
      await page.getByRole("button", { name: "閉じる", exact: true }).click();
      await expect(sheet).toHaveAttribute("data-detent", "collapsed");
      await waitForSheetToSettle(sheet);
      await sheet.getByRole("button", { name: "パネルを広げる" }).click();
      await expect(sheet.getByRole("button", { name: /訪問済み/ }).first()).toBeInViewport();
      await expect(row).not.toBeInViewport();
    }
  });

  test("detail navigation centers the shop opened from a 食べた記録 album tile", async ({ page, api }) => {
    const shop = await api.createShop({ name: `${uid()} アルバムの店` });
    // Dated tomorrow, the latest day the server takes, so it leads the newest-first album
    // even after other tests saved records dated today.
    const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    await api.addMealRecord({ shopIds: [shop.id], eatenOn: tomorrow });
    await page.goto("/search");
    await expect(page.locator(".maplibregl-canvas")).toBeVisible();
    await exposeMap(page);
    await page.getByRole("link", { name: mobile ? "食べた記録" : "食べた記録をすべて見る", exact: true }).click();
    await page.getByRole("button", { name: shop.name }).click();
    await page.getByRole("link", { name: shop.name, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`shop=${shop.id}`));
    if (mobile) await waitForSheetPeek(page);
    await expect.poll(async () => (await measure(page, shop)).error).toBeLessThan(2);
  });

  test("detail navigation replaces a shared URL when closed", async ({ page, api }) => {
    const shop = await api.createShop({ name: `${uid()} 共有` });
    await page.goto(`/search?shop=${shop.id}&ref=share#menu`);
    const length = await page.evaluate(() => history.length);
    await page.getByRole("button", { name: "閉じる", exact: true }).click();
    await expect(page).toHaveURL("/search?ref=share#menu");
    expect(await page.evaluate(() => history.length)).toBe(length);
  });

  test.describe("admin", () => {
    test.use({ storageState: ADMIN_STATE });
    test("detail navigation adds a record to the selected shop", async ({ page, api }, info) => {
      const shop = await api.createShop({ name: `${uid()} 味噌らーめん` });
      const other = await api.createShop({ name: `${uid()} 塩らーめん` });
      const url = `/search?shop=${shop.id}`;
      await page.goto("/about");
      await page.getByRole("link", { name: mobile ? "地図" : "地図に戻る", exact: true }).click();
      await page.getByPlaceholder("店名・読み・エリア・タグで検索...").filter({ visible: true }).fill(shop.name);
      if (mobile) await page.getByRole("button", { name: "パネルを広げる" }).click();
      await page.getByRole("button", { name: new RegExp(shop.name) }).click();
      await expect(page).toHaveURL(url);
      if (mobile) {
        const sheet = page.locator('[data-mobile-sheet="container"]');
        await expect(sheet).toHaveAttribute("data-detent", "half");
        await sheet.getByRole("button", { name: "パネルを広げる" }).click();
        await expect(sheet).toHaveAttribute("data-detent", "full");
        await waitForSheetToSettle(sheet);
      }
      const add = page.getByRole("button", { name: "この店で記録" });
      await add.scrollIntoViewIfNeeded({ timeout: 5000 });
      await page.screenshot({ scale: "css", path: info.outputPath("record.png") });
      await add.click();
      const form = page.getByRole("group", { name: "食べた記録を追加", exact: true });
      await expect(form).toContainText(shop.name);
      await form.getByRole("textbox", { name: "メニュー名" }).fill("味玉味噌");
      await page.goBack();
      await expect(page).toHaveURL("/search");
      await expect(form.getByRole("textbox", { name: "メニュー名" })).toHaveValue("味玉味噌");
      await page.goBack();
      await expect(page).toHaveURL("/about");
      await expect(form).toBeHidden();
      await page.goForward();
      await expect(form.getByRole("textbox", { name: "メニュー名" })).toHaveValue("味玉味噌");
      await page.goForward();
      await expect(page).toHaveURL(url);
      await expect(form).toContainText(shop.name);
      await form.getByRole("button", { name: "食べた記録を保存" }).click();
      await expect(page.getByRole("list", { name: "食べた記録" })).toContainText("味玉味噌");
      await expect(page).toHaveURL(url);
      expect(await api.listMealRecords(shop.id)).toHaveLength(1);
      await page.getByRole("button", { name: "閉じる", exact: true }).click();
      await page.getByRole("button", { name: "この地図の範囲内", pressed: true }).click();
      await page.getByPlaceholder("店名・読み・エリア・タグで検索...").filter({ visible: true }).fill(other.name);
      await page.getByRole("button", { name: new RegExp(other.name) }).click();
      if (mobile) {
        const sheet = page.locator('[data-mobile-sheet="container"]');
        await sheet.getByRole("button", { name: "パネルを広げる" }).click();
        await waitForSheetToSettle(sheet);
      }
      await add.click();
      await expect(form).toContainText(other.name);
      await expect(form).not.toContainText(shop.name);
      await expect(form.getByRole("textbox", { name: "メニュー名" })).toHaveValue("");
    });
  });
}

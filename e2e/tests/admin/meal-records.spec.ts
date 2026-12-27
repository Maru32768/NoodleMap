import type { Locator, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { interruptBeforeResponse, interruptSessionRefresh, openEditModal } from "../../support/admin.ts";
import { expect, test, uid } from "../../support/fixtures.ts";

// A 320 x 240 JPEG of a few KB.
const MEAL_RECORD_IMAGE = fileURLToPath(new URL("../../fixtures/meal-record-image.jpg", import.meta.url));

test("admin selects an older regular-menu record for the cover and OGP and can restore automatic selection", async ({ page, api, asGuest }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 代表の記録を選ぶ店` });
  for (const [eatenOn, name, isLimited] of [
    ["2025-01-01", "レギュラー中華そば", false],
    ["2025-02-01", "イベント限定そば", true],
  ] as const) {
    const response = await page.request.post("/api/v1/auth/meal-records", {
      data: { shopIds: [shop.id], eatenOn, menuItems: [{ name, isLimited }] },
    });
    expect(response.ok()).toBe(true);
  }
  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  const list = dialog.getByRole("list", { name: "食べた記録" });
  const regularEntry = list.locator(":scope > li").filter({ hasText: "レギュラー中華そば" });
  const limitedEntry = list.locator(":scope > li").filter({ hasText: "イベント限定そば" });
  for (const entry of [regularEntry, limitedEntry]) {
    await addImageThroughForm(dialog, entry);
  }
  const records = await api.listMealRecords(shop.id);
  const limited = records[0];
  const regular = records[1];
  await expect.poll(async () => (await api.getShop(shop.id)).coverPhotoUrl).toBe(limited.images[0].url);
  const ogUrl = async () => {
    const html = await (await page.request.get(`/api/v1/og/shops/${shop.id}`)).text();
    return html.match(/og:image" content="([^"]+)"/)?.[1];
  };
  const automaticOg = await ogUrl();
  expect(automaticOg).toBeTruthy();
  await regularEntry.getByRole("button", { name: "代表にする" }).click();
  await expect(regularEntry.getByText("代表に選択中")).toBeVisible();
  await expect.poll(async () => (await api.getShop(shop.id)).representativeMealRecordId).toBe(regular.id);
  expect((await api.getShop(shop.id)).coverPhotoUrl).toBe(regular.images[0].url);
  expect(await ogUrl()).not.toBe(automaticOg);
  await page.screenshot({ path: "test-results/representative-meal-record.png", fullPage: true });
  await asGuest(async (guestPage) => {
    await guestPage.goto(`/search?shop=${shop.id}`);
    const cover = guestPage.locator("#root").getByRole("img", { name: `${shop.name}の代表写真` }).filter({ visible: true });
    await expect(cover).toHaveAttribute("src", regular.images[0].url);
    await expect(cover).toHaveJSProperty("naturalWidth", 320);
  });
  await dialog.getByRole("button", { name: "自動選択に戻す" }).click();
  await expect(regularEntry.getByText("代表に選択中")).toHaveCount(0);
  await expect.poll(async () => (await api.getShop(shop.id)).coverPhotoUrl).toBe(limited.images[0].url);
  expect((await api.getShop(shop.id)).representativeMealRecordId).toBeUndefined();
  expect(await ogUrl()).toBe(automaticOg);
});

test("collaboration records share photos and a reusable venue and can be detached and deleted from either shop", async ({ page, api, asGuest }) => {
  const id = uid();
  const a = await api.createShop({ name: `${id} コラボA` });
  const b = await api.createShop({ name: `${id} コラボB` });
  const venueName = `${id} ラーメンWalkerキッチン`;
  const privateNote = `${id} 非公開の感想`;
  let dialog = await openEditModal(page, a.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  await dialog.getByRole("button", { name: "食べた記録を追加" }).click();
  let form = dialog.getByRole("group", { name: "食べた記録を追加", exact: true });
  await form.getByRole("combobox", { name: "提供した店舗" }).fill(b.name);
  await page.getByRole("option", { name: b.name, exact: true }).click();
  await form.getByLabel("催事・出店先", { exact: true }).fill(venueName);
  await form.getByRole("textbox", { name: "メニュー名" }).fill("A×B 限定そば");
  await form.getByRole("spinbutton", { name: "お気に入り度" }).fill("90");
  await form.getByRole("textbox", { name: "メモ（自分用）" }).fill(privateNote);
  await form.getByRole("combobox", { name: "提供した店舗" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: "test-results/collaboration-form.png", fullPage: true });
  await form.getByRole("button", { name: "食べた記録を保存" }).click();
  await expect(dialog.getByRole("list", { name: "食べた記録" })).toContainText("A×B 限定そば");
  const shared = (await api.listMealRecords(a.id))[0];
  expect(shared.shops.map((shop) => shop.id)).toEqual([a.id, b.id]);
  expect((await api.listMealRecords(b.id))[0].id).toBe(shared.id);
  const venue = shared.venue!;
  const entry = dialog.getByRole("list", { name: "食べた記録" }).locator(":scope > li");
  await addImageThroughForm(dialog, entry);
  await expect.poll(async () => (await api.getShop(a.id)).coverPhotoUrl).toBeTruthy();
  const cover = (await api.getShop(a.id)).coverPhotoUrl;
  expect((await api.getShop(b.id)).coverPhotoUrl).toBe(cover);
  await dialog.getByRole("button", { name: "閉じる", exact: true }).click();

  dialog = await openEditModal(page, b.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  await dialog.getByRole("button", { name: "食べた記録を追加" }).click();
  form = dialog.getByRole("group", { name: "食べた記録を追加", exact: true });
  await form.getByRole("button", { name: "候補", exact: true }).click();
  await form
    .getByRole("listbox", { name: "催事・出店先の候補" })
    .getByRole("option", { name: new RegExp(venueName) })
    .click();
  await expect(form.getByLabel("催事・出店先", { exact: true })).toHaveValue(venueName);
  await form.getByRole("textbox", { name: "メニュー名" }).fill("B 単独そば");
  await form.getByRole("button", { name: "食べた記録を保存" }).click();
  await expect(dialog.getByRole("list", { name: "食べた記録" }).locator(":scope > li")).toHaveCount(2);
  expect((await api.listMealRecords(b.id)).every((mealRecord) => mealRecord.venue?.id === venue.id)).toBe(true);

  await asGuest(async (guestPage) => {
    await guestPage.goto(`/search?shop=${a.id}`);
    await guestPage.locator("#root").getByRole("link", { name: venueName, exact: true }).filter({ visible: true }).click();
    await expect(guestPage.getByRole("heading", { name: venueName, exact: true })).toBeVisible();
    const list = guestPage.getByRole("list", { name: "食べた記録", exact: true });
    const sharedCard = list.getByRole("listitem").filter({ hasText: "限定そば" });
    await expect(sharedCard).toHaveCount(1);
    await expect(list).toContainText("B 単独そば");
    await expect(sharedCard.getByRole("img", { name: `${a.name} × ${b.name}の写真` })).toBeVisible();
    await sharedCard.getByRole("button").click();
    const detail = guestPage.getByRole("dialog");
    await expect(detail.getByRole("link", { name: a.name, exact: true })).toBeVisible();
    await expect(detail.getByRole("list", { name: "記録の画像" })).toBeVisible();
    await expect(guestPage.locator("body")).not.toContainText(privateNote);
    const json = await guestPage.request.get(`/api/v1/venues/${venue.id}/meal-records`);
    expect(await json.text()).not.toContain("privateNote");
    await guestPage.screenshot({ path: "test-results/venue-history.png", fullPage: true });
  });

  const sharedEntry = dialog.getByRole("listitem").filter({ hasText: "A×B 限定そば" });
  await sharedEntry.getByRole("button", { name: "食べた記録を編集" }).click();
  const edit = dialog.getByRole("group", { name: "食べた記録を編集", exact: true });
  await edit.getByRole("button", { name: `Remove ${a.name}`, exact: true }).click();
  await edit.getByRole("textbox", { name: "メモ（公開）" }).fill("Bから編集");
  await edit.getByRole("button", { name: "食べた記録を保存" }).click();
  // The list, not the dialog: the form stays open while it saves, and its memo field matches the text too.
  await expect(dialog.getByRole("list", { name: "食べた記録" }).getByText("Bから編集")).toBeVisible();
  expect(await api.listMealRecords(a.id)).toEqual([]);
  expect((await api.getShop(a.id)).coverPhotoUrl).toBeUndefined();
  const kept = (await api.listMealRecords(b.id)).find((mealRecord) => mealRecord.id === shared.id)!;
  expect(kept.shops.map((shop) => shop.id)).toEqual([b.id]);
  expect(kept.images).toHaveLength(1);
  const deletedPhoto = await page.request.delete(`/api/v1/auth/meal-record-images/${kept.images[0].id}`);
  expect(deletedPhoto.ok()).toBe(true);
  expect((await api.getShop(b.id)).coverPhotoUrl).toBeUndefined();
  await sharedEntry.getByRole("button", { name: "食べた記録を削除" }).click();
  const confirm = page.getByRole("dialog").filter({ hasText: "紐づいているすべての店舗から" });
  await confirm.getByRole("button", { name: "削除", exact: true }).click();
  await expect(dialog.getByRole("list", { name: "食べた記録" }).locator(":scope > li")).toHaveCount(1);
  const history = await page.request.get(`/api/v1/venues/${venue.id}/meal-records`);
  expect((await history.json()).mealRecords.map((mealRecord: { id: string }) => mealRecord.id)).not.toContain(shared.id);
});

async function addImageThroughForm(dialog: Locator, entry: Locator) {
  await entry.getByRole("button", { name: "食べた記録を編集" }).click();
  const form = dialog.getByRole("group", { name: "食べた記録を編集", exact: true });
  await form.getByLabel("追加する画像ファイル").setInputFiles(MEAL_RECORD_IMAGE);
  await expect(form.getByRole("list", { name: "記録の画像" }).getByRole("img", { name: "画像 1" })).toHaveJSProperty("naturalWidth", 320);
  await form.getByRole("button", { name: "食べた記録を保存" }).click();
  await expect(entry.getByRole("list", { name: "記録の画像" }).getByRole("listitem")).toHaveCount(1);
}

test("admin records a meal record of two menu items that guests see without its private note", async ({ page, api, asGuest }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 食べた記録を追加する店` });
  const publicNote = `${id} 公開メモ`;
  const privateNote = `${id} 自分用メモ`;

  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  await dialog.getByRole("button", { name: "食べた記録を追加" }).click();
  const form = dialog.getByRole("group", { name: "食べた記録を追加" });
  // 連食: two 食べたメニュー in one meal record, the second one 限定.
  const firstItem = form.getByRole("group", { name: "メニュー 1" });
  await firstItem.getByRole("textbox", { name: "メニュー名" }).fill("特製中華そば");
  await firstItem.getByRole("spinbutton", { name: "価格" }).fill("1200");
  await form.getByRole("button", { name: "＋ メニューを追加" }).click();
  const secondItem = form.getByRole("group", { name: "メニュー 2" });
  await secondItem.getByRole("textbox", { name: "メニュー名" }).fill("限定煮干しつけ麺");
  await secondItem.getByText("限定", { exact: true }).click();
  await secondItem.getByRole("spinbutton", { name: "価格" }).fill("1300");
  await expect(form).toContainText("合計 ¥2,500");
  await form.getByRole("spinbutton", { name: "お気に入り度" }).fill("85");
  // A record with a 限定 item does not rate the shop unless ticked.
  const reflect = form.getByRole("checkbox", { name: "店舗のお気に入り度にも反映" });
  await expect(reflect).not.toBeChecked();
  await form.getByText("店舗のお気に入り度にも反映").click();
  await expect(reflect).toBeChecked();
  await form.getByRole("textbox", { name: "メモ（公開）" }).fill(publicNote);
  await form.getByRole("textbox", { name: "メモ（自分用）" }).fill(privateNote);
  await form.getByRole("button", { name: "食べた記録を保存" }).click();

  await expect(page.getByText("食べた記録を保存しました")).toBeVisible();
  const entry = dialog.getByRole("list", { name: "食べた記録" }).getByRole("listitem");
  await expect(entry).toHaveCount(1);
  await expect(entry).toContainText("特製中華そば¥1,200限定煮干しつけ麺限定¥1,300合計¥2,500");
  await expect(entry).toContainText(privateNote);
  expect(await api.getShop(shop.id)).toMatchObject({ eaten: true, rate: 85, favorite: true, mealRecordCount: 1 });
  // The shop list was refreshed: 削除 is locked and, once the modal is closed,
  // the row counts the mealRecord.
  await dialog.getByRole("button", { name: "店舗情報", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "削除", exact: true })).toBeDisabled();
  await expect(dialog.getByText("食べた記録がある店舗は削除できません")).toBeVisible();
  // The record reflected its rate while the modal was open.
  await expect(dialog.getByRole("spinbutton", { name: "店舗のお気に入り度" })).toHaveValue("85");
  await dialog.getByRole("button", { name: "キャンセル", exact: true }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("row").filter({ hasText: shop.name })).toContainText("1件");

  await asGuest(async (guestPage) => {
    await guestPage.goto(`/search?shop=${shop.id}`);
    const detail = guestPage
      .locator("#root")
      .getByRole("button", { name: "閉じる" })
      .locator("..");
    await expect(detail.getByText("お気に入り度 - Favorite")).toBeVisible();
    await expect(detail.getByText("1件の記録")).toBeVisible();
    const mealRecords = guestPage.getByRole("list", { name: "食べた記録" }).filter({ visible: true });
    await expect(mealRecords).toContainText(publicNote);
    await expect(mealRecords).toContainText("85");
    await expect(mealRecords).toContainText("特製中華そば¥1,200限定煮干しつけ麺限定¥1,300合計¥2,500");
    await expect(mealRecords).not.toContainText(privateNote);
    await expect(guestPage.getByText(privateNote)).toHaveCount(0);
  });
});

test("deleting a shop's only meal record returns it to 気になる", async ({ page, api, asGuest }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 訪問を消す店`, eaten: true, rate: 85 });

  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  await dialog.getByRole("button", { name: "食べた記録を削除" }).click();
  const confirm = page.getByRole("dialog").filter({ hasText: "の食べた記録を削除しますか？" });
  await confirm.getByRole("button", { name: "削除", exact: true }).click();

  await expect(page.getByText("食べた記録を削除しました")).toBeVisible();
  await expect(dialog.getByText("まだ食べた記録がありません")).toBeVisible();
  // The shop's own お気に入り度 outlives the record.
  expect(await api.getShop(shop.id)).toMatchObject({ eaten: false, rate: 85, mealRecordCount: 0 });
  await dialog.getByRole("button", { name: "店舗情報", exact: true }).click();
  await expect(dialog.getByRole("button", { name: "削除", exact: true })).toBeEnabled();

  await asGuest(async (guestPage) => {
    await guestPage.goto(`/search?shop=${shop.id}`);
    await expect(guestPage.locator("#root").getByRole("button", { name: "閉じる" })).toBeVisible();
    await expect(guestPage.getByText("お気に入り度 - Favorite")).toHaveCount(0);
    await expect(guestPage.getByRole("list", { name: "食べた記録" })).toHaveCount(0);
  });
});

test("admin adds a meal record image that guests see in the meal record and as the 代表写真", async ({
  page,
  api,
  asGuest,
}) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 写真のある店`, eaten: true, rate: 80 });
  const caption = `${id} 特製中華そば`;

  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  const entry = dialog.getByRole("list", { name: "食べた記録" }).locator(":scope > li");
  await entry.getByRole("button", { name: "食べた記録を編集" }).click();
  const form = dialog.getByRole("group", { name: "食べた記録を編集", exact: true });
  await form.getByLabel("追加する画像ファイル").setInputFiles(MEAL_RECORD_IMAGE);

  const draftImages = form.getByRole("list", { name: "記録の画像" });
  await expect(draftImages.getByRole("listitem")).toHaveCount(1);
  await expect(draftImages.getByText("代表")).toBeVisible();
  // The preview loads before anything reaches the server.
  await expect(draftImages.getByRole("img", { name: "画像 1" })).toHaveJSProperty("naturalWidth", 320);
  await draftImages.getByRole("textbox", { name: "画像 1 のキャプション" }).fill(caption);
  expect((await api.listMealRecords(shop.id))[0].images).toEqual([]);
  expect((await api.getShop(shop.id)).coverPhotoUrl).toBeUndefined();

  await form.getByRole("button", { name: "食べた記録を保存" }).click();
  await expect(page.getByText("食べた記録を保存しました")).toBeVisible();

  const images = entry.getByRole("list", { name: "記録の画像" });
  await expect(images.getByRole("listitem")).toHaveCount(1);
  // The stored JPEG loads (320 x 240, under the server's 2048 px limit).
  await expect(images.locator("img")).toHaveJSProperty("naturalWidth", 320);
  expect((await api.listMealRecords(shop.id))[0].images[0].caption).toBe(caption);
  expect((await api.getShop(shop.id)).coverPhotoUrl).toBeTruthy();

  // The lightbox closes on its own over the modal.
  await images.getByRole("button", { name: `画像 1 / 1: ${caption}を拡大` }).click();
  const adminLightbox = page.getByRole("dialog").filter({ hasText: "1 / 1" });
  // A dialog takes Escape a frame after it appears, when it also takes focus; until then the modal below would close.
  await expect(adminLightbox.getByRole("button", { name: "閉じる" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(adminLightbox).toBeHidden();
  await expect(dialog).toBeVisible();

  await asGuest(async (guestPage) => {
    await guestPage.goto(`/search?shop=${shop.id}`);
    const cover = guestPage.locator("#root").getByRole("img", { name: `${shop.name}の代表写真` }).filter({ visible: true });
    await expect(cover).toHaveJSProperty("naturalWidth", 320);
    const mealRecordImages = guestPage.getByRole("list", { name: "記録の画像" }).filter({ visible: true });
    await mealRecordImages.getByRole("button", { name: `画像 1 / 1: ${caption}を拡大` }).click();
    const lightbox = guestPage.getByRole("dialog");
    await expect(lightbox.getByRole("img", { name: caption })).toHaveJSProperty("naturalWidth", 320);
    await expect(lightbox).toContainText(caption);
    await expect(lightbox.getByRole("button", { name: "閉じる" })).toBeFocused();
    await guestPage.keyboard.press("Escape");
    await expect(lightbox).toBeHidden();
    // Esc closed only the lightbox.
    await expect(cover).toBeVisible();
  });

  await entry.getByRole("button", { name: "食べた記録を編集" }).click();
  await form.getByRole("button", { name: "画像 1 を削除" }).click();
  expect((await api.listMealRecords(shop.id))[0].images).toHaveLength(1);
  await form.getByRole("button", { name: "食べた記録を保存" }).click();
  await expect(images).toHaveCount(0);
  await expect(form).toBeHidden();
  expect((await api.getShop(shop.id)).coverPhotoUrl).toBeUndefined();

  await asGuest(async (guestPage) => {
    await guestPage.goto(`/search?shop=${shop.id}`);
    await expect(guestPage.locator("#root").getByRole("button", { name: "閉じる" })).toBeVisible();
    await expect(guestPage.getByRole("list", { name: "食べた記録" }).filter({ visible: true })).toBeVisible();
    await expect(guestPage.getByRole("img", { name: `${shop.name}の代表写真` })).toHaveCount(0);
    await expect(guestPage.getByRole("list", { name: "記録の画像" })).toHaveCount(0);
  });
});

test("admin adds a meal record image by dropping the file onto the image area", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} ドロップする店`, eaten: true, rate: 80 });

  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  await dialog.getByRole("button", { name: "食べた記録を編集" }).click();
  const jpeg = (await readFile(MEAL_RECORD_IMAGE)).toString("base64");
  const dataTransfer = await page.evaluateHandle((base64) => {
    const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([bytes], "dropped.jpg", { type: "image/jpeg" }));
    return transfer;
  }, jpeg);
  const area = dialog.getByRole("group", { name: /^画像（/ });
  await area.dispatchEvent("dragenter", { dataTransfer });
  await area.dispatchEvent("dragover", { dataTransfer });
  await area.dispatchEvent("drop", { dataTransfer });

  const images = dialog.getByRole("list", { name: "記録の画像" });
  await expect(images.getByRole("listitem")).toHaveCount(1);
  await expect(images.getByRole("img", { name: "画像 1" })).toHaveJSProperty("naturalWidth", 320);
  await dialog.getByRole("button", { name: "食べた記録を保存" }).click();
  await expect(page.getByText("食べた記録を保存しました")).toBeVisible();
  expect((await api.listMealRecords(shop.id))[0].images).toHaveLength(1);
});

test("an interrupted draft save leaves publication for a new confirmation", async ({ page, api }) => {
  const shop = await api.createShop({ name: `${uid()} 公開を再開する店` });
  const privateNote = `${uid()} 公開待ち`;
  const path = "/api/v1/auth/meal-record-drafts";
  const draft = await page.request.post(path, { data: { shopIds: [shop.id], privateNote } });
  expect(draft.ok()).toBe(true);
  const { id } = await draft.json();
  await page.goto("/admin");
  await page.getByRole("button", { name: /^今日/ }).click();
  const row = page.getByText(privateNote, { exact: true }).locator("../..");
  await row.getByRole("button", { name: "編集･公開" }).click();
  const edit = page.getByRole("group", { name: "下書きを編集", exact: true });
  const publish = edit.getByRole("button", { name: "公開する" });
  await interruptBeforeResponse(page, `**${path}/${id}`, () => publish.click());
  await expect(edit.getByRole("alert")).toContainText("処理を中断しました");
  expect((await page.request.get(`${path}/${id}`)).status()).toBe(200);
  expect(await api.listMealRecords(shop.id)).toEqual([]);

  await publish.click();
  await expect(page.getByText("下書きを公開しました")).toBeVisible();
  expect((await page.request.get(`${path}/${id}`)).status()).toBe(404);
  expect(await api.listMealRecords(shop.id)).toHaveLength(1);
});

test("an image in a private draft survives a reload and is published under a new record", async ({ page, api, asGuest }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 下書きの店` });
  const note = `${id} 自分用の下書き`;
  const drafts = "/api/v1/auth/meal-record-drafts";
  const today = () => page.getByRole("button", { name: /^今日/ }).click();
  await page.goto("/admin");
  await today();
  await page.getByRole("button", { name: "写真なしで記録する" }).click();
  const form = page.getByRole("group", { name: "食べた記録を追加", exact: true });
  await form.getByRole("combobox", { name: "提供した店舗" }).fill(shop.name);
  await page.getByRole("option", { name: shop.name, exact: true }).click();
  await form.getByRole("textbox", { name: "メモ（自分用）" }).fill(note);
  await form.getByLabel("追加する画像ファイル").setInputFiles(MEAL_RECORD_IMAGE);
  await expect(form.getByRole("img", { name: "画像 1" })).toHaveJSProperty("naturalWidth", 320);
  await form.getByRole("textbox", { name: "画像 1 のキャプション" }).fill("公開前");
  const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(drafts));
  await form.getByRole("button", { name: "下書き保存" }).click();
  const { id: draftId } = await (await created).json();
  await expect(page.getByText("下書きを保存しました")).toBeVisible();
  expect(await api.listMealRecords(shop.id)).toEqual([]);
  const draft = await (await page.request.get(`${drafts}/${draftId}`)).json();
  expect(draft.images).toHaveLength(1);
  const photo = draft.images[0];
  expect(photo.caption).toBe("公開前");
  expect(new URL(photo.url).origin).toBe(new URL(page.url()).origin);
  expect(new URL(photo.thumbUrl).origin).toBe(new URL(page.url()).origin);
  const privateImage = await page.request.get(photo.url);
  expect(privateImage.status()).toBe(200);
  expect(privateImage.headers()["cache-control"]).toContain("private");
  const privateThumb = await page.request.get(photo.thumbUrl);
  expect(privateThumb.status()).toBe(200);
  expect(privateThumb.headers()["cache-control"]).toContain("private");
  await asGuest(async (guest) => {
    for (const url of [`${drafts}/${draftId}`, photo.url, photo.thumbUrl]) {
      expect((await guest.request.get(url)).status()).toBe(401);
    }
  });

  await page.reload();
  await today();
  const row = page.getByText(note, { exact: true }).locator("../..");
  await row.getByRole("button", { name: "編集･公開" }).click();
  const edit = page.getByRole("group", { name: "下書きを編集", exact: true });
  await expect(edit.getByRole("textbox", { name: "メモ（自分用）" })).toHaveValue(note);
  const caption = edit.getByRole("textbox", { name: "画像 1 のキャプション" });
  await expect(caption).toHaveValue("公開前");
  await caption.fill("公開時");
  await edit.getByRole("button", { name: "公開する" }).click();
  await expect(page.getByText("下書きを公開しました")).toBeVisible();
  await expect(row).toHaveCount(0);
  for (const url of [`${drafts}/${draftId}`, photo.url, photo.thumbUrl]) {
    expect((await page.request.get(url)).status()).toBe(404);
  }
  const records = await api.listMealRecords(shop.id);
  expect(records).toHaveLength(1);
  const [record] = records;
  expect(record.id).not.toBe(draftId);
  expect(record.privateNote).toBe(note);
  expect(record.images).toHaveLength(1);
  const [published] = record.images;
  expect(published.id).not.toBe(photo.id);
  expect(published.url).not.toBe(photo.url);
  expect(published.thumbUrl).not.toBe(photo.thumbUrl);
  expect(new URL(published.thumbUrl!).origin).toBe(new URL(page.url()).origin);
  expect(new URL(published.url).origin).toBe(new URL(page.url()).origin);
  await asGuest(async (guest) => {
    const visible = await (await guest.request.get(`/api/v1/meal-records/${record.id}`)).json();
    expect(visible).not.toHaveProperty("privateNote");
    expect(visible.images).toMatchObject([{ url: published.url, caption: "公開時" }]);
    const image = await guest.request.get(published.url);
    expect(image.status()).toBe(200);
    expect(await image.body()).toEqual(await privateImage.body());
    const thumb = await guest.request.get(published.thumbUrl!);
    expect(thumb.status()).toBe(200);
    expect(await thumb.body()).toEqual(await privateThumb.body());
  });
});

test("admin adds a new meal record with an image in one save", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 新しい記録に写真を付ける店` });

  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  await dialog.getByRole("button", { name: "食べた記録を追加" }).click();
  const form = dialog.getByRole("group", { name: "食べた記録を追加", exact: true });
  await form.getByLabel("追加する画像ファイル").setInputFiles(MEAL_RECORD_IMAGE);
  await expect(form.getByRole("img", { name: "画像 1" })).toHaveJSProperty("naturalWidth", 320);
  const resume = await interruptSessionRefresh(page);
  await expect(form).toBeHidden();
  await resume();
  await expect(form.getByRole("img", { name: "画像 1" })).toHaveJSProperty("naturalWidth", 320);
  expect(await api.listMealRecords(shop.id)).toEqual([]);
  await form.getByRole("button", { name: "食べた記録を保存" }).click();

  await expect(page.getByText("食べた記録を保存しました")).toBeVisible();
  const [record] = await api.listMealRecords(shop.id);
  expect(record.images).toHaveLength(1);
  await expect.poll(async () => (await api.getShop(shop.id)).coverPhotoUrl).toBe(record.images[0].url);
});

for (const scope of ["all", "venue"] as const) {
  test(`unsaved private notes stay with one administrator on the ${scope} records page`, async ({ page }) => {
    let user = { id: "00000000-0000-4000-8000-00000000000a", email: "a@example.test", isAdmin: true };
    await page.route("**/api/v1/auth/me", (route) => route.fulfill({ json: user }));
    const refresh = async () => {
      const response = page.waitForResponse("**/api/v1/auth/me");
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await response;
    };
    const created = await page.request.post("/api/v1/auth/meal-records", {
      data: { shopIds: [], venueName: `${uid()} 催事` },
    });
    expect(created.ok()).toBe(true);
    const venue = (await created.json()).venue as { id: string };
    const path = scope === "all" ? "/meal-records?q=example&map=0#list" : `/venues/${venue.id}`;
    await page.goto(path);
    const originalUrl = page.url();
    const manage = page.getByRole("button", { name: "記録を管理" });
    const add = page.getByRole("button", { name: "食べた記録を追加", exact: true });
    const control = scope === "venue" ? manage : add;
    const privateNote = page.getByRole("textbox", { name: "メモ（自分用）" });
    const open = async () => {
      if (scope === "venue") await manage.click();
      await add.click();
      await expect(privateNote).toHaveValue("");
    };

    await open();
    await privateNote.fill("未保存のメモ");
    await refresh();
    await expect(privateNote).toHaveValue("未保存のメモ");
    const resume = await interruptSessionRefresh(page);
    await expect(privateNote).toBeHidden();
    await expect(control).toBeHidden();
    await resume();
    await expect(privateNote).toHaveValue("未保存のメモ");
    await privateNote.fill("再開後のメモ");
    user = { ...user, id: "00000000-0000-4000-8000-00000000000b", email: "b@example.test" };
    await refresh();
    await expect(privateNote).toHaveCount(0);
    await expect(control).toBeEnabled();
    await open();
    const loseAccess = await interruptSessionRefresh(page);
    user = { ...user, isAdmin: false };
    await loseAccess();
    await refresh();
    await expect(control).toHaveCount(0);
    await expect(privateNote).toHaveCount(0);
    user = { ...user, isAdmin: true };
    await refresh();
    await expect(control).toBeEnabled();
    await expect(privateNote).toHaveCount(0);
    await expect(page).toHaveURL(originalUrl);
  });
}

test("the record form's action row stays in view wherever the form scrolls", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  const id = uid();
  const venueName = `${id} 催事`;
  const created = await page.request.post("/api/v1/auth/meal-records", { data: { shopIds: [], venueName } });
  expect(created.ok()).toBe(true);
  const venue = (await created.json()).venue as { id: string };
  const expectActionsInView = async (form: Locator, bottomEdge: (row: { y: number; height: number }) => Promise<void>) => {
    const actions = form.getByRole("button", { name: "食べた記録を保存" });
    await expect(actions).toBeInViewport({ ratio: 1 });
    // Taller than the screen, so the row can share it with the form's top only by sticking.
    expect((await form.boundingBox())!.height).toBeGreaterThan(page.viewportSize()!.height);
    await form.getByRole("combobox", { name: "提供した店舗" }).scrollIntoViewIfNeeded();
    await expect(actions).toBeInViewport({ ratio: 1 });
    await bottomEdge((await actions.locator("..").boundingBox())!);
  };
  // Nothing scrolling shows below the row in a dialog.
  const flushWith = (container: Locator) => async (row: { y: number; height: number }) => {
    const box = (await container.boundingBox())!;
    expect(Math.abs(box.y + box.height - (row.y + row.height))).toBeLessThanOrEqual(2);
  };

  // In the page, above the phone's fixed footer.
  await page.goto(`/venues/${venue.id}`);
  await page.getByRole("button", { name: "記録を管理" }).click();
  await page.getByRole("button", { name: "食べた記録を追加" }).click();
  await expectActionsInView(page.getByRole("group", { name: "食べた記録を追加", exact: true }), async (row) => {
    const footer = (await page.getByRole("navigation", { name: "メインメニュー" }).boundingBox())!;
    expect(row.y + row.height).toBeLessThanOrEqual(footer.y);
  });

  // In the /meal-records dialog.
  await page.goto("/meal-records");
  await page.getByRole("button", { name: "食べた記録を追加", exact: true }).click();
  const addDialog = page.getByRole("dialog");
  await expectActionsInView(addDialog.getByRole("group", { name: "食べた記録を追加", exact: true }), flushWith(addDialog));

  // In the shop edit modal.
  const shop = await api.createShop({ name: `${id} 狭い画面の店` });
  await page.setViewportSize({ width: 1280, height: 600 });
  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("button", { name: "食べた記録", exact: true }).click();
  await dialog.getByRole("button", { name: "食べた記録を追加" }).click();
  await expect(dialog.getByRole("heading", { name: "食べた記録を追加" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "店舗情報", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "閉じる", exact: true })).toHaveCount(0);
  await expectActionsInView(dialog.getByRole("group", { name: "食べた記録を追加", exact: true }), flushWith(dialog));
});

test("admin sets 絶対行きたい and a guest sees it", async ({ page, api, asGuest }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 絶対行きたい店` });

  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("radiogroup", { name: "気になる度" }).getByRole("radio", { name: "絶対行きたい" }).click();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();

  await expect(page.getByText("保存しました")).toBeVisible();
  expect((await api.getShop(shop.id)).wishLevel).toBe("high");

  await asGuest(async (guestPage) => {
    await guestPage.goto(`/search?shop=${shop.id}`);
    await guestPage.getByRole("complementary").getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
    // On the open detail and on the shop's card in the list. The sidebar's
    // 気になる度 filter toggle shows the same text, so its group is excluded.
    const outsideWishFilter = guestPage.locator(':not([role="group"][aria-label="気になる度"] *)');
    await expect(
      guestPage.getByText("絶対行きたい", { exact: true }).filter({ visible: true }).and(outsideWishFilter),
    ).toHaveCount(2);
  });
});

test("admin taps past menu and venue suggestions on a mobile viewport", async ({ page, api }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const id = uid();
  const shop = await api.createShop({ name: `${id} 候補テスト店` });
  const shopVenue = `${id} ラーメンWalkerキッチン`;
  const otherVenue = `${id} 新宿地下ラーメン`;

  for (const data of [
    {
      shopIds: [shop.id],
      eatenOn: "2026-01-10",
      venueName: shopVenue,
      menuItems: [
        { name: "特製中華そば", isLimited: false, price: 1200 },
        { name: "味玉", isLimited: false, price: 150 },
      ],
    },
    {
      shopIds: [shop.id],
      eatenOn: "2026-02-15",
      menuItems: [
        { name: "特製中華そば", isLimited: false, price: 1250 },
        { name: "冬限定味噌そば", isLimited: true, price: 1100 },
      ],
    },
    {
      shopIds: [],
      eatenOn: "2026-03-01",
      venueName: otherVenue,
      menuItems: [{ name: "催事ラーメン", isLimited: true, price: 1000 }],
    },
  ]) {
    const res = await page.request.post("/api/v1/auth/meal-records", { data });
    expect(res.ok()).toBe(true);
  }

  await page.goto("/meal-records");
  await page.getByRole("button", { name: "食べた記録を追加", exact: true }).click();
  const dialog = page.getByRole("dialog");
  const form = dialog.getByRole("group", { name: "食べた記録を追加", exact: true });
  await form.getByRole("combobox", { name: "提供した店舗" }).fill(shop.name);
  await page.getByRole("option", { name: shop.name, exact: true }).click();

  const tray = form.getByRole("group", { name: "過去のメニュー候補" });
  await expect(tray.getByRole("button", { name: /特製中華そば.*¥1,250/ })).toBeVisible();
  await tray.getByRole("button", { name: /特製中華そば/ }).click();
  await tray.getByRole("button", { name: /味玉/ }).click();

  await form.getByRole("button", { name: "候補", exact: true }).click();
  const venueListbox = form.getByRole("listbox", { name: "催事・出店先の候補" });
  const venueOptions = venueListbox.getByRole("option");
  await expect(venueOptions.first()).toContainText(shopVenue);
  await page.screenshot({ path: "test-results/mobile-meal-record-suggestions.png" });

  // Every suggestion chip must stay within its container on a 390px phone screen.
  const listboxBox = (await venueListbox.boundingBox())!;
  for (const option of await venueOptions.all()) {
    const box = (await option.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(listboxBox.x + listboxBox.width + 1);
  }
  const trayBox = (await tray.boundingBox())!;
  for (const chip of await tray.getByRole("button").all()) {
    const box = (await chip.boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(trayBox.x + trayBox.width + 1);
  }

  await venueOptions.first().click();
  await expect(form.getByLabel("催事・出店先", { exact: true })).toHaveValue(shopVenue);
  await form.getByRole("button", { name: "食べた記録を保存" }).click();
  await expect(dialog).toHaveCount(0);

  const saved = (await api.listMealRecords(shop.id))[0];
  expect(saved.venue?.name).toBe(shopVenue);
  expect(saved.menuItems).toEqual([
    { name: "特製中華そば", isLimited: false, price: 1250 },
    { name: "味玉", isLimited: false, price: 150 },
  ]);
});

for (const [endpoint, action] of [
  ["meal-records", "食べた記録を保存"],
  ["meal-record-drafts", "下書き保存"],
] as const) {
  test(`a ${endpoint} save with pasted venue separators is confirmed once`, async ({ page }) => {
    const path = `/api/v1/auth/${endpoint}`;
    const name = `${uid()} 麺まつり`;
    const posts: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith(path)) posts.push(r.postDataJSON().venueName);
    });
    await page.goto("/meal-records");
    await page.getByRole("button", { name: "食べた記録を追加", exact: true }).click();
    const form = page.getByRole("group", { name: "食べた記録を追加", exact: true });
    await form.getByRole("combobox", { name: "催事・出店先" }).fill(`\u001c　${name} \u001f`);
    const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(path));
    await form.getByRole("button", { name: action, exact: true }).click();
    const saved = await (await created).json();
    expect(endpoint === "meal-records" ? saved.venue.name : saved.venueName).toBe(name);
    await expect(form).toHaveCount(0);
    expect(posts).toEqual([name]);
  });

  test(`supplementary characters survive ${endpoint} text limits`, async ({ page }) => {
    const path = `/api/v1/auth/${endpoint}`;
    const read = endpoint === "meal-records" ? "/api/v1/meal-records" : path;
    const posts: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith(path)) posts.push(req.url());
    });
    await page.goto("/meal-records");
    await page.getByRole("button", { name: "食べた記録を追加", exact: true }).click();
    const form = page.getByRole("group", { name: "食べた記録を追加", exact: true });
    const save = form.getByRole("button", { name: action, exact: true });
    const venueName = `${uid()} 麺`.padEnd(99, "場") + "🍜";
    const menuName = "麺".repeat(199) + "🍜";
    const publicNote = "🍜".repeat(2000);
    const privateNote = "記".repeat(1999) + "𠮷";
    const fields = [
      [form.getByRole("combobox", { name: "催事・出店先" }), venueName, 100],
      [form.getByRole("textbox", { name: "メニュー名" }), menuName, 200],
      [form.getByRole("textbox", { name: "メモ（公開）" }), publicNote, 2000],
      [form.getByRole("textbox", { name: "メモ（自分用）" }), privateNote, 2000],
    ] as const;
    for (const [field, value] of fields) {
      await field.fill(value + "余");
      await expect(field).toHaveValue(value + "余");
    }
    await save.click();
    for (const [field, , max] of fields) {
      await expect(field).toHaveAccessibleDescription(new RegExp(`${max}文字以内`));
    }
    expect(posts).toHaveLength(0);

    for (const [field, value] of fields) await field.fill(` \u001d${value}\u001e　`);
    const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(path));
    await save.click();
    const { id } = await (await created).json();
    await expect(form).toHaveCount(0);
    expect(posts).toHaveLength(1);
    const stored = await (await page.request.get(`${read}/${id}`)).json();
    expect(stored).toMatchObject({ menuItems: [{ name: menuName }], publicNote, privateNote });
    expect(endpoint === "meal-records" ? stored.venue.name : stored.venueName).toBe(venueName);
  });

  test(`a long ${endpoint} caption can be corrected before saving the meal or photo`, async ({ page }) => {
    const path = `/api/v1/auth/${endpoint}`;
    const read = endpoint === "meal-records" ? "/api/v1/meal-records" : path;
    const posts: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "POST" && req.url().endsWith(path)) posts.push(req.url());
    });
    await page.goto("/meal-records");
    await page.getByRole("button", { name: "食べた記録を追加", exact: true }).click();
    const form = page.getByRole("group", { name: "食べた記録を追加", exact: true });
    await form.getByRole("combobox", { name: "催事・出店先" }).fill(`${uid()} 写真の説明`);
    await form.getByLabel("追加する画像ファイル").setInputFiles(MEAL_RECORD_IMAGE);
    await expect(form.getByRole("img", { name: "画像 1" })).toHaveJSProperty("naturalWidth", 320);
    const caption = form.getByRole("textbox", { name: "画像 1 のキャプション" });
    const value = "🍜".repeat(100);
    await caption.fill(value + "余");
    await expect(caption).toHaveValue(value + "余");
    const save = form.getByRole("button", { name: action, exact: true });
    await save.click();
    await expect(caption).toHaveAccessibleDescription("100文字以内で入力してください");
    await expect(caption).toBeFocused();
    expect(posts).toHaveLength(0);

    await caption.fill(` \u001d${value}\u001e　`);
    const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(path));
    await save.click();
    const { id } = await (await created).json();
    await expect(form).toHaveCount(0);
    expect(posts).toHaveLength(1);
    const stored = await (await page.request.get(`${read}/${id}`)).json();
    expect(stored.images).toMatchObject([{ caption: value }]);
  });

  test(`an interrupted ${endpoint} save resumes photos on the same record`, async ({ page, api }) => {
    const shop = await api.createShop({ name: `${uid()} 保存を再開する店` });
    const note = `${uid()} 保存中のメモ`;
    const path = `/api/v1/auth/${endpoint}`;
    const read = endpoint === "meal-records" ? "/api/v1/meal-records" : path;
    await page.goto("/meal-records");
    await page.getByRole("button", { name: "食べた記録を追加", exact: true }).click();
    const form = page.getByRole("group", { name: "食べた記録を追加", exact: true });
    await form.getByRole("combobox", { name: "提供した店舗" }).fill(shop.name);
    await page.getByRole("option", { name: shop.name, exact: true }).click();
    const memo = form.getByRole("textbox", { name: "メモ（自分用）" });
    await memo.fill(note);
    await form.getByLabel("追加する画像ファイル").setInputFiles(MEAL_RECORD_IMAGE);
    const preview = form.getByRole("img", { name: "画像 1" });
    await expect(preview).toHaveJSProperty("naturalWidth", 320);
    const save = form.getByRole("button", { name: action, exact: true });
    const created = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(path));
    await interruptBeforeResponse(page, `**${path}`, () => save.click());
    const { id } = await (await created).json();
    await expect(form.getByRole("alert")).toContainText("処理を中断しました");
    await expect(memo).toHaveValue(note);
    await expect(preview).toHaveJSProperty("naturalWidth", 320);
    const load = async () => (await page.request.get(`${read}/${id}`)).json();
    expect(await load()).toMatchObject({ privateNote: note, images: [] });

    const retry = page.waitForRequest((r) => r.method() === "PUT" && r.url().endsWith(`${path}/${id}`));
    await save.click();
    await retry;
    await expect(form).toHaveCount(0);
    expect((await load()).images).toHaveLength(1);
  });

  test(`a mismatched ${endpoint} reply leaves the note and photo ready for a retry`, async ({ page, api }) => {
    const shop = await api.createShop({ name: `${uid()} 写真の保存先` });
    const note = `${uid()} 自分用のメモ`;
    const path = `/api/v1/auth/${endpoint}`;
    const writes: string[] = [];
    let requestedShops: string[] | undefined;
    await page.goto("/meal-records");
    await page.getByRole("button", { name: "食べた記録を追加", exact: true }).click();
    const form = page.getByRole("group", { name: "食べた記録を追加", exact: true });
    await form.getByRole("combobox", { name: "提供した店舗" }).fill(shop.name);
    await page.getByRole("option", { name: shop.name, exact: true }).click();
    const memo = form.getByRole("textbox", { name: "メモ（自分用）" });
    await memo.fill(note);
    await form.getByLabel("追加する画像ファイル").setInputFiles(MEAL_RECORD_IMAGE);
    const preview = form.getByRole("img", { name: "画像 1" });
    await expect(preview).toHaveJSProperty("naturalWidth", 320);
    const source = await preview.getAttribute("src");
    await page.route("**/api/v1/auth/meal-record**", (route) => {
      const req = route.request();
      if (req.method() === "GET") return route.continue();
      const target = new URL(req.url()).pathname;
      writes.push(`${req.method()} ${target}`);
      if (target !== path || req.method() !== "POST") return route.fulfill({ status: 404 });
      const input = req.postDataJSON();
      requestedShops = input.shopIds;
      return route.fulfill({
        json: {
          id: randomUUID(),
          eatenOn: input.eatenOn,
          shops: [{ id: randomUUID(), name: shop.name }],
          menuItems: [],
          privateNote: input.privateNote,
          images: [],
          ...(endpoint === "meal-record-drafts" ? { rateShopIds: [] } : {}),
        },
      });
    });
    const save = form.getByRole("button", { name: action, exact: true });
    await save.click();
    await expect(page.getByText("HTTP 200 · INVALID_RESPONSE", { exact: true })).toBeVisible();
    await expect(save).toBeEnabled();
    await expect(memo).toHaveValue(note);
    await expect(preview).toHaveAttribute("src", source!);
    expect(requestedShops).toEqual([shop.id]);
    expect(writes).toEqual([`POST ${path}`]);
    await page.unroute("**/api/v1/auth/meal-record**");
    const saved = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith(path));
    await save.click();
    const { id } = await (await saved).json();
    await expect(form).toHaveCount(0);
    const read = endpoint === "meal-records" ? "/api/v1/meal-records" : path;
    const result = await (await page.request.get(`${read}/${id}`)).json();
    expect(result.shops.map((s: { id: string }) => s.id)).toEqual([shop.id]);
    expect(result.privateNote).toBe(note);
    expect(result.images).toHaveLength(1);
  });
}

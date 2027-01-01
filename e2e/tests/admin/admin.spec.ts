import { existsSync, rmSync } from "node:fs";
import type { Page, Route } from "@playwright/test";
import { openAdmin, openEditModal } from "../../support/admin.ts";
import { seedSession } from "../../support/db.ts";
import { ADMIN_EMAIL, BASE_URL, DB_PATH, SESSION_COOKIE } from "../../support/env.ts";
import { expect, test, uid } from "../../support/fixtures.ts";
import { exposeMap } from "../../support/map.ts";
import { waitForSheetPeek } from "../../support/mobile-sheet.ts";

function measureHeaderLayout(page: Page) {
  return page.locator("header").evaluate((header) => {
    const headerRect = header.getBoundingClientRect();
    const searchInput = header.querySelector("input");
    const searchWidth = searchInput ? searchInput.getBoundingClientRect().width : 0;
    const verticalOverflow = [...header.children].some((child) => {
      const rect = child.getBoundingClientRect();
      return rect.height > 0 && (rect.top < headerRect.top - 1 || rect.bottom > headerRect.bottom + 1);
    });
    return {
      horizontalOverflow: header.scrollWidth - header.clientWidth,
      verticalOverflow,
      searchWidth,
    };
  });
}

test("a token label can contain 60 Japanese characters including supplementary characters", async ({ page }) => {
  await page.goto("/admin/account");
  const input = page.getByRole("textbox", { name: "トークン名" });
  const issue = page.getByRole("button", { name: "発行(24時間有効)" });
  await expect(issue).toBeEnabled();
  const label = "麺".repeat(59) + "🍜";
  await input.fill(label);
  await expect(input).toHaveValue(label);
  await expect(issue).toBeEnabled();
  await input.fill(label + "🍜");
  await expect(issue).toBeDisabled();
  await expect(page.getByText("トークン名は60文字以内で入力してください")).toBeVisible();

  await input.fill(` ${label} `);
  await issue.click();
  await expect(page.getByTestId("issued-api-token")).toBeVisible();
  const row = page.getByRole("list", { name: "有効な一時APIトークン" }).getByRole("listitem").filter({ hasText: label });
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "失効" }).click();
  await expect(row).toHaveCount(0);
  await expect(page.getByTestId("issued-api-token")).toHaveCount(0);
});

test("admin narrows by 気になる度 and × クリア clears every level", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 気になる店` });
  await openAdmin(page);
  await page.getByPlaceholder("店名・読み・住所・タグで絞り込み...").filter({ visible: true }).fill(id);
  const row = page.getByRole("row").filter({ hasText: shop.name });
  await expect(row).toHaveCount(1);

  const level = (label: string) => page.getByRole("button", { name: `気になる度: ${label}`, exact: true });
  const levels = ["ちょっと行きたい", "行きたい", "絶対行きたい"];
  await level("絶対行きたい").click();
  await expect(row).toHaveCount(0);
  // An unset 気になる度 counts as 行きたい.
  await level("行きたい").click();
  await expect(row).toHaveCount(1);
  await level("絶対行きたい").click();
  await level("行きたい").click();
  await level("ちょっと行きたい").click();
  await expect(row).toHaveCount(0);

  await page.getByRole("button", { name: "× クリア" }).click();
  for (const label of levels) {
    await expect(level(label)).toHaveAttribute("aria-pressed", "false");
  }
  await expect(row).toHaveCount(1);

  // 食べた clears the levels, so returning to 全て does not restore them.
  const mealRecord = page.getByRole("radiogroup", { name: "状態" });
  await level("ちょっと行きたい").click();
  await expect(row).toHaveCount(0);
  await mealRecord.getByRole("radio", { name: "食べた", exact: true }).click();
  await mealRecord.getByRole("radio", { name: "全て", exact: true }).click();
  for (const label of levels) {
    await expect(level(label)).toHaveAttribute("aria-pressed", "false");
  }
  await expect(row).toHaveCount(1);
});

test("admin edits a shop's tags", async ({ page, api }) => {
  const id = uid();
  const tag = await api.addTag({ label: `${id}-tag`, slug: `${id}-tag`, category: "ramen" });
  const shop = await api.createShop({ name: `${id} 編集する店` });

  await openAdmin(page);
  const dialog = await openEditModal(page, shop.name, id, { navigate: false });
  await dialog.getByRole("button", { name: tag.label }).click();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();

  await expect(page.getByText("保存しました")).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(await api.getShop(shop.id)).toMatchObject({
    tags: [expect.objectContaining({ id: tag.id })],
  });
});

test("correcting a blank shop name saves the shop only once", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 元の店名` });
  const dialog = await openEditModal(page, shop.name, id);
  const name = dialog.getByRole("textbox", { name: /^店名/ });
  const save = dialog.getByRole("button", { name: "保存", exact: true });
  await dialog.locator("label").filter({ hasText: /^店名/ }).click();
  await expect(name).toBeFocused();
  let puts = 0;
  page.on("request", (request) => {
    if (request.method() === "PUT" && new URL(request.url()).pathname === `/api/v1/auth/shops/${shop.id}`) puts++;
  });
  await name.fill("\uFEFF \u3000");
  await save.click();
  await expect(name).toBeFocused();
  await expect(name).toHaveAccessibleDescription("入力してください");
  expect(puts).toBe(0);
  expect((await api.getShop(shop.id)).name).toBe(shop.name);

  const edited = `${id} 𠮷野 麺店`;
  await name.fill(edited);
  await save.click();
  await expect(dialog).toBeHidden();
  expect(puts).toBe(1);
  expect((await api.getShop(shop.id)).name).toBe(edited);
});

test("the public shop note keeps 2000 supplementary characters after a correction", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 長い公開メモの店` });
  const dialog = await openEditModal(page, shop.name, id);
  const save = dialog.getByRole("button", { name: "保存", exact: true });
  const note = dialog.getByRole("textbox", { name: "公開メモ" });
  const value = "🍜".repeat(2000);
  await note.fill(value + "余");
  await expect(note).toHaveValue(value + "余");
  await save.click();
  await expect(note).toHaveAccessibleDescription(/2000文字以内で入力してください/);
  await expect(note).toBeFocused();
  expect((await api.getShop(shop.id)).publicNote).toBeUndefined();

  await note.fill(` ${value}　`);
  await save.click();
  await expect(dialog).toBeHidden();
  expect((await api.getShop(shop.id)).publicNote).toBe(value);
});

test("a tag edit keeps optional shop fields saved elsewhere while the dialog was open", async ({ page, api }) => {
  const id = uid();
  const tag = await api.addTag({ label: `${id}-tag`, slug: `${id}-tag`, category: "ramen" });
  const shop = await api.createShop({ name: `${id} 同時編集の店` });
  const dialog = await openEditModal(page, shop.name, id);
  const changes = {
    nameKana: "どうじへんしゅうのみせ",
    googlePlaceId: `other-place-${id}`,
    publicNote: "更新後の公開メモ",
    temporaryClosure: { startsOn: "2026-05-01", reopensOn: "2026-06-01" },
  };
  await api.updateShop(shop, changes);
  expect(await api.getShop(shop.id)).toMatchObject(changes);

  await dialog.getByRole("button", { name: tag.label }).click();
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(await api.getShop(shop.id)).toMatchObject({
    ...changes,
    tags: [expect.objectContaining({ id: tag.id })],
  });
});

test("a newer shop link type does not hide the map or get replaced by a note edit", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 別バージョンのリンク` });
  const other = await api.createShop({
    name: `${id} 一緒に表示される店`,
    lat: shop.lat,
    lng: shop.lng + 0.001,
  });
  const original = { type: "official", url: "https://ramen.example/menu" } as const;
  await api.updateShop(shop, { links: [original] });
  const future = {
    ...shop,
    links: [
      original,
      { type: "constructor", url: "https://video.example/ramen" },
      { type: "other", url: "https:menu", label: "表示できないメニュー" },
    ],
  };
  await page.route("**/api/v1/shops", (route) =>
    route.fulfill({ json: { shops: [future, other] } }),
  );
  await page.goto(`/search?from=shop-list&shop=${shop.id}#menu`);
  const root = page.locator("#root");
  const links = root.getByRole("list", { name: "店舗リンク" }).filter({ visible: true });
  await expect(links.getByRole("link")).toHaveCount(2);
  await expect(links.getByRole("link", { name: "公式サイト" })).toHaveAttribute("href", original.url);
  await expect(links.getByRole("link", { name: "その他" })).toHaveAttribute("href", future.links[1].url);
  await expect(root.getByText("表示できないメニュー")).toHaveCount(0);
  const sidebar = page.getByRole("complementary");
  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
  await expect(sidebar.getByText(other.name, { exact: true })).toBeVisible();
  await root.getByRole("button", { name: "編集", exact: true }).filter({ visible: true }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: shop.name });
  await expect(dialog.getByText("現在のリンクを確認できないため変更できません")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "＋ リンクを追加" })).toHaveCount(0);
  await dialog.getByRole("textbox", { name: "公開メモ" }).fill("次回は塩");
  const saved = page.waitForRequest((r) => r.method() === "PUT" && r.url().endsWith(`/api/v1/auth/shops/${shop.id}`));
  await dialog.getByRole("button", { name: "保存", exact: true }).click();
  expect((await saved).postDataJSON()).not.toHaveProperty("links");
  await expect(dialog).toBeHidden();
  expect(await api.getShop(shop.id)).toMatchObject({ publicNote: "次回は塩", links: [original] });
  const location = new URL(page.url());
  expect(location.searchParams.get("shop")).toBe(shop.id);
  expect(location.searchParams.get("from")).toBe("shop-list");
  expect(location.hash).toBe("#menu");
});

test("admin adds a shop link that guests see in the shop detail", async ({ page, api, asGuest }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} リンクのある店` });
  const url = `https://x.com/${id}`;

  await openAdmin(page);
  const dialog = await openEditModal(page, shop.name, id, { navigate: false });
  await dialog.getByRole("button", { name: "＋ リンクを追加" }).click();
  const row = dialog.getByRole("group", { name: "リンク 1" });
  await row.getByRole("textbox", { name: "URL" }).fill(url);
  await expect(row.getByRole("combobox", { name: "種類" })).toHaveValue("twitter");
  await dialog.getByRole("button", { name: "保存", exact: true }).click();

  await expect(page.getByText("保存しました")).toBeVisible();
  expect((await api.getShop(shop.id)).links).toEqual([{ type: "twitter", url }]);

  await asGuest(async (guestPage) => {
    await guestPage.goto("/search");
    const sidebar = guestPage.getByRole("complementary");
    await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
    await sidebar.getByText(shop.name, { exact: true }).click();
    const link = guestPage.locator("#root")
      .getByRole("list", { name: "店舗リンク" })
      .filter({ visible: true })
      .getByRole("link", { name: "Twitter" });
    await expect(link).toHaveAttribute("href", url);
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });
});

test("a partial catalog stays read-only until the full list is available", async ({ page, api }) => {
  const shop = await api.createShop({ name: `${uid()} 閲覧のみの店` });
  let ready = false;
  await page.route("**/api/v1/shops", (route) =>
    route.fulfill({ json: { shops: ready ? [shop] : [shop, null] } }),
  );
  await openAdmin(page);
  await expect(page.getByRole("alert").filter({ hasText: "店舗一覧を読み込めませんでした" })).toBeVisible();
  await expect(page.getByRole("row").filter({ hasText: shop.name })).toHaveCount(0);

  const session = page.waitForResponse("**/api/v1/auth/me");
  await page.goto(`/search?shop=${shop.id}`);
  expect((await session).ok()).toBe(true);
  const root = page.locator("#root");
  await expect(root.getByRole("heading", { name: shop.name, exact: true })).toBeVisible();
  const edit = root.getByRole("button", { name: "編集", exact: true }).filter({ visible: true });
  await expect(edit).toHaveCount(0);
  ready = true;
  await page.getByRole("complementary").getByRole("button", { name: "再試行" }).click();
  await edit.click();
  await expect(page.getByRole("dialog").filter({ hasText: shop.name })).toBeVisible();
});

test("admin deletes a shop from the edit modal", async ({ page, api }) => {
  const id = uid();
  // A shop with meal records cannot be deleted, so this one has none.
  const shop = await api.createShop({ name: `${id} 削除する店` });

  await openAdmin(page);
  const dialog = await openEditModal(page, shop.name, id, { navigate: false });
  await dialog.getByRole("button", { name: "削除", exact: true }).click();
  const confirm = page
    .getByRole("dialog")
    .filter({ hasText: `「${shop.name}」を削除しますか？この操作は取り消せません。` });
  await confirm.getByRole("button", { name: "削除", exact: true }).click();

  await expect(page.getByText("店舗を削除しました")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("row").filter({ hasText: shop.name })).toHaveCount(0);
  expect((await api.listShops()).map((s) => s.id)).not.toContain(shop.id);
});

// Deleting a shop crashed only the dev build (StrictMode); CI runs the production
// build, so the guard that runs in CI is web/src/components/modal-dialog.test.tsx.
// Run this with E2E_WEB_DEV=1 to reproduce the crash in a browser.
test("admin deletes a shop from the search page and keeps using the page", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 検索から削除する店` });
  const other = await api.createShop({
    name: `${id} 残る店`,
    lat: shop.lat,
    lng: shop.lng + 0.001,
  });

  await page.goto(`/search?shop=${shop.id}`);
  await page.locator("#root").getByRole("button", { name: "編集", exact: true }).filter({ visible: true }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: shop.name });
  await dialog.getByRole("button", { name: "削除", exact: true }).click();
  await page
    .getByRole("dialog")
    .filter({ hasText: `「${shop.name}」を削除しますか？` })
    .getByRole("button", { name: "削除", exact: true })
    .click();

  await expect(page.getByText("店舗を削除しました")).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // A dialog that leaves the page hidden or its focus trap behind would block this.
  const sidebar = page.getByRole("complementary");
  await sidebar.getByPlaceholder("店名・読み・エリア・タグで検索...").fill(id);
  await sidebar.getByText(other.name, { exact: true }).click();
  await page.locator("#root").getByRole("button", { name: "編集", exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole("dialog").filter({ hasText: other.name })).toBeVisible();
});

test("the admin editor keeps unsaved changes only for the same signed-in administrator", async ({ page, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} 編集者の切り替え` });
  let userId = "00000000-0000-4000-8000-00000000000a";
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({ json: { id: userId, email: ADMIN_EMAIL, isAdmin: true } }),
  );
  const dialog = await openEditModal(page, shop.name, id);
  await dialog.getByRole("button", { name: "＋ リンクを追加" }).click();
  const field = dialog.getByRole("textbox", { name: "URL" });
  await field.fill("https://example.test/in-progress");
  const refresh = async () => {
    const response = page.waitForResponse("**/api/v1/auth/me");
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await response;
  };
  await refresh();
  await expect(field).toHaveValue("https://example.test/in-progress");

  const transientFailure = (route: Route) =>
    route.fulfill({ status: 503, json: { message: "private-detail" } });
  await page.route("**/api/v1/auth/me", transientFailure);
  await refresh();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(field).toBeVisible();
  await expect(field).toHaveValue("https://example.test/in-progress");
  await page.unroute("**/api/v1/auth/me", transientFailure);

  userId = userId.toUpperCase();
  await refresh();
  await expect(field).toBeVisible();
  await expect(field).toHaveValue("https://example.test/in-progress");
  await field.fill("https://example.test/still-editable");

  userId = "00000000-0000-4000-8000-00000000000b";
  await refresh();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText("ADMIN", { exact: true })).toBeVisible();
  const reopened = await openEditModal(page, shop.name, id, { navigate: false });
  await expect(reopened).toBeVisible();
  await expect(reopened.getByRole("textbox", { name: "URL" })).toHaveCount(0);
});

test("search closes the shop editor when its administrator changes or loses access", async ({ page, api }) => {
  const shop = await api.createShop({ name: `${uid()} 管理者を切り替える店` });
  const destination = `/search?shop=${shop.id}&from=list#memo`;
  const a = { id: "00000000-0000-4000-8000-00000000000a", email: ADMIN_EMAIL, isAdmin: true };
  const b = { ...a, id: "00000000-0000-4000-8000-00000000000b", email: "other@example.test" };
  let user: typeof a | undefined = a;
  await page.route("**/api/v1/auth/me", (route) =>
    user ? route.fulfill({ json: user }) : route.fulfill({ status: 401 }),
  );
  const refresh = async (next: typeof user) => {
    user = next;
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  };
  await page.goto(destination);
  const edit = page.locator("#root").getByRole("button", { name: "編集", exact: true }).filter({ visible: true });
  const dialog = page.getByRole("dialog").filter({ hasText: shop.name });
  const unfinished = dialog.getByRole("textbox", { name: "URL" });
  const open = async () => {
    await edit.click();
    await expect(dialog).toBeVisible();
    await expect(unfinished).toHaveCount(0);
    await dialog.getByRole("button", { name: "＋ リンクを追加" }).click();
    await unfinished.fill("https://example.test/unsaved");
  };

  await expect(edit).toBeVisible();
  const offline = (route: Route) => route.abort("failed");
  await page.route("**/api/v1/auth/me", offline);
  await refresh(a);
  await expect(edit).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await expect(page.getByRole("complementary")).toBeVisible();
  await open();
  await refresh(a);
  await expect(dialog).toBeVisible();
  await expect(unfinished).toHaveValue("https://example.test/unsaved");
  await expect(page.getByRole("alert")).toHaveCount(0);
  await page.unroute("**/api/v1/auth/me", offline);
  await refresh(b);
  await expect(dialog).toHaveCount(0);
  await open();
  await refresh({ ...b, isAdmin: false });
  await expect(dialog).toHaveCount(0);
  await expect(edit).toHaveCount(0);
  await refresh(b);
  await expect(edit).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await open();
  await refresh(undefined);
  await expect(dialog).toHaveCount(0);
  await expect(edit).toHaveCount(0);
  await expect(page).toHaveURL(BASE_URL + destination);
  expect((await api.getShop(shop.id)).links ?? []).toEqual([]);
});

test("admin opens the editor from the mobile sheet without lifting it", async ({ page, api }) => {
  const shop = await api.createShop({ name: `${uid()} スマホで編集する店` });

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/search?shop=${shop.id}`);
  await waitForSheetPeek(page);
  await page.locator('[data-mobile-sheet="container"]').getByRole("button", { name: "編集" }).click();

  await expect(page.getByRole("dialog").filter({ hasText: shop.name })).toBeVisible();
});

test("admin adds a tag in tag management", async ({ page, api }) => {
  const id = uid();
  await openAdmin(page);

  await page.getByRole("button", { name: "タグ管理" }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "TAG SETTINGS" });
  await dialog.locator('label:text-is("タグ名") + input').fill(`${id} タグ`);
  await dialog.locator('label:text-is("Slug") + input').fill(`${id}-slug`);
  await dialog.getByRole("button", { name: "リストに追加" }).click();
  await expect(dialog.getByText(`${id}-slug · 共通 · 100`)).toBeVisible();

  const save = dialog.getByRole("button", { name: "変更を保存" });
  const saveResponse = page.waitForResponse(
    (res) => res.url().endsWith("/api/v1/auth/tags") && res.request().method() === "PUT",
  );
  await save.click();
  expect((await saveResponse).ok()).toBe(true);
  await expect(save).toBeDisabled();

  const saved = (await api.listTags()).find((t) => t.slug === `${id}-slug`);
  expect(saved).toMatchObject({ label: `${id} タグ`, color: "#2563eb", sortOrder: 100 });
  expect(saved?.category).toBeUndefined();
});

test("admin adds a shop by typing its details into the add form", async ({ page, api }) => {
  const name = `${uid()} 手入力で追加`;
  await openAdmin(page);

  // The E2E backend has no Places key, so the Google Place search is unavailable; the form still works.
  await page.getByRole("button", { name: "店舗追加" }).click();
  await page.getByRole("button", { name: /フォームから追加/ }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });
  await dialog.getByRole("radio", { name: "うどん", exact: true }).click();
  await dialog.locator('label:has-text("店名") + input').fill(name);
  await dialog.locator('label:has-text("緯度") + input').fill("35.6812");
  await dialog.locator('label:has-text("経度") + input').fill("139.7671");
  await dialog.getByRole("button", { name: "追加", exact: true }).click();

  await expect(page.getByText("店舗を追加しました")).toBeVisible();
  await expect(dialog).toBeHidden();
  const added = (await api.listShops()).find((s) => s.name === name);
  expect(added).toMatchObject({ category: "udon", lat: 35.6812, lng: 139.7671, eaten: false });
});

test("admin adds a shop with business hours and links", async ({ page, api }) => {
  const id = uid();
  const name = `${id} 営業時間とリンク付き`;
  const url = `https://x.com/${id}`;
  await openAdmin(page);

  await page.getByRole("button", { name: "店舗追加" }).click();
  await page.getByRole("button", { name: /フォームから追加/ }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });
  await dialog.getByRole("radio", { name: "ラーメン", exact: true }).click();
  await dialog.locator('label:has-text("店名") + input').fill(name);
  await dialog.locator('label:has-text("緯度") + input').fill("35.6812");
  await dialog.locator('label:has-text("経度") + input').fill("139.7671");

  const hours = dialog.getByRole("radiogroup", { name: "営業時間の種類" });
  await hours.getByRole("radio", { name: "不定休" }).click();
  await dialog.getByRole("textbox", { name: "営業時間の補足" }).fill("SNS参照");

  await dialog.getByRole("button", { name: "＋ リンクを追加" }).click();
  const linkRow = dialog.getByRole("group", { name: "リンク 1" });
  await linkRow.getByRole("textbox", { name: "URL" }).fill(url);
  await expect(linkRow.getByRole("combobox", { name: "種類" })).toHaveValue("twitter");

  await dialog.getByRole("button", { name: "追加", exact: true }).click();
  await expect(page.getByText("店舗を追加しました")).toBeVisible();
  await expect(dialog).toBeHidden();

  const added = (await api.listShops()).find((s) => s.name === name);
  expect(added).toMatchObject({
    businessHours: { kind: "irregular", days: [], note: "SNS参照" },
    links: [{ type: "twitter", url }],
  });
});

test("admin table falls back to default coordinates without geolocation and sorts nearest to geolocation when granted", async ({ page, context, api }) => {
  const id = uid();
  // Shinjuku (near default origin) vs Osaka: without geolocation Shinjuku sorts first despite name order.
  const tokyo = await api.createShop({ name: `${id} わ-東京店`, lat: 35.6895, lng: 139.7005 });
  const osaka = await api.createShop({ name: `${id} あ-大阪店`, lat: 34.7025, lng: 135.4959 });

  await openAdmin(page);
  const search = page.getByPlaceholder("店名・読み・住所・タグで絞り込み...").filter({ visible: true });
  await search.fill(id);
  const rows = page.getByRole("row").filter({ hasText: id });
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(tokyo.name);
  await expect(rows.nth(1)).toContainText(osaka.name);

  // With Osaka geolocation granted, the Osaka shop moves to the top.
  await context.grantPermissions(["geolocation"]);
  await context.setGeolocation({ latitude: 34.7025, longitude: 135.4959 });
  await openAdmin(page);
  await search.fill(id);
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText(osaka.name);
  await expect(rows.nth(1)).toContainText(tokyo.name);
});

test("long-pressing shop name copies it in admin edit modal and public detail panel", async ({ page, context, api }) => {
  const id = uid();
  const shop = await api.createShop({ name: `${id} コピー対象店` });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await openAdmin(page);
  const dialog = await openEditModal(page, shop.name, id, { navigate: false });
  const modalTitle = dialog.getByText(shop.name, { exact: true });
  const titleBox = await modalTitle.boundingBox();
  expect(titleBox).not.toBeNull();
  await page.mouse.move(titleBox!.x + titleBox!.width / 2, titleBox!.y + titleBox!.height / 2);
  await page.mouse.down();
  await expect(page.getByText("店名をコピーしました")).toBeVisible();
  await page.mouse.up();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shop.name);

  // Clear clipboard before verifying the second copy path independently.
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.goto(`/search?shop=${shop.id}`);
  const detailHeading = page.locator("#root").getByRole("heading", { name: shop.name }).filter({ visible: true });
  await expect(detailHeading).toBeVisible();
  const headingBox = await detailHeading.boundingBox();
  expect(headingBox).not.toBeNull();
  await page.mouse.move(headingBox!.x + headingBox!.width / 2, headingBox!.y + headingBox!.height / 2);
  await page.mouse.down();
  await expect(page.getByText("店名をコピーしました")).toBeVisible();
  await page.mouse.up();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(shop.name);
});

test("admin adds two shops in a row without a Google Place ID", async ({ page, api }) => {
  const id = uid();
  const names = [`${id} 手入力の店1`, `${id} 手入力の店2`];
  await openAdmin(page);

  for (const name of names) {
    await page.getByRole("button", { name: "店舗追加" }).click();
    await page.getByRole("button", { name: /フォームから追加/ }).click();
    const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });
    await dialog.getByRole("radio", { name: "ラーメン", exact: true }).click();
    await dialog.locator('label:has-text("店名") + input').fill(name);
    await dialog.locator('label:has-text("緯度") + input').fill("35.6812");
    await dialog.locator('label:has-text("経度") + input').fill("139.7671");
    await expect(dialog.locator('label:has-text("Google Place ID") + input')).toHaveValue("");
    await dialog.getByRole("button", { name: "追加", exact: true }).click();

    await expect(dialog).toBeHidden();
  }

  const added = (await api.listShops()).filter((s) => names.includes(s.name));
  expect(added).toHaveLength(2);
  expect(added.map((s) => s.googlePlaceId)).toEqual([undefined, undefined]);
});

test("add form shows a duplicate Google Place ID under its input", async ({ page, api }) => {
  const existing = await api.createShop({ name: `${uid()} 既存の店` });
  const existingPlaceId = existing.googlePlaceId;
  if (!existingPlaceId) throw new Error("createShop always sets a Google Place ID");
  const name = `${uid()} 重複する店`;
  await openAdmin(page);

  await page.getByRole("button", { name: "店舗追加" }).click();
  await page.getByRole("button", { name: /フォームから追加/ }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });
  await dialog.locator('label:has-text("店名") + input').fill(name);
  await dialog.locator('label:has-text("緯度") + input').fill("35.6812");
  await dialog.locator('label:has-text("経度") + input').fill("139.7671");
  await dialog.getByRole("radio", { name: "ラーメン", exact: true }).click();
  const placeIdInput = dialog.locator('label:has-text("Google Place ID") + input');
  await placeIdInput.fill(existingPlaceId);
  await dialog.getByRole("button", { name: "追加", exact: true }).click();

  const message = dialog.getByText("Google Place ID が他の店舗と重複しています");
  await expect(message).toBeVisible();
  await expect(placeIdInput).toHaveAttribute("aria-invalid", "true");
  await expect(dialog).toBeVisible();
  expect((await api.listShops()).some((s) => s.name === name)).toBe(false);

  await placeIdInput.fill(`${existingPlaceId}-new`);
  await expect(message).toBeHidden();
  await expect(placeIdInput).not.toHaveAttribute("aria-invalid");
});

test("add form falls back to manual entry when Google Places is not configured", async ({ page }) => {
  // No route stub: the E2E backend runs without GOOGLE_PLACES_API_KEY and answers 503.
  await openAdmin(page);
  await page.getByRole("button", { name: "店舗追加" }).click();
  await page.getByRole("button", { name: /フォームから追加/ }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });
  await dialog.getByRole("radio", { name: "Google Place ID検索" }).click();
  await dialog.getByRole("combobox", { name: "Google Place IDを検索" }).fill("ラーメン");

  await expect(
    dialog.getByText("Google Place ID検索を利用できません。Place IDはフォームに直接入力できます。"),
  ).toBeVisible();
  const name = dialog.locator('label:has-text("店名") + input');
  await name.fill("手入力できる");
  await expect(name).toHaveValue("手入力できる");
});

test("admin keeps manual values when a Place ID search or geocode returns incomplete data", async ({ page }) => {
  await page.route("**/api/v1/auth/google-places/autocomplete?*", (route) =>
    route.fulfill({
      status: new URL(route.request().url()).searchParams.get("q") === "麺屋" ? 200 : 206,
      json: { suggestions: [{ placeId: "old", mainText: "以前の候補" }] },
    }),
  );
  await page.route("**/api/v1/auth/geocode?*", (route) =>
    route.fulfill({ json: { candidates: [{ title: "範囲外", lat: 181, lng: 120 }] } }),
  );
  await openAdmin(page);
  await page.getByRole("button", { name: "店舗追加" }).click();
  await page.getByRole("button", { name: /フォームから追加/ }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });
  const placeId = dialog.locator('label:has-text("Google Place ID") + input');
  const latitude = dialog.locator('label:has-text("緯度") + input');
  const longitude = dialog.locator('label:has-text("経度") + input');
  await placeId.fill("manual");
  await latitude.fill("35.68");
  await longitude.fill("139.76");

  await dialog.getByRole("radio", { name: "Google Place ID検索" }).click();
  const query = dialog.getByRole("combobox", { name: "Google Place IDを検索" });
  await query.fill("麺屋");
  await expect(dialog.getByText("以前の候補")).toBeVisible();
  await query.fill("うどん");
  await expect(page.getByText("HTTP 206 · INVALID_RESPONSE", { exact: true })).toBeVisible();
  await expect(dialog.getByText("以前の候補")).toHaveCount(0);
  await expect(placeId).toHaveValue("manual");

  await dialog.getByRole("radio", { name: "地図" }).click();
  await dialog.locator('label:has-text("住所") + input').fill("東京都千代田区丸の内1");
  await dialog.getByRole("button", { name: "住所から座標を取得" }).click();
  await expect(page.getByText("HTTP 200 · INVALID_RESPONSE", { exact: true })).toBeVisible();
  await expect(latitude).toHaveValue("35.68");
  await expect(longitude).toHaveValue("139.76");
  await expect(placeId).toHaveValue("manual");
});

test("admin fills Place ID from Google autocomplete and coordinates from GSI geocode", async ({ page }) => {
  await page.route("**/api/v1/auth/google-places/autocomplete?*", (route) =>
    route.fulfill({
      json: {
        suggestions: [
          { placeId: "e2e-place", mainText: "麺屋テスト", secondaryText: "東京都千代田区" },
          ...Array.from({ length: 7 }, (_, i) => ({
            placeId: `e2e-place-${i}`,
            mainText: `麺屋候補 ${i + 1}`,
            secondaryText: "東京都中央区",
          })),
        ],
      },
    }),
  );
  const geocodeQueries: (string | null)[] = [];
  await page.route("**/api/v1/auth/geocode?*", (route) => {
    geocodeQueries.push(new URL(route.request().url()).searchParams.get("q"));
    return route.fulfill({
      json: {
        candidates: [{ title: "東京都千代田区丸の内一丁目", lat: 35.6822, lng: 139.7681 }],
      },
    });
  });
  await openAdmin(page);
  await page.getByRole("button", { name: "店舗追加" }).click();
  await page.getByRole("button", { name: /フォームから追加/ }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });

  await dialog.getByRole("radio", { name: "Google Place ID検索" }).click();
  await dialog.getByRole("combobox", { name: "Google Place IDを検索" }).fill("麺屋");
  const suggestion = dialog.getByText("麺屋テスト 東京都千代田区");
  await expect(suggestion).toBeVisible();
  // Google's terms: predictions carry Google Maps attribution and never share the screen with the MapLibre map.
  const attribution = dialog.getByText("Google Maps", { exact: true });
  await expect(attribution).toBeVisible();
  await expect(attribution).toHaveAttribute("translate", "no");
  const dialogBox = await dialog.boundingBox();
  const attributionBox = await attribution.boundingBox();
  expect(dialogBox).not.toBeNull();
  expect(attributionBox).not.toBeNull();
  expect(attributionBox!.y).toBeGreaterThanOrEqual(dialogBox!.y - 1);
  expect(attributionBox!.y + attributionBox!.height).toBeLessThanOrEqual(dialogBox!.y + dialogBox!.height + 1);
  expect(attributionBox!.x + attributionBox!.width).toBeLessThanOrEqual(dialogBox!.x + dialogBox!.width + 1);
  await expect(dialog.locator("canvas")).toHaveCount(0);
  // Nor may the admin page's map behind show through the backdrop.
  const backdrop = page.locator('[data-scope="dialog"][data-part="backdrop"]').last();
  expect(await backdrop.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe("rgb(244, 237, 224)");
  await suggestion.click();
  await expect(dialog.locator("canvas")).toHaveCount(1);

  await expect(dialog.locator('label:has-text("Google Place ID") + input')).toHaveValue("e2e-place");
  // Place ID search must not overwrite shop name or coordinates.
  await expect(dialog.locator('label:has-text("店名") + input')).toHaveValue("");

  await dialog.getByRole("radio", { name: "Google Place ID検索" }).click();
  await expect(dialog.getByRole("combobox", { name: "Google Place IDを検索" })).toHaveValue("");
  await expect(dialog.getByText("麺屋テスト")).toHaveCount(0);
  await dialog.getByRole("radio", { name: "地図" }).click();

  await dialog.locator('label:has-text("住所") + input').fill("東京都千代田区丸の内1");
  await dialog.getByRole("button", { name: "住所から座標を取得" }).click();
  await expect(dialog.locator('label:has-text("緯度") + input')).toHaveValue("35.6822");
  await expect(dialog.locator('label:has-text("経度") + input')).toHaveValue("139.7681");
  await expect(dialog.getByText("取得:東京都千代田区丸の内一丁目(CSISシンプルジオコーディング実験を利用)")).toBeVisible();
  // Google's address for the picked place must never be geocoded: only the typed address is.
  expect(geocodeQueries).toEqual(["東京都千代田区丸の内1"]);
});

for (const direction of [-1, 1]) {
  test(`dropping a pin past longitude ${direction * 180} keeps the form in range`, async ({ page }) => {
    await openAdmin(page);
    await page.getByRole("button", { name: "店舗追加" }).click();
    await page.getByRole("button", { name: /地図上でピンを立てて追加/ }).click();
    const canvas = page.locator(".nm-adding-mode canvas");
    await expect(canvas).toBeVisible();
    await exposeMap(page);
    const point = await page.evaluate((sign) => {
      const map = (window as unknown as Record<string, any>).__testMap;
      map.jumpTo({ center: [sign * 179.999, 35.68], zoom: 12 });
      const { clientWidth, clientHeight } = map.getCanvas();
      const x = Math.floor(clientWidth / 2) + sign * 100;
      const y = Math.floor(clientHeight / 2);
      const { lng, lat } = map.unproject([x, y]);
      return { x, y, lng, lat };
    }, direction);
    expect(direction * point.lng).toBeGreaterThan(180);
    await canvas.click({ position: { x: point.x, y: point.y } });
    const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });
    await expect(dialog).toBeVisible();
    const lng = await dialog.locator('label:has-text("経度") + input').inputValue();
    const lat = await dialog.locator('label:has-text("緯度") + input').inputValue();
    expect(Number(lng)).toBeCloseTo(point.lng - direction * 360, 5);
    expect(Number(lat)).toBeCloseTo(point.lat, 5);
  });
}

test("dropping a pin on the map opens the add form", async ({ page }) => {
  await openAdmin(page);

  await page.getByRole("button", { name: "店舗追加" }).click();
  await page.getByRole("button", { name: /地図上でピンを立てて追加/ }).click();
  await page.locator(".nm-adding-mode canvas").click();

  await expect(page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" })).toBeVisible({
    timeout: 5_000,
  });
});

test("admin runs a forced DB backup from the desktop topbar and hides the button on narrower viewports", async ({ page }) => {
  const backupPath = `${DB_PATH}.bak`;
  rmSync(backupPath, { force: true });

  await openAdmin(page);
  const backupButton = page.getByRole("button", { name: "DBバックアップ" });
  await expect(backupButton).toBeVisible();

  const headerLayout = await measureHeaderLayout(page);
  expect(headerLayout.horizontalOverflow).toBeLessThanOrEqual(0);
  expect(headerLayout.verticalOverflow).toBe(false);
  expect(headerLayout.searchWidth).toBeGreaterThanOrEqual(120);

  await backupButton.click();
  const dialog = page.getByRole("dialog").filter({ hasText: "現在のデータベースを強制バックアップしますか?" });
  await expect(dialog).toBeVisible();

  const backupResponse = page.waitForResponse(
    (res) => res.url().endsWith("/api/v1/auth/admin/backups") && res.request().method() === "POST",
  );
  await dialog.getByRole("button", { name: "実行", exact: true }).click();
  expect((await backupResponse).status()).toBe(204);
  await expect(page.getByText("DBバックアップを実行しました")).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(existsSync(backupPath)).toBe(true);

  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(backupButton).toBeHidden();
  const compactHeaderLayout = await measureHeaderLayout(page);
  expect(compactHeaderLayout.horizontalOverflow).toBeLessThanOrEqual(0);
  expect(compactHeaderLayout.verticalOverflow).toBe(false);
  expect(compactHeaderLayout.searchWidth).toBeGreaterThanOrEqual(120);

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(backupButton).toBeHidden();
});

test("an unreadable initial login status hides the account until retry, while transient refresh errors keep it open", async ({ page }) => {
  const destination = "/admin/account?view=tokens&view=devices#active";
  let status = 503;
  await page.route("**/api/v1/auth/me", (route) =>
    status === 200
      ? route.continue()
      : route.fulfill({ status, json: { message: "private-detail" } }),
  );
  await page.goto(destination);
  const devices = page.getByRole("list", { name: "ログイン中の端末" });
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("HTTP 503");
  await expect(alert).not.toContainText("private-detail");
  await expect(devices).toHaveCount(0);
  await expect(page.getByText(ADMIN_EMAIL, { exact: true })).toHaveCount(0);
  await expect(page).toHaveURL(BASE_URL + destination);

  status = 200;
  await alert.getByRole("button", { name: "再試行" }).click();
  await expect(devices).toBeVisible();
  await expect(page).toHaveURL(BASE_URL + destination);

  status = 503;
  const failedRefresh = page.waitForResponse("**/api/v1/auth/me");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect((await failedRefresh).status()).toBe(503);
  await expect(devices).toBeVisible();
  await expect(page).toHaveURL(BASE_URL + destination);

  status = 401;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(`${BASE_URL}/login?redirectTo=${encodeURIComponent(destination)}`);
});

test("account route aliases keep the admin PWA and public footer separate", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  const footer = page.getByRole("navigation", { name: "メインメニュー" });
  const sessions = page.getByRole("list", { name: "ログイン中の端末" });
  const manifest = page.locator('link[rel="manifest"]');
  for (const alias of ["/ADMIN/ACCOUNT/", "/%61dmin/account/"]) {
    await page.goto(alias);
    await expect(sessions).toBeVisible();
    await expect(footer).toHaveCount(0);
    await expect(manifest).toHaveAttribute("href", /\/admin-manifest\.webmanifest$/);
  }
  await page.goto("/ACCOUNT/");
  await expect(sessions).toBeVisible();
  await expect(footer.locator('[aria-current="page"]')).toHaveText("マイページ");
  await expect(manifest).toHaveAttribute("href", /\/manifest\.webmanifest$/);
});

test("signed-in admin returns to a validated login destination including query and fragment", async ({ page }) => {
  const path = "/admin/account?view=devices&view=tokens#active";
  await page.goto(`/login?redirectTo=${encodeURIComponent(path)}`);
  await expect(page).toHaveURL(BASE_URL + path);

  for (const destination of ["/LOGIN/", "/%6cogin?again", "/..//other.example", "/\\other.example", "/\t/other.example"]) {
    await page.goto(`/login?redirectTo=${encodeURIComponent(destination)}`);
    await expect(page).toHaveURL(`${BASE_URL}/search`);
  }
});

for (const endpoint of ["sessions", "api-tokens"]) {
  test(`admin account preserves its login destination when ${endpoint} expires`, async ({ page }) => {
    const destination = "/admin/account?tab=a&tab=b&via=%2Fsearch#active";
    let expired = false;
    await page.route("**/api/v1/auth/me", (route) =>
      expired ? route.fulfill({ status: 401 }) : route.continue(),
    );
    await page.route(`**/api/v1/auth/${endpoint}`, (route) => {
      expired = true;
      return route.fulfill({ status: 401 });
    });
    await page.goto(destination);
    await expect(page).toHaveURL(`${BASE_URL}/login?redirectTo=${encodeURIComponent(destination)}`);
  });
}

test("signed-in admin is redirected away from /login", async ({ page }) => {
  await page.goto("/login");
  await expect(page).toHaveURL(/\/search$/);
});

test("admin table keeps a minimum width on the shop name column and shows a tooltip on hover", async ({
  page,
  api,
}) => {
  const id = uid();
  const longName = `${id} とても長い名前の自家製麺ラーメン専門店 東京駅前総本店`;
  await api.createShop({ name: longName });

  await page.setViewportSize({ width: 1024, height: 768 });
  await openAdmin(page);
  await page.getByPlaceholder("店名・読み・住所・タグで絞り込み...").filter({ visible: true }).fill(id);

  const row = page.getByRole("row").filter({ hasText: longName });
  await expect(row).toHaveCount(1);

  const nameHeader = page.getByRole("columnheader", { name: "店名" });
  const tagHeader = page.getByRole("columnheader", { name: "タグ" });
  const nameHeaderBox = await nameHeader.boundingBox();
  const tagHeaderBox = await tagHeader.boundingBox();
  expect(nameHeaderBox).not.toBeNull();
  expect(tagHeaderBox).not.toBeNull();
  expect(nameHeaderBox!.width).toBeGreaterThanOrEqual(199);
  expect(nameHeaderBox!.x + nameHeaderBox!.width).toBeLessThanOrEqual(tagHeaderBox!.x + 1);

  const nameCell = row.getByRole("cell").nth(1);
  const nameCellBox = await nameCell.boundingBox();
  expect(nameCellBox).not.toBeNull();
  expect(nameCellBox!.width).toBeGreaterThanOrEqual(199);

  await nameCell.hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toBeVisible();
  await expect(tooltip).toContainText(longName);

  const noteShop = await api.createShop({ name: `${id} 移転予定の店` });
  const longNote = Array.from({ length: 12 }, (_, i) => `移転予定の案内行${i + 1}: 詳細を確認するメモ`).join("\n");
  await api.updateShop(noteShop, { publicNote: longNote });
  await page.goto("/admin");
  await page.getByPlaceholder("店名・読み・住所・タグで絞り込み...").filter({ visible: true }).fill(noteShop.name);
  const noteRow = page.getByRole("row").filter({ hasText: noteShop.name });
  await expect(noteRow).toHaveCount(1);
  await noteRow.getByRole("cell").nth(1).hover();
  const noteTooltip = page.getByRole("tooltip");
  await expect(noteTooltip).toBeVisible();
  await expect(noteTooltip).toContainText("移転予定の案内行12: 詳細を確認するメモ");
  const noteTooltipBox = await noteTooltip.boundingBox();
  expect(noteTooltipBox).not.toBeNull();
  expect(noteTooltipBox!.y).toBeGreaterThanOrEqual(0);
  expect(noteTooltipBox!.y + noteTooltipBox!.height).toBeLessThanOrEqual(768);
});

test("add form auto-shifts a pin overlapping an existing shop and names the avoided shop", async ({ page, api }) => {
  const id = uid();
  const existing = await api.createShop({ name: `${id} 既存ビル1F店`, lat: 35.6751, lng: 139.7551 });
  const newName = `${id} 既存ビル2F店`;
  await page.route("**/api/v1/auth/geocode?*", (route) =>
    route.fulfill({
      json: {
        candidates: [{ title: "東京都港区虎ノ門1-1-1", lat: existing.lat, lng: existing.lng }],
      },
    }),
  );

  await openAdmin(page);
  await page.getByRole("button", { name: "店舗追加" }).click();
  await page.getByRole("button", { name: /フォームから追加/ }).click();
  const dialog = page.getByRole("dialog").filter({ hasText: "新しい店舗を追加" });
  await dialog.getByRole("radio", { name: "ラーメン", exact: true }).click();
  await dialog.locator('label:has-text("店名") + input').fill(newName);
  await dialog.locator('label:has-text("住所") + input').fill("東京都港区虎ノ門1-1-1");
  await dialog.getByRole("button", { name: "住所から座標を取得" }).click();

  await expect(dialog.getByText(`｢${existing.name}｣と重なるため、ピンを6mずらしました`)).toBeVisible();
  await dialog.getByRole("button", { name: "追加", exact: true }).click();
  await expect(page.getByText("店舗を追加しました")).toBeVisible();
  await expect(dialog).toBeHidden();

  const added = (await api.listShops()).find((s) => s.name === newName);
  expect(added).toBeDefined();
  expect(added!.lat !== existing.lat || added!.lng !== existing.lng).toBe(true);
});

test.describe("logout", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("logout revokes the session on the server", async ({ page, context, playwright, baseURL }) => {
    const token = seedSession(ADMIN_EMAIL);
    await context.addCookies([
      { name: SESSION_COOKIE, value: token, url: BASE_URL, httpOnly: true, sameSite: "Lax" },
    ]);
    await openAdmin(page);

    // The UI has no logout control; drive the endpoint with the page's cookies.
    expect((await page.request.post("/api/v1/auth/logout")).ok()).toBe(true);
    await page.reload();
    await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin$/);

    const stale = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { cookie: `${SESSION_COOKIE}=${token}` },
    });
    expect((await stale.get("/api/v1/auth/me")).status()).toBe(401);
    await stale.dispose();
  });
});

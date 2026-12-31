import { expect, test, uid } from "../../support/fixtures.ts";

// web/src/theme.ts: nm.bg and nm.paper.
const LIGHT = { bg: "rgb(244, 237, 224)", paper: "rgb(250, 246, 236)" };
const DARK = { bg: "rgb(29, 26, 22)", paper: "rgb(40, 36, 32)" };

test.use({ colorScheme: "dark" });

test("the mobile sheet and the filter drawer take the dark surfaces and follow the OS while open", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} 夜のうどん`, category: "udon" });
  await page.goto("/search");
  await page.getByPlaceholder("店名・読み・エリア・タグで検索...").filter({ visible: true }).fill(shop.name);
  await expect(page.getByText(/^1\s*件$/)).toBeVisible();
  const background = (selector: string) =>
    page.locator(selector).evaluate((el) => getComputedStyle(el).backgroundColor);

  await expect.poll(() => background("body")).toBe(DARK.bg);
  await expect.poll(() => background('[data-mobile-sheet="container"]')).toBe(DARK.paper);
  await expect.poll(() => background(".nm-mobile-search")).toBe(DARK.paper);

  await page.getByRole("button", { name: "フィルター" }).click();
  const drawer = page.getByRole("dialog", { name: "フィルター" });
  await expect(drawer).toBeVisible();
  const drawerBackground = () => drawer.evaluate((el) => getComputedStyle(el).backgroundColor);
  await expect.poll(drawerBackground).toBe(DARK.paper);

  await page.emulateMedia({ colorScheme: "light" });
  await expect.poll(drawerBackground).toBe("rgb(255, 255, 255)");
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect.poll(() => background('[data-mobile-sheet="container"]')).toBe(LIGHT.paper);
  await expect.poll(() => background("body")).toBe(LIGHT.bg);
});

import { expect, test, uid } from "../../support/fixtures.ts";

test("guest can open the privacy policy from /search and return to the selected shop", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} プライバシー確認店` });

  await page.goto(`/search?shop=${shop.id}`);
  await page.getByRole("link", { name: "プライバシーポリシー" }).click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "プライバシーポリシー" })).toBeVisible();
  await page.getByRole("link", { name: "地図に戻る" }).click();
  await expect(page).toHaveURL(new RegExp(`/search\\?shop=${shop.id}$`));
});

test("guest can open the privacy policy from the mobile sheet on /search", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/search");
  const privacyLink = page.getByRole("link", { name: "プライバシーポリシー" });
  await expect(privacyLink).toBeVisible();
  await privacyLink.click();
  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole("heading", { name: "プライバシーポリシー" })).toBeVisible();
});

test("privacy policy scrolls past the footer on a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/privacy");

  const footer = page.getByRole("navigation", { name: "メインメニュー" });
  const footerBox = await footer.boundingBox();
  expect(footerBox).not.toBeNull();

  const lastLine = page.getByText("2026年12月18日 制定");
  const before = await lastLine.boundingBox();
  expect(before).not.toBeNull();
  expect(before!.y + before!.height).toBeGreaterThan(footerBox!.y);

  await page.mouse.move(195, 300);
  await page.mouse.wheel(0, 3000);
  await expect(lastLine).toBeInViewport();
  const after = await lastLine.boundingBox();
  expect(after).not.toBeNull();
  expect(after!.y).toBeGreaterThanOrEqual(0);
  expect(after!.y + after!.height).toBeLessThanOrEqual(footerBox!.y);
});

test("login page scrolls to the privacy link on a short viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 220 });
  await page.goto("/login");

  const privacyLink = page.getByRole("link", { name: "プライバシーポリシー" });
  await page.mouse.move(195, 110);
  await page.mouse.wheel(0, 1000);
  await expect(privacyLink).toBeInViewport();
});

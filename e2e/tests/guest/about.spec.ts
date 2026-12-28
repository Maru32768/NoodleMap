import { expect, test, uid } from "../../support/fixtures.ts";

test("guest can open the about page from /search and return to the selected shop", async ({
  page,
  api,
}) => {
  const shop = await api.createShop({ name: `${uid()} プライバシー確認店` });

  await page.goto(`/search?shop=${shop.id}`);
  await page.getByRole("link", { name: "このサイトについて" }).click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole("heading", { name: "このサイトについて" })).toBeVisible();
  await page.getByRole("link", { name: "地図に戻る" }).click();
  await expect(page).toHaveURL(new RegExp(`/search\\?shop=${shop.id}$`));
});

test("guest can open the about page from the mobile sheet on /search", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/search");
  const aboutLink = page.getByRole("link", { name: "このサイトについて" });
  await expect(aboutLink).toBeVisible();
  await aboutLink.click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByRole("heading", { name: "このサイトについて" })).toBeVisible();
});

test("about page scrolls past the footer on a phone viewport", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/about");

  const footer = page.getByRole("navigation", { name: "メインメニュー" });
  const footerBox = await footer.boundingBox();
  expect(footerBox).not.toBeNull();

  const lastLine = page.getByText("運営者の氏名と住所は、求めに応じて遅滞なく回答します。");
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

test("login page's privacy link lands on the policy section, as does the old /privacy URL", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.goto("/login");
  await page.getByRole("link", { name: "プライバシーポリシー" }).click();
  await expect(page).toHaveURL(/\/about#privacy-policy$/);
  const policy = page.getByRole("heading", { name: "プライバシーポリシー" });
  await expect(policy).toBeInViewport();
  await expect(page.getByRole("heading", { name: "このサイトについて" })).not.toBeInViewport();

  await page.goto("/privacy");
  await expect(page).toHaveURL(/\/about#privacy-policy$/);
  await expect(policy).toBeInViewport();
});

test("about page links to the license texts of the bundled packages", async ({ page }) => {
  await page.goto("/about");
  const href = await page.getByRole("link", { name: "ライセンスの一覧" }).getAttribute("href");
  const response = await page.request.get(href!);
  expect(response.headers()["content-type"]).toContain("text/plain");
  const text = await response.text();
  for (const name of ["react-dom", "maplibre-gl", "kdbush", "@chakra-ui/react", "workbox-precaching"]) {
    expect(text).toMatch(new RegExp(`^  ${name} \\d`, "m"));
  }
  expect(text).toContain("Permission is hereby granted");
  // react-icons ships only links to the licenses of its icon sets.
  expect(text).toContain("Lucide Icons and Contributors");
});

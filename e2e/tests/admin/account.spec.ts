import { seedSession } from "../../support/db.ts";
import { BASE_URL, SESSION_COOKIE } from "../../support/env.ts";
import { expect, test, uid } from "../../support/fixtures.ts";

// A fresh non-admin user so the session list holds only what this test seeds.
test.use({ storageState: { cookies: [], origins: [] } });

test("a user revokes their other sessions from マイページ", async ({ page, context, playwright, baseURL }) => {
  const email = `${uid()}@example.test`;
  const token = seedSession(email);
  const others = [seedSession(email), seedSession(email)];
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL, httpOnly: true, sameSite: "Lax" }]);

  await page.goto("/search");
  await page.getByRole("link", { name: "マイページ" }).click();
  await expect(page).toHaveURL(/\/account$/);
  await expect(page.getByText(email)).toBeVisible();

  const rows = page.getByRole("list", { name: "ログイン中の端末" }).getByRole("listitem");
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: "この端末" })).toHaveCount(1);

  await rows.filter({ hasNotText: "この端末" }).first().getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(rows).toHaveCount(2);

  await page.getByRole("button", { name: "この端末以外をすべてログアウト" }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("この端末");

  const meStatus = async (sessionToken: string) => {
    const request = await playwright.request.newContext({
      baseURL,
      extraHTTPHeaders: { cookie: `${SESSION_COOKIE}=${sessionToken}` },
    });
    const status = (await request.get("/api/v1/auth/me")).status();
    await request.dispose();
    return status;
  };
  for (const other of others) {
    expect(await meStatus(other)).toBe(401);
  }
  expect(await meStatus(token)).toBe(200);

  // Revoking this device is a logout that lands on /search, not on the login redirect.
  await rows.first().getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(page).toHaveURL(/\/search$/);
  await expect(page.getByRole("link", { name: "マイページ" })).toHaveCount(0);
  expect(await meStatus(token)).toBe(401);
});

test("returning after logout in another tab clears the old account and keeps its login destination", async ({ page, context }) => {
  const email = `${uid()}@example.test`;
  const token = seedSession(email);
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL, httpOnly: true, sameSite: "Lax" }]);
  const destination = "/account?tab=devices#active";
  await page.goto(destination);
  await expect(page.getByText(email)).toBeVisible();

  const other = await context.newPage();
  await other.goto("/account");
  await other.getByRole("button", { name: "ログアウト", exact: true }).click();
  await expect(other).toHaveURL(/\/search$/);
  await other.close();
  await page.bringToFront();
  // Headless Chromium can keep both tabs focused.
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page).toHaveURL(`${BASE_URL}/login?redirectTo=${encodeURIComponent(destination)}`);
  await expect(page.getByText(email)).toHaveCount(0);
});

test("マイページ scrolls when the session list exceeds the viewport", async ({ page, context }) => {
  const email = `${uid()}@example.test`;
  const token = seedSession(email);
  for (let i = 0; i < 8; i++) {
    seedSession(email);
  }
  await context.addCookies([{ name: SESSION_COOKIE, value: token, url: BASE_URL, httpOnly: true, sameSite: "Lax" }]);
  await page.setViewportSize({ width: 390, height: 600 });

  await page.goto("/account");
  const rows = page.getByRole("list", { name: "ログイン中の端末" }).getByRole("listitem");
  await expect(rows).toHaveCount(9);

  const footer = page.getByRole("navigation", { name: "メインメニュー" });
  const footerBox = await footer.boundingBox();
  expect(footerBox).not.toBeNull();

  const privacyLink = page.getByRole("link", { name: "プライバシーポリシー" });
  const before = await privacyLink.boundingBox();
  expect(before).not.toBeNull();
  expect(before!.y + before!.height).toBeGreaterThan(footerBox!.y);

  // Wheel input exercises user scrolling; scrollIntoViewIfNeeded can scroll overflow:hidden ancestors.
  await page.mouse.move(195, 300);
  await page.mouse.wheel(0, 3000);
  await expect(privacyLink).toBeInViewport();
  const after = await privacyLink.boundingBox();
  expect(after).not.toBeNull();
  expect(after!.y).toBeGreaterThanOrEqual(0);
  expect(after!.y + after!.height).toBeLessThanOrEqual(footerBox!.y);
});

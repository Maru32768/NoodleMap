import type { Page, Route } from "@playwright/test";
import { expect } from "./fixtures.ts";

export async function interruptSessionRefresh(page: Page) {
  const endpoint = "**/api/v1/auth/me";
  const fail = (route: Route) =>
    route.fulfill({ status: 503, json: { message: "private-detail" } });
  await page.route(endpoint, fail);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("HTTP 503");
  await expect(alert).not.toContainText("private-detail");
  await page.keyboard.press("Escape");
  await expect(alert).toBeVisible();
  const retry = alert.getByRole("button", { name: "再試行" });
  await expect(retry).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(retry).toBeFocused();
  return async () => {
    await page.unroute(endpoint, fail);
    await retry.click();
    await expect(alert).toBeHidden();
  };
}

export async function interruptBeforeResponse(page: Page, url: string, begin: () => Promise<void>) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  // Keep a route installed until the retry finishes. Removing the last page
  // route can release the pending response when the auth stub is removed.
  await page.route(url, async (route) => {
    await held;
    await route.fallback();
  });
  try {
    await Promise.all([page.waitForRequest(url), begin()]);
    const resume = await interruptSessionRefresh(page);
    await resume();
  } finally {
    release();
  }
}

export async function openAdmin(page: Page) {
  await page.goto("/admin");
  await expect(page.getByText("ADMIN", { exact: true })).toBeVisible();
}

export async function openEditModal(
  page: Page,
  name: string,
  filter: string,
  options?: { navigate?: boolean },
) {
  if (options?.navigate ?? true) {
    await page.goto("/admin");
  }
  await page
    .getByPlaceholder("店名・読み・住所・タグで絞り込み...")
    .filter({ visible: true })
    .fill(filter);
  const row = page.getByRole("row").filter({ hasText: name });
  await expect(row).toHaveCount(1);
  await row.getByRole("button", { name: "編集" }).click();
  return page.getByRole("dialog").filter({ hasText: name });
}

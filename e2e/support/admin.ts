import type { Page } from "@playwright/test";
import { expect } from "./fixtures.ts";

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

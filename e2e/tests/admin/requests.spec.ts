import { openAdmin } from "../../support/admin.ts";
import { expect, test } from "../../support/fixtures.ts";

test("the admin follows リクエスト数 to a chart that has counted the API requests made on the way", async ({ page }) => {
  await openAdmin(page);
  await page.getByRole("link", { name: "リクエスト数" }).click();
  await expect(page).toHaveURL(/\/admin\/requests$/);

  const day = page.getByRole("region", { name: "直近24時間のリクエスト数" });
  await expect(day.getByRole("definition").first()).toHaveText(/^[1-9]/);

  await day.getByRole("img").last().hover();
  await expect(day.getByRole("status")).toHaveText(/\d+\/\d+ \d+:\d\d$/);

  await page.getByRole("radio", { name: "30日" }).click();
  const month = page.getByRole("region", { name: "直近30日のリクエスト数" });
  await expect(month.getByRole("definition").first()).toHaveText(/^[1-9]/);

  await page.getByRole("link", { name: "管理画面に戻る" }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
});

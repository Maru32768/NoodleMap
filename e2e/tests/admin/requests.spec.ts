import { openAdmin } from "../../support/admin.ts";
import { expect, test } from "../../support/fixtures.ts";

test("the admin follows リクエスト to charts and a table of the API requests made on the way", async ({ page }) => {
  await openAdmin(page);
  await page.getByRole("link", { name: "リクエスト", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/requests$/);

  const day = page.getByRole("region", { name: "直近24時間のリクエスト数" });
  await expect(day.getByRole("definition").first()).toHaveText(/^[1-9]/);

  await day.getByRole("img").last().hover();
  await expect(day.getByRole("status")).toHaveText(/\d+\/\d+ \d+:\d\d$/);

  const latency = page.getByRole("region", { name: "直近24時間の応答時間" });
  await expect(latency.getByRole("definition").first()).toHaveText(/^\d+(\.\d)?m?s$/);

  // Reading the shops is how the admin page got its table, so the route has been counted.
  const routes = page.getByRole("region", { name: "エンドポイント別" });
  await routes.getByRole("button", { name: "GET /shops", exact: true }).click();
  await expect(page.getByRole("button", { name: "絞り込みを解除" })).toBeVisible();
  await expect(day.getByRole("definition").first()).toHaveText(/^[1-9]/);

  await page.getByRole("radio", { name: "30日" }).click();
  const month = page.getByRole("region", { name: "直近30日のリクエスト数" });
  await expect(month.getByRole("definition").first()).toHaveText(/^[1-9]/);

  await page.getByRole("link", { name: "管理画面に戻る" }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
});

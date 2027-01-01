import { openAdmin } from "../../support/admin.ts";
import { expect, test } from "../../support/fixtures.ts";

test("the admin follows 稼働状況 to charts of the API requests made on the way and of the machine", async ({ page }) => {
  await openAdmin(page);
  await page.getByRole("link", { name: "稼働状況", exact: true }).click();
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

  // The server measures its disks as it starts. The month's columns are days, so the first sample
  // falls into today's whatever the minute.
  const disks = page.getByRole("region", { name: "直近30日のディスク使用率" });
  await expect(disks.getByRole("definition").first()).toHaveText(/^\d+(\.\d)?%$/);
  // No monitor runs beside the tests.
  await expect(page.getByRole("region", { name: "直近30日の稼働率と通知" })).toContainText("監視の記録を読めませんでした");

  await page.getByRole("link", { name: "管理画面に戻る" }).click();
  await expect(page).toHaveURL(/\/admin\/$/);
});

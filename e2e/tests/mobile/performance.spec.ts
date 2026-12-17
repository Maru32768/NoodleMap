import { expect, test, uid } from "../../support/fixtures.ts";

test("mobile PWA accepts immediate search input before /auth/me resolves and keeps desktop UI unmounted", async ({
  page,
  api,
}) => {
  const id = uid();
  const target = await api.createShop({ name: `${id} 醤油ラーメン` });

  let resolveAuth!: () => void;
  const authGate = new Promise<void>((resolve) => {
    resolveAuth = resolve;
  });
  let markAuthIntercepted!: () => void;
  const authIntercepted = new Promise<void>((resolve) => {
    markAuthIntercepted = resolve;
  });
  let authFinished = false;

  await page.route("**/api/v1/auth/me", async (route) => {
    markAuthIntercepted();
    await authGate;
    authFinished = true;
    await route.continue();
  });

  const authResponse = page.waitForResponse("**/api/v1/auth/me");
  await page.goto("/");
  await expect(page).toHaveURL(/\/search$/);
  await authIntercepted;

  const input = page
    .getByPlaceholder("店名・読み・エリア・タグで検索...")
    .filter({ visible: true });
  await expect(input).toBeVisible();

  // Typing must work immediately while /api/v1/auth/me is still in flight.
  expect(authFinished).toBe(false);
  await input.click();
  await page.keyboard.insertText(id);
  await expect(input).toHaveValue(id);

  // Desktop Sidebar must not be mounted in the DOM on mobile viewports.
  await expect(page.locator("aside")).toHaveCount(0);

  // Settling /auth/me must keep the user's typed query intact and show the match.
  resolveAuth();
  await authResponse;
  await expect(
    page.getByText(/^1\s*件 \/ SHOPS$/).filter({ visible: true }),
  ).toBeVisible();
  await expect(input).toHaveValue(id);

  // Lazy-loaded MapLibre CSS must not override the mobile attribution bottom offset.
  const attribution = page.locator(".maplibregl-ctrl-bottom-left");
  await expect(attribution).toBeAttached();
  await expect
    .poll(async () =>
      attribution.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el).bottom || "0"),
      ),
    )
    .toBeGreaterThan(50);

  // Expanding the sheet reveals the matching shop.
  const handle = await page
    .getByText(/^1\s*件 \/ SHOPS$/)
    .filter({ visible: true })
    .boundingBox();
  await page.mouse.move(handle!.x + handle!.width / 2, handle!.y);
  await page.mouse.down();
  await page.mouse.move(handle!.x + handle!.width / 2, 120, { steps: 10 });
  await page.mouse.up();
  await expect(page.getByText(target.name, { exact: true })).toBeVisible();
});

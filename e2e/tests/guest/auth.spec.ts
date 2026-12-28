import { expect, test } from "../../support/fixtures.ts";

test("guest login route aliases keep the map footer off the sign-in page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  for (const alias of ["/LOGIN/", "/%6cogin/"]) {
    const signIn = page.waitForRequest("https://accounts.google.com/gsi/client");
    await page.goto(alias);
    await signIn;
    await expect(page.getByRole("navigation", { name: "メインメニュー" })).toHaveCount(0);
  }
});

test("guest opening /admin is sent to the Google login page", async ({ page }) => {
  // The fixture blocks the request, so the button never renders, but the
  // attempt proves the login page mounted with a client id.
  const gsiScriptRequest = page.waitForRequest("https://accounts.google.com/gsi/client");

  await page.goto("/admin");

  await expect(page).toHaveURL(/\/login\?redirectTo=%2Fadmin$/);
  await gsiScriptRequest;
  await expect(page.getByText("ADMIN", { exact: true })).toHaveCount(0);
});

test("a stalled Google script leaves a retry on the same login URL", async ({ page }) => {
  const script = "https://accounts.google.com/gsi/client";
  const login = "/login?redirectTo=%2Fadmin%2Faccount";
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  await page.clock.install();
  await page.route(script, async (route) => {
    await held;
    await route.abort();
  });
  try {
    const requested = page.waitForRequest(script);
    await page.goto(login, { waitUntil: "domcontentloaded" });
    await requested;
    await page.clock.fastForward(15_001);
    await expect(page.getByRole("button", { name: "再試行" })).toBeVisible();
    await expect(page.locator(`script[src="${script}"]`)).toHaveCount(0);
    await expect(page).toHaveURL(login);
  } finally {
    release();
  }
});

test("Google script failures offer a retry without losing the intended login destination", async ({ page }) => {
  const path = "/about?from=login&from=account#profile";
  const link = `/login?redirectTo=${encodeURIComponent(path)}`;
  let scripts = 0;
  await page.route("https://accounts.google.com/gsi/client", (route) => {
    scripts++;
    if (scripts === 1) return route.abort();
    const body = scripts === 2
      ? "window.google = {};"
      : `
        window.google = { accounts: { id: {
          initialize({ callback }) { this.signIn = callback; },
          renderButton(parent) {
            const button = document.createElement("button");
            button.textContent = "Offline sign-in";
            button.onclick = () => this.signIn({ credential: "test-credential" });
            parent.appendChild(button);
          },
        } } };
      `;
    return route.fulfill({ contentType: "application/javascript", body });
  });
  await page.route("**/api/v1/auth/google", (route) => route.fulfill({
    json: { user: { id: "0f8e5d0c-1111-4222-8333-444455556666", email: "test@example.test", isAdmin: false } },
  }));
  await page.goto(link);
  for (let attempt = 1; attempt <= 2; attempt++) {
    const alert = page.getByRole("alert");
    await expect(alert).toContainText("Googleログインを読み込めませんでした");
    await expect(page).toHaveURL(link);
    await alert.getByRole("button", { name: "再試行" }).click();
    await expect.poll(() => scripts).toBe(attempt + 1);
  }
  await page.getByRole("button", { name: "Offline sign-in" }).click();
  await expect(page).toHaveURL(path);
});

test("sign-in ignores invalid credentials and duplicate callbacks but accepts a deliberate retry", async ({ page }) => {
  const attempts: unknown[] = [];
  await page.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.google = { accounts: { id: {
        initialize({ callback }) { this.signIn = callback; },
        renderButton(parent) {
          const button = document.createElement("button");
          button.textContent = "Test sign-in";
          button.onclick = () => {
            this.signIn({ credential: "test-credential" });
            this.signIn({ credential: "test-credential" });
          };
          parent.appendChild(button);
        }
      } } };
    `,
  }));
  await page.route("**/api/v1/auth/google", (route) => {
    attempts.push(route.request().postDataJSON());
    return attempts.length === 1
      ? route.fulfill({ status: 503, json: { message: "private-detail" } })
      : route.fulfill({
          json: { user: { id: "0f8e5d0c-1111-4222-8333-444455556666", email: "test@example.test", isAdmin: false } },
        });
  });
  const path = "/about?from=login&from=account#profile";
  const login = `/login?redirectTo=${encodeURIComponent(path)}`;
  await page.goto(login);
  const button = page.getByRole("button", { name: "Test sign-in" });
  await expect(button).toBeVisible();
  await page.evaluate(() => {
    const id = (window as unknown as { google: { accounts: { id: { signIn: (data: unknown) => void } } } }).google.accounts.id;
    for (const value of [null, {}, { credential: 3 }, { credential: "   " }]) id.signIn(value);
  });
  await button.click();
  await expect(page.getByText("HTTP 503", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(login);
  expect(attempts).toEqual([{ credential: "test-credential" }]);
  await button.click();
  await expect(page).toHaveURL(path);
  expect(attempts).toEqual([{ credential: "test-credential" }, { credential: "test-credential" }]);
});

test("guest opening a saved login URL returns once the sign-in response updates the session", async ({ page }) => {
  await page.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `
      let onCredential;
      window.google = { accounts: { id: {
        initialize({ callback }) { onCredential = callback; },
        renderButton(parent) {
          const button = document.createElement("button");
          button.textContent = "Test sign-in";
          button.onclick = () => onCredential({ credential: "test-credential" });
          parent.appendChild(button);
        }
      } } };
    `,
  }));
  await page.route("**/api/v1/auth/google", (route) => route.fulfill({
    json: { user: { id: "0f8e5d0c-1111-4222-8333-444455556666", email: "test@example.test", isAdmin: false } },
  }));
  const path = "/about?from=login&from=account#profile";
  await page.goto(`/login?redirectTo=${encodeURIComponent(path)}`);
  await page.getByRole("button", { name: "Test sign-in" }).click();
  await expect(page).toHaveURL(path);
});

test("a Google account other than the administrator's is told that sign-in is for the administrator", async ({ page }) => {
  await page.route("https://accounts.google.com/gsi/client", (route) => route.fulfill({
    contentType: "application/javascript",
    body: `
      window.google = { accounts: { id: {
        initialize({ callback }) { this.signIn = callback; },
        renderButton(parent) {
          const button = document.createElement("button");
          button.textContent = "Test sign-in";
          button.onclick = () => this.signIn({ credential: "test-credential" });
          parent.appendChild(button);
        }
      } } };
    `,
  }));
  await page.route("**/api/v1/auth/google", (route) =>
    route.fulfill({ status: 403, json: { type: "permission_denied", message: "permission denied" } }),
  );
  await page.goto("/login");
  await page.getByRole("button", { name: "Test sign-in" }).click();
  await expect(page.getByText("ログインは管理者専用です", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});

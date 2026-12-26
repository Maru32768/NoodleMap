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
  const path = "/privacy?from=login&from=account#profile";
  await page.goto(`/login?redirectTo=${encodeURIComponent(path)}`);
  await page.getByRole("button", { name: "Test sign-in" }).click();
  await expect(page).toHaveURL(path);
});

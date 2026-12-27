import { toaster } from "@/components/ui/toaster.tsx";
import { ProtectedRoute } from "@/features/auth/protected-route.tsx";
import {
  AuthenticatedUser,
  CurrentUserProvider,
} from "@/features/auth/use-current-user.ts";
import type { components } from "@/generated/api.ts";
import AccountPage from "@/pages/account/index.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { damagedJson, server } from "@/test/server.ts";
import {
  ACCOUNT_PATH,
  ADMIN_ACCOUNT_PATH,
  ADMIN_PATH,
  LOGIN_PATH,
  SEARCH_PATH,
} from "@/utils/path.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type AuthSession = components["schemas"]["AuthSession"];

const user: AuthenticatedUser = {
  id: "00000000-0000-4000-8000-0000000000e1",
  email: "me@example.com",
  type: "normal",
};

const CURRENT_ID = "00000000-0000-4000-8000-0000000000c1";
const OTHER_ID = "00000000-0000-4000-8000-0000000000c2";

function session(id: string, current: boolean): AuthSession {
  return {
    id,
    userAgent:
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
    createdAt: "2026-10-01T00:00:00Z",
    lastUsedAt: "2026-10-20T00:00:00Z",
    current,
  };
}

const replace = vi.fn();

beforeEach(() => {
  replace.mockReset();
  vi.stubGlobal("location", {
    ...window.location,
    href: window.location.href,
    replace,
  });
  server.use(
    http.get("/api/v1/auth/sessions", () =>
      HttpResponse.json({
        sessions: [session(CURRENT_ID, true), session(OTHER_ID, false)],
      }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  // The toaster store is global; clear it so one test's toast never leaks into the next.
  toaster.remove();
});

async function renderAndFindLogoutButton(currentDevice: boolean) {
  renderWithProviders(
    <CurrentUserProvider value={user}>
      <MemoryRouter>
        <AccountPage />
      </MemoryRouter>
    </CurrentUserProvider>,
  );
  const rows = await within(
    await screen.findByRole("list", { name: "ログイン中の端末" }),
  ).findAllByRole("listitem");
  const row = rows.find(
    (r) => (within(r).queryByText("この端末") !== null) === currentDevice,
  );
  return within(row!).getByRole("button", { name: "ログアウト" });
}

describe("AccountPage", () => {
  it("revoking this device reloads onto the search page", async () => {
    server.use(
      http.delete(
        `/api/v1/auth/sessions/${CURRENT_ID}`,
        () => new HttpResponse(null, { status: 200 }),
      ),
    );

    await userEvent.click(await renderAndFindLogoutButton(true));

    await waitFor(() => expect(replace).toHaveBeenCalledWith(SEARCH_PATH));
  });

  it("treats a typed not_found as already revoked", async () => {
    server.use(
      http.delete(`/api/v1/auth/sessions/${OTHER_ID}`, () =>
        HttpResponse.json(
          { type: "not_found", message: "not found" },
          { status: 404 },
        ),
      ),
    );

    await userEvent.click(await renderAndFindLogoutButton(false));

    expect(await screen.findByText("ログアウトしました")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(1);
  });

  it.each([401, 500, 202, 200])(
    "never reports a successful revocation for HTTP %s with an inconsistent body",
    async (status) => {
      const token = {
        id: "00000000-0000-4000-8000-0000000000f1",
        name: "test",
        tokenPrefix: "nm_example",
        createdAt: "2026-10-01T00:00:00Z",
        expiresAt: "2026-10-02T00:00:00Z",
      };
      const inconsistent = () =>
        HttpResponse.json({ type: "not_found" }, { status });
      server.use(
        http.delete(`/api/v1/auth/sessions/${OTHER_ID}`, inconsistent),
        http.get("/api/v1/auth/api-tokens", () =>
          HttpResponse.json({ apiTokens: [token] }),
        ),
        http.delete(`/api/v1/auth/api-tokens/${token.id}`, inconsistent),
      );

      renderWithProviders(
        <CurrentUserProvider value={{ ...user, type: "admin" }}>
          <MemoryRouter>
            <AccountPage />
          </MemoryRouter>
        </CurrentUserProvider>,
      );
      const sessions = await screen.findByRole("list", {
        name: "ログイン中の端末",
      });
      const tokens = await screen.findByRole("list", {
        name: "有効な一時APIトークン",
      });
      const row = within(sessions)
        .getAllByRole("listitem")
        .find((item) => !within(item).queryByText("この端末"))!;
      await userEvent.click(
        within(row).getByRole("button", { name: "ログアウト" }),
      );
      await userEvent.click(
        within(tokens).getByRole("button", { name: "失効" }),
      );
      await waitFor(() => {
        expect(within(row).getByRole("button")).toBeEnabled();
        expect(within(tokens).getByRole("button")).toBeEnabled();
      });
      expect(within(sessions).getAllByRole("listitem")).toHaveLength(2);
      expect(tokens).toBeInTheDocument();
      expect(screen.queryByText("ログアウトしました")).not.toBeInTheDocument();
      expect(
        screen.queryByText("一時APIトークンを失効しました"),
      ).not.toBeInTheDocument();
      expect(replace).toHaveBeenCalledTimes(status === 401 ? 2 : 0);
    },
  );

  it("preserves HTTP status for unreadable revocations and keeps each row", async () => {
    const token = {
      id: "00000000-0000-4000-8000-0000000000f2",
      name: "発行済み",
      tokenPrefix: "nm_example",
      createdAt: "2026-10-01T00:00:00Z",
      expiresAt: "2026-10-02T00:00:00Z",
    };
    server.use(
      http.get("/api/v1/auth/api-tokens", () =>
        HttpResponse.json({ apiTokens: [token] }),
      ),
      http.delete(`/api/v1/auth/sessions/${OTHER_ID}`, () =>
        HttpResponse.html("<p>wait</p>", { status: 202 }),
      ),
      http.post(
        "/api/v1/auth/sessions/revoke-others",
        () => new HttpResponse('{"unfinished":', { status: 206 }),
      ),
      http.delete(`/api/v1/auth/api-tokens/${token.id}`, () =>
        HttpResponse.html("<p>wait</p>", { status: 200 }),
      ),
    );
    renderWithProviders(
      <CurrentUserProvider value={{ ...user, type: "admin" }}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );
    const sessions = await screen.findByRole("list", {
      name: "ログイン中の端末",
    });
    const tokens = await screen.findByRole("list", {
      name: "有効な一時APIトークン",
    });
    const other = within(sessions)
      .getAllByRole("listitem")
      .find((item) => !within(item).queryByText("この端末"))!;
    await userEvent.click(
      within(other).getByRole("button", { name: "ログアウト" }),
    );
    expect(
      await screen.findByText("HTTP 202 · INVALID_RESPONSE"),
    ).toBeVisible();
    await userEvent.click(
      screen.getByRole("button", { name: "この端末以外をすべてログアウト" }),
    );
    expect(
      await screen.findByText("HTTP 206 · INVALID_RESPONSE"),
    ).toBeVisible();
    await userEvent.click(within(tokens).getByRole("button", { name: "失効" }));
    expect(
      await screen.findByText("HTTP 200 · INVALID_RESPONSE"),
    ).toBeVisible();
    expect(within(sessions).getAllByRole("listitem")).toHaveLength(2);
    expect(within(tokens).getAllByRole("listitem")).toHaveLength(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it("reports a bodiless 404 as an error and keeps the row", async () => {
    server.use(
      http.delete(
        `/api/v1/auth/sessions/${OTHER_ID}`,
        () => new HttpResponse(null, { status: 404 }),
      ),
    );

    await userEvent.click(await renderAndFindLogoutButton(false));

    expect(
      await screen.findByText("ログアウトできませんでした"),
    ).toBeInTheDocument();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([500, 202, 200])(
    "keeps other devices on an unconfirmed logout (HTTP %s)",
    async (status) => {
      server.use(
        http.post("/api/v1/auth/sessions/revoke-others", () =>
          HttpResponse.json({ type: "internal_error" }, { status }),
        ),
      );
      await renderAndFindLogoutButton(false);

      await userEvent.click(
        screen.getByRole("button", { name: "この端末以外をすべてログアウト" }),
      );

      expect(
        await screen.findByText("ログアウトできませんでした"),
      ).toBeInTheDocument();
      expect(screen.getAllByRole("listitem")).toHaveLength(2);
    },
  );

  it("shows a failed session list inline with a retry", async () => {
    server.use(
      http.get("/api/v1/auth/sessions", () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );

    renderWithProviders(
      <CurrentUserProvider value={user}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "ログイン中の端末を読み込めませんでした",
    );
    expect(screen.getByRole("button", { name: "再試行" })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });

  it("sends a bodiless 401 on the session list to the login page", async () => {
    server.use(
      http.get(
        "/api/v1/auth/sessions",
        () => new HttpResponse(null, { status: 401 }),
      ),
    );

    renderWithProviders(
      <CurrentUserProvider value={user}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        `${LOGIN_PATH}?redirectTo=${encodeURIComponent(ACCOUNT_PATH)}`,
      ),
    );
  });

  it.each([
    ["/account", "sessions", ACCOUNT_PATH],
    ["/admin/account/", "sessions", ADMIN_ACCOUNT_PATH],
    ["/ADMIN/%61ccount/", "api-tokens", ADMIN_ACCOUNT_PATH],
  ])(
    "preserves the account location when %s loses %s access",
    async (pathname, endpoint, expected) => {
      const suffix = "?tab=first&tab=last&via=%2Fsearch#active";
      vi.stubGlobal("location", {
        ...window.location,
        pathname,
        search: suffix.split("#")[0],
        hash: "#active",
        replace,
      });
      server.use(
        http.get("/api/v1/auth/api-tokens", () =>
          HttpResponse.json({ apiTokens: [] }),
        ),
      );
      server.use(
        http.get(
          `/api/v1/auth/${endpoint}`,
          () => new HttpResponse(null, { status: 401 }),
        ),
      );
      renderWithProviders(
        <CurrentUserProvider value={{ ...user, type: "admin" }}>
          <MemoryRouter initialEntries={[pathname + suffix]}>
            <AccountPage />
          </MemoryRouter>
        </CurrentUserProvider>,
      );
      await waitFor(() =>
        expect(replace).toHaveBeenCalledWith(
          `${LOGIN_PATH}?redirectTo=${encodeURIComponent(expected + suffix)}`,
        ),
      );
      if (expected === ADMIN_ACCOUNT_PATH) {
        expect(
          screen.getByRole("link", { name: "管理画面に戻る" }),
        ).toBeVisible();
      }
    },
  );

  it("links back to /admin when opened under /admin/account", async () => {
    const adminUser: AuthenticatedUser = {
      id: "00000000-0000-4000-8000-0000000000a1",
      email: "admin@example.com",
      type: "admin",
    };
    server.use(
      http.get("/api/v1/auth/api-tokens", () =>
        HttpResponse.json({ apiTokens: [] }),
      ),
    );
    renderWithProviders(
      <CurrentUserProvider value={adminUser}>
        <MemoryRouter initialEntries={[ADMIN_ACCOUNT_PATH]}>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );

    const back = await screen.findByRole("link", { name: "管理画面に戻る" });
    expect(back).toHaveAttribute("href", `${ADMIN_PATH}/`);
  });

  it.each(
    [
      [null],
      [session(CURRENT_ID, true), session(OTHER_ID, true)],
      [session(CURRENT_ID, true), session(CURRENT_ID, false)],
      [{ ...session(CURRENT_ID, true), userAgent: {} }],
      [{ ...session(CURRENT_ID, true), lastUsedAt: "2026-02-30T00:00:00Z" }],
      [{ ...session(CURRENT_ID, true), current: "false" }],
    ].map((sessions) => ({ sessions })),
  )("rejects an unreadable or ambiguous device list (%#)", async (body) => {
    server.use(
      http.get("/api/v1/auth/sessions", () => HttpResponse.json(body)),
    );
    renderWithProviders(
      <CurrentUserProvider value={user}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "ログイン中の端末を読み込めませんでした",
    );
    expect(screen.queryByRole("list", { name: "ログイン中の端末" })).toBeNull();
  });

  const token = {
    id: OTHER_ID,
    name: "test",
    tokenPrefix: "nm_example",
    createdAt: "2026-10-01T00:00:00Z",
    expiresAt: "2026-10-02T00:00:00Z",
  };
  it.each([
    { status: 206, apiTokens: [] },
    { status: 200, apiTokens: [null] },
    { status: 200, apiTokens: [token, token] },
    { status: 200, apiTokens: [{ ...token, tokenPrefix: " " }] },
    { status: 200, apiTokens: [{ ...token, lastUsedAt: "invalid" }] },
    { status: 200, apiTokens: [{ ...token, expiresAt: token.createdAt }] },
  ])(
    "rejects a broken API token list and disables issuance (%#)",
    async ({ status, apiTokens }) => {
      server.use(
        http.get("/api/v1/auth/api-tokens", () =>
          HttpResponse.json({ apiTokens }, { status }),
        ),
      );
      renderWithProviders(
        <CurrentUserProvider value={{ ...user, type: "admin" }}>
          <MemoryRouter>
            <AccountPage />
          </MemoryRouter>
        </CurrentUserProvider>,
      );
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "一時APIトークンを読み込めませんでした",
      );
      expect(
        screen.getByRole("button", { name: "発行(24時間有効)" }),
      ).toBeDisabled();
    },
  );

  it("reports damaged device and token names without showing the lists", async () => {
    server.use(
      http.get("/api/v1/auth/sessions", () =>
        damagedJson({
          sessions: [{ ...session(CURRENT_ID, true), userAgent: "Device @ 1" }],
        }),
      ),
      http.get("/api/v1/auth/api-tokens", () =>
        damagedJson({ apiTokens: [{ ...token, name: "端末@用" }] }),
      ),
    );
    renderWithProviders(
      <CurrentUserProvider value={{ ...user, type: "admin" }}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    for (const alert of screen.getAllByRole("alert")) {
      expect(alert).toHaveTextContent("HTTP 200 · INVALID_RESPONSE");
    }
    expect(screen.queryByRole("list", { name: "ログイン中の端末" })).toBeNull();
    expect(
      screen.queryByRole("list", { name: "有効な一時APIトークン" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "発行(24時間有効)" }),
    ).toBeDisabled();
  });

  it("keeps an unreadable issuance response out of the account view", async () => {
    server.use(
      http.get("/api/v1/auth/api-tokens", () =>
        HttpResponse.json({ apiTokens: [] }),
      ),
      http.post("/api/v1/auth/api-tokens", () =>
        damagedJson({
          apiToken: { ...token, name: "端末@用" },
          token: "nm_example_test",
        }),
      ),
    );
    renderWithProviders(
      <CurrentUserProvider value={{ ...user, type: "admin" }}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );
    await screen.findByText("有効な一時APIトークンはありません");
    await userEvent.click(
      screen.getByRole("button", { name: "発行(24時間有効)" }),
    );
    await screen.findByText("HTTP 200 · INVALID_RESPONSE");
    expect(screen.queryByTestId("issued-api-token")).toBeNull();
    expect(screen.queryByRole("button", { name: "コピー" })).toBeNull();
    expect(screen.getByText("有効な一時APIトークンはありません")).toBeVisible();
  });

  it("keeps a mismatched token response out of the clipboard and cache", async () => {
    server.use(
      http.get("/api/v1/auth/api-tokens", () =>
        HttpResponse.json({ apiTokens: [] }),
      ),
      http.post("/api/v1/auth/api-tokens", () =>
        HttpResponse.json({
          token: "nm_unrelated_private",
          apiToken: {
            id: OTHER_ID,
            name: "test",
            tokenPrefix: "nm_example",
            createdAt: "2026-10-01T00:00:00Z",
            expiresAt: "2026-10-02T00:00:00Z",
          },
        }),
      ),
    );
    renderWithProviders(
      <CurrentUserProvider value={{ ...user, type: "admin" }}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );
    await screen.findByText("有効な一時APIトークンはありません");
    await userEvent.click(
      screen.getByRole("button", { name: "発行(24時間有効)" }),
    );
    await screen.findByText("一時APIトークンを発行できませんでした");
    expect(screen.queryByTestId("issued-api-token")).toBeNull();
    expect(screen.queryByRole("button", { name: "コピー" })).toBeNull();
    expect(screen.getByText("有効な一時APIトークンはありません")).toBeVisible();
  });

  it("clears the issued token and unfinished label when the active administrator changes", async () => {
    server.use(
      http.get("/api/v1/auth/api-tokens", () =>
        HttpResponse.json({ apiTokens: [] }),
      ),
      http.post("/api/v1/auth/api-tokens", () =>
        HttpResponse.json({
          token: "nm_example_first",
          apiToken: {
            id: OTHER_ID,
            name: "first",
            tokenPrefix: "nm_example",
            createdAt: "2026-10-01T00:00:00Z",
            expiresAt: "2026-10-02T00:00:00Z",
          },
        }),
      ),
    );
    const account = (id: string) => (
      <CurrentUserProvider value={{ ...user, id, type: "admin" }}>
        <MemoryRouter>
          <ProtectedRoute>
            <AccountPage />
          </ProtectedRoute>
        </MemoryRouter>
      </CurrentUserProvider>
    );
    const { rerender } = renderWithProviders(account(user.id));
    await screen.findByText("有効な一時APIトークンはありません");
    await userEvent.click(
      screen.getByRole("button", { name: "発行(24時間有効)" }),
    );
    expect(await screen.findByTestId("issued-api-token")).toHaveTextContent(
      "nm_example_first",
    );
    await userEvent.type(screen.getByLabelText("トークン名"), "next");
    rerender(account("00000000-0000-4000-8000-0000000000e2"));
    expect(screen.queryByTestId("issued-api-token")).toBeNull();
    expect(screen.queryByRole("button", { name: "コピー" })).toBeNull();
    expect(screen.getByLabelText("トークン名")).toHaveValue("");
    await screen.findByText("有効な一時APIトークンはありません");
  });

  it("hides temporary API token controls for non-admin users", async () => {
    await renderAndFindLogoutButton(false);
    expect(
      screen.queryByRole("heading", { name: "一時APIトークン" }),
    ).not.toBeInTheDocument();
  });

  it("lets an admin issue, copy, and revoke a 24-hour temporary API token", async () => {
    const adminUser: AuthenticatedUser = {
      id: "00000000-0000-4000-8000-0000000000a1",
      email: "admin@example.com",
      type: "admin",
    };
    const tokenId = "00000000-0000-4000-8000-0000000000f1";
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const storedTokens: components["schemas"]["ApiToken"][] = [];
    server.use(
      http.get("/api/v1/auth/api-tokens", () =>
        HttpResponse.json({ apiTokens: [...storedTokens] }),
      ),
      http.post("/api/v1/auth/api-tokens", async ({ request }) => {
        const body = (await request.json()) as { name?: string };
        const created: components["schemas"]["ApiToken"] = {
          id: tokenId,
          name: body.name ?? "MCPトークン",
          tokenPrefix: "nm_secret_",
          createdAt: "2026-12-14T00:00:00Z",
          expiresAt: "2026-12-15T00:00:00Z",
        };
        storedTokens.unshift(created);
        return HttpResponse.json({
          token: "nm_secret_token_value",
          apiToken: created,
        });
      }),
      http.delete(`/api/v1/auth/api-tokens/${tokenId}`, () => {
        const idx = storedTokens.findIndex((t) => t.id === tokenId);
        if (idx >= 0) {
          storedTokens.splice(idx, 1);
        }
        return new HttpResponse(null, { status: 200 });
      }),
    );

    renderWithProviders(
      <CurrentUserProvider value={adminUser}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );

    expect(
      await screen.findByText("有効な一時APIトークンはありません"),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("トークン名"), "claude-p用");
    await userEvent.click(
      screen.getByRole("button", { name: "発行(24時間有効)" }),
    );

    expect(await screen.findByTestId("issued-api-token")).toHaveTextContent(
      "nm_secret_token_value",
    );
    await userEvent.click(screen.getByRole("button", { name: "コピー" }));
    expect(writeText).toHaveBeenCalledWith("nm_secret_token_value");

    const tokenList = await screen.findByRole("list", {
      name: "有効な一時APIトークン",
    });
    await userEvent.click(
      within(tokenList).getByRole("button", { name: "失効" }),
    );

    expect(
      await screen.findByText("有効な一時APIトークンはありません"),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("issued-api-token")).not.toBeInTheDocument();
  });

  it("renders inside a vertically scrollable page container", async () => {
    renderWithProviders(
      <CurrentUserProvider value={user}>
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </CurrentUserProvider>,
    );

    const heading = await screen.findByRole("heading", { name: "マイページ" });
    const pageRoot = heading.parentElement?.parentElement;
    expect(pageRoot).not.toBeNull();
    expect(pageRoot!).toHaveStyle({
      height: "100%",
      overflowY: "auto",
    });
  });
});

import { toaster } from "@/components/ui/toaster.tsx";
import {
  AuthenticatedUser,
  CurrentUserProvider,
} from "@/features/auth/use-current-user.ts";
import AdminRequestsPage from "@/pages/admin/requests.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const admin: AuthenticatedUser = {
  id: "00000000-0000-4000-8000-0000000000a1",
  email: "admin@example.com",
  type: "admin",
};

function count(
  time: Date,
  succeeded: number,
  clientErrors = 0,
  serverErrors = 0,
) {
  return { hour: time.toISOString(), succeeded, clientErrors, serverErrors };
}

const counts = [
  count(new Date(2026, 11, 20, 9), 100, 4),
  count(new Date(2026, 11, 31, 3), 20, 2, 1),
  count(new Date(2026, 11, 31, 15), 5),
];

const COLUMN = "12/31 3:00、成功が20件、4xxが2件、5xxが1件";

const replace = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 31, 15, 40));
  replace.mockReset();
  vi.stubGlobal("location", {
    ...window.location,
    href: window.location.href,
    replace,
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  // The toaster store is global; clear it so one test's toast never leaks into the next.
  toaster.remove();
});

function renderPage(user = admin) {
  renderWithProviders(
    <CurrentUserProvider value={user}>
      <MemoryRouter>
        <AdminRequestsPage />
      </MemoryRouter>
    </CurrentUserProvider>,
  );
}

function totals(chart: HTMLElement) {
  return within(chart)
    .getAllByRole("definition")
    .map((value) => value.textContent);
}

describe("AdminRequestsPage", () => {
  it("shows the last 24 hours by hour, then the last 30 days by day", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/auth/admin/request-counts", () =>
        HttpResponse.json({ requestCounts: counts }),
      ),
    );
    renderPage();

    const day = await screen.findByRole("region", {
      name: "直近24時間のリクエスト数",
    });
    expect(totals(day)).toEqual(["28", "2", "1"]);
    expect(
      within(day).getByRole("row", { name: "12/31 3:00 20 2 1" }),
    ).toBeInTheDocument();
    expect(within(day).getAllByRole("row")).toHaveLength(25);
    expect(screen.getByText("15:40時点")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "30日" }));

    const month = screen.getByRole("region", {
      name: "直近30日のリクエスト数",
    });
    expect(totals(month)).toEqual(["132", "6", "1"]);
    expect(
      within(month).getByRole("row", { name: "12/31 25 2 1" }),
    ).toBeInTheDocument();
    expect(within(month).getAllByRole("row")).toHaveLength(31);
  });

  it("shows a column's numbers beside the legend once it is pointed at", async () => {
    const user = userEvent.setup();
    server.use(
      http.get("/api/v1/auth/admin/request-counts", () =>
        HttpResponse.json({ requestCounts: counts }),
      ),
    );
    renderPage();
    const chart = await screen.findByRole("region", {
      name: "直近24時間のリクエスト数",
    });
    const legend = within(chart).getByRole("status");
    expect(legend).toHaveTextContent(/^成功4xx5xx$/);

    await user.hover(within(chart).getByRole("img", { name: COLUMN }));

    expect(legend).toHaveTextContent(/^成功204xx25xx112\/31 3:00$/);

    // Leaving the plot keeps the numbers, so a tap on a phone does not lose them.
    await user.unhover(within(chart).getByRole("img", { name: COLUMN }));
    expect(legend).toHaveTextContent(/12\/31 3:00$/);
  });

  it("says so when the range has no request", async () => {
    server.use(
      http.get("/api/v1/auth/admin/request-counts", () =>
        HttpResponse.json({ requestCounts: [] }),
      ),
    );
    renderPage();

    expect(
      await screen.findByText("この期間のリクエストはまだ記録されていません"),
    ).toBeInTheDocument();
  });

  it("refuses a response with a broken count and reads again on 再試行", async () => {
    const user = userEvent.setup();
    let broken = true;
    server.use(
      http.get("/api/v1/auth/admin/request-counts", () =>
        HttpResponse.json({
          requestCounts: broken ? [{ ...counts[0], succeeded: -1 }] : counts,
        }),
      ),
    );
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("リクエスト数を読み込めませんでした");
    expect(alert).toHaveTextContent("INVALID_RESPONSE");

    broken = false;
    await user.click(within(alert).getByRole("button", { name: "再試行" }));

    expect(
      await screen.findByRole("region", { name: "直近24時間のリクエスト数" }),
    ).toBeInTheDocument();
  });

  it("keeps the chart and says so when 更新 fails", async () => {
    const user = userEvent.setup();
    let down = false;
    server.use(
      http.get("/api/v1/auth/admin/request-counts", () =>
        down
          ? HttpResponse.json(
              { type: "internal_error", message: "boom" },
              { status: 500 },
            )
          : HttpResponse.json({ requestCounts: counts }),
      ),
    );
    renderPage();
    const chart = await screen.findByRole("region", {
      name: "直近24時間のリクエスト数",
    });

    down = true;
    await user.click(screen.getByRole("button", { name: "更新" }));

    expect(
      await screen.findByText("リクエスト数を更新できませんでした"),
    ).toBeInTheDocument();
    expect(totals(chart)).toEqual(["28", "2", "1"]);
  });

  it("returns to this page through the login page once the session has ended", async () => {
    server.use(
      http.get("/api/v1/auth/admin/request-counts", () =>
        HttpResponse.json(
          { type: "authentication_required", message: "login required" },
          { status: 401 },
        ),
      ),
    );
    renderPage();

    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith(
        "/login?redirectTo=%2Fadmin%2Frequests",
      ),
    );
  });

  it("does not ask for the counts as a normal user", async () => {
    renderPage({ ...admin, type: "normal" });

    // An unhandled request would fail the test.
    expect(await screen.findByLabelText("読み込み中")).toBeInTheDocument();
  });
});

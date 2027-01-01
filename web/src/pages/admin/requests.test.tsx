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

const PATH = "/api/v1/auth/admin/request-counts";

function tally(
  succeeded: number,
  clientErrors: number,
  serverErrors: number,
  latency: number[],
) {
  return { succeeded, clientErrors, serverErrors, latency };
}

const counts = {
  latencyBoundsMs: [10, 100, 1000],
  requestCounts: [
    {
      hour: new Date(2026, 11, 20, 9).toISOString(),
      ...tally(100, 4, 0, [104, 0, 0, 0]),
    },
    {
      hour: new Date(2026, 11, 31, 3).toISOString(),
      ...tally(20, 2, 1, [0, 23, 0, 0]),
    },
    {
      hour: new Date(2026, 11, 31, 15).toISOString(),
      ...tally(5, 0, 0, [5, 0, 0, 0]),
    },
  ],
  routes: [
    { route: "GET /api/v1/shops", ...tally(20, 0, 1, [5, 16, 0, 0]) },
    { route: "GET /api/v1/shops/{id}", ...tally(5, 0, 0, [0, 5, 0, 0]) },
    { route: "unmatched", ...tally(0, 2, 0, [0, 2, 0, 0]) },
  ],
};

const COLUMN = "12/31 3:00、成功が20、4xxが2、5xxが1";

const MONITORING = "/api/v1/auth/admin/monitoring";

function usage(
  hour: Date,
  metric: string,
  samples: number,
  average: number,
  peak: number,
) {
  return { hour: hour.toISOString(), metric, samples, average, peak };
}

const monitoring = {
  hostUsage: [
    usage(new Date(2026, 11, 20, 9), "cpu", 60, 50, 100),
    usage(new Date(2026, 11, 31, 3), "cpu", 60, 10, 80),
    usage(new Date(2026, 11, 31, 3), "memory", 60, 60, 70),
    usage(new Date(2026, 11, 31, 3), "swap", 60, 5, 6.25),
    usage(new Date(2026, 11, 31, 3), "rootDisk", 60, 44, 44),
    usage(new Date(2026, 11, 31, 3), "dataDisk", 60, 1.2, 1.2),
    usage(new Date(2026, 11, 31, 15), "cpu", 20, 30, 35),
    usage(new Date(2026, 11, 31, 15), "rootDisk", 20, 45, 45),
  ],
  monitor: {
    incidents: [
      {
        id: "boot",
        message: "VMが10分以内に起動した",
        from: new Date(2026, 11, 20, 9).toISOString(),
        to: new Date(2026, 11, 20, 9, 10).toISOString(),
      },
      {
        id: "site",
        message: "サイトが応答しない: / → HTTP 502",
        from: new Date(2026, 11, 31, 3, 5).toISOString(),
        to: new Date(2026, 11, 31, 4, 20).toISOString(),
      },
      {
        id: "swap",
        message: "スワップ使用率が60%",
        from: new Date(2026, 11, 31, 15, 20).toISOString(),
      },
    ],
    siteChecks: [
      { hour: new Date(2026, 11, 20, 9).toISOString(), total: 12, failed: 0 },
      { hour: new Date(2026, 11, 31, 3).toISOString(), total: 12, failed: 1 },
    ],
  },
};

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
  // The page reads the host and the monitor along with the counts; a test may answer otherwise.
  server.use(http.get(MONITORING, () => HttpResponse.json(monitoring)));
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

/** Answers every read with `counts` and returns the queries of the reads so far. */
function serveCounts() {
  const queries: string[] = [];
  server.use(
    http.get(PATH, ({ request }) => {
      queries.push(decodeURIComponent(new URL(request.url).search));
      return HttpResponse.json(counts);
    }),
  );
  return queries;
}

/** The query for the hours from `since` to the hour of the read. */
function hoursFrom(since: Date) {
  return `?since=${since.toISOString()}&until=${new Date(2026, 11, 31, 15).toISOString()}`;
}

function tiles(chart: HTMLElement) {
  return within(chart)
    .getAllByRole("definition")
    .map((value) => value.textContent);
}

function routeRows() {
  return within(screen.getByRole("region", { name: "エンドポイント別" }))
    .getAllByRole("rowheader")
    .map((header) => header.textContent);
}

describe("AdminRequestsPage", () => {
  it("shows the last 24 hours by hour, then the last 7 and 30 days", async () => {
    const user = userEvent.setup();
    const queries = serveCounts();
    renderPage();

    const day = await screen.findByRole("region", {
      name: "直近24時間のリクエスト数",
    });
    expect(tiles(day)).toEqual(["28", "2", "1", "3.6%"]);
    expect(
      within(day).getByRole("row", { name: "12/31 3:00 20 2 1" }),
    ).toBeInTheDocument();
    expect(within(day).getAllByRole("row")).toHaveLength(25);
    expect(screen.getByText("15:40時点")).toBeInTheDocument();

    const latency = screen.getByRole("region", {
      name: "直近24時間の応答時間",
    });
    expect(tiles(latency)).toEqual(["45ms", "89ms", "99ms"]);
    expect(
      within(latency).getByRole("row", { name: "12/31 3:00 55ms 91ms 99ms" }),
    ).toBeInTheDocument();
    expect(
      within(latency).getByRole("row", { name: "12/31 4:00 – – –" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "7日" }));

    const week = await screen.findByRole("region", {
      name: "直近7日のリクエスト数",
    });
    expect(within(week).getAllByRole("row")).toHaveLength(7 * 24 + 1);

    await user.click(screen.getByRole("radio", { name: "30日" }));

    const month = await screen.findByRole("region", {
      name: "直近30日のリクエスト数",
    });
    expect(tiles(month)).toEqual(["132", "6", "1", "0.8%"]);
    expect(
      within(month).getByRole("row", { name: "12/31 25 2 1" }),
    ).toBeInTheDocument();
    expect(within(month).getAllByRole("row")).toHaveLength(31);
    expect(queries).toEqual([
      hoursFrom(new Date(2026, 11, 30, 16)),
      hoursFrom(new Date(2026, 11, 24, 16)),
      hoursFrom(new Date(2026, 11, 2)),
    ]);
  });

  it("shows a column's numbers beside the legend once it is pointed at", async () => {
    const user = userEvent.setup();
    serveCounts();
    renderPage();
    const chart = await screen.findByRole("region", {
      name: "直近24時間のリクエスト数",
    });
    const legend = within(chart).getByRole("status");
    expect(legend).toHaveTextContent(/^成功4xx5xx$/);
    // One 5xx among 20 successes would not lift its line, so a dot marks the hour.
    expect(
      within(chart).getByRole("img", { name: COLUMN }).children,
    ).toHaveLength(1);
    expect(
      within(chart).getByRole("img", {
        name: "12/31 4:00、成功が0、4xxが0、5xxが0",
      }).children,
    ).toHaveLength(0);

    await user.hover(within(chart).getByRole("img", { name: COLUMN }));

    expect(legend).toHaveTextContent(/^成功204xx25xx112\/31 3:00$/);
    // The other chart marks the same hour.
    expect(
      within(
        screen.getByRole("region", { name: "直近24時間の応答時間" }),
      ).getByRole("status"),
    ).toHaveTextContent(/^p5055msp9091msp9999ms12\/31 3:00$/);

    // Leaving the plot keeps the numbers, so a tap on a phone does not lose them.
    await user.unhover(within(chart).getByRole("img", { name: COLUMN }));
    expect(legend).toHaveTextContent(/12\/31 3:00$/);
  });

  it("lists the endpoints busiest first and sorts them by the column chosen", async () => {
    const user = userEvent.setup();
    serveCounts();
    renderPage();
    const routes = await screen.findByRole("region", {
      name: "エンドポイント別",
    });

    expect(
      within(routes).getByRole("row", {
        name: "GET /shops 21 0 1 41ms 88ms 99ms",
      }),
    ).toBeInTheDocument();
    expect(routeRows()).toEqual([
      "GET /shops",
      "GET /shops/{id}",
      "ルートなし",
    ]);

    await user.click(within(routes).getByRole("button", { name: /^4xx/ }));

    expect(routeRows()[0]).toBe("ルートなし");
    expect(
      within(routes).getByRole("columnheader", { name: /^4xx/ }),
    ).toHaveAttribute("aria-sort", "descending");

    await user.click(within(routes).getByRole("button", { name: /^4xx/ }));

    expect(routeRows()[2]).toBe("ルートなし");
  });

  it("narrows the charts to the endpoint chosen until the filter is lifted", async () => {
    const user = userEvent.setup();
    const queries = serveCounts();
    renderPage();
    const routes = await screen.findByRole("region", {
      name: "エンドポイント別",
    });

    await user.click(
      within(routes).getByRole("button", { name: "GET /shops/{id}" }),
    );

    expect(
      await screen.findByText("GET /shops/{id}", { selector: "span" }),
    ).toBeInTheDocument();
    expect(
      within(routes).getByRole("button", { name: "GET /shops/{id}" }),
    ).toHaveAttribute("aria-pressed", "true");
    const day = hoursFrom(new Date(2026, 11, 30, 16));
    expect(queries).toEqual([day, `${day}&route=GET /api/v1/shops/{id}`]);

    await user.click(screen.getByRole("button", { name: "絞り込みを解除" }));

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "絞り込みを解除" }),
      ).not.toBeInTheDocument(),
    );
    expect(
      within(routes).getByRole("button", { name: "GET /shops/{id}" }),
    ).toHaveAttribute("aria-pressed", "false");
  });

  it("says that the endpoint chosen had no request, not that nothing was recorded", async () => {
    const user = userEvent.setup();
    server.use(
      http.get(PATH, ({ request }) =>
        HttpResponse.json(
          new URL(request.url).searchParams.has("route")
            ? { ...counts, requestCounts: [] }
            : counts,
        ),
      ),
    );
    renderPage();
    const routes = await screen.findByRole("region", {
      name: "エンドポイント別",
    });

    await user.click(
      within(routes).getByRole("button", { name: "ルートなし" }),
    );

    expect(
      await screen.findByText(
        "この期間に、このエンドポイントへのリクエストはありません",
      ),
    ).toBeInTheDocument();
    expect(routeRows()).toHaveLength(3);
  });

  it("does not round a few 5xx among thousands down to 0%", async () => {
    server.use(
      http.get(PATH, () =>
        HttpResponse.json({
          ...counts,
          requestCounts: [
            {
              hour: new Date(2026, 11, 31, 15).toISOString(),
              ...tally(3000, 0, 1, [3001, 0, 0, 0]),
            },
          ],
        }),
      ),
    );
    renderPage();

    expect(
      tiles(
        await screen.findByRole("region", { name: "直近24時間のリクエスト数" }),
      ),
    ).toEqual(["3,001", "0", "1", "<0.1%"]);
  });

  it("says so once when the range has no request", async () => {
    server.use(
      http.get(PATH, () =>
        HttpResponse.json({ ...counts, requestCounts: [], routes: [] }),
      ),
    );
    renderPage();

    expect(
      await screen.findByText("この期間のリクエストはまだ記録されていません"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("region", { name: "エンドポイント別" }),
    ).not.toBeInTheDocument();
  });

  it("refuses a response with a broken count and reads again on 再試行", async () => {
    const user = userEvent.setup();
    let broken = true;
    server.use(
      http.get(PATH, () =>
        HttpResponse.json(
          broken
            ? {
                ...counts,
                requestCounts: [{ ...counts.requestCounts[0], succeeded: -1 }],
              }
            : counts,
        ),
      ),
    );
    renderPage();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("稼働状況を読み込めませんでした");
    expect(alert).toHaveTextContent("INVALID_RESPONSE");

    broken = false;
    await user.click(within(alert).getByRole("button", { name: "再試行" }));

    expect(
      await screen.findByRole("region", { name: "直近24時間のリクエスト数" }),
    ).toBeInTheDocument();
  });

  it("keeps the charts and says so when 更新 fails", async () => {
    const user = userEvent.setup();
    let down = false;
    server.use(
      http.get(PATH, () =>
        down
          ? HttpResponse.json(
              { type: "internal_error", message: "boom" },
              { status: 500 },
            )
          : HttpResponse.json(counts),
      ),
    );
    renderPage();
    const chart = await screen.findByRole("region", {
      name: "直近24時間のリクエスト数",
    });

    down = true;
    await user.click(screen.getByRole("button", { name: "更新" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "更新できませんでした",
    );
    expect(tiles(chart)).toEqual(["28", "2", "1", "3.6%"]);
  });

  it("returns to this page through the login page once the session has ended", async () => {
    server.use(
      http.get(PATH, () =>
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

  it("charts the VM's usage on a whole scale, a day by the weight of its hours", async () => {
    const user = userEvent.setup();
    const queries: string[] = [];
    serveCounts();
    server.use(
      http.get(MONITORING, ({ request }) => {
        queries.push(decodeURIComponent(new URL(request.url).search));
        return HttpResponse.json(monitoring);
      }),
    );
    renderPage();

    const cpu = await screen.findByRole("region", {
      name: "直近24時間のCPU使用率",
    });
    expect(tiles(cpu)).toEqual(["15%", "80%"]);
    expect(
      within(cpu).getByRole("row", { name: "12/31 3:00 10% 80%" }),
    ).toBeInTheDocument();
    expect(
      within(cpu).getByRole("row", { name: "12/31 4:00 – –" }),
    ).toBeInTheDocument();
    // The top of the scale is all of the processors' time, not the busiest hour.
    expect(within(cpu).getAllByText("100%")).not.toHaveLength(0);
    expect(
      tiles(screen.getByRole("region", { name: "直近24時間のメモリ使用率" })),
    ).toEqual(["60%", "70%", "6.3%"]);
    // A disk's tile is its latest figure: the data disk was last measured at 3:00.
    expect(
      tiles(screen.getByRole("region", { name: "直近24時間のディスク使用率" })),
    ).toEqual(["45%", "1.2%"]);

    await user.hover(
      within(cpu).getByRole("img", {
        name: "12/31 3:00、平均が10%、最大が80%",
      }),
    );

    // The request charts mark the same hour.
    expect(
      within(
        screen.getByRole("region", { name: "直近24時間のリクエスト数" }),
      ).getByRole("status"),
    ).toHaveTextContent(/12\/31 3:00$/);

    await user.click(screen.getByRole("radio", { name: "30日" }));

    const month = await screen.findByRole("region", {
      name: "直近30日のCPU使用率",
    });
    expect(tiles(month)).toEqual(["30%", "100%"]);
    // 60 samples at 10% and 20 at 30%.
    expect(
      within(month).getByRole("row", { name: "12/31 15% 80%" }),
    ).toBeInTheDocument();
    expect(queries).toEqual([
      hoursFrom(new Date(2026, 11, 30, 16)),
      hoursFrom(new Date(2026, 11, 2)),
    ]);
  });

  it("shows the uptime of the hours on screen and the problems that lasted into them", async () => {
    const user = userEvent.setup();
    serveCounts();
    renderPage();

    const day = await screen.findByRole("region", {
      name: "直近24時間の稼働率と通知",
    });
    // 11 of 12 checks, rounded down.
    expect(tiles(day)).toEqual(["91.66%", "1 / 12回", "2件"]);
    expect(
      within(day)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "スワップ使用率が60%12/31 15:20 〜 継続中",
      "サイトが応答しない: / → HTTP 50212/31 3:05 〜 12/31 4:20(1時間15分)",
    ]);

    await user.click(screen.getByRole("radio", { name: "30日" }));

    const month = await screen.findByRole("region", {
      name: "直近30日の稼働率と通知",
    });
    expect(tiles(month)).toEqual(["95.83%", "1 / 24回", "3件"]);
    expect(within(month).getAllByRole("listitem")[2]).toHaveTextContent(
      "VMが10分以内に起動した12/20 9:00 〜 12/20 9:10(10分)",
    );
  });

  it("says that the monitor's record could not be read, and that a quiet range had no problem", async () => {
    serveCounts();
    let answering = false;
    server.use(
      http.get(MONITORING, () =>
        HttpResponse.json({
          hostUsage: [],
          monitor: answering ? { incidents: [], siteChecks: [] } : undefined,
        }),
      ),
    );
    renderPage();

    expect(
      await screen.findByText(/^監視の記録を読めませんでした。/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("この期間の使用率はまだ記録されていません"),
    ).toBeInTheDocument();

    answering = true;
    await userEvent.setup().click(screen.getByRole("button", { name: "更新" }));

    expect(
      await screen.findByText("この期間の通知はありません"),
    ).toBeInTheDocument();
    expect(
      tiles(screen.getByRole("region", { name: "直近24時間の稼働率と通知" })),
    ).toEqual(["–", "0 / 0回", "0件"]);
  });

  it("refuses a response with a broken usage", async () => {
    serveCounts();
    server.use(
      http.get(MONITORING, () =>
        HttpResponse.json({
          hostUsage: [usage(new Date(2026, 11, 31, 3), "cpu", 60, -1, 80)],
        }),
      ),
    );
    renderPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "INVALID_RESPONSE",
    );
  });

  it("does not ask for the counts as a normal user", async () => {
    renderPage({ ...admin, type: "normal" });

    // An unhandled request would fail the test.
    expect(await screen.findByLabelText("読み込み中")).toBeInTheDocument();
  });
});

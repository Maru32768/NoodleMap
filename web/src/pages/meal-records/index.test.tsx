import {
  type CurrentUser,
  CurrentUserProvider,
} from "@/features/auth/use-current-user.ts";
import type {
  MealRecord,
  MealRecordInput,
} from "@/features/meal-records/api/use-meal-records.ts";
import MealRecordsPage from "@/pages/meal-records/index.tsx";
import { makeShop } from "@/test/fixtures.ts";
import { stubPcWidth } from "@/test/media.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { InitialEntry, MemoryRouter, useLocation } from "react-router";
import { VirtuosoGridMockContext } from "react-virtuoso";
import { beforeEach, describe, expect, it, vi } from "vitest";

const ramen = makeShop({
  id: "00000000-0000-4000-8000-0000000000a1",
  name: "ラーメン店",
  category: "ramen",
});
const udon = makeShop({ name: "うどん店", category: "udon" });
const record = (shops: MealRecord["shops"], eatenOn?: string) =>
  ({
    id: crypto.randomUUID(),
    shops,
    eatenOn,
    menuItems: [],
    images: [],
  }) satisfies MealRecord;
const fair = { id: crypto.randomUUID(), name: "北海道物産展" };
const fes = {
  id: "00000000-0000-4000-8000-0000000000b2",
  name: "ラーメンフェス",
};
const ramenOnly = { ...record([ramen], "2024-03-01"), venue: fair };
const collab = { ...record([ramen, udon], "2024-02-01"), venue: fes };
const udonUndated = record([udon]);
const admin: CurrentUser = {
  id: "admin",
  email: "admin@example.com",
  type: "admin",
};

function Search() {
  const location = useLocation();
  return (
    <>
      <div data-testid="search">{location.search}</div>
      <div data-testid="state">{JSON.stringify(location.state)}</div>
    </>
  );
}

function renderPage(
  url: InitialEntry = "/meal-records",
  user: CurrentUser = { type: "guest" },
  alter?: (records: MealRecord[]) => unknown[],
) {
  let records: MealRecord[] = [
    {
      ...ramenOnly,
      menuItems: [{ name: "特製煮干しそば", isLimited: false }],
      publicNote: "濃厚",
      privateNote: user.type === "admin" ? "平日限定の裏メニュー" : undefined,
    },
    collab,
    udonUndated,
  ];
  const posted: MealRecordInput[] = [];
  server.use(
    http.get("/api/v1/meal-records", () =>
      HttpResponse.json({ mealRecords: alter?.(records) ?? records }),
    ),
    http.get("/api/v1/shops", () =>
      HttpResponse.json({ shops: [ramen, udon] }),
    ),
    http.get("/api/v1/venues", () =>
      HttpResponse.json({ venues: [fair, fes] }),
    ),
    http.post("/api/v1/auth/meal-records", async ({ request }) => {
      const body = (await request.json()) as MealRecordInput;
      posted.push(body);
      const created: MealRecord = {
        ...record([], body.eatenOn),
        venue: { id: crypto.randomUUID(), name: body.venueName ?? "" },
      };
      records = [created, ...records];
      return HttpResponse.json(created);
    }),
  );
  renderWithProviders(
    <CurrentUserProvider value={user}>
      <MemoryRouter initialEntries={[url]}>
        <VirtuosoGridMockContext.Provider
          value={{
            viewportHeight: 2000,
            viewportWidth: 1000,
            itemHeight: 300,
            itemWidth: 250,
          }}
        >
          <MealRecordsPage />
          <Search />
        </VirtuosoGridMockContext.Provider>
      </MemoryRouter>
    </CurrentUserProvider>,
  );
  return { posted };
}

// The cards' shop names in grid order, once the shops' categories have loaded.
async function cardShopNames() {
  await waitFor(() =>
    expect(screen.getByRole("radio", { name: "うどん" })).toBeEnabled(),
  );
  return screen
    .getAllByTitle(/店/)
    .map((element) => element.getAttribute("title"));
}

// jsdom has no ResizeObserver, which VirtuosoGrid uses on its custom scroll parent.
function stubResizeObserver() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

describe("MealRecordsPage on a phone", () => {
  beforeEach(() => {
    stubResizeObserver();
    return () => vi.unstubAllGlobals();
  });

  it("shows square album tiles and keeps the filters in a drawer", async () => {
    const user = userEvent.setup();
    renderPage(`/meal-records?venue=${fes.id}`);

    expect(
      await screen.findByRole("button", { name: "ラーメン店 × うどん店" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("radio", { name: "うどん" }),
    ).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "絞り込み（1）" }));
    const drawer = await screen.findByRole("dialog", { name: "絞り込み" });
    expect(
      within(drawer).getByRole("combobox", { name: "催事・出店先" }),
    ).toHaveValue(fes.id);
  });
});

describe("MealRecordsPage", () => {
  beforeEach(() => {
    stubResizeObserver();
    stubPcWidth();
    return () => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    };
  });

  it("filters a partial meal list and retries without dropping the query", async () => {
    const user = userEvent.setup();
    let damaged = true;
    const search = "?category=ramen&from=2024-01-01&src=shared";
    renderPage("/meal-records" + search, admin, (rows) =>
      damaged
        ? [
            ...rows,
            null,
            { ...collab, id: collab.id.toUpperCase(), images: null },
          ]
        : rows,
    );

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("一部の食べた記録を読み込めませんでした");
    expect(alert).toHaveTextContent("HTTP 200 · INVALID_RESPONSE");
    expect(await cardShopNames()).toEqual(["ラーメン店"]);
    expect(screen.getByText("読み込み済みのうち1件")).toBeInTheDocument();
    await user.click(screen.getByTitle("ラーメン店"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("濃厚")).toBeInTheDocument();
    expect(within(dialog).queryByText("平日限定の裏メニュー")).toBeNull();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    damaged = false;
    await user.click(within(alert).getByRole("button", { name: "再試行" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(await cardShopNames()).toEqual([
      "ラーメン店",
      "ラーメン店 × うどん店",
    ]);
    expect(screen.getByText("2件 / 全3件")).toBeInTheDocument();
    expect(screen.getByTestId("search")).toHaveTextContent(search);
    await user.click(screen.getByTitle("ラーメン店"));
    expect(await screen.findByText("平日限定の裏メニュー")).toBeInTheDocument();
  });

  it("keeps private text out of partial meal list searches by an admin", async () => {
    const query = "?q=" + encodeURIComponent("裏メニュー");
    renderPage("/meal-records" + query, admin, (rows) => [...rows, null]);

    expect(
      await screen.findByText("読み込めた記録に条件と一致するものがありません"),
    ).toBeInTheDocument();
    expect(screen.getByText("読み込み済みのうち0件")).toBeInTheDocument();
    expect(screen.queryByTitle("ラーメン店")).toBeNull();
    expect(screen.getByTestId("search")).toHaveTextContent(query);
  });

  it("lists every record newest first and filters by any shop's category", async () => {
    const user = userEvent.setup();
    renderPage();
    expect(await cardShopNames()).toEqual([
      "ラーメン店",
      "ラーメン店 × うどん店",
      "うどん店",
    ]);
    expect(screen.getByText("3件")).toBeInTheDocument();

    await user.click(screen.getByRole("radio", { name: "うどん" }));
    expect(await cardShopNames()).toEqual([
      "ラーメン店 × うどん店",
      "うどん店",
    ]);
    expect(screen.getByText("2件 / 全3件")).toBeInTheDocument();
    expect(screen.getByTestId("search")).toHaveTextContent("?category=udon");
  });

  it("reverses the order, putting the undated record first, and keeps it in the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await cardShopNames();
    await user.click(screen.getByRole("radio", { name: "古い順" }));
    expect(await cardShopNames()).toEqual([
      "うどん店",
      "ラーメン店 × うどん店",
      "ラーメン店",
    ]);
    expect(screen.getByTestId("search")).toHaveTextContent("?order=asc");
  });

  it("restores the filter and order from the URL", async () => {
    renderPage("/meal-records?category=ramen&order=asc");
    expect(await cardShopNames()).toEqual([
      "ラーメン店 × うどん店",
      "ラーメン店",
    ]);
    expect(screen.getByRole("radio", { name: "ラーメン" })).toBeChecked();
    expect(screen.getByRole("radio", { name: "古い順" })).toBeChecked();
  });

  it.each([
    [ramen.id.toUpperCase(), fes.id],
    [ramen.id, fes.id.toUpperCase()],
    [ramen.id.toUpperCase(), fes.id.toUpperCase()],
  ])(
    "matches mixed-case shop and venue IDs without changing the shared query (%#)",
    async (shop, venue) => {
      const search = `?shop=${shop}&venue=${venue}&source=A&source=B`;
      renderPage("/meal-records" + search);
      expect(await cardShopNames()).toEqual(["ラーメン店 × うどん店"]);
      expect(
        screen.getByRole("combobox", { name: "催事・出店先" }),
      ).toHaveValue(fes.id);
      expect(screen.getByRole("link", { name: "店舗を見る" })).toHaveAttribute(
        "href",
        `/search?shop=${ramen.id}`,
      );
      expect(screen.getByTestId("search").textContent).toBe(search);
    },
  );

  it("filters by venue and keeps it in the URL", async () => {
    const user = userEvent.setup();
    renderPage();
    await cardShopNames();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "催事・出店先" }),
      fes.name,
    );
    expect(await cardShopNames()).toEqual(["ラーメン店 × うどん店"]);
    expect(screen.getByTestId("search")).toHaveTextContent(`?venue=${fes.id}`);
  });

  it("keeps the way back to the map when a filter changes", async () => {
    const user = userEvent.setup();
    const state = {
      returnToSearch: {
        pathname: "/search",
        search: "?shop=r",
        hash: "",
        state: null,
      },
    };
    renderPage({ pathname: "/meal-records", state });
    await cardShopNames();
    await user.selectOptions(
      screen.getByRole("combobox", { name: "催事・出店先" }),
      fes.name,
    );
    expect(screen.getByTestId("search")).toHaveTextContent(`?venue=${fes.id}`);
    expect(screen.getByTestId("state")).toHaveTextContent(
      JSON.stringify(state),
    );
  });

  it("filters by an inclusive date range, leaving out undated records", async () => {
    renderPage();
    await cardShopNames();
    fireEvent.change(screen.getByLabelText("食べた日（から）"), {
      target: { value: "2024-02-01" },
    });
    expect(await cardShopNames()).toEqual([
      "ラーメン店",
      "ラーメン店 × うどん店",
    ]);
    fireEvent.change(screen.getByLabelText("食べた日（まで）"), {
      target: { value: "2024-02-01" },
    });
    expect(await cardShopNames()).toEqual(["ラーメン店 × うどん店"]);
    expect(screen.getByTestId("search")).toHaveTextContent(
      "?from=2024-02-01&to=2024-02-01",
    );
    await userEvent.click(
      screen.getByRole("button", { name: "食べた日(から)をクリア" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: "食べた日(まで)をクリア" }),
    );
    expect(screen.getByTestId("search")).toHaveTextContent("");
  });

  it("restores the venue and dates from the URL and says when nothing matches", async () => {
    renderPage(`/meal-records?venue=${fair.id}&from=2024-01-01&to=2024-12-31`);
    expect(await cardShopNames()).toEqual(["ラーメン店"]);
    expect(screen.getByRole("combobox", { name: "催事・出店先" })).toHaveValue(
      fair.id,
    );
    expect(screen.getByLabelText("食べた日（から）")).toHaveValue("2024-01-01");
    expect(screen.getByLabelText("食べた日（まで）")).toHaveValue("2024-12-31");

    fireEvent.change(screen.getByLabelText("食べた日（まで）"), {
      target: { value: "2024-01-31" },
    });
    expect(
      await screen.findByText("条件に合う食べた記録がありません"),
    ).toBeInTheDocument();
  });

  it("lets the admin add a record at a new venue, its images in the same form", async () => {
    const user = userEvent.setup();
    const { posted } = renderPage("/meal-records", admin);
    await cardShopNames();
    await user.click(screen.getByRole("button", { name: "食べた記録を追加" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText("催事・出店先")).toHaveValue("");
    expect(
      within(dialog).getByLabelText("追加する画像ファイル"),
    ).toBeInTheDocument();
    await user.type(
      within(dialog).getByLabelText("催事・出店先"),
      "新宿ラーメン博",
    );
    // Esc does not throw away the edited draft.
    await user.keyboard("{Escape}");
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    const save = within(dialog).getByRole("button", {
      name: "食べた記録を保存",
    });
    await waitFor(() => expect(save).toBeEnabled());
    await user.click(save);
    expect(posted).toEqual([
      expect.objectContaining({ shopIds: [], venueName: "新宿ラーメン博" }),
    ]);
    expect(
      await screen.findByText("食べた記録を保存しました"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
  });

  it("shows a guest no add button", async () => {
    renderPage();
    await cardShopNames();
    expect(
      screen.queryByRole("button", { name: "食べた記録を追加" }),
    ).not.toBeInTheDocument();
  });

  it("opens a record's details in a modal", async () => {
    const user = userEvent.setup();
    renderPage();
    await cardShopNames();
    expect(screen.queryByText("濃厚")).not.toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: /ラーメン店/ })[0]);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("濃厚")).toBeInTheDocument();
    expect(
      within(dialog).getByRole("link", { name: "ラーメン店" }),
    ).toHaveAttribute("href", `/search?shop=${ramen.id}`);
  });

  it("filters records by keyword across menu, notes, and venue, syncs ?q= in the URL, and composes rapid filter updates", async () => {
    const user = userEvent.setup();
    renderPage("/meal-records", admin);
    await cardShopNames();

    const search = screen.getByRole("searchbox", { name: "食べた記録を検索" });
    await user.type(search, "煮干し");
    expect(await cardShopNames()).toEqual(["ラーメン店"]);
    expect(screen.getByTestId("search")).toHaveTextContent(
      "?q=%E7%85%AE%E5%B9%B2%E3%81%97",
    );

    await user.click(screen.getByRole("radio", { name: "ラーメン" }));
    expect(screen.getByTestId("search")).toHaveTextContent(
      "?q=%E7%85%AE%E5%B9%B2%E3%81%97&category=ramen",
    );

    await user.click(screen.getByRole("button", { name: "検索語をクリア" }));
    expect(search).toHaveFocus();
    expect(await cardShopNames()).toEqual([
      "ラーメン店",
      "ラーメン店 × うどん店",
    ]);

    await user.click(screen.getByRole("radio", { name: "すべて" }));
    await user.type(search, "裏メニュー");
    expect(await cardShopNames()).toEqual(["ラーメン店"]);
  });

  it("filters by ?shop= in the URL, preserves returnToSearch on 店舗を見る, and clears the shop filter", async () => {
    const user = userEvent.setup();
    const state = {
      returnToSearch: {
        pathname: "/search",
        search: `?shop=${ramen.id}&custom=one`,
        hash: "#details",
        state: null,
      },
    };
    renderPage({
      pathname: "/meal-records",
      search: `?shop=${udon.id}`,
      state,
    });

    expect(await cardShopNames()).toEqual([
      "ラーメン店 × うどん店",
      "うどん店",
    ]);
    expect(screen.getByRole("link", { name: "店舗を見る" })).toHaveAttribute(
      "href",
      `/search?shop=${udon.id}&custom=one#details`,
    );

    await user.click(screen.getByRole("button", { name: "絞り込み解除" }));
    expect(await cardShopNames()).toEqual([
      "ラーメン店",
      "ラーメン店 × うどん店",
      "うどん店",
    ]);
    expect(screen.getByTestId("search")).toHaveTextContent("");
  });

  it("toggles ?map=1 and shows retry state when shops fail to load while map is open", async () => {
    const user = userEvent.setup();
    let failShops = true;
    server.use(
      http.get("/api/v1/meal-records", () =>
        HttpResponse.json({ mealRecords: [ramenOnly, collab, udonUndated] }),
      ),
      http.get("/api/v1/shops", () =>
        failShops
          ? HttpResponse.json({ type: "internal_error" }, { status: 500 })
          : HttpResponse.json({ shops: [ramen, udon] }),
      ),
      http.get("/api/v1/venues", () =>
        HttpResponse.json({ venues: [fair, fes] }),
      ),
    );
    renderWithProviders(
      <MemoryRouter initialEntries={["/meal-records"]}>
        <VirtuosoGridMockContext.Provider
          value={{
            viewportHeight: 2000,
            viewportWidth: 1000,
            itemHeight: 300,
            itemWidth: 250,
          }}
        >
          <MealRecordsPage />
          <Search />
        </VirtuosoGridMockContext.Provider>
      </MemoryRouter>,
    );

    await screen.findByText("3件");
    const mapToggle = screen.getByRole("button", { name: "地図" });
    expect(mapToggle).toHaveAttribute("aria-pressed", "false");

    await user.click(mapToggle);
    expect(mapToggle).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("search")).toHaveTextContent("?map=1");
    expect(
      await screen.findByText("店舗の位置情報を読み込めませんでした"),
    ).toBeInTheDocument();

    failShops = false;
    await user.click(mapToggle);
    expect(mapToggle).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("search")).toHaveTextContent("");
  });
});

describe("MealRecordsPage category shop load states", () => {
  beforeEach(() => {
    stubResizeObserver();
    return () => vi.unstubAllGlobals();
  });

  function renderCategoryPage(
    route: string,
    shopsHandler: () => Response | Promise<Response>,
  ) {
    const records: MealRecord[] = [
      { ...ramenOnly, menuItems: [{ name: "醤油ラーメン", isLimited: false }] },
      {
        ...record([], "2024-03-02"),
        venue: fes,
        menuItems: [{ name: "催事ラーメン", isLimited: false }],
      },
    ];
    server.use(
      http.get("/api/v1/meal-records", () =>
        HttpResponse.json({ mealRecords: records }),
      ),
      http.get("/api/v1/shops", shopsHandler),
      http.get("/api/v1/venues", () =>
        HttpResponse.json({ venues: [fair, fes] }),
      ),
    );
    renderWithProviders(
      <MemoryRouter initialEntries={[route]}>
        <VirtuosoGridMockContext.Provider
          value={{
            viewportHeight: 1000,
            viewportWidth: 1000,
            itemHeight: 200,
            itemWidth: 300,
          }}
        >
          <MealRecordsPage />
        </VirtuosoGridMockContext.Provider>
      </MemoryRouter>,
    );
  }

  it("waits for shops when category is filtered, shows retry error on failure, and recovers on retry", async () => {
    let shopsShouldFail = true;
    let releaseShops = () => {};
    let holdFirstShops = true;
    const shopsHeld = new Promise<void>((resolve) => {
      releaseShops = resolve;
    });
    renderCategoryPage("/meal-records?category=ramen", async () => {
      if (holdFirstShops) {
        holdFirstShops = false;
        await shopsHeld;
      }
      return shopsShouldFail
        ? HttpResponse.json({ type: "internal_error" }, { status: 500 })
        : HttpResponse.json({ shops: [ramen] });
    });

    await waitFor(() => expect(screen.queryByText("醤油ラーメン")).toBeNull());
    expect(screen.queryByText("催事ラーメン")).toBeNull();
    releaseShops();

    await screen.findByText(/読み込めませんでした/);
    expect(screen.queryByText("催事ラーメン")).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: "絞り込み（1）" }),
    );
    expect(await screen.findByRole("radio", { name: "すべて" })).toBeEnabled();
    await userEvent.keyboard("{Escape}");

    shopsShouldFail = false;
    await userEvent.click(screen.getByRole("button", { name: "再試行" }));

    await waitFor(() => expect(screen.getByText("1件 / 全2件")).toBeVisible());
    expect(screen.getByText("醤油ラーメン")).toBeVisible();
    expect(screen.queryByText("催事ラーメン")).toBeNull();
  });

  it("lets users reset ?category=ramen to すべて while shops fail to load", async () => {
    renderCategoryPage("/meal-records?category=ramen", () =>
      HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    );

    await screen.findByText(/読み込めませんでした/);
    await userEvent.click(
      screen.getByRole("button", { name: "絞り込み（1）" }),
    );
    await userEvent.click(await screen.findByRole("radio", { name: "すべて" }));

    await waitFor(() => expect(screen.getByText("2件")).toBeVisible());
    expect(screen.getByText("醤油ラーメン")).toBeVisible();
    expect(screen.getByText("催事ラーメン")).toBeVisible();
  });

  it("keeps showing all records when category is all even if shops fail to load", async () => {
    renderCategoryPage("/meal-records", () =>
      HttpResponse.json({ type: "internal_error" }, { status: 500 }),
    );

    await waitFor(() => expect(screen.getByText("2件")).toBeVisible());
    expect(screen.getByText("醤油ラーメン")).toBeVisible();
    expect(screen.getByText("催事ラーメン")).toBeVisible();
  });
});

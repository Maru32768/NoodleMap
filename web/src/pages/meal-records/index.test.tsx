import type { MealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import MealRecordsPage from "@/pages/meal-records/index.tsx";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { VirtuosoGridMockContext } from "react-virtuoso";
import { describe, expect, it } from "vitest";

const ramenShop = makeShop({ name: "醤油そば", category: "ramen" });
const records: MealRecord[] = [
  {
    id: "record-ramen",
    eatenOn: "2026-10-01",
    shops: [{ id: ramenShop.id, name: ramenShop.name }],
    menuItems: [{ name: "醤油ラーメン", isLimited: false }],
    images: [],
  },
  {
    id: "record-venue",
    eatenOn: "2026-10-02",
    shops: [],
    venue: { id: "venue-1", name: "ラーメンフェス" },
    menuItems: [{ name: "催事ラーメン", isLimited: false }],
    images: [],
  },
];

function renderPage(route: string) {
  return renderWithProviders(
    <VirtuosoGridMockContext.Provider
      value={{
        viewportHeight: 1000,
        viewportWidth: 1000,
        itemHeight: 200,
        itemWidth: 300,
      }}
    >
      <MemoryRouter initialEntries={[route]}>
        <MealRecordsPage />
      </MemoryRouter>
    </VirtuosoGridMockContext.Provider>,
  );
}

describe("MealRecordsPage category shop load states", () => {
  it("waits for shops when category is filtered, shows retry error on failure, and lets users reset to すべて", async () => {
    let shopsShouldFail = true;
    server.use(
      http.get("/api/v1/meal-records", () =>
        HttpResponse.json({ mealRecords: records }),
      ),
      http.get("/api/v1/shops", () =>
        shopsShouldFail
          ? HttpResponse.json({ type: "internal_error" }, { status: 500 })
          : HttpResponse.json({ shops: [ramenShop] }),
      ),
    );

    renderPage("/meal-records?category=ramen");

    await screen.findByText(/読み込めませんでした/);
    expect(screen.queryByText("催事ラーメン")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "絞り込み（1）" }));
    expect(await screen.findByRole("radio", { name: "すべて" })).toBeEnabled();
    await userEvent.keyboard("{Escape}");

    shopsShouldFail = false;
    await userEvent.click(screen.getByRole("button", { name: "再試行" }));

    await waitFor(() => expect(screen.getByText("1件 / 全2件")).toBeVisible());
    expect(screen.getByText("醤油ラーメン")).toBeVisible();
    expect(screen.queryByText("催事ラーメン")).toBeNull();
  });

  it("lets users reset ?category=ramen to すべて while shops fail to load", async () => {
    server.use(
      http.get("/api/v1/meal-records", () =>
        HttpResponse.json({ mealRecords: records }),
      ),
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );

    renderPage("/meal-records?category=ramen");

    await screen.findByText(/読み込めませんでした/);
    await userEvent.click(screen.getByRole("button", { name: "絞り込み（1）" }));
    await userEvent.click(await screen.findByRole("radio", { name: "すべて" }));

    await waitFor(() => expect(screen.getByText("2件")).toBeVisible());
    expect(screen.getByText("醤油ラーメン")).toBeVisible();
    expect(screen.getByText("催事ラーメン")).toBeVisible();
  });

  it("keeps showing all records when category is all even if shops fail to load", async () => {
    server.use(
      http.get("/api/v1/meal-records", () =>
        HttpResponse.json({ mealRecords: records }),
      ),
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );

    renderPage("/meal-records");

    await waitFor(() => expect(screen.getByText("2件")).toBeVisible());
    expect(screen.getByText("醤油ラーメン")).toBeVisible();
    expect(screen.getByText("催事ラーメン")).toBeVisible();
  });
});

import type { MealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import {
  MealRecordList,
  MealRecordsLoadState,
} from "@/features/meal-records/meal-record-list.tsx";
import { ShopMealRecordHistory } from "@/features/meal-records/shop-meal-record-history.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { toApiError } from "@/utils/request.ts";
import { screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";

const a = { id: "shop-a", name: "提供店A" };
const b = { id: "shop-b", name: "提供店B" };
const record: MealRecord = {
  id: "record",
  shops: [a],
  menuItems: [],
  images: [],
};

it.each([true, false])(
  "shows only the status for an unreadable meal response (cached %s)",
  (cached) => {
    const error = toApiError(
      "/api/v1/meal-records",
      new Response(null, { status: 502 }),
      undefined,
    );
    renderWithProviders(
      <MealRecordsLoadState
        mealRecords={cached ? [record] : undefined}
        error={error}
        isValidating={false}
        onRetry={async () => {}}
      >
        {() => <span>記録あり</span>}
      </MealRecordsLoadState>,
    );
    expect(screen.getByRole("alert")).toHaveTextContent("HTTP 502");
    expect(!!screen.queryByText("記録あり")).toBe(cached);
  },
);

it("shows only public notes from the selected shop in a partial meal history", async () => {
  const shop = { ...a, id: crypto.randomUUID() };
  const row = {
    ...record,
    id: crypto.randomUUID(),
    shops: [shop],
    publicNote: "煮干しそば",
    privateNote: "自分用メモ",
  };
  server.use(
    http.get("/api/v1/shops/:id/meal-records", () =>
      HttpResponse.json({
        mealRecords: [
          row,
          {
            ...row,
            id: crypto.randomUUID(),
            shops: [],
            publicNote: "別の提供店",
          },
          null,
        ],
      }),
    ),
  );
  renderWithProviders(
    <MemoryRouter>
      <ShopMealRecordHistory shopId={shop.id} />
    </MemoryRouter>,
  );
  const alert = await screen.findByRole("alert");
  expect(alert).toHaveTextContent("一部の食べた記録を読み込めませんでした");
  expect(screen.getByText(row.publicNote)).toBeInTheDocument();
  expect(screen.queryByText(/自分用メモ|別の提供店/)).toBeNull();
});

describe("MealRecordList provider names", () => {
  it("omits the sole provider matching the shop being viewed", () => {
    renderWithProviders(
      <MemoryRouter>
        <MealRecordList mealRecords={[record]} contextShopId={a.id} />
      </MemoryRouter>,
    );
    expect(screen.getByRole("list", { name: "食べた記録" })).toHaveTextContent(
      "日付不明",
    );
    expect(screen.queryByText(a.name)).not.toBeInTheDocument();
  });

  it.each([undefined, b.id])(
    "shows a sole provider outside its own shop context (%s)",
    (contextShopId) => {
      renderWithProviders(
        <MemoryRouter>
          <MealRecordList
            mealRecords={[record]}
            contextShopId={contextShopId}
          />
        </MemoryRouter>,
      );
      expect(screen.getByRole("link", { name: a.name })).toHaveAttribute(
        "href",
        "/search?shop=shop-a",
      );
    },
  );

  it("shows every provider of a collaboration even in one provider's history", () => {
    renderWithProviders(
      <MemoryRouter>
        <MealRecordList
          mealRecords={[{ ...record, shops: [a, b] }]}
          contextShopId={a.id}
        />
      </MemoryRouter>,
    );
    expect(screen.getAllByRole("link").map((link) => link.textContent)).toEqual(
      [a.name, b.name],
    );
  });

  it("keeps collaboration and venue names plain inside the editor", () => {
    renderWithProviders(
      <MealRecordList
        mealRecords={[
          { ...record, shops: [a, b], venue: { id: "venue", name: "会場" } },
        ]}
        contextShopId={a.id}
        navigation={false}
      />,
    );
    const list = screen.getByRole("list", { name: "食べた記録" });
    expect(list).toHaveTextContent(a.name);
    expect(list).toHaveTextContent(b.name);
    expect(list).toHaveTextContent("会場");
    expect(within(list).queryByRole("link")).not.toBeInTheDocument();
  });
});

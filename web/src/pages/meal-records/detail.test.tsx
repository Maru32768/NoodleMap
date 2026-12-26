import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { screen } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { MemoryRouter, Route, Routes } from "react-router";
import { describe, expect, it } from "vitest";
import MealRecordDetailPage from "./detail.tsx";

describe("MealRecordDetailPage", () => {
  it("loads and renders a single meal record with share action", async () => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    server.use(
      http.get(`/api/v1/meal-records/${id}`, () =>
        HttpResponse.json({
          id,
          shops: [{ id: crypto.randomUUID(), name: "中華そば 試作軒" }],
          eatenOn: "2026-12-20",
          menuItems: [
            { name: "特製醤油らぁ麺", isLimited: false, price: 1200 },
          ],
          totalPrice: 1200,
          rate: 90,
          publicNote: "澄んだ鶏出汁が最高",
          images: [],
        }),
      ),
    );

    renderWithProviders(
      <MemoryRouter initialEntries={[`/meal-records/${id}`]}>
        <Routes>
          <Route
            path="/meal-records/:mealRecordId"
            element={<MealRecordDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByRole("heading", { name: "中華そば 試作軒" }),
    ).toBeInTheDocument();
    expect(screen.getByText("特製醤油らぁ麺")).toBeInTheDocument();
    expect(screen.getByText("澄んだ鶏出汁が最高")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "この一杯を共有" }),
    ).toBeInTheDocument();
  });

  it("shows a not-found notice when the record does not exist", async () => {
    const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    server.use(
      http.get(`/api/v1/meal-records/${id}`, () =>
        HttpResponse.json({ type: "not_found" }, { status: 404 }),
      ),
    );

    renderWithProviders(
      <MemoryRouter initialEntries={[`/meal-records/${id}`]}>
        <Routes>
          <Route
            path="/meal-records/:mealRecordId"
            element={<MealRecordDetailPage />}
          />
        </Routes>
      </MemoryRouter>,
    );

    expect(
      await screen.findByText("この食べた記録は見つかりませんでした。"),
    ).toBeInTheDocument();
  });
});

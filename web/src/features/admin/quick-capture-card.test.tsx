import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";
import { QuickCaptureCard } from "./quick-capture-card.tsx";

describe("QuickCaptureCard", () => {
  it("suggests nearby shops from GPS and saves a draft without requiring a shop", async () => {
    let postedBody: unknown = null;
    server.use(
      http.post("/api/v1/auth/meal-records", async ({ request }) => {
        postedBody = await request.json();
        return HttpResponse.json({
          id: "draft-saved-1",
          status: "draft",
          shops: [],
          menuItems: [],
          images: [],
        });
      }),
    );

    const nearby = makeShop({
      id: "shop-near",
      name: "至近距離ラーメン",
      lat: 35.69,
      lng: 139.7,
    });

    renderWithProviders(
      <QuickCaptureCard
        shops={[nearby]}
        userLocation={{ lat: 35.6901, lng: 139.7001 }}
      />,
    );

    expect(screen.getByText("至近距離ラーメン")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "今すぐ公開保存" }),
    ).toBeDisabled();

    fireEvent.change(screen.getByPlaceholderText("自分用メモ(非公開･任意)"), {
      target: { value: "スープ熱々" },
    });
    fireEvent.click(screen.getByRole("button", { name: "下書き保存" }));

    await waitFor(() => {
      expect(postedBody).toMatchObject({
        shopIds: [],
        status: "draft",
        privateNote: "スープ熱々",
      });
    });
  });

  it("publishes immediately with rateShopIds when a candidate shop and score are selected", async () => {
    let postedBody: unknown = null;
    server.use(
      http.post("/api/v1/auth/meal-records", async ({ request }) => {
        postedBody = await request.json();
        return HttpResponse.json({
          id: "pub-saved-1",
          status: "published",
          shops: [{ id: "shop-near", name: "至近距離ラーメン" }],
          menuItems: [{ name: "特製塩", isLimited: false }],
          rate: 90,
          images: [],
        });
      }),
    );

    const nearby = makeShop({
      id: "shop-near",
      name: "至近距離ラーメン",
      lat: 35.69,
      lng: 139.7,
    });

    renderWithProviders(
      <QuickCaptureCard
        shops={[nearby]}
        userLocation={{ lat: 35.6901, lng: 139.7001 }}
      />,
    );

    fireEvent.click(screen.getByText("至近距離ラーメン"));
    fireEvent.click(screen.getByRole("button", { name: "90" }));
    fireEvent.change(
      screen.getByPlaceholderText("メニュー名(任意･例: 特製醤油)"),
      { target: { value: "特製塩" } },
    );
    fireEvent.click(screen.getByRole("button", { name: "今すぐ公開保存" }));

    await waitFor(() => {
      expect(postedBody).toMatchObject({
        shopIds: ["shop-near"],
        status: "published",
        rate: 90,
        rateShopIds: ["shop-near"],
        menuItems: [{ name: "特製塩", isLimited: false }],
      });
    });
  });
});

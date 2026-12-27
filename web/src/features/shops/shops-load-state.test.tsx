import { ShopsLoadState } from "@/features/shops/shops-load-state.tsx";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { delay, http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

describe("ShopsLoadState", () => {
  it("shows a spinner, not the content, while the shops are loading", async () => {
    server.use(
      http.get("/api/v1/shops", async () => {
        await delay("infinite");
        return HttpResponse.json({ shops: [] });
      }),
    );

    renderWithProviders(<ShopsLoadState>loaded</ShopsLoadState>);

    expect(await screen.findByLabelText("読み込み中")).toBeInTheDocument();
    expect(screen.queryByText("loaded")).not.toBeInTheDocument();
  });

  it("keeps a proxy failure diagnosable without displaying its body", async () => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json(
          { type: "private-detail", message: "sensitive" },
          { status: 503 },
        ),
      ),
    );

    renderWithProviders(<ShopsLoadState />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("HTTP 503");
    expect(alert).not.toHaveTextContent(/private-detail|sensitive/);
  });

  it("distinguishes broken JSON from a network failure without showing its contents", async () => {
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.text("private-detail")),
    );
    renderWithProviders(<ShopsLoadState />);
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("INVALID_RESPONSE");
    expect(alert).not.toHaveTextContent(/NETWORK_ERROR|private-detail/);
  });

  it("discloses partial results on the map while the admin list stays unavailable", async () => {
    const shop = makeShop({});
    let ready = false;
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: ready ? [shop] : [shop, null] }),
      ),
    );
    renderWithProviders(
      <>
        <ShopsLoadState allowPartial>
          <span>地図の一覧</span>
        </ShopsLoadState>
        <ShopsLoadState>
          <span>管理画面の一覧</span>
        </ShopsLoadState>
      </>,
    );
    expect(await screen.findByText("地図の一覧")).toBeInTheDocument();
    expect(screen.queryByText("管理画面の一覧")).toBeNull();
    const alerts = screen.getAllByRole("alert");
    expect(alerts[0]).toHaveTextContent("一部の店舗を読み込めませんでした");
    expect(alerts[0]).toHaveTextContent("HTTP 200 · INVALID_RESPONSE");
    expect(alerts[1]).toHaveTextContent("店舗一覧を読み込めませんでした");
    ready = true;
    await userEvent.click(screen.getAllByRole("button", { name: "再試行" })[0]);
    expect(await screen.findByText("管理画面の一覧")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows the load error inline and re-fetches on retry", async () => {
    let calls = 0;
    server.use(
      http.get("/api/v1/shops", () => {
        calls++;
        return calls === 1
          ? HttpResponse.json({ type: "internal_error" }, { status: 500 })
          : HttpResponse.json({ shops: [] });
      }),
    );

    renderWithProviders(<ShopsLoadState>loaded</ShopsLoadState>);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("店舗一覧を読み込めませんでした");
    expect(alert).toHaveTextContent("HTTP 500 · internal_error");
    // Inline only: the failure is not also toasted.
    expect(screen.getAllByText("店舗一覧を読み込めませんでした")).toHaveLength(
      1,
    );

    await userEvent.click(screen.getByRole("button", { name: "再試行" }));

    expect(await screen.findByText("loaded")).toBeInTheDocument();
    expect(calls).toBe(2);
  });
});

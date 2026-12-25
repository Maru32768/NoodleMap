import { MobileFooter } from "@/components/layout/mobile-footer.tsx";
import {
  type CurrentUser,
  CurrentUserProvider,
} from "@/features/auth/use-current-user.ts";
import {
  MealRecordsNavigationProvider,
  RecordShopLink,
} from "@/features/meal-records/record-navigation.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router";
import { describe, expect, it } from "vitest";

function renderFooter(url: string, user: CurrentUser = { type: "guest" }) {
  renderWithProviders(
    <CurrentUserProvider value={user}>
      <MemoryRouter initialEntries={[url]}>
        <MobileFooter />
      </MemoryRouter>
    </CurrentUserProvider>,
  );
  return within(screen.getByRole("navigation", { name: "メインメニュー" }));
}

describe("MobileFooter", () => {
  it("marks the current page's tab instead of linking to it", () => {
    const nav = renderFooter("/meal-records");

    expect(nav.queryByRole("link", { name: "食べた記録" })).toBeNull();
    expect(
      nav.getByText("食べた記録").closest("[aria-current]"),
    ).toHaveAttribute("aria-current", "page");
    expect(nav.getByRole("link", { name: "地図" })).toHaveAttribute(
      "href",
      "/search",
    );
  });

  it("offers a guest no ログイン or マイページ tab", () => {
    const nav = renderFooter("/search");
    expect(nav.queryByRole("link", { name: "ログイン" })).toBeNull();
    expect(nav.queryByRole("link", { name: "マイページ" })).toBeNull();
  });

  it("links a signed-in user to マイページ", () => {
    const nav = renderFooter("/search", {
      id: "u",
      email: "u@example.com",
      type: "normal",
    });
    expect(nav.getByRole("link", { name: "マイページ" })).toHaveAttribute(
      "href",
      "/account",
    );
    expect(nav.queryByRole("link", { name: "地図" })).toBeNull();
  });

  it("restores the previous /meal-records query params after visiting a shop on the map", async () => {
    const user = userEvent.setup();
    function CurrentLocation() {
      const loc = useLocation();
      return <div data-testid="loc">{loc.pathname + loc.search}</div>;
    }

    renderWithProviders(
      <CurrentUserProvider value={{ type: "guest" }}>
        <MemoryRouter initialEntries={["/meal-records?q=ramen&map=1&shop=s1"]}>
          <MealRecordsNavigationProvider>
            <Routes>
              <Route
                path="/meal-records"
                element={<RecordShopLink shopId="s1">店舗を見る</RecordShopLink>}
              />
              <Route path="/search" element={<div>map</div>} />
            </Routes>
            <CurrentLocation />
            <MobileFooter />
          </MealRecordsNavigationProvider>
        </MemoryRouter>
      </CurrentUserProvider>,
    );

    await user.click(screen.getByRole("link", { name: "店舗を見る" }));
    expect(screen.getByTestId("loc")).toHaveTextContent("/search?shop=s1");

    const nav = within(
      screen.getByRole("navigation", { name: "メインメニュー" }),
    );
    await user.click(nav.getByRole("link", { name: "食べた記録" }));
    expect(screen.getByTestId("loc")).toHaveTextContent(
      "/meal-records?q=ramen&map=1&shop=s1",
    );
  });
});

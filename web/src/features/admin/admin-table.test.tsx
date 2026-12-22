import { AdminTable } from "@/features/admin/admin-table.tsx";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { VirtuosoMockContext } from "react-virtuoso";
import { describe, expect, it, vi } from "vitest";

function rowShopNames() {
  // Skip the table header row; the second column is 店名.
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell")[1].textContent);
}

describe("AdminTable", () => {
  it("shows the public note under the name only for 要確認 shops", () => {
    renderWithProviders(
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 400, itemHeight: 40 }}
      >
        <AdminTable
          shops={[
            makeShop({ publicNote: "春頃に移転予定" }),
            makeShop({ publicNote: "塩がおすすめ" }),
          ]}
          selectedId={null}
          onSelect={vi.fn()}
          onEdit={vi.fn()}
        />
      </VirtuosoMockContext.Provider>,
    );

    expect(screen.getByText("春頃に移転予定")).toBeInTheDocument();
    expect(screen.queryByText("塩がおすすめ")).toBeNull();
  });

  it("keeps the caller's order by default and restores it after cycling a column sort", async () => {
    const shops = [
      makeShop({ name: "わたなべ" }),
      makeShop({ name: "あおば" }),
      makeShop({ name: "さとう" }),
    ];

    renderWithProviders(
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 400, itemHeight: 40 }}
      >
        <AdminTable
          shops={shops}
          selectedId={null}
          onSelect={vi.fn()}
          onEdit={vi.fn()}
        />
      </VirtuosoMockContext.Provider>,
    );

    expect(rowShopNames()).toEqual(["わたなべ", "あおば", "さとう"]);

    const nameHeader = screen.getByRole("columnheader", { name: "店名" });
    await userEvent.click(nameHeader);
    expect(rowShopNames()).toEqual(["あおば", "さとう", "わたなべ"]);

    await userEvent.click(nameHeader);
    expect(rowShopNames()).toEqual(["わたなべ", "さとう", "あおば"]);

    await userEvent.click(nameHeader);
    expect(rowShopNames()).toEqual(["わたなべ", "あおば", "さとう"]);
  });

  it("keeps a minimum width on the shop name column and shows a tooltip on hover", async () => {
    const onSelect = vi.fn();
    const onEdit = vi.fn();
    const shop = makeShop({
      name: "とても長い名前のラーメン店 東京本店",
      publicNote: "春頃に移転予定",
    });

    renderWithProviders(
      <VirtuosoMockContext.Provider
        value={{ viewportHeight: 400, itemHeight: 40 }}
      >
        <AdminTable
          shops={[shop]}
          selectedId={null}
          onSelect={onSelect}
          onEdit={onEdit}
        />
      </VirtuosoMockContext.Provider>,
    );

    const table = screen.getByRole("table");
    expect(Number.parseInt(table.style.minWidth, 10)).toBeGreaterThanOrEqual(
      1000,
    );

    const nameText = screen.getByText(shop.name);
    await userEvent.hover(nameText);

    const tooltip = await screen.findByRole("tooltip");
    expect(tooltip).toHaveTextContent(shop.name);
    expect(tooltip).toHaveTextContent("春頃に移転予定");

    await userEvent.click(nameText);
    expect(onSelect).toHaveBeenCalledWith(shop.id);
    await userEvent.dblClick(nameText);
    expect(onEdit).toHaveBeenCalledWith(shop.id);
  });
});

import {
  MenuItemRow,
  MenuItemsEditor,
  newMenuItemRow,
} from "@/features/meal-records/menu-items-editor.tsx";
import type { MenuSuggestion } from "@/features/meal-records/menu-suggestions.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";

const SUGGESTIONS: MenuSuggestion[] = [
  { name: "特製中華そば", price: 1200, isLimited: false, count: 4 },
  { name: "味玉", price: 150, isLimited: false, count: 3 },
  { name: "冷やし煮干し", price: 1100, isLimited: true, count: 1 },
  ...Array.from({ length: 7 }, (_, i) => ({
    name: `定番メニュー${i + 1}`,
    price: 900 + i * 50,
    isLimited: false,
    count: 1,
  })),
];

function Harness({
  initialRows = [newMenuItemRow()],
  suggestions = SUGGESTIONS,
}: {
  initialRows?: MenuItemRow[];
  suggestions?: MenuSuggestion[];
}) {
  const [rows, setRows] = useState(initialRows);
  return (
    <MenuItemsEditor
      rows={rows}
      errors={{}}
      suggestions={suggestions}
      onChange={setRows}
      priceRef={() => {}}
    />
  );
}

describe("MenuItemsEditor suggestions", () => {
  it("fills the blank row on first tap and appends a new row on second tap without opening the keyboard", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    const tray = screen.getByRole("group", { name: "過去のメニュー候補" });
    await user.click(
      within(tray).getByRole("button", { name: /特製中華そば/ }),
    );

    const row1 = screen.getByRole("group", { name: "メニュー 1" });
    expect(
      within(row1).getByRole("textbox", { name: "メニュー名" }),
    ).toHaveValue("特製中華そば");
    expect(within(row1).getByRole("spinbutton", { name: "価格" })).toHaveValue(
      1200,
    );
    expect(
      within(row1).getByRole("checkbox", { name: "限定" }),
    ).not.toBeChecked();

    await user.click(
      within(tray).getByRole("button", { name: /冷やし煮干し/ }),
    );
    const row2 = screen.getByRole("group", { name: "メニュー 2" });
    expect(
      within(row2).getByRole("textbox", { name: "メニュー名" }),
    ).toHaveValue("冷やし煮干し");
    expect(within(row2).getByRole("spinbutton", { name: "価格" })).toHaveValue(
      1100,
    );
    expect(within(row2).getByRole("checkbox", { name: "限定" })).toBeChecked();
    expect(screen.getByText("¥2,300")).toBeInTheDocument();
  });

  it("filters all past suggestions while typing and preserves manually typed prices", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);

    const tray = screen.getByRole("group", { name: "過去のメニュー候補" });
    expect(
      within(tray).getByRole("button", { name: "他2件を表示" }),
    ).toBeInTheDocument();

    const row1 = screen.getByRole("group", { name: "メニュー 1" });
    await user.type(
      within(row1).getByRole("spinbutton", { name: "価格" }),
      "1350",
    );
    await user.type(
      within(row1).getByRole("textbox", { name: "メニュー名" }),
      "定番メニュー7",
    );

    expect(
      within(tray).getByRole("button", { name: /定番メニュー7/ }),
    ).toBeInTheDocument();
    expect(
      within(tray).queryByRole("button", { name: /特製中華そば/ }),
    ).not.toBeInTheDocument();

    await user.click(
      within(tray).getByRole("button", { name: /定番メニュー7/ }),
    );
    expect(
      within(row1).getByRole("textbox", { name: "メニュー名" }),
    ).toHaveValue("定番メニュー7");
    // Manual price must not be overwritten.
    expect(within(row1).getByRole("spinbutton", { name: "価格" })).toHaveValue(
      1350,
    );
    expect(
      screen.queryByRole("group", { name: "メニュー 2" }),
    ).not.toBeInTheDocument();
  });

  it("updates auto-filled price when replacing a previously picked row, and respects the 10-item limit", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    const tray = screen.getByRole("group", { name: "過去のメニュー候補" });
    await user.click(
      within(tray).getByRole("button", { name: /特製中華そば/ }),
    );
    const row1 = screen.getByRole("group", { name: "メニュー 1" });
    const nameInput = within(row1).getByRole("textbox", { name: "メニュー名" });
    await user.clear(nameInput);
    await user.type(nameInput, "味");
    await user.click(within(tray).getByRole("button", { name: /味玉/ }));
    expect(
      within(row1).getByRole("textbox", { name: "メニュー名" }),
    ).toHaveValue("味玉");
    expect(within(row1).getByRole("spinbutton", { name: "価格" })).toHaveValue(
      150,
    );
  });

  it("sets isLimited when filtering and picking a limited suggestion, and fills the newly added row after clicking add", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    const tray = screen.getByRole("group", { name: "過去のメニュー候補" });
    const row1 = screen.getByRole("group", { name: "メニュー 1" });

    await user.type(
      within(row1).getByRole("textbox", { name: "メニュー名" }),
      "冷",
    );
    await user.click(
      within(tray).getByRole("button", { name: /冷やし煮干し/ }),
    );
    expect(
      within(row1).getByRole("textbox", { name: "メニュー名" }),
    ).toHaveValue("冷やし煮干し");
    expect(within(row1).getByRole("spinbutton", { name: "価格" })).toHaveValue(
      1100,
    );
    expect(within(row1).getByRole("checkbox", { name: "限定" })).toBeChecked();

    // Typing in Row 1 then clicking ＋ メニューを追加 must fill Row 2 instead of overwriting Row 1.
    await user.type(
      within(row1).getByRole("textbox", { name: "メニュー名" }),
      "そば",
    );
    await user.click(screen.getByRole("button", { name: "＋ メニューを追加" }));
    await user.click(within(tray).getByRole("button", { name: /味玉/ }));

    expect(
      within(row1).getByRole("textbox", { name: "メニュー名" }),
    ).toHaveValue("冷やし煮干しそば");
    const row2 = screen.getByRole("group", { name: "メニュー 2" });
    expect(
      within(row2).getByRole("textbox", { name: "メニュー名" }),
    ).toHaveValue("味玉");
    expect(within(row2).getByRole("spinbutton", { name: "価格" })).toHaveValue(
      150,
    );
  });

  it("disables adding via chips once 10 non-blank rows are present and hides the tray when there are no suggestions", () => {
    const tenRows = Array.from({ length: 10 }, (_, i) =>
      newMenuItemRow({ name: `品${i + 1}`, isLimited: false }),
    );
    const { unmount } = renderWithProviders(<Harness initialRows={tenRows} />);
    const tray = screen.getByRole("group", { name: "過去のメニュー候補" });
    expect(
      within(tray).getByRole("button", { name: /特製中華そば/ }),
    ).toBeDisabled();
    unmount();

    renderWithProviders(<Harness suggestions={[]} />);
    expect(
      screen.queryByRole("group", { name: "過去のメニュー候補" }),
    ).not.toBeInTheDocument();
  });
});

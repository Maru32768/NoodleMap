import { VenueInput } from "@/features/meal-records/venue-input.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";

const VENUES = Array.from({ length: 10 }, (_, i) => ({
  id: `v-${i + 1}`,
  name:
    i === 0
      ? "ラーメンWalkerキッチン"
      : i === 1
        ? "新宿地下ラーメン"
        : `催事会場${i + 1}`,
}));

function Harness({
  initial = "",
  venues = VENUES,
  preferredVenueNames,
  readOnly,
}: {
  initial?: string;
  venues?: { id: string; name: string }[];
  preferredVenueNames?: string[];
  readOnly?: boolean;
}) {
  const [value, setValue] = useState(initial);
  return (
    <div>
      <VenueInput
        value={value}
        onChange={setValue}
        venues={venues}
        preferredVenueNames={preferredVenueNames}
        readOnly={readOnly}
      />
      <button type="button">外側</button>
    </div>
  );
}

describe("VenueInput", () => {
  it("opens inline suggestions without focusing the input and picks a venue in one tap", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    const input = screen.getByRole("combobox", { name: "催事・出店先" });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "候補" }));
    expect(document.activeElement).not.toBe(input);

    const listbox = screen.getByRole("listbox", {
      name: "催事・出店先の候補",
    });
    expect(within(listbox).getAllByRole("option")).toHaveLength(8);
    await user.click(
      within(listbox).getByRole("button", { name: "他2件を表示" }),
    );
    expect(within(listbox).getAllByRole("option")).toHaveLength(10);

    await user.click(
      within(listbox).getByRole("option", { name: "新宿地下ラーメン" }),
    );
    expect(input).toHaveValue("新宿地下ラーメン");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "催事・出店先をクリア" }),
    );
    expect(input).toHaveValue("");
  });

  it("filters kana-insensitively, prioritizes shop venues, and shows a note for brand new names", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness preferredVenueNames={["催事会場9"]} />);
    const input = screen.getByRole("combobox", { name: "催事・出店先" });
    await user.click(input);

    const listbox = screen.getByRole("listbox", {
      name: "催事・出店先の候補",
    });
    const options = within(listbox).getAllByRole("option");
    expect(options[0]).toHaveTextContent("催事会場9");
    expect(options[0]).toHaveTextContent("この店舗");

    await user.type(input, "らーめん walker");
    expect(within(listbox).getAllByRole("option")).toHaveLength(1);
    expect(
      within(listbox).getByRole("option", { name: "ラーメンWalkerキッチン" }),
    ).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "新しい催事");
    expect(
      screen.getByText(
        "一致する出店先はありません(新しい出店先として登録されます)",
      ),
    ).toBeInTheDocument();
  });

  it("supports keyboard selection and stops Escape from propagating while open", async () => {
    const user = userEvent.setup();
    const onParentKeyDown = vi.fn();
    renderWithProviders(
      <div onKeyDown={onParentKeyDown}>
        <Harness />
      </div>,
    );
    const input = screen.getByRole("combobox", { name: "催事・出店先" });
    await user.click(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(onParentKeyDown.mock.calls.some(([e]) => e.key === "Escape")).toBe(
      false,
    );

    await user.keyboard("{ArrowDown}{ArrowDown}{Enter}");
    expect(input).toHaveValue("新宿地下ラーメン");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("stays open when blur has null relatedTarget (iOS Safari button tap) and closes on outside pointerdown", async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    const input = screen.getByRole("combobox", { name: "催事・出店先" });
    await user.click(input);
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.blur(input, { relatedTarget: null });
    expect(screen.getByRole("listbox")).toBeInTheDocument();

    fireEvent.pointerDown(screen.getByRole("button", { name: "外側" }));
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("renders readOnly without combobox affordances", () => {
    renderWithProviders(<Harness initial="大つけ麺博" readOnly />);
    const input = screen.getByLabelText("催事・出店先");
    expect(input).toHaveAttribute("readonly");
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "候補" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "催事・出店先をクリア" }),
    ).not.toBeInTheDocument();
  });
});

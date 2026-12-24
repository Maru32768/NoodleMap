import { RateInput } from "@/features/shops/rate-input.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";

function Harness({ initial = "" }: { initial?: string }) {
  const [value, setValue] = useState(initial);
  return (
    <>
      <RateInput label="お気に入り度" value={value} onChange={setValue} />
      <output data-testid="val">{value}</output>
    </>
  );
}

describe("RateInput", () => {
  it("adjusts in 5-point steps via slider and -5/+5 buttons, and clears", () => {
    renderWithProviders(<Harness />);
    const slider = screen.getByRole("slider", { name: "お気に入り度スライダー" });
    expect(slider).toHaveAttribute("step", "5");

    fireEvent.change(slider, { target: { value: "85" } });
    expect(screen.getByTestId("val")).toHaveTextContent("85");

    fireEvent.click(screen.getByRole("button", { name: "お気に入り度を5上げる" }));
    expect(screen.getByTestId("val")).toHaveTextContent("90");

    fireEvent.click(screen.getByRole("button", { name: "お気に入り度を5下げる" }));
    expect(screen.getByTestId("val")).toHaveTextContent("85");

    fireEvent.click(screen.getByRole("button", { name: "お気に入り度をクリア" }));
    expect(screen.getByTestId("val")).toHaveTextContent("");
  });
});

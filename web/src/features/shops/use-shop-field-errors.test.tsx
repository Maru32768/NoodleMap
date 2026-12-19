import {
  renderHookWithProviders,
  renderWithProviders,
} from "@/test/render.tsx";
import { act, fireEvent, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { UpdateShopField } from "./shop-field-errors.ts";
import { useShopFieldErrors } from "./use-shop-field-errors.ts";

const fieldsWithInput: readonly UpdateShopField[] = [
  "name",
  "address",
  "tagIds",
];
const title = "保存できませんでした";

it("keeps the first message on each input and clears only edited fields", () => {
  const { result } = renderHookWithProviders(() =>
    useShopFieldErrors({ fieldsWithInput, tagsAvailable: true, title }),
  );
  const clear = result.current.clearErrors;
  act(() =>
    result.current.showErrors([
      { field: "name", type: "required" },
      { field: "name", type: "invalid_format" },
      { field: "tagIds", type: "unknown" },
    ]),
  );
  expect(result.current.errorOf("name")).toBe("入力してください");
  expect(result.current.errorOf("tagIds")).toContain("存在しないタグ");
  expect(result.current.clearErrors).toBe(clear);
  act(() => clear(["name", "address"]));
  expect(result.current.errorOf("name")).toBeUndefined();
  expect(result.current.errorOf("tagIds")).toContain("存在しないタグ");
  act(() => result.current.resetErrors());
  expect(result.current.errorOf("tagIds")).toBeUndefined();
});

it("focuses the first invalid input in DOM order and toasts only errors without a control", async () => {
  function Form() {
    const { formRef, errorOf, showErrors } = useShopFieldErrors({
      fieldsWithInput,
      tagsAvailable: false,
      title,
    });
    return (
      <div ref={formRef}>
        <input aria-label="店名" aria-invalid={!!errorOf("name")} />
        <input aria-label="住所" aria-invalid={!!errorOf("address")} />
        <button
          onClick={() =>
            showErrors([
              { field: "address", type: "required" },
              { field: "tagIds", type: "unknown" },
              { field: "name", type: "invalid_format" },
              { field: "rate", type: "out_of_range" },
            ])
          }
        >
          保存
        </button>
      </div>
    );
  }
  renderWithProviders(<Form />);
  fireEvent.click(screen.getByRole("button", { name: "保存" }));
  expect(screen.getByLabelText("店名")).toHaveFocus();
  expect(screen.getByLabelText("住所")).toBeInvalid();
  expect(await screen.findByText(/存在しないタグ/)).toBeInTheDocument();
  expect(await screen.findByText("範囲外の値です")).toBeInTheDocument();
  expect(screen.getAllByText(title)).toHaveLength(2);
});

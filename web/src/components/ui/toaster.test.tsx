import { toaster } from "@/components/ui/toaster.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

function swipe(target: Element, dx: number) {
  fireEvent.pointerDown(target, { pointerId: 1, button: 0, clientX: 100 });
  fireEvent.pointerMove(target, { pointerId: 1, clientX: 100 + dx });
  fireEvent.pointerUp(target, { pointerId: 1, clientX: 100 + dx });
}

async function findToastRegion(title: string) {
  const titleEl = await screen.findByText(title);
  const region = titleEl.closest<HTMLElement>('[role="status"]');
  if (!region) {
    throw new Error(`Toast region not found for "${title}"`);
  }
  return region;
}

describe("Toaster", () => {
  afterEach(() => {
    act(() => toaster.remove());
    vi.restoreAllMocks();
  });

  it.each(["success", "error", "info", "warning"] as const)(
    "renders a working close button for %s toasts without meta.closable",
    async (type) => {
      renderWithProviders(null);
      const title = `${type}トースト`;
      act(() => {
        toaster.create({ type, title });
      });

      const region = await findToastRegion(title);
      const closeButton = within(region).getByRole("button", {
        name: "通知を消す",
      });
      expect(closeButton).toBeVisible();

      await userEvent.click(closeButton);
      await waitFor(() => {
        expect(screen.queryByText(title)).not.toBeInTheDocument();
      });
    },
  );

  it("dismisses a toast swiped to the right", async () => {
    renderWithProviders(null);
    act(() => {
      toaster.create({ type: "error", title: "スワイプトースト" });
    });

    const region = await findToastRegion("スワイプトースト");
    swipe(screen.getByText("スワイプトースト"), 60);
    await waitFor(() => {
      expect(screen.queryByText("スワイプトースト")).not.toBeInTheDocument();
    });
    expect(region).not.toBeInTheDocument();
  });

  it.each([
    ["a short swipe", 20],
    ["a leftward swipe", -60],
  ])("keeps a toast after %s and puts it back", async (_, dx) => {
    renderWithProviders(null);
    act(() => {
      toaster.create({ type: "info", title: "戻るトースト" });
    });

    const region = await findToastRegion("戻るトースト");
    const dismiss = vi.spyOn(toaster, "dismiss");
    fireEvent.pointerDown(region, { pointerId: 1, button: 0, clientX: 100 });
    fireEvent.pointerMove(region, { pointerId: 1, clientX: 100 + dx });
    expect(region.style.transform).toBe(`translateX(${Math.max(0, dx)}px)`);
    fireEvent.pointerUp(region, { pointerId: 1, clientX: 100 + dx });

    expect(region.style.transform).toBe("");
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("does not take a swipe that starts on a button", async () => {
    renderWithProviders(null);
    act(() => {
      toaster.create({ type: "success", title: "ボタントースト" });
    });

    const region = await findToastRegion("ボタントースト");
    const dismiss = vi.spyOn(toaster, "dismiss");
    swipe(within(region).getByRole("button", { name: "通知を消す" }), 60);
    expect(dismiss).not.toHaveBeenCalled();
  });

  it("does not dismiss a loading toast by swipe", async () => {
    renderWithProviders(null);
    act(() => {
      toaster.loading({ title: "スワイプ不可トースト" });
    });

    const region = await findToastRegion("スワイプ不可トースト");
    const dismiss = vi.spyOn(toaster, "dismiss");
    swipe(region, 60);
    expect(dismiss).not.toHaveBeenCalled();
    expect(region.style.transform).toBe("");
  });

  it("omits the close button for loading toasts", async () => {
    renderWithProviders(null);
    act(() => {
      toaster.loading({ title: "読み込み中トースト" });
    });

    const region = await findToastRegion("読み込み中トースト");
    expect(within(region).queryByRole("button")).toBeNull();
  });
});

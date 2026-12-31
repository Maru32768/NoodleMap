import { toaster } from "@/components/ui/toaster.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it } from "vitest";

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

  it("omits the close button for loading toasts", async () => {
    renderWithProviders(null);
    act(() => {
      toaster.loading({ title: "読み込み中トースト" });
    });

    const region = await findToastRegion("読み込み中トースト");
    expect(within(region).queryByRole("button")).toBeNull();
  });
});

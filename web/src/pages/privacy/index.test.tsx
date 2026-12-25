import { renderWithProviders } from "@/test/render.tsx";
import { screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import PrivacyPage from "./index.tsx";

it("routes private requests to the NoodleMap contact form and credits station data", () => {
  renderWithProviders(
    <MemoryRouter>
      <PrivacyPage />
    </MemoryRouter>,
  );
  const link = screen.getByRole("link", { name: "お問い合わせフォーム" });
  const url = new URL(link.getAttribute("href")!);
  expect(url.origin).toBe("https://docs.google.com");
  expect(url.searchParams.get("entry.1319282868")).toBe("NoodleMap");
  expect(screen.getByRole("link", { name: "CC BY 4.0" })).toHaveAttribute(
    "href",
    "https://creativecommons.org/licenses/by/4.0/deed.ja",
  );
  expect(screen.getByText(/90日/)).toBeVisible();
});

import { renderWithProviders } from "@/test/render.tsx";
import { PRIVACY_POLICY_PATH } from "@/utils/path.ts";
import { screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import AboutPage from "./index.tsx";

it("routes private requests to the NoodleMap contact form and credits station data", () => {
  renderWithProviders(
    <MemoryRouter>
      <AboutPage />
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

it("keeps the privacy policy as one section that the login page can link to", () => {
  renderWithProviders(
    <MemoryRouter>
      <AboutPage />
    </MemoryRouter>,
  );
  expect(
    screen.getByRole("heading", { level: 1, name: "このサイトについて" }),
  ).toBeVisible();
  const policy = screen
    .getByRole("heading", { level: 2, name: "プライバシーポリシー" })
    .closest("section")!;
  expect(`#${policy.id}`).toBe(new URL(PRIVACY_POLICY_PATH, "http://x").hash);
  expect(within(policy).getByText("2026年12月18日 制定")).toBeVisible();
  expect(
    within(policy).queryByRole("heading", { name: "連絡先" }),
  ).not.toBeInTheDocument();
});

import { renderWithProviders } from "@/test/render.tsx";
import { PRIVACY_POLICY_PATH } from "@/utils/path.ts";
import { screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { expect, it } from "vitest";
import AboutPage from "./index.tsx";

it("takes reports in public places only and credits station data", () => {
  renderWithProviders(
    <MemoryRouter>
      <AboutPage />
    </MemoryRouter>,
  );
  expect(screen.getByRole("link", { name: "GitHub Issues" })).toHaveAttribute(
    "href",
    "https://github.com/Maru32768/NoodleMap/issues",
  );
  expect(screen.getByRole("link", { name: "@Maru32768" })).toHaveAttribute(
    "href",
    "https://x.com/Maru32768",
  );
  expect(
    screen.queryByRole("link", { name: /フォーム/ }),
  ).not.toBeInTheDocument();
  expect(screen.getByText(/個人情報は送信しないでください/)).toBeVisible();
  expect(screen.getByRole("link", { name: "CC BY 4.0" })).toHaveAttribute(
    "href",
    "https://creativecommons.org/licenses/by/4.0/deed.ja",
  );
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

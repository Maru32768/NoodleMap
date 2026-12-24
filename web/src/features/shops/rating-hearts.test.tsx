import {
  PREFERENCE_GUIDE_INTRO,
  PreferenceGuideButton,
} from "@/features/shops/preference-guide.tsx";
import {
  FavoriteRating,
  PreferenceBadge,
} from "@/features/shops/rating-hearts.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";

describe("FavoriteRating", () => {
  it("shows the score out of 100", () => {
    const { container } = renderWithProviders(<FavoriteRating rate={85} />);

    expect(container).toHaveTextContent("85 / 100");
  });

  it("uses the tighter separator in compact mode", () => {
    const { container } = renderWithProviders(
      <FavoriteRating rate={85} compact />,
    );

    expect(container).toHaveTextContent("85 /100");
  });

  it("omits the number when there is no お気に入り度", () => {
    const { container } = renderWithProviders(
      <FavoriteRating rate={undefined} />,
    );

    expect(container).not.toHaveTextContent("/ 100");
  });
});

describe("PreferenceBadge", () => {
  it("adds personal affinity stamps at 80/90/100 and keeps lower scores numeric", () => {
    expect(
      renderWithProviders(<PreferenceBadge rate={100} />).container,
    ).toHaveTextContent("最推し100");
    expect(
      renderWithProviders(<PreferenceBadge rate={90} />).container,
    ).toHaveTextContent("推し90");
    expect(
      renderWithProviders(<PreferenceBadge rate={80} />).container,
    ).toHaveTextContent("再訪80");
    expect(
      renderWithProviders(<PreferenceBadge rate={50} />).container,
    ).toHaveTextContent("50");
    expect(
      renderWithProviders(<PreferenceBadge rate={40} />).container,
    ).toHaveTextContent("40");
  });
});

describe("PreferenceGuideButton", () => {
  it("opens the personal preference guide explaining the 10-100 scale", async () => {
    renderWithProviders(<PreferenceGuideButton />);

    await userEvent.click(
      screen.getByRole("button", { name: "お気に入り度のめやす" }),
    );

    expect(await screen.findByText(PREFERENCE_GUIDE_INTRO)).toBeInTheDocument();
    expect(screen.getByText("最推し100")).toBeInTheDocument();
    expect(screen.getByText("50(基準)")).toBeInTheDocument();
    expect(screen.getByText("50未満")).toBeInTheDocument();
  });
});

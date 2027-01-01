import { toaster } from "@/components/ui/toaster.tsx";
import { GooglePlaceFinder } from "@/features/map/google-place-finder.tsx";
import { renderWithProviders } from "@/test/render.tsx";
import { server } from "@/test/server.ts";
import { fireEvent, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/map/map.tsx", () => ({ Map: () => null }));

const path = "/api/v1/auth/google-places/autocomplete";
const place = { placeId: "p1", mainText: "麺屋", secondaryText: "新宿" };

afterEach(() => toaster.remove());

async function startSearch() {
  const onSelect = vi.fn();
  renderWithProviders(<GooglePlaceFinder onSelect={onSelect} />);
  await userEvent.click(
    screen.getByRole("radio", { name: "Google Place ID検索" }),
  );
  const input = screen.getByRole("combobox", { name: "Google Place IDを検索" });
  await userEvent.click(input);
  fireEvent.change(input, { target: { value: "麺" } });
  return { input, onSelect };
}

describe("GooglePlaceFinder", () => {
  it("shows attributed suggestions and returns only the selected id", async () => {
    server.use(
      http.get(path, () => HttpResponse.json({ suggestions: [place] })),
    );
    const { onSelect } = await startSearch();
    const option = await screen.findByText("麺屋 新宿");
    expect(screen.getByText("Google Maps")).toBeInTheDocument();
    await userEvent.click(option);
    expect(onSelect).toHaveBeenCalledExactlyOnceWith("p1");
    expect(screen.queryByText("麺屋 新宿")).not.toBeInTheDocument();
  });

  it("speaks Japanese in its empty states", async () => {
    server.use(http.get(path, () => HttpResponse.json({ suggestions: [] })));
    renderWithProviders(<GooglePlaceFinder onSelect={vi.fn()} />);
    await userEvent.click(
      screen.getByRole("radio", { name: "Google Place ID検索" }),
    );
    expect(screen.getByText("店名や住所で検索")).toBeInTheDocument();

    const input = screen.getByRole("combobox", { name: "Google Place IDを検索" });
    await userEvent.click(input);
    fireEvent.change(input, { target: { value: "麺" } });
    expect(await screen.findByText("該当する場所がありません")).toBeInTheDocument();
  });

  it.each([
    [200, {}],
    [200, { suggestions: [place, null] }],
    [200, { suggestions: [{ ...place, placeId: " " }] }],
    [200, { suggestions: [{ ...place, mainText: {} }] }],
    [200, { suggestions: [{ ...place, secondaryText: 7 }] }],
    [206, { suggestions: [place] }],
    [204, undefined],
  ] as const)("rejects incomplete suggestions %i %#", async (status, body) => {
    server.use(
      http.get(path, () =>
        body === undefined
          ? new HttpResponse(null, { status })
          : HttpResponse.json(body, { status }),
      ),
    );
    const { onSelect } = await startSearch();
    expect(
      await screen.findByText(`HTTP ${status} · INVALID_RESPONSE`),
    ).toBeInTheDocument();
    expect(screen.queryByText("麺屋 新宿")).not.toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("clears the previous options while loading a different name and after it fails", async () => {
    server.use(
      http.get(path, ({ request }) =>
        new URL(request.url).searchParams.get("q") === "麺"
          ? HttpResponse.json({ suggestions: [place] })
          : HttpResponse.json(
              { type: "google_places_failed" },
              { status: 502 },
            ),
      ),
    );
    const { input, onSelect } = await startSearch();
    expect(await screen.findByText("麺屋 新宿")).toBeInTheDocument();
    fireEvent.change(input, { target: { value: "うどん" } });
    expect(screen.queryByText("麺屋 新宿")).not.toBeInTheDocument();
    expect(
      await screen.findByText("HTTP 502 · google_places_failed"),
    ).toBeInTheDocument();
    expect(screen.queryByText("麺屋 新宿")).not.toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("clears suggestions when the query is erased", async () => {
    server.use(
      http.get(path, () => HttpResponse.json({ suggestions: [place] })),
    );
    const { input } = await startSearch();
    expect(await screen.findByText("麺屋 新宿")).toBeInTheDocument();
    await userEvent.clear(input);
    expect(screen.queryByText("麺屋 新宿")).not.toBeInTheDocument();
  });

  it("does not store a replacement character in a damaged Place ID", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({ suggestions: [place] }),
    );
    bytes[bytes.indexOf(0x31)] = 0xff;
    server.use(http.get(path, () => new HttpResponse(bytes)));
    const { onSelect } = await startSearch();
    expect(
      await screen.findByText("HTTP 200 · INVALID_RESPONSE"),
    ).toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });
});

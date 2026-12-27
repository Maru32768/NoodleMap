import {
  CurrentUser,
  CurrentUserProvider,
  GUEST_USER,
  PENDING_GUEST_USER,
} from "@/features/auth/use-current-user.ts";
import { useMealRecordDrafts } from "@/features/meal-records/api/use-meal-record-drafts.ts";
import { useMealRecordImageMutations } from "@/features/meal-records/api/use-meal-record-images.ts";
import {
  MealRecord,
  mealRecordInputOf,
  useAllMealRecords,
  useMealRecord,
  useMealRecordMutations,
  useMealRecords,
} from "@/features/meal-records/api/use-meal-records.ts";
import {
  fetchVenueMealRecordsByName,
  useVenueMealRecords,
  useVenues,
} from "@/features/meal-records/api/use-venues.ts";
import { useShopRecordsForSuggestions } from "@/features/meal-records/menu-suggestions.ts";
import { useShops } from "@/features/shops/api/use-shops.ts";
import { makeShop } from "@/test/fixtures.ts";
import { renderWithProviders } from "@/test/render.tsx";
import { damagedJson, server } from "@/test/server.ts";
import { apiErrorCode, isApiError, toApiError } from "@/utils/request.ts";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

const authError = toApiError(
  "/api/v1/auth/me",
  new Response(null, { status: 503 }),
  undefined,
);
const admin: CurrentUser = {
  id: "admin",
  email: "admin@example.com",
  type: "admin",
};
const recordId = crypto.randomUUID();
const venue = { id: crypto.randomUUID(), name: "ラーメンWalkerキッチン" };

function History() {
  const history = useVenueMealRecords(venue.id);
  return <output data-testid="history">{JSON.stringify(history.data)}</output>;
}

describe("venue history cache", () => {
  it.each([200, 206, 502])(
    "isolates the partial meal history from editable data for HTTP %i",
    async (status) => {
      const shop = makeShop({});
      const row: MealRecord = {
        id: recordId,
        shops: [shop],
        venue,
        menuItems: [],
        images: [],
        publicNote: "見せるメモ",
        privateNote: "個人メモ",
      };
      const wrong = {
        ...row,
        id: crypto.randomUUID(),
        privateNote: "別人",
        publicNote: "別会場",
      };
      const data = { venue, mealRecords: [row, null] };
      server.use(
        http.get("/api/v1/meal-records", () =>
          HttpResponse.json(data, { status }),
        ),
        http.get("/api/v1/shops/:id/meal-records", () =>
          HttpResponse.json(data, { status }),
        ),
        http.get("/api/v1/venues/:id/meal-records", () =>
          HttpResponse.json(
            {
              venue,
              mealRecords: [
                row,
                { ...wrong, venue: { ...venue, name: "別会場" } },
              ],
            },
            { status },
          ),
        ),
      );
      function Histories() {
        const all = useAllMealRecords();
        const shopHistory = useMealRecords(shop.id);
        const here = useVenueMealRecords(venue.id);
        const errors = [all.error, shopHistory.error, here.error];
        return (
          <output>
            {errors.every(Boolean) &&
              JSON.stringify({
                complete: [all.data, shopHistory.mealRecords, here.data],
                partial: errors.map((error) => error?.partialRecords),
              })}
          </output>
        );
      }
      renderWithProviders(
        <CurrentUserProvider value={admin}>
          <Histories />
        </CurrentUserProvider>,
      );
      const result = await screen.findByText(/"complete"/);
      const { complete, partial } = JSON.parse(result.textContent!);
      expect(complete).toEqual([null, null, null]);
      expect(result).not.toHaveTextContent(/個人メモ|別会場|別人/);
      expect(partial).toEqual(
        Array(3).fill(
          status === 200
            ? [
                expect.objectContaining({
                  id: row.id,
                  publicNote: row.publicNote,
                }),
              ]
            : null,
        ),
      );
    },
  );

  it("keeps invalid UTF-8 out of editable histories, venue matching and draft notes", async () => {
    const shop = { id: crypto.randomUUID(), name: "麺屋" };
    const record = {
      id: recordId,
      shops: [shop],
      menuItems: [],
      images: [],
      venue,
      privateNote: "自分用@メモ",
    };
    server.use(
      http.get("/api/v1/meal-records", () =>
        damagedJson({ mealRecords: [record] }),
      ),
      http.get("/api/v1/meal-records/:id", () => damagedJson(record)),
      http.get("/api/v1/shops/:id/meal-records", () =>
        damagedJson({ mealRecords: [record] }),
      ),
      http.get("/api/v1/venues", () =>
        damagedJson({ venues: [{ ...venue, name: "会場@" }] }),
      ),
      http.get("/api/v1/venues/:id/meal-records", () =>
        damagedJson({ venue, mealRecords: [record] }),
      ),
      http.get("/api/v1/auth/meal-record-drafts", () =>
        damagedJson({ drafts: [{ ...record, rateShopIds: [] }] }),
      ),
    );

    function Histories() {
      const shopRecords = useMealRecords(shop.id);
      const states = [
        useAllMealRecords(),
        useMealRecord(record.id),
        { data: shopRecords.mealRecords, error: shopRecords.error },
        useVenues(),
        useVenueMealRecords(venue.id),
        useMealRecordDrafts(),
      ];
      return (
        <output>
          {states
            .map(({ data, error }) =>
              data
                ? "loaded"
                : isApiError(error)
                  ? apiErrorCode(error)
                  : "pending",
            )
            .join("|")}
        </output>
      );
    }

    renderWithProviders(
      <CurrentUserProvider value={admin}>
        <Histories />
      </CurrentUserProvider>,
    );
    const output = screen.getByRole("status");
    await waitFor(() => expect(output).not.toHaveTextContent("pending"));
    expect(output.textContent?.split("|")).toEqual(
      Array(6).fill("HTTP 200 · INVALID_RESPONSE"),
    );
    await expect(fetchVenueMealRecordsByName("会場")).rejects.toMatchObject({
      status: 200,
      invalidResponse: true,
    });
    server.use(
      http.get("/api/v1/venues", () => HttpResponse.json({ venues: [venue] })),
    );
    await expect(fetchVenueMealRecordsByName(venue.name)).rejects.toMatchObject(
      { status: 200, invalidResponse: true },
    );
  });

  it.each(["missing", "other", "renamed"] as const)(
    "keeps the history out of editable data if a venue reference is %s",
    async (kind) => {
      const good: MealRecord = {
        id: crypto.randomUUID(),
        venue,
        shops: [],
        menuItems: [],
        images: [],
      };
      const inconsistent = {
        ...good,
        id: crypto.randomUUID(),
        venue:
          kind === "missing"
            ? undefined
            : kind === "other"
              ? { ...venue, id: crypto.randomUUID() }
              : { ...venue, name: "別の催事" },
      };
      server.use(
        http.get("/api/v1/venues/:venueId/meal-records", () =>
          HttpResponse.json({ venue, mealRecords: [good, inconsistent] }),
        ),
      );
      function Result() {
        const { data, error } = useVenueMealRecords(venue.id);
        return (
          <output
            data-visible={error?.partialRecords?.map((row) => row.id).join(",")}
          >
            {data ? "loaded" : error?.invalidResponse ? "invalid" : "pending"}
          </output>
        );
      }
      renderWithProviders(
        <CurrentUserProvider value={admin}>
          <Result />
        </CurrentUserProvider>,
      );
      expect(await screen.findByText("invalid")).toHaveAttribute(
        "data-visible",
        good.id,
      );
    },
  );

  it("does not offer a partial meal history for a different venue", async () => {
    const other = { id: crypto.randomUUID(), name: "別の出店先" };
    const row = {
      id: recordId,
      venue: other,
      shops: [],
      menuItems: [],
      images: [],
    };
    server.use(
      http.get("/api/v1/venues/:id/meal-records", () =>
        HttpResponse.json({ venue: other, mealRecords: [row] }),
      ),
    );
    function Result() {
      const { data, error } = useVenueMealRecords(venue.id);
      return (
        <output>
          {data || error?.partialRecords
            ? "wrong venue"
            : error?.invalidResponse
              ? "invalid"
              : "pending"}
        </output>
      );
    }
    renderWithProviders(<Result />);
    await screen.findByText("invalid");
  });

  it("isolates all four histories and menu suggestions across role changes and failed auth", async () => {
    const shopIds = Array.from({ length: 3 }, () => crypto.randomUUID());
    const record: MealRecord = {
      id: recordId,
      venue,
      shops: shopIds.map((id) => ({ id, name: id })),
      menuItems: [],
      images: [],
      publicNote: "公開",
      privateNote: "秘密",
    };
    let requests = 0;
    const list = () => {
      requests++;
      return HttpResponse.json({ venue, mealRecords: [record] });
    };
    server.use(
      http.get("/api/v1/meal-records", list),
      http.get("/api/v1/meal-records/:id", () => {
        requests++;
        return HttpResponse.json(record);
      }),
      http.get("/api/v1/shops/:id/meal-records", list),
      http.get("/api/v1/venues/:id/meal-records", list),
    );

    function Histories() {
      const all = useAllMealRecords().data;
      const single = useMealRecord(record.id).data;
      const shop = useMealRecords(shopIds[0]).mealRecords;
      const history = useVenueMealRecords(venue.id).data;
      const suggestions = useShopRecordsForSuggestions(
        shopIds.slice(1),
        shopIds.slice(1).map((id) => ({ id, mealRecordCount: 1 })),
      );
      return (
        <output data-testid="histories">
          {JSON.stringify([all, single, shop, history, suggestions])}
        </output>
      );
    }
    const view = (user: CurrentUser) => (
      <CurrentUserProvider value={user}>
        <Histories />
      </CurrentUserProvider>
    );
    const { rerender } = renderWithProviders(view(admin));
    const output = screen.getByTestId("histories");
    await waitFor(() =>
      expect(output.textContent?.match(/秘密/g)).toHaveLength(6),
    );
    expect(requests).toBe(6);

    const viewers: CurrentUser[] = [
      { ...admin, type: "normal" },
      GUEST_USER,
      { type: "guest", authError },
    ];
    for (const viewer of viewers) {
      rerender(view(viewer));
      expect(output).not.toHaveTextContent("秘密");
      await waitFor(() =>
        expect(output.textContent?.match(/公開/g)).toHaveLength(6),
      );
      expect(output).not.toHaveTextContent("秘密");
    }
    expect(requests).toBe(24);
  });

  it("waits until auth settles before fetching venue history so admin private notes never land in a guest cache", async () => {
    let requests = 0;
    server.use(
      http.get("/api/v1/venues/:venueId/meal-records", () => {
        requests++;
        return HttpResponse.json({
          venue,
          mealRecords: [
            {
              id: recordId,
              shops: [],
              venue,
              menuItems: [],
              images: [],
              privateNote: "秘密",
            },
          ],
        });
      }),
    );
    const view = (user: CurrentUser) => (
      <CurrentUserProvider value={user}>
        <History />
      </CurrentUserProvider>
    );
    const { rerender } = renderWithProviders(view(PENDING_GUEST_USER));
    await Promise.resolve();
    expect(requests).toBe(0);

    rerender(view(admin));
    await waitFor(() =>
      expect(screen.getByTestId("history")).toHaveTextContent("秘密"),
    );
    expect(requests).toBe(1);
  });

  it("keeps admin private notes out of guest history and does not reuse notes after an auth failure", async () => {
    let privateResponse = true;
    let requests = 0;
    server.use(
      http.get("/api/v1/venues/:venueId/meal-records", () => {
        requests++;
        return HttpResponse.json({
          venue,
          mealRecords: [
            {
              id: recordId,
              shops: [],
              venue,
              menuItems: [],
              images: [],
              ...(privateResponse ? { privateNote: "秘密" } : {}),
            },
          ],
        });
      }),
    );
    const view = (user: CurrentUser) => (
      <CurrentUserProvider value={user}>
        <History />
      </CurrentUserProvider>
    );
    const { rerender } = renderWithProviders(view(admin));
    await waitFor(() =>
      expect(screen.getByTestId("history")).toHaveTextContent("秘密"),
    );
    privateResponse = false;
    rerender(view(GUEST_USER));
    expect(screen.getByTestId("history")).not.toHaveTextContent("秘密");
    await waitFor(() => expect(requests).toBe(2));
    await waitFor(() =>
      expect(screen.getByTestId("history")).toHaveTextContent(recordId),
    );
    privateResponse = true;
    rerender(view({ type: "guest", authError }));
    expect(screen.getByTestId("history")).not.toHaveTextContent("秘密");
    await waitFor(() => expect(requests).toBe(3));
  });

  it("refreshes detached shops, linked shops, venue history, suggestions and shop summaries after saving and refreshes both histories after image edits", async () => {
    const a = makeShop({ name: "A" });
    const b = makeShop({ name: "B" });
    let record: MealRecord = {
      id: recordId,
      shops: [a, b],
      venue,
      menuItems: [],
      images: [
        {
          id: crypto.randomUUID(),
          url: "https://example.com/a.jpg",
          width: 1,
          height: 1,
        },
      ],
    };
    const reads = { a: 0, b: 0, venue: 0, venues: 0, shops: 0 };
    server.use(
      http.get("/api/v1/shops/:id/meal-records", ({ params }) => {
        reads[params.id === a.id ? "a" : "b"]++;
        return HttpResponse.json({
          mealRecords: record.shops.some((shop) => shop.id === params.id)
            ? [record]
            : [],
        });
      }),
      http.get("/api/v1/venues/:venueId/meal-records", () => {
        reads.venue++;
        return HttpResponse.json({ venue, mealRecords: [record] });
      }),
      http.get("/api/v1/venues", () => {
        reads.venues++;
        return HttpResponse.json({ venues: [venue] });
      }),
      http.get("/api/v1/shops", () => {
        reads.shops++;
        return HttpResponse.json({ shops: [a, b] });
      }),
      http.put("/api/v1/auth/meal-records/:mealRecordId", () => {
        record = { ...record, shops: [b], publicNote: "変更" };
        return HttpResponse.json(record);
      }),
      http.put("/api/v1/auth/meal-record-images/:imageId", () => {
        record = {
          ...record,
          images: record.images.map((photo) => ({
            ...photo,
            caption: "画像を編集",
          })),
        };
        return HttpResponse.json(record.images[0]);
      }),
    );
    function Views() {
      const one = useMealRecords(a.id);
      const two = useMealRecords(b.id);
      const history = useVenueMealRecords(venue.id);
      useVenues();
      useShops();
      const { updateMealRecord } = useMealRecordMutations();
      const { updateCaption, revalidate } = useMealRecordImageMutations();
      return (
        <>
          <output data-testid="one">{JSON.stringify(one.mealRecords)}</output>
          <output data-testid="two">{JSON.stringify(two.mealRecords)}</output>
          <output data-testid="venue">{JSON.stringify(history.data)}</output>
          <button
            onClick={() =>
              void updateMealRecord(record.id, {
                ...mealRecordInputOf(record),
                shopIds: [b.id],
              })
            }
          >
            保存
          </button>
          {/* Image writes leave the refetch to their caller, as the form's save does. */}
          <button
            onClick={() =>
              void updateCaption(record.images[0].id, "画像を編集").then(
                revalidate,
              )
            }
          >
            画像を編集
          </button>
        </>
      );
    }
    renderWithProviders(
      <CurrentUserProvider value={admin}>
        <Views />
      </CurrentUserProvider>,
    );
    await waitFor(() =>
      expect(Object.values(reads).every((count) => count === 1)).toBe(true),
    );
    await userEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(screen.getByTestId("one")).toHaveTextContent("[]"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("two")).toHaveTextContent("変更"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("venue")).toHaveTextContent("変更"),
    );
    await waitFor(() =>
      expect(Object.values(reads).every((count) => count >= 2)).toBe(true),
    );
    await userEvent.click(screen.getByRole("button", { name: "画像を編集" }));
    await waitFor(() =>
      expect(screen.getByTestId("two")).toHaveTextContent("画像を編集"),
    );
    await waitFor(() =>
      expect(screen.getByTestId("venue")).toHaveTextContent("画像を編集"),
    );
    expect(reads.a).toBeGreaterThanOrEqual(3);
  });
});

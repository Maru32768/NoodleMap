import { toaster } from "@/components/ui/toaster.tsx";
import { matchesWishLevels } from "@/features/search/utils.ts";
import { readableShops } from "@/features/shops/api/shop-response.ts";
import {
  fetchShops,
  fetchTags,
  putShop,
  Shop,
  useShops,
  useTags,
} from "@/features/shops/api/use-shops.ts";
import { shopStatusLabel } from "@/features/shops/status.ts";
import type { components } from "@/generated/api.ts";
import { makeShop, makeTag } from "@/test/fixtures.ts";
import { renderHookWithProviders } from "@/test/render.tsx";
import { damagedJson, server } from "@/test/server.ts";
import { act, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
  toaster.remove();
});

type ApiShop = components["schemas"]["Shop"];

// A not-eaten shop with a fixed id, so the update tests can address it.
function apiShop(overrides: Partial<ApiShop>): Shop {
  return makeShop({
    id: "00000000-0000-4000-8000-0000000000a1",
    eaten: false,
    rate: 0,
    ...overrides,
  });
}

const addCommand = {
  name: "新しい店",
  lat: 35.7,
  lng: 139.7,
  address: "東京都新宿区",
  category: "udon" as const,
  tagIds: [],
};

it("keeps only unique readable shops in input order for every short catalog", () => {
  const first = apiShop({ name: "一軒目" });
  const second = apiShop({ id: "00000000-0000-4000-8000-0000000000b2" });
  const renamed = { ...first, name: "別の店名" };
  const wrongCase = { ...first, id: first.id.toUpperCase() };
  const damaged = { ...second, lng: 181 };
  const valid: ApiShop[] = [first, second, renamed];

  function check(rows: ApiShop[]) {
    const expected = rows.filter(
      (row) =>
        valid.includes(row) &&
        rows.filter((other) => other.id.toLowerCase() === row.id).length === 1,
    );
    const readable = readableShops(rows);
    expect(readable).toEqual(expected);
    expect(readableShops(readable)).toEqual(expected);
    if (rows.length < 4) {
      for (const next of [...valid, wrongCase, damaged]) {
        check([...rows, next]);
      }
    }
  }

  check([]);
});

describe("catalog response encoding", () => {
  it.each([0x80, 0xc0, 0xff])(
    "rejects invalid UTF-8 byte %i before a catalog can be edited",
    async (bad) => {
      const damaged = (body: unknown) => {
        const bytes = new TextEncoder().encode(JSON.stringify(body));
        const start = bytes.indexOf(0xf0);
        expect(start).toBeGreaterThan(0);
        bytes[start] = bad;
        return new HttpResponse(bytes.buffer, {
          headers: { "Content-Type": "application/json" },
        });
      };
      server.use(
        http.get("/api/v1/shops", () =>
          damaged({ shops: [apiShop({ name: "麺🍜" })] }),
        ),
        http.get("/api/v1/tags", () =>
          damaged({ tags: [makeTag({ label: "塩🍜" })] }),
        ),
      );
      for (const read of [fetchShops, fetchTags]) {
        await expect(read()).rejects.toMatchObject({
          status: 200,
          invalidResponse: true,
        });
      }
    },
  );

  it.each([-2_147_483_648, 2_147_483_647])(
    "preserves 32-bit tag order %i and nonnegative shop counters",
    async (sortOrder) => {
      const tags = [makeTag({ sortOrder })];
      const shop = apiShop({
        tags,
        mealRecordCount: 2_147_483_647,
        nearestStation: { name: "新宿", distanceMeters: 0 },
      });
      server.use(
        http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
        http.get("/api/v1/tags", () => HttpResponse.json({ tags })),
      );
      expect(await fetchTags()).toEqual(tags);
      expect(await fetchShops()).toMatchObject([
        {
          tags,
          mealRecordCount: 2_147_483_647,
          nearestStation: shop.nearestStation,
        },
      ]);
    },
  );

  it("preserves an explicitly encoded replacement character", async () => {
    const name = "麺\uFFFD🍜";
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [apiShop({ name })] }),
      ),
      http.get("/api/v1/tags", () =>
        HttpResponse.json({ tags: [makeTag({ label: name })] }),
      ),
    );
    expect((await fetchShops())[0].name).toBe(name);
    expect((await fetchTags())[0].label).toBe(name);
  });
});

describe("useShops", () => {
  it("keeps the shop and its usable photo when either cover URL is broken", async () => {
    const good = "https://img.example.test/cover.jpg";
    const invalid = [
      "",
      "/missing.jpg",
      "https:relative.jpg",
      "file:///tmp/image",
      "https://user@img.example.test/a.jpg",
      "https://img.example.test:0/a.jpg",
      "https://img.example.test\\a.jpg",
    ];
    const shops = invalid.flatMap((bad) =>
      [
        [good, bad],
        [bad, good],
        [bad, bad],
      ].map(([coverPhotoUrl, coverThumbUrl]) => ({
        ...apiShop({ id: crypto.randomUUID() }),
        coverPhotoUrl,
        coverThumbUrl,
      })),
    );
    server.use(http.get("/api/v1/shops", () => HttpResponse.json({ shops })));
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() =>
      expect(result.current.shops).toHaveLength(shops.length),
    );
    result.current.shops!.forEach((shop, index) => {
      expect(shop.id).toBe(shops[index].id);
      expect(shop.coverPhotoUrl).toBe(index % 3 === 0 ? good : undefined);
      expect(shop.coverThumbUrl).toBe(index % 3 === 1 ? good : undefined);
    });
  });

  it("loads shops and derives their status from the API dates", async () => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({
          shops: [
            apiShop({ name: "closed", closedAt: "2000-01-01", eaten: true }),
            apiShop({
              id: "00000000-0000-4000-8000-0000000000a2",
              name: "bad date",
              openedAt: "2025-02-30",
            }),
          ],
        }),
      ),
    );

    const { result } = renderHookWithProviders(() => useShops());

    await waitFor(() => expect(result.current.shops).toHaveLength(2));
    const [closed, badDate] = result.current.shops!;
    expect(closed).toMatchObject({
      lifecycleStatus: "closed",
      recencyStatus: "regular",
      eatenStatus: "eaten",
    });
    expect(badDate.openedAtDate).toBeNull();
    expect(badDate.lifecycleStatus).toBe("open");
  });

  it.each([
    { shops: undefined },
    { shops: [null] },
    { shops: [apiShop({}), apiShop({})] },
    { shops: [{ ...apiShop({}), id: null }] },
    { shops: [{ ...apiShop({}), id: "invalid" }] },
    { shops: [{ ...apiShop({}), lat: 91 }] },
    { shops: [{ ...apiShop({}), tags: [null] }] },
    { shops: [{ ...apiShop({}), links: [null] }] },
    ...[
      [{ type: "", url: "https://a.example/" }],
      [{ type: 5, url: "https://a.example/" }],
      [{ type: "other", url: null }],
      [{ type: "official", url: "https://a.example/" + "a".repeat(2031) }],
      [{ type: "other", url: "https://a.example/", label: "麺".repeat(101) }],
      Array(11).fill({ type: "other", url: "https://a.example/" }),
    ].map((links) => ({ shops: [{ ...apiShop({}), links }] })),
    { shops: [{ ...apiShop({}), mealRecordCount: -1 }] },
    { shops: [apiShop({ mealRecordCount: 2_147_483_648 })] },
    ...[0, 6, 1.5, 2_147_483_648].map((week) => ({
      shops: [
        apiShop({
          businessHours: {
            kind: "weekly",
            days: [
              {
                day: "sun",
                periods: [{ opensAt: "11:00", closesAt: "15:00" }],
                closedWeeks: [week],
              },
            ],
          },
        }),
      ],
    })),
    { shops: [apiShop({ tags: [makeTag({ sortOrder: -2_147_483_649 })] })] },
    {
      shops: [
        apiShop({
          nearestStation: { name: "新宿", distanceMeters: Number.MAX_VALUE },
        }),
      ],
    },
    { shops: [{ ...apiShop({}), rate: 101 }] },
    { shops: [{ ...apiShop({}), wishLevel: " " }] },
    { shops: [{ ...apiShop({}), wishLevel: false }] },
    { shops: [{ ...apiShop({}), wishLevel: null }] },
    { shops: [{ ...apiShop({}), representativeMealRecordId: "not-an-id" }] },
    { shops: [{ ...apiShop({}), favorite: "false" }] },
    { shops: [{ ...apiShop({}), eaten: 0 }] },
    { shops: [{ ...apiShop({}), publicNote: {} }] },
    { shops: [{ ...apiShop({}), nearestStation: {} }] },
    { shops: [{ ...apiShop({}), temporaryClosure: [] }] },
    { shops: [{ ...apiShop({}), name: {} }] },
    {
      shops: [
        {
          ...apiShop({}),
          businessHours: {
            kind: "weekly",
            days: [{ day: "sun", periods: [null] }],
          },
        },
      ],
    },
  ])("keeps malformed shop lists out of the cache (%#)", async (body) => {
    server.use(http.get("/api/v1/shops", () => HttpResponse.json(body)));
    const { result } = renderHookWithProviders(() =>
      useShops({ shouldRetryOnError: false }),
    );
    await waitFor(() => expect(result.current.isValidating).toBe(false));
    expect(result.current.error?.status).toBe(200);
    expect(result.current.shops).toBeUndefined();
  });

  it.each([
    { type: "tiktok", url: "https://more.example/menu" },
    { type: "other", url: "https:menu" },
    { type: "other", url: "file:///tmp/menu" },
  ])(
    "keeps the catalog readable without confirming an unsupported link (%j)",
    async (link) => {
      const known = { type: "official", url: "https://shop.example/" };
      const shop = { ...apiShop({}), links: [known, link] };
      const other = makeShop({ name: "別の店" });
      server.use(
        http.get("/api/v1/shops", () =>
          HttpResponse.json({ shops: [shop, other] }),
        ),
        http.put("/api/v1/auth/shops/:id", () => HttpResponse.json(shop)),
        http.post("/api/v1/auth/shops", () => HttpResponse.json(shop)),
      );

      const shops = await fetchShops();
      expect(shops.map((item) => item.id)).toEqual([shop.id, other.id]);
      expect(shops[0].links).toEqual([known, link]);
      expect((await putShop(shop.id, addCommand)).ok).toBe(true);
      expect(
        await putShop(shop.id, { ...addCommand, links: [] }),
      ).toMatchObject({
        ok: false,
        error: { status: 200 },
      });
      const { result } = renderHookWithProviders(() => useShops());
      await waitFor(() => expect(result.current.shops).toHaveLength(2));
      expect(await result.current.addShop(addCommand)).toMatchObject({
        ok: false,
        error: { status: 200 },
      });
      expect(result.current.shops).toHaveLength(2);
    },
  );

  it.each(["unknown", "constructor"])(
    "keeps an unknown wish level %s distinct from an unset one",
    async (wishLevel) => {
      const shop = { ...apiShop({}), wishLevel };
      const unset = makeShop({ eaten: false });
      server.use(
        http.get("/api/v1/shops", () =>
          HttpResponse.json({ shops: [shop, unset] }),
        ),
        http.put("/api/v1/auth/shops/:id", () => HttpResponse.json(shop)),
        http.post("/api/v1/auth/shops", () => HttpResponse.json(shop)),
      );

      const [future, regular] = await fetchShops();
      expect(future.id).toBe(shop.id);
      expect(shopStatusLabel(future)).toBe("気になる");
      expect(matchesWishLevels(future, [])).toBe(true);
      expect(matchesWishLevels(future, ["low", "medium", "high"])).toBe(false);
      expect(matchesWishLevels(regular, ["medium"])).toBe(true);

      expect((await putShop(shop.id, addCommand)).ok).toBe(true);
      const save = await putShop(shop.id, { ...addCommand, wishLevel: "low" });
      expect(save).toMatchObject({ ok: false, error: { status: 200 } });
      const { result } = renderHookWithProviders(() => useShops());
      await waitFor(() => expect(result.current.shops).toHaveLength(2));
      expect(await result.current.addShop(addCommand)).toMatchObject({
        ok: false,
        error: { status: 200 },
      });
      expect(result.current.shops).toHaveLength(2);
    },
  );

  it("accepts a shop link at both Unicode limits on reads and updates", async () => {
    const prefix = "https://a.example/";
    const links = [
      {
        type: "official" as const,
        url: prefix + "𠮷".repeat(2048 - prefix.length),
        label: "🍜".repeat(100),
      },
    ];
    const shop = apiShop({ links });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
      http.put(`/api/v1/auth/shops/${shop.id}`, () => HttpResponse.json(shop)),
    );
    expect((await fetchShops())[0].links).toEqual(links);
    expect((await putShop(shop.id, { ...addCommand, links })).ok).toBe(true);
  });

  it("loads a full list of links at the server's length limits", async () => {
    const links = Array.from({ length: 10 }, (_, index) => ({
      type: "official" as const,
      url: "https://a.example/" + "麺".repeat(2029) + index,
      label: "店".repeat(100),
    }));
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [apiShop({ links })] }),
      ),
    );
    expect((await fetchShops())[0].links).toEqual(links);
  });

  it("accepts a weekly schedule, public links, and shops from before the links field", async () => {
    const weekly = makeShop({
      name: "weekly",
      links: [{ type: "official", url: "https://shop.example/menu" }],
      businessHours: {
        kind: "weekly",
        days: [
          {
            day: "sun",
            periods: [{ opensAt: "11:00", closesAt: "15:00" }],
            closedWeeks: [1, 3],
          },
        ],
      },
    });
    const legacy = { ...makeShop({ name: "legacy" }), links: undefined };
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [weekly, legacy] }),
      ),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(2));
    expect(result.current.shops?.[0].businessHours).toEqual(
      weekly.businessHours,
    );
    expect(result.current.shops?.[0].links).toEqual(weekly.links);
    expect(result.current.shops?.[1].links).toBeUndefined();
  });

  it("exposes only unambiguous map rows without confirming an incomplete list", async () => {
    const original = apiShop({ name: "見分けられない店舗" });
    const good = makeShop({ name: "表示できる店舗" });
    const invalid = { ...makeShop(), category: "new-style" };
    const second = makeShop({ name: "もう1件" });
    let response: unknown[] = [
      null,
      original,
      good,
      invalid,
      { ...original, id: original.id.toUpperCase(), lat: 91 },
      second,
    ];
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: response })),
    );
    await expect(fetchShops()).rejects.toMatchObject({
      status: 200,
      invalidResponse: true,
    });
    const { result } = renderHookWithProviders(() => {
      const { error, shops, partialShops, mutate } = useShops({
        shouldRetryOnError: false,
      });
      return { error, shops, partialShops, mutate };
    });
    await waitFor(() => expect(result.current.error?.status).toBe(200));
    expect(result.current.shops).toBeUndefined();
    expect(result.current.partialShops?.map((row) => row.id)).toEqual([
      good.id,
      second.id,
    ]);

    response = [original, good, second];
    await act(async () => {
      await result.current.mutate();
    });
    expect(result.current.shops?.map((row) => row.id)).toEqual([
      original.id,
      good.id,
      second.id,
    ]);
    expect(result.current.partialShops).toBeUndefined();

    response = [good, null];
    await act(async () => {
      await result.current.mutate();
    });
    expect(result.current.error?.invalidResponse).toBe(true);
    expect(result.current.shops).toHaveLength(3);
    expect(result.current.partialShops).toBeUndefined();
  });

  it.each([206, 500])(
    "never offers a partial map from a %i response",
    async (status) => {
      server.use(
        http.get("/api/v1/shops", () =>
          HttpResponse.json({ shops: [makeShop(), null] }, { status }),
        ),
      );
      const { result } = renderHookWithProviders(() =>
        useShops({ shouldRetryOnError: false }),
      );
      await waitFor(() => expect(result.current.error?.status).toBe(status));
      expect(result.current.shops).toBeUndefined();
      expect(result.current.partialShops).toBeUndefined();
    },
  );

  it("retains the full list after a partial HTTP response", async () => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [apiShop({ name: "original" })] }),
      ),
    );
    const { result } = renderHookWithProviders(() => {
      const { error, shops, mutate } = useShops({ shouldRetryOnError: false });
      return { error, shops, mutate };
    });
    await waitFor(() => expect(result.current.shops).toHaveLength(1));
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [] }, { status: 206 }),
      ),
    );
    await act(async () => {
      await result.current.mutate();
    });
    expect(result.current.error?.status).toBe(206);
    expect(result.current.shops?.[0].name).toBe("original");
  });

  it("exposes the load error instead of shops when the request fails", async () => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );

    const { result } = renderHookWithProviders(() =>
      useShops({ shouldRetryOnError: false }),
    );

    await waitFor(() =>
      expect(result.current.error).toMatchObject({ status: 500 }),
    );
    expect(result.current.isValidating).toBe(false);
    expect(result.current.shops).toBeUndefined();
  });

  it("toasts a failed revalidation while keeping the stale shops", async () => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [apiShop({ name: "stale" })] }),
      ),
    );
    const { result } = renderHookWithProviders(() =>
      useShops({ shouldRetryOnError: false }),
    );
    await waitFor(() => expect(result.current.shops).toHaveLength(1));

    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );
    await act(async () => {
      await result.current.mutate();
    });

    expect(
      await screen.findByText("店舗一覧を読み込めませんでした"),
    ).toBeInTheDocument();
    expect(result.current.shops?.map((shop) => shop.name)).toEqual(["stale"]);
  });

  it("appends an added shop to the cached list", async () => {
    let received: unknown;
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [apiShop({ name: "existing" })] }),
      ),
      http.post("/api/v1/auth/shops", async ({ request }) => {
        received = await request.json();
        return HttpResponse.json(
          apiShop({
            id: "00000000-0000-4000-8000-0000000000b2",
            name: "新しい店",
            category: "udon",
          }),
        );
      }),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));

    let outcome: Awaited<ReturnType<typeof result.current.addShop>>;
    await act(async () => {
      outcome = await result.current.addShop(addCommand);
    });

    expect(received).toEqual(addCommand);
    expect(outcome!.ok).toBe(true);
    expect(result.current.shops?.map((shop) => shop.name)).toEqual([
      "existing",
      "新しい店",
    ]);
  });

  it("keeps a single copy if a revalidation already returned the new shop", async () => {
    const added = apiShop({ name: "saved" });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [added] })),
      http.post("/api/v1/auth/shops", () => HttpResponse.json(added)),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));
    await act(async () => {
      const response = await result.current.addShop(addCommand);
      expect(response.ok).toBe(true);
    });
    expect(result.current.shops?.map((shop) => shop.id)).toEqual([added.id]);
  });

  it("keeps the shop and HTTP status after unreadable write responses", async () => {
    const shop = apiShop({ name: "kept" });
    const path = `/api/v1/auth/shops/${shop.id}`;
    const partial = () => new HttpResponse('{"unfinished":', { status: 206 });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
      http.put(`${path}/rate`, partial),
      http.put(`${path}/representative-meal-record`, partial),
      http.delete(path, partial),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));

    await act(async () => {
      for (const response of [
        await result.current.setShopRate(shop.id, 90),
        await result.current.setRepresentativeMealRecord(shop.id),
        await result.current.deleteShop(shop.id),
      ]) {
        expect(response).toMatchObject({
          ok: false,
          error: { status: 206, invalidResponse: true },
        });
      }
    });
    expect(result.current.shops).toMatchObject([
      { id: shop.id, name: shop.name },
    ]);
  });

  it("removes a deleted shop from the cached list", async () => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({
          shops: [
            apiShop({ name: "kept" }),
            apiShop({
              id: "00000000-0000-4000-8000-0000000000c3",
              name: "deleted",
            }),
          ],
        }),
      ),
      http.delete(
        "/api/v1/auth/shops/00000000-0000-4000-8000-0000000000c3",
        () => new HttpResponse(null, { status: 204 }),
      ),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(2));

    let outcome: Awaited<ReturnType<typeof result.current.deleteShop>>;
    await act(async () => {
      outcome = await result.current.deleteShop(
        "00000000-0000-4000-8000-0000000000c3",
      );
    });

    expect(outcome!.ok).toBe(true);
    expect(result.current.shops?.map((shop) => shop.name)).toEqual(["kept"]);
  });

  it("replaces the cached shop with the PUT response without refetching", async () => {
    let gets = 0;
    server.use(
      http.get("/api/v1/shops", () => {
        gets++;
        return HttpResponse.json({
          shops: [apiShop({ name: "before", googlePlaceId: "place-1" })],
        });
      }),
      http.put("/api/v1/auth/shops/00000000-0000-4000-8000-0000000000a1", () =>
        HttpResponse.json(
          apiShop({
            name: "after",
            googlePlaceId: undefined,
            links: [
              { type: "other", label: "本店", url: "https://b.example/" },
            ],
            closedAt: "2000-01-01",
          }),
        ),
      ),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));
    expect(gets).toBe(1);

    await act(async () => {
      await result.current.updateShop(
        "00000000-0000-4000-8000-0000000000a1",
        addCommand,
      );
    });

    expect(gets).toBe(1);
    expect(result.current.shops?.[0]).toMatchObject({
      name: "after",
      links: [{ type: "other", label: "本店", url: "https://b.example/" }],
      lifecycleStatus: "closed",
    });
    expect(result.current.shops?.[0].googlePlaceId).toBeUndefined();
  });

  it("keeps mismatched updates and malformed additions out of the cache", async () => {
    const shop = apiShop({ name: "original" });
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
      http.put("/api/v1/auth/shops/:id", () =>
        HttpResponse.json(makeShop({ name: "other" })),
      ),
      http.post("/api/v1/auth/shops", () =>
        HttpResponse.json({ ...shop, tags: [null] }),
      ),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));
    await act(async () => {
      const put = await result.current.updateShop(shop.id, addCommand);
      expect(!put.ok && put.error.status).toBe(200);
      const post = await result.current.addShop(addCommand);
      expect(!post.ok && post.error.status).toBe(200);
    });
    expect(result.current.shops?.map((row) => row.name)).toEqual(["original"]);
  });

  it("distinguishes an empty legacy PUT body from damaged shop confirmations", async () => {
    const shop = apiShop({ name: "元の店" });
    let reads = 0;
    server.use(
      http.get("/api/v1/shops", () => {
        reads++;
        return HttpResponse.json({ shops: [shop] });
      }),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));
    for (const reply of [
      (id: string) => damagedJson(apiShop({ id, name: "新しい@店" })),
      () => HttpResponse.text('{"name":'),
      () => HttpResponse.json(null),
    ]) {
      server.use(
        http.put("/api/v1/auth/shops/:id", () => reply(shop.id)),
        http.post("/api/v1/auth/shops", () => reply(crypto.randomUUID())),
      );
      await act(async () => {
        for (const outcome of [
          await result.current.updateShop(shop.id, addCommand),
          await result.current.addShop(addCommand),
        ]) {
          expect(outcome).toMatchObject({
            ok: false,
            error: { status: 200, invalidResponse: true },
          });
        }
      });
      expect(result.current.shops?.map(({ name }) => name)).toEqual(["元の店"]);
      expect(reads).toBe(1);
    }
  });

  it("revalidates shops when PUT returns an empty 200 body", async () => {
    let gets = 0;
    server.use(
      http.get("/api/v1/shops", () => {
        gets++;
        return HttpResponse.json({
          shops: [apiShop({ name: gets === 1 ? "before" : "after-reload" })],
        });
      }),
      http.put(
        "/api/v1/auth/shops/00000000-0000-4000-8000-0000000000a1",
        () => new HttpResponse(null, { status: 200 }),
      ),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));

    await act(async () => {
      await result.current.updateShop(
        "00000000-0000-4000-8000-0000000000a1",
        addCommand,
      );
    });

    expect(gets).toBe(2);
    expect(result.current.shops?.[0].name).toBe("after-reload");
  });

  it.each([401, 403, 500])(
    "retains a shop when a %i response claims it is gone",
    async (status) => {
      const shop = apiShop({ name: "kept" });
      const path = `/api/v1/auth/shops/${shop.id}`;
      const reject = () => HttpResponse.json({ type: "not_found" }, { status });
      server.use(
        http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
        http.put(path, reject),
        http.delete(path, reject),
      );
      const { result } = renderHookWithProviders(() => useShops());
      await waitFor(() => expect(result.current.shops).toHaveLength(1));

      await act(async () => {
        expect(
          await result.current.updateShop(shop.id, addCommand),
        ).toMatchObject({ ok: false, error: { status } });
      });
      expect(result.current.shops).toMatchObject([
        { id: shop.id, name: shop.name },
      ]);
      await act(async () => {
        expect(await result.current.deleteShop(shop.id)).toMatchObject({
          ok: false,
          error: { status },
        });
      });
      expect(result.current.shops).toMatchObject([
        { id: shop.id, name: shop.name },
      ]);
    },
  );

  it.each([
    { status: 202, type: "not_found", ok: false },
    { status: 404, type: "internal_error", ok: false },
    { status: 404, type: "not_found", ok: true },
  ])(
    "requires confirmation before dropping a deleted shop ($status, $type)",
    async ({ status, type, ok }) => {
      const shop = apiShop({ name: "kept" });
      server.use(
        http.get("/api/v1/shops", () => HttpResponse.json({ shops: [shop] })),
        http.delete(`/api/v1/auth/shops/${shop.id}`, () =>
          HttpResponse.json({ type }, { status }),
        ),
      );
      const { result } = renderHookWithProviders(() => useShops());
      await waitFor(() => expect(result.current.shops).toHaveLength(1));
      await act(async () => {
        expect((await result.current.deleteShop(shop.id)).ok).toBe(ok);
      });
      expect(result.current.shops).toHaveLength(ok ? 0 : 1);
    },
  );

  it("drops a shop that the update reports as not found", async () => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [apiShop({ name: "gone" })] }),
      ),
      http.put("/api/v1/auth/shops/00000000-0000-4000-8000-0000000000a1", () =>
        HttpResponse.json({ type: "not_found" }, { status: 404 }),
      ),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));

    let outcome: Awaited<ReturnType<typeof result.current.updateShop>>;
    await act(async () => {
      outcome = await result.current.updateShop(
        "00000000-0000-4000-8000-0000000000a1",
        { ...addCommand, eaten: false, rate: 0 },
      );
    });

    expect(outcome!).toMatchObject({ ok: false, error: { type: "not_found" } });
    expect(result.current.shops).toEqual([]);
  });

  it("reports a non-OK response with an empty body as an error", async () => {
    server.use(
      http.get("/api/v1/shops", () =>
        HttpResponse.json({ shops: [apiShop({ name: "kept" })] }),
      ),
      http.delete(
        "/api/v1/auth/shops/00000000-0000-4000-8000-0000000000a1",
        () => new HttpResponse(null, { status: 500 }),
      ),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toHaveLength(1));

    const outcome = await result.current.deleteShop(
      "00000000-0000-4000-8000-0000000000a1",
    );

    expect(outcome).toMatchObject({ ok: false, error: { status: 500 } });
    expect(result.current.shops).toHaveLength(1);
  });

  it("returns field errors from a rejected add without throwing", async () => {
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [] })),
      http.post("/api/v1/auth/shops", () =>
        HttpResponse.json(
          {
            type: "invalid_request",
            fieldErrors: [{ field: "name", type: "required" }],
          },
          { status: 400 },
        ),
      ),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toEqual([]));

    const outcome = await result.current.addShop(addCommand);

    expect(outcome).toMatchObject({
      ok: false,
      error: {
        status: 400,
        type: "invalid_request",
        body: { fieldErrors: [{ field: "name", type: "required" }] },
      },
    });
  });

  it("reports a network failure on add as a status 0 error", async () => {
    server.use(
      http.get("/api/v1/shops", () => HttpResponse.json({ shops: [] })),
      http.post("/api/v1/auth/shops", () => HttpResponse.error()),
    );
    const { result } = renderHookWithProviders(() => useShops());
    await waitFor(() => expect(result.current.shops).toEqual([]));

    const outcome = await result.current.addShop(addCommand);

    expect(!outcome.ok && outcome.error.status).toBe(0);
  });
});

describe("useTags", () => {
  it("toasts a failed load and exposes no tags", async () => {
    server.use(
      http.get("/api/v1/tags", () =>
        HttpResponse.json({ type: "internal_error" }, { status: 500 }),
      ),
    );

    const { result } = renderHookWithProviders(() =>
      useTags({ shouldRetryOnError: false }),
    );

    expect(
      await screen.findByText("タグ一覧を読み込めませんでした"),
    ).toBeInTheDocument();
    expect(result.current.tags).toBeUndefined();
  });

  it.each([
    [makeTag(), makeTag()],
    [makeTag({ label: " " })],
    [makeTag({ slug: "" })],
    [makeTag({ color: "" })],
    [makeTag({ sortOrder: 2_147_483_648 })],
    [makeTag({ sortOrder: -2_147_483_649 })],
    [makeTag({ sortOrder: 1.5 })],
  ])(
    "rejects duplicate slugs and unusable tag fields (%#)",
    async (...tags) => {
      const cached = makeTag();
      server.use(
        http.get("/api/v1/tags", () => HttpResponse.json({ tags: [cached] })),
      );
      const { result } = renderHookWithProviders(() => useTags());
      await waitFor(() => expect(result.current.tags).toEqual([cached]));
      server.use(http.get("/api/v1/tags", () => HttpResponse.json({ tags })));
      await act(async () => {
        await result.current.mutate();
      });
      expect(
        await screen.findByText("タグ一覧を読み込めませんでした"),
      ).toBeInTheDocument();
      expect(result.current.tags).toEqual([cached]);
    },
  );

  it("confirms the full tag set by slug and ID, allowing a new ID and server order", async () => {
    const cached = makeTag();
    const updated = { ...cached, slug: "new-slug" };
    const added = makeTag({ slug: "shio", label: "塩" });
    const submitted = [updated, { ...added, id: undefined }];
    server.use(
      http.get("/api/v1/tags", () => HttpResponse.json({ tags: [cached] })),
    );
    const { result } = renderHookWithProviders(() => useTags());
    await waitFor(() => expect(result.current.tags).toEqual([cached]));
    for (const tags of [
      [],
      [updated],
      [cached, added],
      [
        { ...updated, id: added.id },
        { ...added, id: cached.id },
      ],
      [{ ...updated, label: "stale" }, added],
      [updated, { ...added, sortOrder: added.sortOrder + 1 }],
    ]) {
      server.use(
        http.put("/api/v1/auth/tags", () => HttpResponse.json({ tags })),
      );
      await act(async () => {
        expect(await result.current.saveTags(submitted)).toMatchObject({
          ok: false,
          error: { status: 200 },
        });
      });
      expect(result.current.tags).toEqual([cached]);
    }
    const saved = [added, updated];
    server.use(
      http.put("/api/v1/auth/tags", () => HttpResponse.json({ tags: saved })),
    );
    await act(async () => {
      expect(await result.current.saveTags(submitted)).toEqual({
        ok: true,
        data: saved,
      });
    });
    expect(result.current.tags).toEqual(saved);
  });

  it("keeps the cached tags if the saved list is unreadable", async () => {
    const tag = makeTag();
    server.use(
      http.get("/api/v1/tags", () => HttpResponse.json({ tags: [tag] })),
      http.put("/api/v1/auth/tags", () => HttpResponse.json({ tags: [null] })),
    );
    const { result } = renderHookWithProviders(() => useTags());
    await waitFor(() => expect(result.current.tags).toEqual([tag]));
    await act(async () => {
      const saved = await result.current.saveTags([tag]);
      expect(!saved.ok && saved.error.status).toBe(200);
    });
    expect(result.current.tags).toEqual([tag]);
  });

  it("returns a rejected save as an error and keeps the cached tags", async () => {
    const tag = makeTag({ label: "醤油" });
    server.use(
      http.get("/api/v1/tags", () => HttpResponse.json({ tags: [tag] })),
      http.put("/api/v1/auth/tags", () =>
        HttpResponse.json({ type: "permission_denied" }, { status: 403 }),
      ),
    );
    const { result } = renderHookWithProviders(() => useTags());
    await waitFor(() => expect(result.current.tags).toEqual([tag]));

    let outcome: Awaited<ReturnType<typeof result.current.saveTags>>;
    await act(async () => {
      outcome = await result.current.saveTags([]);
    });

    expect(outcome!).toMatchObject({
      ok: false,
      error: { status: 403, type: "permission_denied" },
    });
    expect(result.current.tags).toEqual([tag]);
  });
});

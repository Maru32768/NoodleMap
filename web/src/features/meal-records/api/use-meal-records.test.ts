import {
  MealRecord,
  mealRecordInputOf,
  postMealRecord,
  putMealRecord,
} from "@/features/meal-records/api/use-meal-records.ts";
import { server } from "@/test/server.ts";
import { http, HttpResponse } from "msw";
import { describe, expect, it } from "vitest";

const shopA = crypto.randomUUID();
const shopB = crypto.randomUUID();

// What the server received, as JSON.
function capturePut(response: MealRecord) {
  const bodies: unknown[] = [];
  server.use(
    http.put("/api/v1/auth/meal-records/:mealRecordId", async ({ request }) => {
      bodies.push(await request.json());
      return HttpResponse.json(response);
    }),
  );
  return bodies;
}

describe("published meal confirmations", () => {
  const target = {
    shopIds: [shopA.toUpperCase(), shopB],
    venueName: " 祭り　",
    eatenOn: "2026-10-01",
  };
  const record: MealRecord = {
    id: crypto.randomUUID(),
    shops: [
      { id: shopA, name: "A" },
      { id: shopB, name: "B" },
    ],
    eatenOn: target.eatenOn,
    venue: { id: crypto.randomUUID(), name: "祭り" },
    menuItems: [],
    images: [],
  };
  const photo = {
    id: crypto.randomUUID(),
    url: "https://img.example/a.jpg",
    width: 320,
    height: 240,
  };

  it("does not confirm a different shop selection, venue or meal date", async () => {
    for (const response of [
      { ...record, shops: record.shops.slice(0, 1) },
      { ...record, shops: record.shops.toReversed() },
      {
        ...record,
        shops: [record.shops[0], { id: crypto.randomUUID(), name: "B" }],
      },
      { ...record, venue: undefined },
      { ...record, venue: { ...record.venue, name: "別会場" } },
      { ...record, eatenOn: "2026-10-02" },
    ]) {
      server.use(
        http.post("/api/v1/auth/meal-records", () =>
          HttpResponse.json(response),
        ),
        http.put("/api/v1/auth/meal-records/:id", () =>
          HttpResponse.json(response),
        ),
      );
      for (const outcome of [
        await postMealRecord(target),
        await putMealRecord(record.id, target),
      ]) {
        expect(outcome).toMatchObject({
          ok: false,
          error: { status: 200, invalidResponse: true },
        });
      }
    }
  });

  it("accepts a normalized destination and existing images only on edits", async () => {
    const existing = { ...record, images: [photo] };
    server.use(
      http.post("/api/v1/auth/meal-records", () => HttpResponse.json(record)),
      http.put("/api/v1/auth/meal-records/:id", () =>
        HttpResponse.json(existing),
      ),
    );
    expect(await postMealRecord(target)).toEqual({ ok: true, data: record });
    for (const separator of ["\u001c", "\u001d", "\u001e", "\u001f"]) {
      const input = {
        ...target,
        venueName: `${separator} 祭り\u3000${separator}`,
      };
      expect(await postMealRecord(input)).toEqual({ ok: true, data: record });
    }
    expect(await putMealRecord(record.id.toUpperCase(), target)).toEqual({
      ok: true,
      data: existing,
    });
    server.use(
      http.post("/api/v1/auth/meal-records", () => HttpResponse.json(existing)),
    );
    expect(await postMealRecord(target)).toMatchObject({
      ok: false,
      error: { invalidResponse: true },
    });
  });
});

describe("mealRecordInputOf", () => {
  it("sends every field of the meal record back through a PUT", async () => {
    const mealRecord: MealRecord = {
      id: "00000000-0000-4000-8000-0000000000a1",
      eatenOn: "2023-04-01",
      shops: [
        { id: shopA, name: "A" },
        { id: shopB, name: "B" },
      ],
      menuItems: [
        { name: "特製中華そば", isLimited: true, price: 1200 },
        { name: "味玉", isLimited: false },
      ],
      totalPrice: 1200,
      rate: 85,
      venue: { id: crypto.randomUUID(), name: "ラーメン博" },
      publicNote: "公開メモ",
      privateNote: "自分用メモ",
      images: [
        {
          id: "00000000-0000-4000-8000-0000000000b1",
          url: "https://example.com/a.jpg",
          width: 640,
          height: 480,
        },
      ],
    };
    const bodies = capturePut(mealRecord);

    await putMealRecord(mealRecord.id, mealRecordInputOf(mealRecord));

    expect(bodies).toEqual([
      {
        shopIds: [shopA, shopB],
        eatenOn: "2023-04-01",
        menuItems: [
          { name: "特製中華そば", isLimited: true, price: 1200 },
          { name: "味玉", isLimited: false },
        ],
        rate: 85,
        venueName: "ラーメン博",
        publicNote: "公開メモ",
        privateNote: "自分用メモ",
      },
    ]);
  });

  it("leaves out what a dateless, unrated meal record does not have", async () => {
    const mealRecord: MealRecord = {
      id: "00000000-0000-4000-8000-0000000000a2",
      shops: [
        { id: shopA, name: "A" },
        { id: shopB, name: "B" },
      ],
      menuItems: [],
      images: [],
    };
    const bodies = capturePut(mealRecord);

    await putMealRecord(mealRecord.id, mealRecordInputOf(mealRecord));

    expect(bodies).toEqual([{ shopIds: [shopA, shopB], menuItems: [] }]);
  });
});

import type { MealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import {
  collectMealRecordShops,
  computeShopsMapViewport,
  filterMealRecords,
  JAPAN_MAP_CENTER,
  JAPAN_MAP_ZOOM,
  JAPAN_OVERVIEW_BOUNDS,
  parseMealSearchTokens,
} from "@/features/meal-records/filter-meal-records.ts";
import { makeShop } from "@/test/fixtures.ts";
import { describe, expect, it } from "vitest";

const ramen = makeShop({
  id: "shop-ramen",
  name: "煮干しらーめん 一心",
  nameKana: "にぼしらーめんいっしん",
  category: "ramen",
  lat: 35.69,
  lng: 139.7,
  address: "東京都新宿区西新宿1-1-1",
  nearestStation: { name: "新宿", distanceMeters: 180 },
});

const udon = makeShop({
  id: "shop-udon",
  name: "讃岐うどん 麦の郷",
  nameKana: "さぬきうどんむぎのさと",
  category: "udon",
  lat: 35.66,
  lng: 139.74,
  address: "東京都港区新橋2-2-2",
  nearestStation: { name: "新橋", distanceMeters: 240 },
});

const shopById = new Map([
  [ramen.id, ramen],
  [udon.id, udon],
]);

const records: MealRecord[] = [
  {
    id: "rec-1",
    shops: [{ id: ramen.id, name: ramen.name }],
    eatenOn: "2026-03-10",
    menuItems: [
      { name: "特製煮干しそば", isLimited: false, price: 1200 },
      { name: "和え玉", isLimited: false, price: 300 },
    ],
    publicNote: "セメント系の濃厚スープ",
    privateNote: "平日の開店直後は並びなし",
    images: [],
  },
  {
    id: "rec-2",
    shops: [{ id: udon.id, name: udon.name }],
    eatenOn: "2026-03-01",
    menuItems: [{ name: "ぶっかけ冷", isLimited: false, price: 680 }],
    publicNote: "コシが強い",
    images: [],
  },
  {
    id: "rec-3",
    shops: [],
    venue: { id: "venue-1", name: "大つけ麺博" },
    eatenOn: "2026-02-15",
    menuItems: [{ name: "限定味噌つけ麺", isLimited: true, price: 1000 }],
    publicNote: "イベント限定の濃厚味噌",
    images: [],
  },
];

const baseCriteria = {
  category: "all" as const,
  venueId: "",
  from: "",
  to: "",
  query: "",
  order: "desc" as const,
};

describe("parseMealSearchTokens", () => {
  it("normalizes katakana, full-width spaces, and ASCII case", () => {
    // \uFF2E..\uFF29: full-width ASCII "NIBOSHI" to verify NFKC folding.
    expect(
      parseMealSearchTokens("\u3000ラーメン\u3000\uFF2E\uFF29\uFF22\uFF2F\uFF33\uFF28\uFF29 "),
    ).toEqual(["らーめん", "niboshi"]);
  });
});

describe("filterMealRecords", () => {
  it("matches menu item names, public notes, private notes, venues, and shop kana/station", () => {
    expect(
      filterMealRecords(records, { ...baseCriteria, query: "和え玉" }, shopById).map(
        (r) => r.id,
      ),
    ).toEqual(["rec-1"]);

    expect(
      filterMealRecords(records, { ...baseCriteria, query: "ｾﾒﾝﾄ" }, shopById).map(
        (r) => r.id,
      ),
    ).toEqual(["rec-1"]);

    expect(
      filterMealRecords(
        records,
        { ...baseCriteria, query: "並びなし" },
        shopById,
      ).map((r) => r.id),
    ).toEqual(["rec-1"]);

    expect(
      filterMealRecords(
        records,
        { ...baseCriteria, query: "つけ麺博 味噌" },
        shopById,
      ).map((r) => r.id),
    ).toEqual(["rec-3"]);

    expect(
      filterMealRecords(
        records,
        { ...baseCriteria, query: "新宿駅 濃厚" },
        shopById,
      ).map((r) => r.id),
    ).toEqual(["rec-1"]);

    expect(
      filterMealRecords(
        records,
        { ...baseCriteria, query: "さぬき コシ" },
        shopById,
      ).map((r) => r.id),
    ).toEqual(["rec-2"]);
  });

  it("still matches shop name, menu, venue, and notes when shopById is unavailable", () => {
    expect(
      filterMealRecords(
        records,
        { ...baseCriteria, query: "一心 煮干し" },
        undefined,
      ).map((r) => r.id),
    ).toEqual(["rec-1"]);
  });

  it("filters by shopId together with other criteria", () => {
    expect(
      filterMealRecords(
        records,
        { ...baseCriteria, shopId: udon.id },
        shopById,
      ).map((r) => r.id),
    ).toEqual(["rec-2"]);
  });
});

describe("collectMealRecordShops", () => {
  it("collects unique shops in first-seen order and counts venue-only records", () => {
    const repeated = [records[0], { ...records[0], id: "rec-4" }, records[1], records[2]];
    const summary = collectMealRecordShops(repeated, shopById);
    expect(summary.shops.map((s) => s.id)).toEqual([ramen.id, udon.id]);
    expect(summary.venueOnlyCount).toBe(1);
  });
});

describe("computeShopsMapViewport", () => {
  it("computes center and bounds for empty, single, and multiple shops", () => {
    expect(computeShopsMapViewport([]).bounds).toBeNull();
    const single = computeShopsMapViewport([ramen]);
    expect(single.center).toEqual([ramen.lat, ramen.lng]);
    expect(single.zoom).toBe(14);

    const multi = computeShopsMapViewport([ramen, udon]);
    expect(multi.bounds).toEqual({
      north: ramen.lat,
      south: udon.lat,
      east: udon.lng,
      west: ramen.lng,
    });
    expect(multi.center[0]).toBeCloseTo((ramen.lat + udon.lat) / 2);
    expect(multi.center[1]).toBeCloseTo((ramen.lng + udon.lng) / 2);

    const overseas = makeShop({
      id: "shop-us",
      name: "Pickerel",
      lat: 41.82,
      lng: -71.43,
    });
    const wide = computeShopsMapViewport([ramen, overseas]);
    expect(wide.center).toEqual(JAPAN_MAP_CENTER);
    expect(wide.zoom).toBe(JAPAN_MAP_ZOOM);
    expect(wide.bounds).toEqual(JAPAN_OVERVIEW_BOUNDS);
  });
});

import type { MealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import {
  buildMenuSuggestions,
  buildPreferredVenueNames,
  filterSuggestionsByQuery,
} from "@/features/meal-records/menu-suggestions.ts";
import { describe, expect, it } from "vitest";

function makeRecord(
  overrides: Partial<MealRecord> & { id: string },
): MealRecord {
  return {
    shops: [{ id: "shop-a", name: "店A" }],
    menuItems: [],
    images: [],
    ...overrides,
  };
}

describe("buildMenuSuggestions", () => {
  it("orders regular menus before limited, then by visit count and recency, keeping latest recorded price", () => {
    const records: MealRecord[] = [
      makeRecord({
        id: "r3",
        eatenOn: "2026-06-01",
        menuItems: [
          { name: "冷やし煮干し", isLimited: true, price: 1100 },
          { name: "特製中華そば", isLimited: false },
        ],
      }),
      makeRecord({
        id: "r2",
        eatenOn: "2026-05-01",
        menuItems: [
          { name: "特製中華そば", isLimited: false, price: 1200 },
          { name: "味玉", isLimited: false, price: 150 },
        ],
      }),
      makeRecord({
        id: "r1",
        eatenOn: "2026-04-01",
        menuItems: [
          { name: "中華そば", isLimited: false, price: 950 },
          { name: "特製中華そば", isLimited: false, price: 1150 },
        ],
      }),
    ];

    expect(buildMenuSuggestions(records)).toEqual([
      { name: "特製中華そば", price: 1200, isLimited: false, count: 3 },
      { name: "味玉", price: 150, isLimited: false, count: 1 },
      { name: "中華そば", price: 950, isLimited: false, count: 1 },
      { name: "冷やし煮干し", price: 1100, isLimited: true, count: 1 },
    ]);
  });

  it("deduplicates shared collaboration records and excludes the record being edited", () => {
    const shared = makeRecord({
      id: "shared",
      eatenOn: "2026-05-01",
      menuItems: [{ name: "コラボそば", isLimited: true, price: 1500 }],
    });
    const edited = makeRecord({
      id: "editing",
      eatenOn: "2026-06-01",
      menuItems: [{ name: "編集中のメニュー", isLimited: false, price: 1000 }],
    });
    const repeatedInOneRecord = makeRecord({
      id: "r1",
      eatenOn: "2026-03-01",
      menuItems: [
        { name: "替玉", isLimited: false, price: 150 },
        { name: "替玉", isLimited: false, price: 150 },
      ],
    });

    expect(
      buildMenuSuggestions(
        [edited, shared, shared, repeatedInOneRecord],
        "editing",
      ),
    ).toEqual([
      { name: "替玉", price: 150, isLimited: false, count: 1 },
      { name: "コラボそば", price: 1500, isLimited: true, count: 1 },
    ]);
  });

  it("uses the latest isLimited state when a previously limited menu becomes regular", () => {
    const records: MealRecord[] = [
      makeRecord({
        id: "older",
        eatenOn: "2025-01-01",
        menuItems: [{ name: "塩そば", isLimited: true, price: 900 }],
      }),
      makeRecord({
        id: "newer",
        eatenOn: "2026-01-01",
        menuItems: [{ name: "塩そば", isLimited: false, price: 1000 }],
      }),
    ];

    expect(buildMenuSuggestions(records)).toEqual([
      { name: "塩そば", price: 1000, isLimited: false, count: 2 },
    ]);
  });
});

describe("buildPreferredVenueNames", () => {
  it("returns unique venue names newest first and excludes the edited record", () => {
    const records: MealRecord[] = [
      makeRecord({
        id: "r1",
        eatenOn: "2026-01-01",
        venue: { id: "v1", name: "新宿地下ラーメン" },
      }),
      makeRecord({
        id: "r2",
        eatenOn: "2026-06-01",
        venue: { id: "v2", name: "ラーメンWalkerキッチン" },
      }),
      makeRecord({
        id: "r3",
        eatenOn: "2026-07-01",
        venue: { id: "v3", name: "編集中の催事" },
      }),
    ];

    expect(buildPreferredVenueNames(records, "r3")).toEqual([
      "ラーメンWalkerキッチン",
      "新宿地下ラーメン",
    ]);
  });
});

describe("filterSuggestionsByQuery", () => {
  it("matches case-, width-, and kana-insensitively with multi-token queries", () => {
    const items = [
      "ラーメンWalkerキッチン",
      "特製中華そば",
      "冷やし煮干しそば",
    ];
    expect(
      filterSuggestionsByQuery(items, (s) => s, "らーめん ｗａｌｋｅｒ"),
    ).toEqual(["ラーメンWalkerキッチン"]);
    expect(filterSuggestionsByQuery(items, (s) => s, "そば 特製")).toEqual([
      "特製中華そば",
    ]);
    expect(filterSuggestionsByQuery(items, (s) => s, "   ")).toEqual(items);
  });
});

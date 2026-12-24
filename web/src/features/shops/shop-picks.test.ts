import { DEFAULT_FILTERS } from "@/features/search/search-state-storage.ts";
import { makeShop } from "@/test/fixtures.ts";
import dayjs from "dayjs";
import { describe, expect, it } from "vitest";
import {
  countExcludedUnknownHoursShops,
  pickRecommendedShops,
} from "./shop-picks.ts";

const ALL_DAY_HOURS = {
  kind: "weekly" as const,
  days: (["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).map(
    (day) => ({ day, periods: [{ opensAt: "00:00", closesAt: "24:00" }] }),
  ),
};

describe("pickRecommendedShops", () => {
  it("picks a favorite eaten shop, an unvisited high-wish shop, and a contrasting category shop with reasons", () => {
    const now = dayjs("2026-12-24T12:30:00");
    const center = { lat: 35.69, lng: 139.7 };
    const favRamen = makeShop({
      id: "fav-ramen",
      name: "推しラーメン",
      category: "ramen",
      eaten: true,
      rate: 90,
      mealRecordCount: 5,
      lat: 35.6905,
      lng: 139.7005,
      businessHours: ALL_DAY_HOURS,
    });
    const wishRamen = makeShop({
      id: "wish-ramen",
      name: "行きたいラーメン",
      category: "ramen",
      eaten: false,
      wishLevel: "high",
      lat: 35.691,
      lng: 139.701,
    });
    const udonPick = makeShop({
      id: "udon-pick",
      name: "近場のうどん",
      category: "udon",
      eaten: true,
      rate: 80,
      lat: 35.692,
      lng: 139.702,
      businessHours: ALL_DAY_HOURS,
    });
    const closedShop = makeShop({
      id: "closed",
      name: "閉店済み",
      closedAt: "2020-01-01",
      rate: 100,
    });

    const picks = pickRecommendedShops(
      [closedShop, wishRamen, udonPick, favRamen],
      center,
      now,
    );

    expect(picks.map((p) => [p.role, p.shop.id])).toEqual([
      ["favorite", "fav-ramen"],
      ["wish", "wish-ramen"],
      ["nearby", "udon-pick"],
    ]);
    expect(picks[0].reason).toContain("推し90");
    expect(picks[1].reason).toContain("絶対行きたい");
    expect(picks[2].reason).toContain("再訪80");
  });
});

describe("countExcludedUnknownHoursShops", () => {
  it("counts shops without weekly business hours when openAt is active", () => {
    const open = makeShop({ id: "open", businessHours: ALL_DAY_HOURS });
    const unknown = makeShop({ id: "unknown", businessHours: undefined });
    const irregular = makeShop({
      id: "irregular",
      businessHours: { kind: "irregular", days: [] },
    });

    expect(
      countExcludedUnknownHoursShops([open, unknown, irregular], {
        query: "",
        filters: { ...DEFAULT_FILTERS, openAt: null },
        mapBounds: null,
        inViewport: false,
      }),
    ).toBe(0);

    expect(
      countExcludedUnknownHoursShops([open, unknown, irregular], {
        query: "",
        filters: { ...DEFAULT_FILTERS, openAt: "now" },
        mapBounds: null,
        inViewport: false,
      }),
    ).toBe(2);
  });
});

import {
  matchesSearchTokens,
  tokenizeSearchQuery,
} from "@/features/search/normalize.ts";
import { DEFAULT_FILTERS } from "@/features/search/search-state-storage.ts";
import {
  boundsOf,
  countActiveFilters,
  countExcludedUnknownHoursShops,
  createQueryMatcher,
  distanceLabel,
  filterShops,
  fitPadding,
  formatDistance,
  isInBounds,
  normalizeForSearch,
  scopeToMap,
  SearchFilters,
  sortShops,
  sortShopsByDistance,
  toggleWishLevel,
} from "@/features/search/utils.ts";
import { favToHearts, stationLabel } from "@/features/shops/shop-display.ts";
import { SYSTEM_TAGS } from "@/features/shops/status.ts";
import { makeShop, makeTag, rankShops } from "@/test/fixtures.ts";
import dayjs from "dayjs";
import { describe, expect, it } from "vitest";

const ALL_SYSTEM_TAGS = SYSTEM_TAGS.map((tag) => tag.slug);

const showEverything: SearchFilters = {
  eaten: true,
  wish: true,
  ramen: true,
  udon: true,
  favMin: 0,
  walkMax: 0,
  wishLevels: [],
  tagIds: ALL_SYSTEM_TAGS,
  openAt: null,
};

function names(shops: { name: string }[]) {
  return shops.map((shop) => shop.name);
}

function rankedNames(ranked: { shop: { name: string } }[]) {
  return names(ranked.map(({ shop }) => shop));
}

function filterNames(
  shops: ReturnType<typeof makeShop>[],
  filters: Partial<SearchFilters>,
  query = "",
) {
  return names(
    filterShops(shops, { query, filters: { ...showEverything, ...filters } }),
  );
}

describe("favToHearts", () => {
  it.each([
    [undefined, 0],
    [0, 0],
    [-10, 0],
    [10, 0.5],
    [50, 2.5],
    [100, 5],
    [140, 5],
  ])("maps rate %s to %s hearts", (rate, hearts) => {
    expect(favToHearts(rate)).toBe(hearts);
  });
});

describe("filterShops", () => {
  it("keeps every shop when every facet is selected", () => {
    const shops = [
      makeShop({ name: "A", eaten: true, category: "ramen" }),
      makeShop({ name: "B", eaten: false, category: "udon" }),
    ];

    expect(filterNames(shops, {})).toEqual(["A", "B"]);
  });

  it("ORs the meal record toggles and hides a meal record status that is off", () => {
    const shops = [
      makeShop({ name: "eaten", eaten: true }),
      makeShop({ name: "wish", eaten: false }),
    ];

    expect(filterNames(shops, { wish: false })).toEqual(["eaten"]);
    expect(filterNames(shops, { eaten: false })).toEqual(["wish"]);
    expect(filterNames(shops, { eaten: false, wish: false })).toEqual([]);
  });

  describe("気になる度", () => {
    const shops = [
      makeShop({ name: "unset", eaten: false }),
      makeShop({ name: "low", eaten: false, wishLevel: "low" }),
      makeShop({ name: "medium", eaten: false, wishLevel: "medium" }),
      makeShop({ name: "high", eaten: false, wishLevel: "high" }),
      // A 食べた shop keeps its old 気になる度 but is never narrowed by it.
      makeShop({ name: "eaten", eaten: true, wishLevel: "low" }),
      makeShop({ name: "eaten-unset", eaten: true }),
    ];

    it("does not narrow while no level is selected", () => {
      expect(filterNames(shops, { wishLevels: [] })).toEqual(names(shops));
    });

    it("keeps only the selected level among shops not eaten yet", () => {
      expect(filterNames(shops, { wishLevels: ["low"] })).toEqual([
        "low",
        "eaten",
        "eaten-unset",
      ]);
      expect(filterNames(shops, { wishLevels: ["high"] })).toEqual([
        "high",
        "eaten",
        "eaten-unset",
      ]);
    });

    it("ORs several selected levels", () => {
      expect(filterNames(shops, { wishLevels: ["low", "high"] })).toEqual([
        "low",
        "high",
        "eaten",
        "eaten-unset",
      ]);
    });

    it("counts an unset level as 行きたい", () => {
      expect(filterNames(shops, { wishLevels: ["medium"] })).toEqual([
        "unset",
        "medium",
        "eaten",
        "eaten-unset",
      ]);
    });

    it("never narrows eaten shops, whatever their kept level", () => {
      expect(filterNames(shops, { wish: false, wishLevels: ["high"] })).toEqual(
        ["eaten", "eaten-unset"],
      );
    });
  });

  it("toggles a 気になる度 level, keeping the levels in order", () => {
    expect(toggleWishLevel([], "high")).toEqual(["high"]);
    expect(toggleWishLevel(["high"], "low")).toEqual(["low", "high"]);
    expect(toggleWishLevel(["low", "high"], "low")).toEqual(["high"]);
  });

  it("ORs the category toggles", () => {
    const shops = [
      makeShop({ name: "ramen", category: "ramen" }),
      makeShop({ name: "udon", category: "udon" }),
    ];

    expect(filterNames(shops, { udon: false })).toEqual(["ramen"]);
    expect(filterNames(shops, { ramen: false })).toEqual(["udon"]);
  });

  it("drops shops whose お気に入り度 is below favMin and ignores it at favMin 0", () => {
    const shops = [
      makeShop({ name: "60", rate: 60 }),
      makeShop({ name: "80", rate: 80 }),
      makeShop({ name: "0", rate: 0 }),
    ];

    expect(filterNames(shops, { favMin: 80 })).toEqual(["80"]);
    expect(filterNames(shops, { favMin: 0 })).toEqual(["60", "80", "0"]);
  });

  it("keeps shops within walkMax minutes of a station and ignores it at 0", () => {
    const shops = [
      makeShop({
        name: "400m",
        nearestStation: { name: "渋谷", distanceMeters: 400 },
      }),
      makeShop({
        name: "401m",
        nearestStation: { name: "渋谷", distanceMeters: 401 },
      }),
      makeShop({ name: "none" }),
    ];

    expect(filterNames(shops, { walkMax: 5 })).toEqual(["400m"]);
    expect(filterNames(shops, { walkMax: 0 })).toEqual([
      "400m",
      "401m",
      "none",
    ]);
  });

  it("keeps only shops 営業中 at openAt and ignores it when null", () => {
    const lunch = { opensAt: "11:00", closesAt: "15:00" };
    const shops = [
      makeShop({
        name: "lunch",
        businessHours: {
          kind: "weekly",
          days: (
            ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const
          ).map((day) => ({ day, periods: [lunch] })),
        },
      }),
      makeShop({
        name: "irregular",
        businessHours: { kind: "irregular", days: [] },
      }),
      makeShop({ name: "unknown" }),
    ];

    expect(filterNames(shops, { openAt: "2026-11-04T12:00" })).toEqual([
      "lunch",
    ]);
    expect(filterNames(shops, { openAt: "2026-11-04T16:00" })).toEqual([]);
    expect(filterNames(shops, { openAt: null })).toEqual([
      "lunch",
      "irregular",
      "unknown",
    ]);
  });

  it("matches the query against the nearest station with or without 駅", () => {
    const shops = [
      makeShop({
        name: "A",
        nearestStation: { name: "渋谷", distanceMeters: 300 },
      }),
      makeShop({ name: "B" }),
    ];

    expect(filterNames(shops, {}, "渋谷")).toEqual(["A"]);
    expect(filterNames(shops, {}, "渋谷駅")).toEqual(["A"]);
  });

  describe("system tag (status) facet", () => {
    const recentOpening = dayjs().subtract(30, "day").format("YYYY-MM-DD");
    const shops = [
      makeShop({ name: "open" }),
      makeShop({ name: "closed", closedAt: "2000-01-01" }),
      makeShop({ name: "upcoming", openedAt: "2999-01-01" }),
      makeShop({ name: "closingSoon", closedAt: "2999-12-31" }),
      makeShop({ name: "new", openedAt: recentOpening }),
    ];

    it("shows nothing when no status is selected", () => {
      expect(filterNames(shops, { tagIds: [] })).toEqual([]);
    });

    it("spotlights a single lifecycle state", () => {
      expect(filterNames(shops, { tagIds: ["system:closed"] })).toEqual([
        "closed",
      ]);
      expect(filterNames(shops, { tagIds: ["system:upcoming"] })).toEqual([
        "upcoming",
      ]);
    });

    it("hides a shop when any chip it shows is turned off", () => {
      const withClosures = [
        ...shops,
        makeShop({
          name: "closedForNow",
          temporaryClosure: { startsOn: "2000-01-01" },
        }),
        makeShop({
          name: "closingAndClosed",
          closedAt: "2999-12-31",
          temporaryClosure: { startsOn: "2000-01-01" },
        }),
      ];
      const allBut = (slug: string) =>
        ALL_SYSTEM_TAGS.filter((other) => other !== slug);

      expect(
        filterNames(withClosures, {
          tagIds: allBut("system:temporarilyClosed"),
        }),
      ).toEqual(["open", "closed", "upcoming", "closingSoon", "new"]);
      expect(
        filterNames(withClosures, { tagIds: allBut("system:closingSoon") }),
      ).toEqual(["open", "closed", "upcoming", "new", "closedForNow"]);
      expect(
        filterNames(withClosures, { tagIds: allBut("system:new") }),
      ).not.toContain("new");
      // 営業店 is not shown on shops: off, it hides only the shops showing no chip.
      expect(
        filterNames(withClosures, { tagIds: allBut("system:open") }),
      ).toEqual([
        "closed",
        "upcoming",
        "closingSoon",
        "new",
        "closedForNow",
        "closingAndClosed",
      ]);
    });

    it("spotlights a flag, leaving out shops that show another chip turned off", () => {
      const withClosures = [
        ...shops,
        makeShop({
          name: "closedForNow",
          temporaryClosure: { startsOn: "2000-01-01" },
        }),
        makeShop({
          name: "closingAndClosed",
          closedAt: "2999-12-31",
          temporaryClosure: { startsOn: "2000-01-01" },
        }),
      ];
      expect(filterNames(shops, { tagIds: ["system:new"] })).toEqual(["new"]);
      expect(
        filterNames(withClosures, { tagIds: ["system:temporarilyClosed"] }),
      ).toEqual(["closedForNow"]);
    });
  });

  describe("user tag facet", () => {
    const spicy = makeTag({ label: "辛い" });
    const rich = makeTag({ label: "濃厚" });
    const shops = [
      makeShop({ name: "spicy", tags: [spicy] }),
      makeShop({ name: "rich", tags: [rich] }),
      makeShop({ name: "plain", tags: [] }),
    ];

    it("does not narrow when only system tags are selected", () => {
      expect(filterNames(shops, {})).toEqual(["spicy", "rich", "plain"]);
    });

    it("keeps shops having any selected user tag", () => {
      expect(
        filterNames(shops, { tagIds: [...ALL_SYSTEM_TAGS, spicy.id] }),
      ).toEqual(["spicy"]);
      expect(
        filterNames(shops, {
          tagIds: [...ALL_SYSTEM_TAGS, spicy.id, rich.id],
        }),
      ).toEqual(["spicy", "rich"]);
    });

    it("still requires a status match when a user tag is selected", () => {
      expect(filterNames(shops, { tagIds: [spicy.id] })).toEqual([]);
    });
  });

  it("matches the trimmed query case-insensitively against name and address", () => {
    const shops = [
      makeShop({ name: "Ramen Taro", address: "東京都渋谷区" }),
      makeShop({ name: "うどん花子", address: "香川県高松市" }),
    ];

    expect(filterNames(shops, {}, "  ramen ")).toEqual(["Ramen Taro"]);
    expect(filterNames(shops, {}, "高松")).toEqual(["うどん花子"]);
    expect(filterNames(shops, {}, "大阪")).toEqual([]);
  });

  it("matches the query against the reading and tag labels across kana forms", () => {
    const shops = [
      makeShop({ name: "麺屋 一燈", nameKana: "めんや いっとう" }),
      makeShop({ name: "Udon", tags: [makeTag({ label: "ラーメン" })] }),
    ];

    expect(filterNames(shops, {}, "いっとう")).toEqual(["麺屋 一燈"]);
    expect(filterNames(shops, {}, "イットウ")).toEqual(["麺屋 一燈"]);
    expect(filterNames(shops, {}, "らーめん")).toEqual(["Udon"]);
    expect(filterNames(shops, {}, "ﾗｰﾒﾝ")).toEqual(["Udon"]);
  });
});

describe("stationLabel", () => {
  it.each([
    [1, "渋谷駅 徒歩1分"],
    [80, "渋谷駅 徒歩1分"],
    [81, "渋谷駅 徒歩2分"],
    [1200, "渋谷駅 徒歩15分"],
  ])("labels %s m as %s", (distanceMeters, label) => {
    expect(
      stationLabel({ nearestStation: { name: "渋谷", distanceMeters } }),
    ).toBe(label);
  });

  it("is null without a station", () => {
    expect(stationLabel({})).toBeNull();
  });
});

describe("normalizeForSearch", () => {
  it.each([
    ["ラーメン", "らーめん"],
    ["ﾗｰﾒﾝ", "らーめん"],
    ["ガッツリ", "がっつり"],
    ["ヴ", "ゔ"],
    ["ＲＡＭＥＮ　１", "ramen 1"],
    ["漢字", "漢字"],
  ])("normalizes %s to %s", (input, expected) => {
    expect(normalizeForSearch(input)).toBe(expected);
  });
});

describe("tokenizeSearchQuery and matchesSearchTokens", () => {
  it("splits normalized queries on ASCII and full-width whitespace", () => {
    expect(
      tokenizeSearchQuery("  ラーメン\u3000\uFF32\uFF21\uFF2D\uFF25\uFF2E "),
    ).toEqual(["らーめん", "ramen"]);
    expect(tokenizeSearchQuery(" \u3000 ")).toEqual([]);
  });

  it("applies a custom normalizer when provided", () => {
    expect(tokenizeSearchQuery("  KÜCHE  ", (s) => s.toLowerCase())).toEqual([
      "küche",
    ]);
  });

  it("matches every token within a single field and treats empty tokens as a match", () => {
    expect(matchesSearchTokens(["中華そば", "新宿区"], [])).toBe(true);
    expect(matchesSearchTokens([], [])).toBe(true);
    expect(matchesSearchTokens([], ["新宿"])).toBe(false);
    expect(matchesSearchTokens(["中華そば", "新宿区"], ["新宿", "中華"])).toBe(
      true,
    );
    expect(matchesSearchTokens(["中華そば", "新宿区"], ["そば新宿"])).toBe(
      false,
    );
  });
});

describe("createQueryMatcher", () => {
  it("treats a blank query as matching everything", () => {
    expect(createQueryMatcher("  ")(makeShop())).toBe(true);
  });

  it("ignores a missing reading", () => {
    const shop = makeShop({ name: "Ramen", nameKana: undefined });

    expect(createQueryMatcher("ramen")(shop)).toBe(true);
    expect(createQueryMatcher("undefined")(shop)).toBe(false);
  });

  it("matches each whitespace-separated token against any field", () => {
    const shop = makeShop({ name: "中華そば 麺屋", address: "東京都新宿区" });

    expect(createQueryMatcher("中華そば　新宿")(shop)).toBe(true);
    expect(createQueryMatcher("新宿 中華そば")(shop)).toBe(true);
    expect(createQueryMatcher("中華そば 渋谷")(shop)).toBe(false);
  });

  it("does not let one token span two fields", () => {
    const shop = makeShop({ name: "麺屋", address: "東京都" });

    expect(createQueryMatcher("麺屋東京")(shop)).toBe(false);
  });
});

describe("sortShops", () => {
  const center = { lat: 35, lng: 139 };

  it("orders by distance when shops are more than 1 km apart", () => {
    const far = makeShop({ name: "far", lat: 35.1, lng: 139, rate: 100 });
    const near = makeShop({ name: "near", lat: 35.001, lng: 139, rate: 10 });

    expect(rankedNames(sortShops([far, near], center))).toEqual([
      "near",
      "far",
    ]);
  });

  it("orders by お気に入り度 when shops are within 1 km of each other", () => {
    const low = makeShop({ name: "low", lat: 35.001, lng: 139, rate: 40 });
    const high = makeShop({ name: "high", lat: 35.004, lng: 139, rate: 90 });

    expect(rankedNames(sortShops([low, high], center))).toEqual([
      "high",
      "low",
    ]);
  });

  it("does not mutate the input array", () => {
    const shops = [
      makeShop({ name: "far", lat: 36, lng: 139 }),
      makeShop({ name: "near", lat: 35, lng: 139 }),
    ];

    sortShops(shops, center);

    expect(names(shops)).toEqual(["far", "near"]);
  });

  it("returns each shop's great-circle distance from the origin", () => {
    // Near Sapporo (43°N), 0.01° east is about 813 m.
    const sapporo = { lat: 43.0621, lng: 141.3544 };
    const east = makeShop({ lat: sapporo.lat, lng: sapporo.lng + 0.01 });

    const [ranked] = sortShops([east], sapporo);

    expect(ranked.shop).toBe(east);
    expect(ranked.distanceM).toBeCloseTo(813, -1);
  });
});

describe("formatDistance", () => {
  it.each([
    [0, "0m"],
    [344, "340m"],
    [345, "350m"],
    [994, "990m"],
    [995, "1.0km"],
    [1234, "1.2km"],
    [9949, "9.9km"],
    [9950, "10km"],
    [12_345, "12km"],
  ])("formats %d m as %s", (meters, label) => {
    expect(formatDistance(meters)).toBe(label);
  });
});

describe("distanceLabel", () => {
  it("names where the distance counts from", () => {
    expect(distanceLabel(350, true)).toBe("現在地から350m");
    expect(distanceLabel(1234, false)).toBe("中心から1.2km");
  });
});

describe("sortShopsByDistance", () => {
  const origin = { lat: 35.68, lng: 139.76 };

  it("orders strictly by distance even within 1 km", () => {
    const closerLowRate = makeShop({
      name: "近い店",
      lat: 35.681,
      lng: 139.76,
      rate: 10,
    });
    const fartherHighRate = makeShop({
      name: "少し遠い店",
      lat: 35.684,
      lng: 139.76,
      rate: 100,
    });
    const farthest = makeShop({
      name: "遠い店",
      lat: 35.75,
      lng: 139.76,
      rate: 95,
    });

    expect(
      names(
        sortShopsByDistance([farthest, fartherHighRate, closerLowRate], origin),
      ),
    ).toEqual(["近い店", "少し遠い店", "遠い店"]);
  });

  it("accounts for latitude when comparing east-west and north-south distances", () => {
    // Near Sapporo (43°N): 0.01° east is ~813 m, while 0.0077° north is ~856 m.
    const sapporo = { lat: 43.0621, lng: 141.3544 };
    const east = makeShop({
      name: "東の店",
      lat: sapporo.lat,
      lng: sapporo.lng + 0.01,
    });
    const north = makeShop({
      name: "北の店",
      lat: sapporo.lat + 0.0077,
      lng: sapporo.lng,
    });

    expect(names(sortShopsByDistance([north, east], sapporo))).toEqual([
      "東の店",
      "北の店",
    ]);
  });

  it("breaks equal-distance ties by shop name in Japanese locale order", () => {
    const b = makeShop({ name: "べー", lat: 35.68, lng: 139.76 });
    const a = makeShop({ name: "あー", lat: 35.68, lng: 139.76 });

    expect(names(sortShopsByDistance([b, a], origin))).toEqual([
      "あー",
      "べー",
    ]);
  });

  it("does not mutate the input array", () => {
    const shops = [
      makeShop({ name: "far", lat: 36, lng: 139 }),
      makeShop({ name: "near", lat: 35.68, lng: 139.76 }),
    ];

    sortShopsByDistance(shops, origin);

    expect(names(shops)).toEqual(["far", "near"]);
  });
});

describe("isInBounds", () => {
  const bounds = { north: 35.7, south: 35.68, east: 139.72, west: 139.69 };

  it("includes visible copies of a longitude across the antimeridian", () => {
    for (const shift of [-720, -360, 0, 360, 720]) {
      for (const { west, east } of [
        { west: 170, east: 190 },
        { west: -190, east: -170 },
        { west: 170, east: -170 },
      ]) {
        const view = { ...bounds, west: west + shift, east: east + shift };
        for (const lng of [170, 175, 180, -180, -175, -170]) {
          expect(isInBounds({ lat: bounds.north, lng }, view)).toBe(true);
          expect(isInBounds({ lat: bounds.south - 1, lng }, view)).toBe(false);
        }
        for (const lng of [169.99, -169.99, 0, Number.POSITIVE_INFINITY]) {
          expect(isInBounds({ lat: bounds.south, lng }, view)).toBe(false);
        }
      }
      const world = { ...bounds, west: shift, east: shift + 360 };
      for (const lng of [-180, -0.1, 0, 179.99, 180]) {
        expect(isInBounds({ lat: bounds.south, lng }, world)).toBe(true);
      }
    }
  });

  it("includes fractional longitudes exactly on either edge of a repeated map", () => {
    for (const lng of [-179.93, -179.3, 0.123456, 139.6917, 179.01]) {
      for (const offset of [-720, -360, 0, 360, 720]) {
        const edge = lng + offset;
        const point = { lat: bounds.north, lng };
        for (const [west, east] of [
          [edge, edge + 7],
          [edge - 7, edge],
          [edge + 1e-7, edge + 7],
          [edge - 7, edge - 1e-7],
        ]) {
          expect(isInBounds(point, { ...bounds, west, east })).toBe(
            edge >= west && edge <= east,
          );
        }
      }
    }
  });

  it("checks whether a coordinate lies within the inclusive map bounds", () => {
    expect(isInBounds({ lat: 35.69, lng: 139.7 }, bounds)).toBe(true);
    expect(isInBounds({ lat: 35.7, lng: 139.72 }, bounds)).toBe(true);
    expect(isInBounds({ lat: 35.71, lng: 139.7 }, bounds)).toBe(false);
    expect(isInBounds({ lat: 35.69, lng: 139.73 }, bounds)).toBe(false);
  });
});

describe("scopeToMap", () => {
  const mapBounds = { north: 35.7, south: 35.68, east: 139.72, west: 139.69 };
  const inside = makeShop({ name: "地図の中", lat: 35.69, lng: 139.7 });
  const outside = makeShop({ name: "地図の外", lat: 34.7, lng: 135.5 });
  const ranked = rankShops([inside, outside]);

  it("keeps every shop while この地図の範囲内 is off or the map has no bounds yet", () => {
    for (const opts of [
      { inViewport: false, mapBounds, hasQuery: true },
      { inViewport: true, mapBounds: null, hasQuery: true },
    ]) {
      expect(scopeToMap(ranked, opts)).toEqual({ listed: ranked, outside: 0 });
    }
  });

  it("keeps only the shops on the map even with a query, and counts the rest", () => {
    const { listed, outside: count } = scopeToMap(ranked, {
      inViewport: true,
      mapBounds,
      hasQuery: true,
    });

    expect(rankedNames(listed)).toEqual(["地図の中"]);
    expect(count).toBe(1);
  });

  it("does not count the shops off the map without a query", () => {
    const { listed, outside: count } = scopeToMap(ranked, {
      inViewport: true,
      mapBounds,
      hasQuery: false,
    });

    expect(rankedNames(listed)).toEqual(["地図の中"]);
    expect(count).toBe(0);
  });
});

describe("boundsOf", () => {
  it("spans every point", () => {
    expect(
      boundsOf([
        { lat: 35.69, lng: 139.7 },
        { lat: 34.7, lng: 135.5 },
        { lat: 43.06, lng: 141.35 },
      ]),
    ).toEqual({ north: 43.06, south: 34.7, east: 141.35, west: 135.5 });
  });

  it("has nothing to span without points", () => {
    expect(boundsOf([])).toBeNull();
  });

  it("takes the short way across the antimeridian", () => {
    const bounds = boundsOf([
      { lat: 35, lng: 179.99 },
      { lat: 36, lng: -179.99 },
    ]);

    expect(bounds?.west).toBe(179.99);
    expect(bounds?.east).toBeCloseTo(180.01, 6);
  });

  it("is a point for one shop, and for shops that share a spot", () => {
    const spot = { lat: 35.69, lng: 139.7 };

    expect(boundsOf([spot, spot])).toEqual({
      north: 35.69,
      south: 35.69,
      east: 139.7,
      west: 139.7,
    });
  });
});

describe("fitPadding", () => {
  it("adds the full margin past each cover when there is room", () => {
    expect(fitPadding(844, 104, 200)).toEqual([152, 248]);
  });

  it("shrinks the margin before it gives up a cover", () => {
    // 160px of map between the search bar and a half-open sheet on a low screen.
    expect(fitPadding(540, 104, 276)).toEqual([144, 316]);
  });

  it("ignores the far cover, then the near one, when they leave no room", () => {
    expect(fitPadding(540, 104, 500)).toEqual([152, 48]);
    expect(fitPadding(100, 60, 60)).toEqual([10, 10]);
  });
});

describe("countActiveFilters", () => {
  it("counts nothing at the defaults, closed shops still hidden", () => {
    expect(countActiveFilters(DEFAULT_FILTERS)).toBe(0);
  });

  it("counts each changed group once", () => {
    expect(
      countActiveFilters({
        ...DEFAULT_FILTERS,
        // One group: カテゴリ.
        ramen: false,
        // One group: 記録の有無 and its 気になる度 are separate.
        eaten: false,
        wishLevels: ["high", "low"],
        openAt: "now",
      }),
    ).toBe(4);
    expect(
      countActiveFilters({ ...DEFAULT_FILTERS, favMin: 80, walkMax: 10 }),
    ).toBe(2);
    expect(countActiveFilters({ ...DEFAULT_FILTERS, tagIds: [] })).toBe(1);
  });

  it("counts nothing once a tag is taken off and put back, which moves it to the end", () => {
    const [first, ...rest] = DEFAULT_FILTERS.tagIds;

    expect(
      countActiveFilters({ ...DEFAULT_FILTERS, tagIds: [...rest, first] }),
    ).toBe(0);
  });
});

describe("countExcludedUnknownHoursShops", () => {
  const weeklyHours = {
    kind: "weekly" as const,
    days: (["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).map(
      (day) => ({ day, periods: [{ opensAt: "00:00", closesAt: "24:00" }] }),
    ),
  };

  it("counts shops without weekly business hours when openAt is active", () => {
    const open = makeShop({ id: "open", businessHours: weeklyHours });
    const unknown = makeShop({ id: "unknown", businessHours: undefined });
    const irregular = makeShop({
      id: "irregular",
      businessHours: { kind: "irregular", days: [] },
    });

    expect(
      countExcludedUnknownHoursShops([open, unknown, irregular], {
        query: "",
        filters: { ...showEverything, openAt: null },
        mapBounds: null,
        inViewport: false,
      }),
    ).toBe(0);

    expect(
      countExcludedUnknownHoursShops([open, unknown, irregular], {
        query: "",
        filters: { ...showEverything, openAt: "now" },
        mapBounds: null,
        inViewport: false,
      }),
    ).toBe(2);
  });

  it("counts only the shops on the map while この地図の範囲内 is on, with or without a query", () => {
    const onMap = makeShop({ name: "麺 地図の中", businessHours: undefined });
    const offMap = makeShop({
      name: "麺 地図の外",
      lat: 34.7,
      lng: 135.5,
      businessHours: undefined,
    });
    const mapBounds = { north: 35.7, south: 35.68, east: 139.72, west: 139.69 };

    for (const query of ["", "麺"]) {
      expect(
        countExcludedUnknownHoursShops([onMap, offMap], {
          query,
          filters: { ...showEverything, openAt: "now" },
          mapBounds,
          inViewport: true,
        }),
      ).toBe(1);
    }
  });
});

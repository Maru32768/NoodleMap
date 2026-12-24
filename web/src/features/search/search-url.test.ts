import {
  DEFAULT_FILTERS,
  DEFAULT_MAP_VIEW,
} from "@/features/search/search-state-storage.ts";
import { makeShop } from "@/test/fixtures.ts";
import { describe, expect, it } from "vitest";
import {
  buildZineUrl,
  parseSearchUrlState,
  suggestZineTitle,
} from "./search-url.ts";

describe("search-url Live Zine serialization", () => {
  it("round-trips zine title, note, filters, map view, and bounds", () => {
    const tagId = "11111111-1111-4111-8111-111111111111";
    const url = buildZineUrl({
      origin: "https://noodle-map.marulabs.dev",
      title: "新宿の推しうどん特集",
      note: "手打ち麺を中心に4軒",
      query: "",
      filters: {
        ...DEFAULT_FILTERS,
        ramen: false,
        udon: true,
        favMin: 80,
        walkMax: 10,
        tagIds: [...DEFAULT_FILTERS.tagIds, tagId],
        openAt: "now",
      },
      mapView: { center: [35.69, 139.7], zoom: 14.5 },
      bounds: { south: 35.68, west: 139.69, north: 35.7, east: 139.71 },
    });

    const parsed = parseSearchUrlState(new URL(url).search, {
      query: "old",
      filters: DEFAULT_FILTERS,
      mapView: DEFAULT_MAP_VIEW,
    });

    expect(parsed.isZine).toBe(true);
    expect(parsed.zine).toEqual({
      title: "新宿の推しうどん特集",
      note: "手打ち麺を中心に4軒",
    });
    expect(parsed.filters.ramen).toBe(false);
    expect(parsed.filters.udon).toBe(true);
    expect(parsed.filters.favMin).toBe(80);
    expect(parsed.filters.walkMax).toBe(10);
    expect(parsed.filters.openAt).toBe("now");
    expect(parsed.filters.tagIds).toContain(tagId);
    expect(parsed.mapView).toEqual({ center: [35.69, 139.7], zoom: 14.5 });
    expect(parsed.bounds).toEqual({
      south: 35.68,
      west: 139.69,
      north: 35.7,
      east: 139.71,
    });
  });

  it("leaves plain /search untouched without overriding saved state", () => {
    const parsed = parseSearchUrlState("", {
      query: "醤油",
      filters: { ...DEFAULT_FILTERS, favMin: 90 },
      mapView: { center: [35.7, 139.75], zoom: 15 },
    });

    expect(parsed.isZine).toBe(false);
    expect(parsed.hasUrlOverrides).toBe(false);
    expect(parsed.query).toBe("醤油");
    expect(parsed.filters.favMin).toBe(90);
    expect(parsed.mapView.zoom).toBe(15);
  });

  it("suggests an editorial title from visible station and active filters", () => {
    const shops = [
      makeShop({
        nearestStation: { name: "新宿", distanceMeters: 200 },
      }),
      makeShop({
        nearestStation: { name: "新宿", distanceMeters: 300 },
      }),
    ];
    expect(
      suggestZineTitle({
        query: "",
        filters: { ...DEFAULT_FILTERS, favMin: 80, udon: false },
        listShops: shops,
      }),
    ).toBe("新宿周辺の再訪したいラーメン特集");
  });
});

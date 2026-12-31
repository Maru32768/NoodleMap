import { distanceM } from "@/features/map/lat-lng.ts";
import { isInBounds, type MapBounds } from "@/features/map/map-handle.ts";
import {
  getShopSearchFields,
  matchesSearchTokens,
  normalizeForSearch,
  tokenizeSearchQuery,
} from "@/features/search/normalize.ts";
import { Shop } from "@/features/shops/api/use-shops.ts";
import { isOpenAt } from "@/features/shops/business-hours.ts";
import { walkMinutes } from "@/features/shops/shop-display.ts";
import {
  DEFAULT_SYSTEM_TAG_SELECTION,
  isSystemTagSlug,
  shopDisplaySystemTags,
  shopSystemTagSlugs,
  WISH_LEVELS,
  WishLevel,
} from "@/features/shops/status.ts";
import dayjs, { Dayjs } from "dayjs";

export { isInBounds, normalizeForSearch };

export type FilterToggles = {
  // Meal record facet (OR within).
  eaten: boolean;
  wish: boolean;
  // Category facet (OR within).
  ramen: boolean;
  udon: boolean;
};

// Status (lifecycle + new) is filtered through `tagIds` as system tags, sharing
// the list with user tags. The two are evaluated as separate facets in
// filterShops because their empty-selection meaning differs (see below).
export type SearchFilters = FilterToggles & {
  favMin: number;
  // 駅徒歩 cap in minutes; 0 keeps every shop, including those with no station.
  walkMax: number;
  // 気になる度 levels kept among shops not eaten yet (OR within); empty keeps
  // every level. Eaten shops are not narrowed.
  wishLevels: WishLevel[];
  tagIds: string[];
  // 営業中 at this moment: null keeps every shop, "now" is the time of filtering,
  // otherwise a datetime-local value (YYYY-MM-DDTHH:mm). Never restored from storage.
  openAt: "now" | string | null;
};

/**
 * Narrows only shops not eaten yet, and only once a level is selected. An unset
 * 気になる度 counts as the middle level, 行きたい.
 */
export function matchesWishLevels(
  shop: Pick<Shop, "eatenStatus" | "wishLevel" | "unknownWishLevel">,
  levels: readonly WishLevel[],
): boolean {
  if (levels.length === 0 || shop.eatenStatus === "eaten") {
    return true;
  }
  return !shop.unknownWishLevel && levels.includes(shop.wishLevel ?? "medium");
}

/** Flips one level, keeping the result in {@link WISH_LEVELS} order. */
export function toggleWishLevel(
  levels: readonly WishLevel[],
  level: WishLevel,
): WishLevel[] {
  return WISH_LEVELS.filter((l) => (l === level) !== levels.includes(l));
}

export function filterShops(
  shops: Shop[],
  opts: {
    query: string;
    filters: SearchFilters;
    // What "now" means for openAt; the caller advances it so the list follows the clock.
    now?: Dayjs;
  },
): Shop[] {
  const { query, filters, now = dayjs() } = opts;
  const matchesQuery = createQueryMatcher(query);
  const openAt =
    filters.openAt === null
      ? null
      : filters.openAt === "now"
        ? now
        : dayjs(filters.openAt);
  const selectedTagSet = new Set(filters.tagIds);
  const selectedUserTagIds = filters.tagIds.filter(
    (id) => !isSystemTagSlug(id),
  );
  const selectedUserTagSet =
    selectedUserTagIds.length > 0 ? new Set(selectedUserTagIds) : null;

  return shops.filter((r) => {
    // Only shops known to be 営業中; 不定休 and unknown hours drop out.
    if (openAt && !isOpenAt(r, openAt)) {
      return false;
    }

    const mealRecordMatch =
      (r.eatenStatus === "eaten" && filters.eaten) ||
      (r.eatenStatus === "uneaten" && filters.wish);
    if (!mealRecordMatch || !matchesWishLevels(r, filters.wishLevels)) {
      return false;
    }

    const categoryMatch =
      (r.category === "ramen" && filters.ramen) ||
      (r.category === "udon" && filters.udon);
    if (!categoryMatch) {
      return false;
    }

    if (filters.favMin > 0 && (r.rate ?? 0) < filters.favMin) {
      return false;
    }

    if (
      filters.walkMax > 0 &&
      (!r.nearestStation ||
        walkMinutes(r.nearestStation.distanceMeters) > filters.walkMax)
    ) {
      return false;
    }

    // System-tag (status) facet: a chip turned off hides every shop showing it.
    // 営業店 is not shown on shops, so it only keeps ordinary shops (showing no
    // chip) visible, and turning everything but one chip off spotlights that
    // state. Deselecting all status chips intentionally shows nothing.
    const systemMatch =
      shopDisplaySystemTags(r).every((tag) => selectedTagSet.has(tag.slug)) &&
      shopSystemTagSlugs(r).some((slug) => selectedTagSet.has(slug));
    if (!systemMatch) {
      return false;
    }

    // User-tag facet: empty selection means no narrowing (unlike the system
    // facet above), so the two cannot be a single OR over the whole list.
    if (selectedUserTagSet) {
      if (!r.tags.some((tag) => selectedUserTagSet.has(tag.id))) {
        return false;
      }
    }

    return matchesQuery(r);
  });
}

// Free-text match over name, reading (読み), address, nearest station and tag labels. The query
// is split on whitespace; every token must appear within a single field, but
// different tokens may match different fields (「中華そば 新宿」).
export function createQueryMatcher(query: string): (shop: Shop) => boolean {
  const tokens = tokenizeSearchQuery(query);
  if (tokens.length === 0) {
    return () => true;
  }
  return (shop) => matchesSearchTokens(getShopSearchFields(shop), tokens);
}

export type RankedShop = { shop: Shop; distanceM: number };

export function sortShops(
  shops: Shop[],
  origin: { lat: number; lng: number },
): RankedShop[] {
  return shops
    .map((shop) => ({ shop, distanceM: distanceM(shop, origin) }))
    .sort((a, b) => {
      if (Math.abs(a.distanceM - b.distanceM) > 1000) {
        return a.distanceM - b.distanceM;
      }
      return (b.shop.rate ?? 0) - (a.shop.rate ?? 0);
    });
}

/**
 * With この地図の範囲内 on, keeps the shops on the visible map. `outside` counts
 * the matches left off it only while there is a query: without one, shops off
 * the map are a given.
 */
export function scopeToMap(
  ranked: RankedShop[],
  {
    inViewport,
    mapBounds,
    hasQuery,
  }: { inViewport: boolean; mapBounds: MapBounds | null; hasQuery: boolean },
): { listed: RankedShop[]; outside: number } {
  if (!inViewport || !mapBounds) {
    return { listed: ranked, outside: 0 };
  }
  const listed = ranked.filter((entry) => isInBounds(entry.shop, mapBounds));
  return { listed, outside: hasQuery ? ranked.length - listed.length : 0 };
}

/**
 * The smallest box around the points. It runs the short way around the globe:
 * across the antimeridian `east` exceeds 180, which MapLibre accepts.
 */
export function boundsOf(
  points: readonly { lat: number; lng: number }[],
): MapBounds | null {
  if (points.length === 0) {
    return null;
  }
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng).sort((a, b) => a - b);
  // The box leaves out the widest empty stretch of longitude, and starts just past it.
  let start = 0;
  let widestGap = lngs[0] + 360 - lngs[lngs.length - 1];
  for (let i = 1; i < lngs.length; i++) {
    if (lngs[i] - lngs[i - 1] > widestGap) {
      widestGap = lngs[i] - lngs[i - 1];
      start = i;
    }
  }
  return {
    north: Math.max(...lats),
    south: Math.min(...lats),
    east: start === 0 ? lngs[lngs.length - 1] : lngs[start - 1] + 360,
    west: lngs[start],
  };
}

const FIT_MARGIN_PX = 48;
const MIN_FIT_ROOM_PX = 80;

/**
 * Padding for one axis of a fit, given how much of the map is covered at each
 * end. The margin shrinks first, so a low screen under a half-open sheet still
 * shows the shops in what map is left. Only when the covers leave no room are
 * they ignored, the far one first: MapLibre would not move at all.
 */
export function fitPadding(
  size: number,
  coveredBefore: number,
  coveredAfter: number,
): [before: number, after: number] {
  let before = coveredBefore;
  let after = coveredAfter;
  if (size - before - after < MIN_FIT_ROOM_PX) {
    after = 0;
  }
  if (size - before - after < MIN_FIT_ROOM_PX) {
    before = 0;
  }
  const spare = size - before - after - MIN_FIT_ROOM_PX;
  const margin = Math.max(0, Math.min(FIT_MARGIN_PX, spare / 2));
  return [before + margin, after + margin];
}

/** Whether the chosen tags are the default ones, in any order: toggling a tag off and on moves it to the end. */
export function isDefaultTagSelection(tagIds: readonly string[]): boolean {
  return (
    tagIds.length === DEFAULT_SYSTEM_TAG_SELECTION.length &&
    DEFAULT_SYSTEM_TAG_SELECTION.every((id) => tagIds.includes(id))
  );
}

/** Filter groups changed from their defaults. */
export function countActiveFilters(filters: SearchFilters): number {
  let count = 0;
  if (!filters.ramen || !filters.udon) {
    count++;
  }
  if (!filters.eaten || !filters.wish) {
    count++;
  }
  if (filters.wishLevels.length > 0) {
    count++;
  }
  if (filters.favMin > 0) {
    count++;
  }
  if (filters.walkMax > 0) {
    count++;
  }
  if (filters.openAt !== null) {
    count++;
  }
  if (!isDefaultTagSelection(filters.tagIds)) {
    count++;
  }
  return count;
}

/** ｢現在地から350m｣, or ｢中心から350m｣ from the map's center: the longer 地図の中心から pushes the station off a row. */
export function distanceLabel(meters: number, fromLocation: boolean): string {
  return `${fromLocation ? "現在地から" : "中心から"}${formatDistance(meters)}`;
}

/** ｢350m｣｢1.2km｣｢12km｣ */
export function formatDistance(meters: number): string {
  const tens = Math.round(meters / 10) * 10;
  if (tens < 1000) {
    return `${tens}m`;
  }
  const tenths = Math.round(meters / 100) / 10;
  if (tenths < 10) {
    return `${tenths.toFixed(1)}km`;
  }
  return `${Math.round(meters / 1000)}km`;
}

export function sortShopsByDistance(
  shops: readonly Shop[],
  origin: { lat: number; lng: number },
): Shop[] {
  return shops
    .map((shop) => ({ shop, d: distanceM(shop, origin) }))
    .sort((a, b) => {
      const diff = a.d - b.d;
      if (diff !== 0) {
        return diff;
      }
      return a.shop.name.localeCompare(b.shop.name, "ja");
    })
    .map((entry) => entry.shop);
}

/**
 * Counts shops excluded solely because their business hours are unknown or
 * irregular while an `openAt` filter is active.
 */
export function countExcludedUnknownHoursShops(
  allShops: readonly Shop[] | undefined,
  opts: {
    query: string;
    filters: SearchFilters;
    mapBounds: MapBounds | null;
    inViewport: boolean;
    now?: Dayjs;
  },
): number {
  const { query, filters, mapBounds, inViewport, now = dayjs() } = opts;
  if (!allShops || filters.openAt === null) {
    return 0;
  }
  const withoutHours = filterShops([...allShops], {
    query,
    filters: { ...filters, openAt: null },
    now,
  });
  const scoped =
    inViewport && mapBounds
      ? withoutHours.filter((s) => isInBounds(s, mapBounds))
      : withoutHours;
  return scoped.filter(
    (s) =>
      s.lifecycleStatus !== "closed" &&
      s.closureStatus !== "temporarilyClosed" &&
      (!s.businessHours || s.businessHours.kind === "irregular"),
  ).length;
}

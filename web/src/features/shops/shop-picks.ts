import { distanceM } from "@/features/map/lat-lng.ts";
import { isInBounds, type MapBounds } from "@/features/map/map-handle.ts";
import { filterShops, type SearchFilters } from "@/features/search/utils.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import {
  businessHoursHeadline,
  isOpenAt,
} from "@/features/shops/business-hours.ts";
import { getPreferenceTier } from "@/features/shops/preference-guide.tsx";
import { stationLabel } from "@/features/shops/shop-display.ts";
import { WISH_LEVEL_LABEL, type WishLevel } from "@/features/shops/status.ts";
import dayjs, { type Dayjs } from "dayjs";

export type ShopPickRole = "favorite" | "wish" | "nearby";

export interface ShopPick {
  role: ShopPickRole;
  badge: string;
  shop: Shop;
  reason: string;
}

const WISH_RANK: Record<WishLevel, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

function wishRank(shop: Shop): number {
  return WISH_RANK[shop.wishLevel ?? "medium"];
}

function formatScoreReason(rate: number | undefined): string | null {
  if (rate === undefined) {
    return null;
  }
  const tier = getPreferenceTier(rate);
  const num = Number.isInteger(rate) ? String(rate) : rate.toFixed(1);
  return tier.stamp ? `${tier.stamp}${num}` : `好み度${num}`;
}

function buildReason(shop: Shop, now: Dayjs, role: ShopPickRole): string {
  const parts: string[] = [];
  if (shop.eatenStatus === "eaten") {
    const score = formatScoreReason(shop.rate);
    if (score) {
      parts.push(score);
    }
  } else {
    parts.push(
      shop.wishLevel ? WISH_LEVEL_LABEL[shop.wishLevel] : "気になる未訪問",
    );
  }

  if (isOpenAt(shop, now)) {
    const headline = businessHoursHeadline(shop, now);
    const suffix = headline.replace(/^営業中.?/, "");
    parts.push(suffix && suffix !== headline ? `営業中(${suffix})` : "営業中");
  } else if (role === "nearby") {
    parts.push(shop.category === "udon" ? "うどん" : "ラーメン");
  }

  const station = stationLabel(shop);
  if (station) {
    parts.push(station);
  }

  return parts.slice(0, 3).join("･");
}

/**
 * Picks up to 3 distinct candidate shops from the currently visible list:
 * 1) Favorite eaten pick (80+), 2) Unvisited wish pick, 3) Contrasting/nearby pick.
 */
export function pickRecommendedShops(
  shops: readonly Shop[],
  center: { lat: number; lng: number },
  now: Dayjs = dayjs(),
): ShopPick[] {
  const candidates = shops.filter(
    (s) =>
      s.lifecycleStatus !== "closed" &&
      s.closureStatus !== "temporarilyClosed",
  );
  if (candidates.length === 0) {
    return [];
  }

  const openSet = new Set(
    candidates.filter((s) => isOpenAt(s, now)).map((s) => s.id),
  );
  const distOf = (s: Shop) => distanceM(s, center);
  const picks: ShopPick[] = [];
  const used = new Set<string>();

  // 1. Standout favorite eaten pick
  const favoriteCandidates = candidates
    .filter((s) => s.eatenStatus === "eaten" && (s.rate ?? 0) >= 80)
    .sort((a, b) => {
      const openDiff = (openSet.has(b.id) ? 1 : 0) - (openSet.has(a.id) ? 1 : 0);
      if (openDiff !== 0) {
        return openDiff;
      }
      const rateDiff = (b.rate ?? 0) - (a.rate ?? 0);
      if (rateDiff !== 0) {
        return rateDiff;
      }
      const countDiff = b.mealRecordCount - a.mealRecordCount;
      if (countDiff !== 0) {
        return countDiff;
      }
      return distOf(a) - distOf(b);
    });
  if (favoriteCandidates[0]) {
    const shop = favoriteCandidates[0];
    used.add(shop.id);
    picks.push({
      role: "favorite",
      badge: "推しの一杯",
      shop,
      reason: buildReason(shop, now, "favorite"),
    });
  }

  // 2. Unvisited wish pick
  const wishCandidates = candidates
    .filter((s) => !used.has(s.id) && s.eatenStatus === "uneaten")
    .sort((a, b) => {
      const openDiff = (openSet.has(b.id) ? 1 : 0) - (openSet.has(a.id) ? 1 : 0);
      if (openDiff !== 0) {
        return openDiff;
      }
      const wishDiff = wishRank(b) - wishRank(a);
      if (wishDiff !== 0) {
        return wishDiff;
      }
      return distOf(a) - distOf(b);
    });
  if (wishCandidates[0]) {
    const shop = wishCandidates[0];
    used.add(shop.id);
    picks.push({
      role: "wish",
      badge: "未訪問の注目",
      shop,
      reason: buildReason(shop, now, "wish"),
    });
  }

  // 3. Fill remaining slots up to 3, preferring category variety and proximity/rating
  const pickedCategories = new Set(picks.map((p) => p.shop.category));
  const preferredOtherCategory =
    pickedCategories.size === 1
      ? pickedCategories.has("ramen")
        ? "udon"
        : "ramen"
      : null;

  const remaining = candidates
    .filter((s) => !used.has(s.id))
    .sort((a, b) => {
      const openDiff = (openSet.has(b.id) ? 1 : 0) - (openSet.has(a.id) ? 1 : 0);
      if (openDiff !== 0) {
        return openDiff;
      }
      if (preferredOtherCategory) {
        const catDiff =
          (b.category === preferredOtherCategory ? 1 : 0) -
          (a.category === preferredOtherCategory ? 1 : 0);
        if (catDiff !== 0) {
          return catDiff;
        }
      }
      const scoreBucketDiff =
        Math.floor((b.rate ?? 0) / 10) - Math.floor((a.rate ?? 0) / 10);
      if (scoreBucketDiff !== 0) {
        return scoreBucketDiff;
      }
      const distDiff = distOf(a) - distOf(b);
      if (distDiff !== 0) {
        return distDiff;
      }
      return a.id.localeCompare(b.id);
    });

  for (const shop of remaining) {
    if (picks.length >= 3) {
      break;
    }
    used.add(shop.id);
    picks.push({
      role: "nearby",
      badge: picks.length === 0 ? "近くの一杯" : "もう一軒",
      shop,
      reason: buildReason(shop, now, "nearby"),
    });
  }

  return picks;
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
  const hasQuery = query.trim().length > 0;
  const scoped =
    inViewport && mapBounds && !hasQuery
      ? withoutHours.filter((s) => isInBounds(s, mapBounds))
      : withoutHours;
  return scoped.filter(
    (s) =>
      s.lifecycleStatus !== "closed" &&
      s.closureStatus !== "temporarilyClosed" &&
      (!s.businessHours || s.businessHours.kind === "irregular"),
  ).length;
}

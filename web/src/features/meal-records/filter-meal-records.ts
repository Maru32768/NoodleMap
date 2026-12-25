import type { CategorySlug } from "@/features/categories/categories.ts";
import type { MapBounds } from "@/features/map/map-handle.ts";
import type { MealRecord } from "@/features/meal-records/api/use-meal-records.ts";
import {
  getShopSearchFields,
  normalizeForSearch,
} from "@/features/search/normalize.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";

export type CategoryChoice = CategorySlug | "all";
export type MealRecordsOrder = "desc" | "asc";

export interface MealRecordsFilterCriteria {
  readonly category: CategoryChoice;
  readonly venueId: string;
  readonly shopId?: string;
  readonly from: string;
  readonly to: string;
  readonly query: string;
  readonly order: MealRecordsOrder;
}

// Centered on Japan at a moderate overview zoom so nationwide or occasional
// overseas records do not zoom the map out to the whole globe.
export const JAPAN_MAP_CENTER: [number, number] = [36.2, 138.2];
export const JAPAN_MAP_ZOOM = 5;
export const JAPAN_OVERVIEW_BOUNDS: MapBounds = {
  north: 42.5,
  south: 30.8,
  east: 142.5,
  west: 129.5,
};
const MAX_LOCAL_LAT_SPAN = 10;
const MAX_LOCAL_LNG_SPAN = 12;

export function parseMealSearchTokens(query: string): string[] {
  const normalized = normalizeForSearch(query).trim();
  return normalized ? normalized.split(/\s+/) : [];
}

function buildMealRecordSearchFields(
  record: MealRecord,
  shopById?: ReadonlyMap<string, Shop>,
): string[] {
  const fields: string[] = [];
  for (const shop of record.shops) {
    const fullShop = shopById?.get(shop.id);
    if (fullShop) {
      fields.push(...getShopSearchFields(fullShop));
    } else {
      fields.push(normalizeForSearch(shop.name));
    }
  }
  if (record.venue?.name) {
    fields.push(normalizeForSearch(record.venue.name));
  }
  for (const item of record.menuItems) {
    fields.push(normalizeForSearch(item.name));
  }
  if (record.publicNote) {
    fields.push(normalizeForSearch(record.publicNote));
  }
  if (record.privateNote) {
    fields.push(normalizeForSearch(record.privateNote));
  }
  return fields;
}

function matchesMealRecordQuery(
  record: MealRecord,
  tokens: readonly string[],
  shopById?: ReadonlyMap<string, Shop>,
): boolean {
  if (tokens.length === 0) {
    return true;
  }
  const fields = buildMealRecordSearchFields(record, shopById);
  return tokens.every((token) => fields.some((field) => field.includes(token)));
}

export function filterMealRecords(
  records: readonly MealRecord[],
  criteria: MealRecordsFilterCriteria,
  shopById?: ReadonlyMap<string, Shop>,
): MealRecord[] {
  const tokens = parseMealSearchTokens(criteria.query);
  const filtered = records.filter(
    (record) =>
      (criteria.category === "all" ||
        // A collaboration shows under the category of any of its shops.
        record.shops.some(
          (shop) => shopById?.get(shop.id)?.category === criteria.category,
        )) &&
      (!criteria.venueId || record.venue?.id === criteria.venueId) &&
      (!criteria.shopId ||
        record.shops.some((shop) => shop.id === criteria.shopId)) &&
      // ISO dates compare as strings; an undated record matches no range.
      (!criteria.from || (!!record.eatenOn && record.eatenOn >= criteria.from)) &&
      (!criteria.to || (!!record.eatenOn && record.eatenOn <= criteria.to)) &&
      matchesMealRecordQuery(record, tokens, shopById),
  );
  // The server's newest-first order reversed: undated records, the oldest, come first.
  return criteria.order === "asc" ? filtered.toReversed() : filtered;
}

export interface MealRecordShopsSummary {
  readonly shops: Shop[];
  readonly venueOnlyCount: number;
}

export function collectMealRecordShops(
  records: readonly MealRecord[],
  shopById?: ReadonlyMap<string, Shop>,
): MealRecordShopsSummary {
  const shops: Shop[] = [];
  const seenShopIds = new Set<string>();
  let venueOnlyCount = 0;

  for (const record of records) {
    let matchedAnyShop = false;
    for (const ref of record.shops) {
      const shop = shopById?.get(ref.id);
      if (!shop) {
        continue;
      }
      matchedAnyShop = true;
      if (!seenShopIds.has(shop.id)) {
        seenShopIds.add(shop.id);
        shops.push(shop);
      }
    }
    if (!matchedAnyShop) {
      venueOnlyCount += 1;
    }
  }

  return { shops, venueOnlyCount };
}

const ZOOM_BY_MIN_SPAN: readonly (readonly [number, number])[] = [
  [4, 5],
  [2, 6],
  [1, 7],
  [0.5, 8],
  [0.25, 9],
  [0.12, 10],
  [0.06, 11],
  [0.03, 12],
  [0.015, 13],
];

export function computeShopsMapViewport(shops: readonly Shop[]): {
  center: [number, number];
  zoom: number;
  bounds: MapBounds | null;
} {
  if (shops.length === 0) {
    return { center: JAPAN_MAP_CENTER, zoom: JAPAN_MAP_ZOOM, bounds: null };
  }

  let north = -Infinity;
  let south = Infinity;
  let east = -Infinity;
  let west = Infinity;
  for (const shop of shops) {
    north = Math.max(north, shop.lat);
    south = Math.min(south, shop.lat);
    east = Math.max(east, shop.lng);
    west = Math.min(west, shop.lng);
  }

  const latSpan = north - south;
  const lngSpan = east - west;
  if (latSpan > MAX_LOCAL_LAT_SPAN || lngSpan > MAX_LOCAL_LNG_SPAN) {
    return {
      center: JAPAN_MAP_CENTER,
      zoom: JAPAN_MAP_ZOOM,
      bounds: JAPAN_OVERVIEW_BOUNDS,
    };
  }

  const span = Math.max(latSpan, lngSpan);
  const zoom =
    ZOOM_BY_MIN_SPAN.find(([minSpan]) => span > minSpan)?.[1] ?? 14;

  return {
    center: [(north + south) / 2, (east + west) / 2],
    zoom,
    bounds: { north, south, east, west },
  };
}

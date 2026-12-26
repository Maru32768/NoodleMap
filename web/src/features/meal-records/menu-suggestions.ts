import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import {
  fetchMealRecords,
  MEAL_RECORDS_PATH,
  MealRecord,
  mealRecordsCacheScope,
  useMealRecords,
  visibleMealRecord,
} from "@/features/meal-records/api/use-meal-records.ts";
import { normalizeForSearch } from "@/features/search/normalize.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { useId, useMemo } from "react";
import useSWR from "swr";

export interface MenuSuggestion {
  readonly name: string;
  /** Most recent recorded price among past meal records, if any. */
  readonly price?: number;
  /** Whether the most recent occurrence of this menu item was 限定. */
  readonly isLimited: boolean;
  /** Number of past meal records containing this menu item. */
  readonly count: number;
}

function compareRecordsNewestFirst(a: MealRecord, b: MealRecord): number {
  const aDate = a.eatenOn ?? "";
  const bDate = b.eatenOn ?? "";
  if (aDate !== bDate) {
    return bDate.localeCompare(aDate);
  }
  return 0;
}

function uniqueRecordsNewestFirst(
  records: readonly MealRecord[],
  excludeRecordId?: string,
): MealRecord[] {
  const seen = new Set<string>();
  const unique: MealRecord[] = [];
  for (const record of records) {
    if (record.id === excludeRecordId || seen.has(record.id)) {
      continue;
    }
    seen.add(record.id);
    unique.push(record);
  }
  return unique.sort(compareRecordsNewestFirst);
}

/**
 * Aggregates distinct menu items from past meal records: regular menus before
 * 限定 menus, then higher visit count first, then most recently eaten first.
 * Price falls back to the latest visit that recorded one.
 */
export function buildMenuSuggestions(
  records: readonly MealRecord[],
  excludeRecordId?: string,
): MenuSuggestion[] {
  const ordered = uniqueRecordsNewestFirst(records, excludeRecordId);
  const byName = new Map<
    string,
    {
      name: string;
      price?: number;
      isLimited: boolean;
      count: number;
      firstOrder: number;
    }
  >();
  let order = 0;
  for (const record of ordered) {
    const seenInRecord = new Set<string>();
    for (const item of record.menuItems) {
      const name = item.name.trim();
      if (!name) {
        continue;
      }
      const existing = byName.get(name);
      if (!existing) {
        byName.set(name, {
          name,
          price: item.price,
          isLimited: item.isLimited,
          count: 1,
          firstOrder: order++,
        });
        seenInRecord.add(name);
      } else {
        if (existing.price === undefined && item.price !== undefined) {
          existing.price = item.price;
        }
        if (!seenInRecord.has(name)) {
          existing.count++;
          seenInRecord.add(name);
        }
      }
    }
  }
  return [...byName.values()]
    .sort((a, b) => {
      if (a.isLimited !== b.isLimited) {
        return a.isLimited ? 1 : -1;
      }
      if (a.count !== b.count) {
        return b.count - a.count;
      }
      return a.firstOrder - b.firstOrder;
    })
    .map(({ name, price, isLimited, count }) => ({
      name,
      price,
      isLimited,
      count,
    }));
}

/**
 * Distinct venue names from the selected shops' past meal records, newest first,
 * so venues a shop has already appeared at surface at the top of 催事・出店先.
 */
export function buildPreferredVenueNames(
  records: readonly MealRecord[],
  excludeRecordId?: string,
): string[] {
  const ordered = uniqueRecordsNewestFirst(records, excludeRecordId);
  const names: string[] = [];
  const seen = new Set<string>();
  for (const record of ordered) {
    const name = record.venue?.name.trim();
    if (!name || seen.has(name)) {
      continue;
    }
    seen.add(name);
    names.push(name);
  }
  return names;
}

/**
 * Filters items by whitespace-separated tokens after kana/width/case normalization.
 */
export function filterSuggestionsByQuery<T>(
  items: readonly T[],
  textOf: (item: T) => string,
  query: string,
): T[] {
  const tokens = normalizeForSearch(query).trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) {
    return [...items];
  }
  return items.filter((item) => {
    const normalized = normalizeForSearch(textOf(item));
    return tokens.every((token) => normalized.includes(token));
  });
}

/**
 * Loads past meal records for the shops currently selected in the form.
 * Reuses the single-shop `useMealRecords` SWR cache when 1 shop is selected,
 * and skips shops whose `mealRecordCount` is 0 so unvisited shops do not fetch.
 */
export function useShopRecordsForSuggestions(
  shopIds: readonly string[],
  shops: readonly Pick<Shop, "id" | "mealRecordCount">[] | undefined,
): readonly MealRecord[] {
  const user = useCurrentUser();
  const hookId = useId();
  const scope = mealRecordsCacheScope(user, hookId);

  const fetchIds = useMemo(() => {
    if (!shops) {
      return [];
    }
    const countById = new Map(shops.map((s) => [s.id, s.mealRecordCount]));
    return shopIds.filter((id) => (countById.get(id) ?? 0) > 0);
  }, [shopIds, shops]);

  const firstShopId = fetchIds[0] ?? null;
  const first = useMealRecords(firstShopId);

  const restIdsKey = useMemo(
    () =>
      fetchIds.length > 1 ? [...fetchIds.slice(1)].sort().join(",") : null,
    [fetchIds],
  );
  const rest = useSWR(
    restIdsKey && scope !== null
      ? ([MEAL_RECORDS_PATH, "multi", restIdsKey, scope] as const)
      : null,
    async ([, , joined]) => {
      const ids = joined.split(",");
      const results = await Promise.allSettled(
        ids.map((id) => fetchMealRecords(id)),
      );
      const fulfilled = results.flatMap((r) =>
        r.status === "fulfilled" ? r.value : [],
      );
      if (
        fulfilled.length === 0 &&
        results.some((r) => r.status === "rejected")
      ) {
        const firstRejected = results.find((r) => r.status === "rejected");
        throw firstRejected?.reason;
      }
      return fulfilled.map((record) => visibleMealRecord(record, user));
    },
    { revalidateOnFocus: false, revalidateOnReconnect: false },
  );

  return useMemo(() => {
    const primary = first.mealRecords ?? [];
    const extra = restIdsKey ? (rest.data ?? []) : [];
    if (extra.length === 0) {
      return primary;
    }
    return [...primary, ...extra];
  }, [first.mealRecords, restIdsKey, rest.data]);
}

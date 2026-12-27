import {
  CurrentUser,
  GUEST_USER,
  useCurrentUser,
} from "@/features/auth/use-current-user.ts";
import {
  confirmsMealTarget,
  validMeal,
  validMealList,
} from "@/features/meal-records/api/meal-response.ts";
import { SHOPS_KEY } from "@/features/shops/api/use-shops.ts";
import type { components } from "@/generated/api.ts";
import { readableRows } from "@/utils/api-values.ts";
import {
  ApiError,
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  isApiNotFound,
  responseJson,
  responseList,
  throwApiError,
  toApiError,
  withApiError,
  withApiResult,
} from "@/utils/request.ts";
import { useCallback, useId, useMemo } from "react";
import useSWR, { SWRResponse, useSWRConfig } from "swr";

export type MealRecord = components["schemas"]["MealRecord"];
export type MealRecordInput = components["schemas"]["MealRecordInput"];
export type MealRecordField = components["schemas"]["MealRecordField"];
export type MenuItem = components["schemas"]["MenuItem"];
export type MenuItemInput = components["schemas"]["MenuItemInput"];
export type SaveMealRecordErrorBody =
  | ApiErrorBodyFor<"/api/v1/auth/meal-records", "post">
  | ApiErrorBodyFor<"/api/v1/auth/meal-records/{mealRecordId}", "put">;
type DeleteMealRecordErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-records/{mealRecordId}",
  "delete"
>;

export const MEAL_RECORDS_PATH = "/api/v1/shops/{id}/meal-records";

/**
 * Keyed by user and role so a cached privateNote never outlives admin access.
 * When /auth/me failed the viewer is unknown (the cookie may still be the
 * admin's), so `unknownOwner` keeps that cache entry private to one hook.
 */
/**
 * Cache scope for meal-record endpoints whose payload varies by auth role.
 * Returns `null` while auth is pending so SWR defers fetching until known.
 */
export function mealRecordsCacheScope(
  user: CurrentUser,
  unknownOwner = "unknown",
): string | null {
  if (user.type !== "guest") {
    return `${user.type}:${user.id}`;
  }
  if (user.authPending) {
    return null;
  }
  return user.authError ? `unknown:${unknownOwner}` : "guest";
}

// The session cookie may have changed in another tab since /auth/me.
export function visibleMealRecord(
  record: MealRecord,
  user: CurrentUser,
): MealRecord {
  return user.type === "admin" || record.privateNote === undefined
    ? record
    : { ...record, privateNote: undefined };
}

export const mealRecordsKey = (
  shopId: string | null,
  user: CurrentUser,
  unknownOwner = "unknown",
) => {
  if (!shopId) {
    return null;
  }
  const scope = mealRecordsCacheScope(user, unknownOwner);
  return scope === null ? null : ([MEAL_RECORDS_PATH, shopId, scope] as const);
};

export const VENUES_PATH = "/api/v1/venues";
export const VENUE_MEAL_RECORDS_PATH = "/api/v1/venues/{venueId}/meal-records";
const ALL_MEAL_RECORDS_PATH = "/api/v1/meal-records";
export const MEAL_RECORD_DRAFTS_PATH = "/api/v1/auth/meal-record-drafts";
const SINGLE_MEAL_RECORD_PATH = "/api/v1/meal-records/{mealRecordId}";
const isRecordKey = (key: unknown) =>
  Array.isArray(key) &&
  [
    MEAL_RECORDS_PATH,
    VENUES_PATH,
    VENUE_MEAL_RECORDS_PATH,
    ALL_MEAL_RECORDS_PATH,
    MEAL_RECORD_DRAFTS_PATH,
    SINGLE_MEAL_RECORD_PATH,
  ].includes(key[0]);

export type MealListError = ApiError & { partialRecords?: MealRecord[] };

export function throwMealListError(
  error: ApiError,
  records: MealRecord[] | undefined,
  belongs?: (record: MealRecord) => boolean,
): never {
  if (error.status === 200 && Array.isArray(records)) {
    // Only the public view opts into this fallback. Keep private notes out
    // of errors, and incomplete lists out of the editor's cached data.
    const partialRecords = readableRows(
      records,
      (record) => validMeal(record) && (!belongs || belongs(record)),
    ).map((record) => visibleMealRecord(record, GUEST_USER));
    if (partialRecords.length) {
      throw Object.assign(error, { partialRecords });
    }
  }
  throw error;
}

/** Every 食べた記録, newest first; privateNote only for the admin. */
export function useAllMealRecords() {
  const user = useCurrentUser();
  const owner = useId();
  const scope = mealRecordsCacheScope(user, owner);
  return useSWR<MealRecord[], MealListError>(
    scope === null ? null : ([ALL_MEAL_RECORDS_PATH, scope] as const),
    () =>
      withApiError(ALL_MEAL_RECORDS_PATH, async () => {
        const res = await apiClient.GET(ALL_MEAL_RECORDS_PATH, {
          parseAs: "arrayBuffer",
        });
        const records = responseList(res.data, "mealRecords");
        if (res.response.status !== 200 || !validMealList(records)) {
          throwMealListError(
            toApiError(ALL_MEAL_RECORDS_PATH, res.response, res.error),
            records,
          );
        }
        return records.map((record) => visibleMealRecord(record, user));
      }),
    { revalidateOnFocus: false, revalidateOnReconnect: false },
  );
}

/** Single meal record by id; privateNote is returned only for admins. */
export function useMealRecord(mealRecordId: string | undefined) {
  const user = useCurrentUser();
  const owner = useId();
  const scope = mealRecordsCacheScope(user, owner);
  return useSWR(
    mealRecordId && scope !== null
      ? ([SINGLE_MEAL_RECORD_PATH, mealRecordId, scope] as const)
      : null,
    ([, id]) =>
      withApiError(SINGLE_MEAL_RECORD_PATH, async () => {
        const res = await apiClient.GET(SINGLE_MEAL_RECORD_PATH, {
          params: { path: { mealRecordId: id } },
          parseAs: "arrayBuffer",
        });
        const record = responseJson<MealRecord>(res.data);
        if (
          res.response.status !== 200 ||
          !validMeal(record) ||
          record.id.toLowerCase() !== id.toLowerCase()
        ) {
          throwApiError(SINGLE_MEAL_RECORD_PATH, res.response, res.error);
        }
        return visibleMealRecord(record, user);
      }),
    { revalidateOnFocus: false, revalidateOnReconnect: false },
  );
}

/** A shop's 食べた記録, newest first; privateNote only for the admin. Throws `ApiError`. */
export function fetchMealRecords(shopId: string): Promise<MealRecord[]> {
  return withApiError("/api/v1/shops/{id}/meal-records", async () => {
    const res = await apiClient.GET("/api/v1/shops/{id}/meal-records", {
      params: { path: { id: shopId } },
      parseAs: "arrayBuffer",
    });
    const records = responseList(res.data, "mealRecords");
    const belongs = (record: MealRecord) =>
      record.shops.some((shop) => shop.id === shopId.toLowerCase());
    if (
      res.response.status !== 200 ||
      !validMealList(records) ||
      !records.every(belongs)
    ) {
      throwMealListError(
        toApiError(MEAL_RECORDS_PATH, res.response, res.error),
        records,
        belongs,
      );
    }
    return records;
  });
}

export function postMealRecord(input: MealRecordInput) {
  return withApiResult<MealRecord, SaveMealRecordErrorBody>(
    "/api/v1/auth/meal-records",
    async () => {
      const res = await apiClient.POST("/api/v1/auth/meal-records", {
        body: input,
        parseAs: "arrayBuffer",
      });
      const saved = responseJson<MealRecord>(res.data);
      if (
        res.response.status !== 200 ||
        !validMeal(saved) ||
        saved.images.length > 0 ||
        !confirmsMealTarget(input, saved, saved.venue?.name)
      ) {
        return apiError("/api/v1/auth/meal-records", res.response, res.error);
      }
      return apiOk(saved);
    },
  );
}

/** Replaces every field of the mealRecord: an omitted field is cleared. */
export function putMealRecord(mealRecordId: string, input: MealRecordInput) {
  return withApiResult<MealRecord, SaveMealRecordErrorBody>(
    "/api/v1/auth/meal-records/{mealRecordId}",
    async () => {
      const res = await apiClient.PUT(
        "/api/v1/auth/meal-records/{mealRecordId}",
        {
          params: { path: { mealRecordId } },
          body: input,
          parseAs: "arrayBuffer",
        },
      );
      const saved = responseJson<MealRecord>(res.data);
      if (
        res.response.status !== 200 ||
        !validMeal(saved) ||
        !confirmsMealTarget(input, saved, saved.venue?.name) ||
        saved.id.toLowerCase() !== mealRecordId.toLowerCase()
      ) {
        return apiError(
          "/api/v1/auth/meal-records/{mealRecordId}",
          res.response,
          res.error,
        );
      }
      return apiOk(saved);
    },
  );
}

/** The input that keeps every field of `mealRecord` through {@link putMealRecord}. */
export function mealRecordInputOf(mealRecord: MealRecord): MealRecordInput {
  // Every key required, so a field added to MealRecordInput fails to compile here.
  const input: { [K in keyof Required<MealRecordInput>]: MealRecordInput[K] } =
    {
      shopIds: mealRecord.shops.map((shop) => shop.id),
      eatenOn: mealRecord.eatenOn,
      menuItems: mealRecord.menuItems.map(({ name, isLimited, price }) => ({
        name,
        isLimited,
        price,
      })),
      rate: mealRecord.rate,
      // Keeping a record leaves the shops' own お気に入り度 alone.
      rateShopIds: undefined,
      venueName: mealRecord.venue?.name,
      publicNote: mealRecord.publicNote,
      privateNote: mealRecord.privateNote,
    };
  return input;
}

function createMealRecordsReturn<TActions extends Record<string, unknown>>(
  resp: SWRResponse<MealRecord[], MealListError>,
  actions: TActions,
) {
  return {
    get mealRecords() {
      return resp.data;
    },
    get error() {
      return resp.error;
    },
    get isValidating() {
      return resp.isValidating;
    },
    ...actions,
  };
}

/** A shop's 食べた記録, newest first; privateNote only for the admin. Pass null to skip loading. */
export function useMealRecords(shopId: string | null) {
  const currentUser = useCurrentUser();
  const hookId = useId();
  const resp = useSWR(
    mealRecordsKey(shopId, currentUser, hookId),
    async ([, id]) =>
      (await fetchMealRecords(id)).map((record) =>
        visibleMealRecord(record, currentUser),
      ),
    { revalidateOnFocus: false, revalidateOnReconnect: false },
  );
  const { mutate } = resp;
  // Called with no argument: mutate(data) would replace the cache.
  const retry = useCallback(() => mutate(), [mutate]);

  return createMealRecordsReturn(resp, { retry });
}

/**
 * Refetches every shop and venue record view (`mealRecords`), the shop list
 * (`shops`: 食べた, お気に入り度, mealRecordCount, 代表写真) or both (`all`).
 */
export function useRevalidateRecords() {
  const { mutate } = useSWRConfig();
  const mealRecords = useCallback(() => mutate(isRecordKey), [mutate]);
  const shops = useCallback(() => mutate(SHOPS_KEY), [mutate]);
  const all = useCallback(
    () => Promise.all([mealRecords(), shops()]),
    [mealRecords, shops],
  );
  return useMemo(
    () => ({ mealRecords, shops, all }),
    [mealRecords, shops, all],
  );
}

/** Admin writes to a shop's 食べた記録. Each success refetches the mealRecords and the shop list (食べた, お気に入り度, mealRecordCount). */
export function useMealRecordMutations() {
  const revalidate = useRevalidateRecords().all;

  const addMealRecord = useCallback(
    async (input: MealRecordInput) => {
      const result = await postMealRecord(input);
      if (result.ok) {
        await revalidate();
      }
      return result;
    },
    [revalidate],
  );

  const updateMealRecord = useCallback(
    async (mealRecordId: string, input: MealRecordInput) => {
      const result = await putMealRecord(mealRecordId, input);
      // not_found: deleted elsewhere, so refresh to drop it from the list.
      if (result.ok || isApiNotFound(result.error)) {
        await revalidate();
      }
      return result;
    },
    [revalidate],
  );

  const deleteMealRecord = useCallback(
    (mealRecordId: string) =>
      withApiResult<void, DeleteMealRecordErrorBody>(
        "/api/v1/auth/meal-records/{mealRecordId}",
        async () => {
          const res = await apiClient.DELETE(
            "/api/v1/auth/meal-records/{mealRecordId}",
            {
              parseAs: "arrayBuffer",
              params: { path: { mealRecordId } },
            },
          );
          if (res.response.status !== 204) {
            if (isApiNotFound(res)) {
              // Deleted elsewhere: refresh so it leaves the list.
              await revalidate();
            }
            return apiError(
              "/api/v1/auth/meal-records/{mealRecordId}",
              res.response,
              res.error,
            );
          }
          await revalidate();
          return apiOk(undefined);
        },
      ),
    [revalidate],
  );

  return { addMealRecord, updateMealRecord, deleteMealRecord };
}

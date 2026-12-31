import {
  confirmsTagSet,
  readableShops,
  validShop,
  validTags,
} from "@/features/shops/api/shop-response.ts";
import { isApiImageUrl } from "@/features/shops/shop-links.ts";
import type {
  ShopClosureStatus,
  ShopEatenStatus,
  ShopLifecycleStatus,
  ShopRecencyStatus,
  SystemTagDef,
  SystemTagSlug,
} from "@/features/shops/status.ts";
import {
  parseShopDate,
  shopClosureStatus,
  shopDisplaySystemTags,
  shopEatenStatus,
  shopLifecycleStatus,
  shopRecencyStatus,
  shopSystemTagSlugs,
  WISH_LEVELS,
} from "@/features/shops/status.ts";
import type { components } from "@/generated/api.ts";
import {
  compareWithSavedCopy,
  isSavedCopy,
  loadWithSnapshot,
  saveSnapshot,
} from "@/utils/device-snapshot.ts";
import {
  apiClient,
  ApiError,
  apiError,
  ApiErrorBodyFor,
  apiOk,
  isApiNotFound,
  responseJson,
  responseList,
  throwApiError,
  toApiError,
  withApiError,
  withApiResult,
} from "@/utils/request.ts";
import { toastApiError } from "@/utils/toast.ts";
import dayjs, { type Dayjs } from "dayjs";
import { useCallback } from "react";
import useSWR, { SWRConfiguration, SWRResponse, useSWRConfig } from "swr";

type ApiShop = components["schemas"]["Shop"];

export type Shop = ApiShop & {
  // Unset means 行きたい in filters. A newer server's level need not mean that.
  readonly unknownWishLevel?: boolean;
  // Opened/closed dates parsed once at fetch time into local-midnight dayjs
  // values (null when absent or unparseable), so status derivation never
  // reparses the same strings on every render. See decorateShop below.
  readonly openedAtDate: Dayjs | null;
  readonly closedAtDate: Dayjs | null;
  readonly lifecycleStatus: ShopLifecycleStatus;
  readonly recencyStatus: ShopRecencyStatus;
  readonly closureStatus: ShopClosureStatus;
  readonly eatenStatus: ShopEatenStatus;
  readonly systemTagSlugs: readonly SystemTagSlug[];
  readonly displaySystemTags: readonly SystemTagDef[];
};

// Attaches the cached parsed dates and status tags. Run wherever a raw API
// shop enters the SWR cache.
export function decorateShop(shop: ApiShop, now: Dayjs = dayjs()): Shop {
  const unknownWishLevel =
    shop.wishLevel !== undefined && !WISH_LEVELS.includes(shop.wishLevel);
  const datedShop = {
    ...shop,
    wishLevel: unknownWishLevel ? undefined : shop.wishLevel,
    unknownWishLevel,
    coverPhotoUrl: isApiImageUrl(shop.coverPhotoUrl)
      ? shop.coverPhotoUrl
      : undefined,
    coverThumbUrl: isApiImageUrl(shop.coverThumbUrl)
      ? shop.coverThumbUrl
      : undefined,
    openedAtDate: parseShopDate(shop.openedAt),
    closedAtDate: parseShopDate(shop.closedAt),
  };

  const lifecycleStatus = shopLifecycleStatus(datedShop, now);
  const recencyStatus = shopRecencyStatus(datedShop, now);
  const closureStatus = shopClosureStatus(datedShop, now);
  const eatenStatus = shopEatenStatus(datedShop);
  const statusFields = { lifecycleStatus, recencyStatus, closureStatus };
  const systemTagSlugs = shopSystemTagSlugs(statusFields);
  const displaySystemTags = shopDisplaySystemTags(statusFields);

  return {
    ...datedShop,
    lifecycleStatus,
    recencyStatus,
    closureStatus,
    eatenStatus,
    systemTagSlugs,
    displaySystemTags,
  };
}
export type Tag = components["schemas"]["Tag"];
export type TagInput = components["schemas"]["TagInput"];
export type AddShopCommand = components["schemas"]["AddShopRequest"];
export type UpdateShopCommand = components["schemas"]["UpdateShopRequest"];
type AddShopErrorBody = ApiErrorBodyFor<"/api/v1/auth/shops", "post">;
type UpdateShopErrorBody = ApiErrorBodyFor<"/api/v1/auth/shops/{id}", "put">;
type DeleteShopErrorBody = ApiErrorBodyFor<"/api/v1/auth/shops/{id}", "delete">;
export type SaveTagsErrorBody = ApiErrorBodyFor<"/api/v1/auth/tags", "put">;

// Exported so other mutations (e.g. meal records) can revalidate the shop list.
export const SHOPS_KEY = ["/api/v1/shops"];
const TAGS_KEY = ["/api/v1/tags"];

/** Production's shops as they are now. Throws `ApiError`. */
export const fetchShops = () =>
  withApiError("/api/v1/shops", async () => {
    const res = await apiClient.GET("/api/v1/shops", {
      parseAs: "arrayBuffer",
    });
    // openapi-fetch leaves `error` undefined for a non-OK response with an
    // empty body, so the status is checked too (here and below).
    if (res.error || !res.response.ok) {
      throwApiError("/api/v1/shops", res.response, res.error);
    }

    const rows = responseList(res.data, "shops");
    if (res.response.status !== 200 || !res.data || !Array.isArray(rows)) {
      throwApiError("/api/v1/shops", res.response, undefined);
    }
    const shops = decorateRows(rows);
    if (shops.length !== rows.length) {
      // Editors and batch jobs need the entire catalog. Keep the map's
      // fallback on the error so it never replaces a complete SWR result.
      const error = toApiError("/api/v1/shops", res.response, undefined);
      throw shops.length
        ? Object.assign(error, { partialShops: shops })
        : error;
    }
    saveSnapshot("shops", res.data);
    return shops;
  });

function decorateRows(rows: ApiShop[]) {
  const now = dayjs();
  return readableShops(rows).map((shop) => decorateShop(shop, now));
}

function shopsFromSnapshot(body: ArrayBuffer) {
  const rows = responseList(body, "shops");
  if (!Array.isArray(rows)) {
    return undefined;
  }
  const shops = decorateRows(rows);
  return shops.length === rows.length ? shops : undefined;
}

/** Production's tags as they are now. Throws `ApiError`. */
export const fetchTags = () =>
  withApiError("/api/v1/tags", async () => {
    const res = await apiClient.GET("/api/v1/tags", { parseAs: "arrayBuffer" });
    if (res.error || !res.response.ok) {
      throwApiError("/api/v1/tags", res.response, res.error);
    }

    const tags = responseList(res.data, "tags");
    if (res.response.status !== 200 || !res.data || !validTags(tags)) {
      throwApiError("/api/v1/tags", res.response, undefined);
    }
    saveSnapshot("tags", res.data);
    return tags;
  });

function tagsFromSnapshot(body: ArrayBuffer) {
  const tags = responseList(body, "tags");
  return validTags(tags) ? tags : undefined;
}

/** Sends one update and leaves the SWR cache alone, for callers that update many shops. */
export const putShop = (id: string, command: UpdateShopCommand) =>
  withApiResult<ApiShop | undefined, UpdateShopErrorBody>(
    "/api/v1/auth/shops/{id}",
    async () => {
      const res = await apiClient.PUT("/api/v1/auth/shops/{id}", {
        params: { path: { id } },
        body: command,
        parseAs: "arrayBuffer",
      });
      if (res.response.status !== 200) {
        return apiError("/api/v1/auth/shops/{id}", res.response, res.error);
      }

      // Older servers during rolling deploys answer 200 with an empty body.
      if (!res.data?.byteLength) {
        return apiOk(undefined);
      }
      const updated = responseJson<ApiShop>(res.data);
      if (
        !validShop(updated, {
          preserveLinks: command.links === undefined,
          preserveWishLevel: command.wishLevel === undefined,
        }) ||
        updated.id !== id
      ) {
        return apiError("/api/v1/auth/shops/{id}", res.response, undefined);
      }
      return apiOk(updated);
    },
  );

// Kept outside hooks so React Compiler compiles useShops/useTags while preserving
// SWR's lazy property access tracking on resp.data / resp.isValidating / resp.error.
function createShopsReturn<TActions extends Record<string, unknown>>(
  resp: SWRResponse<Shop[], ApiError & { partialShops?: Shop[] }>,
  actions: TActions,
) {
  return {
    get shops() {
      return resp.data;
    },
    get fromSavedCopy() {
      return isSavedCopy(resp.data);
    },
    get partialShops() {
      return resp.data ? undefined : resp.error?.partialShops;
    },
    get isValidating() {
      return resp.isValidating;
    },
    get error() {
      return resp.error;
    },
    ...actions,
  };
}

function createTagsReturn<TActions extends Record<string, unknown>>(
  resp: SWRResponse<Tag[], ApiError>,
  actions: TActions,
) {
  return {
    get tags() {
      return resp.data;
    },
    get fromSavedCopy() {
      return isSavedCopy(resp.data);
    },
    get isLoading() {
      return resp.isLoading;
    },
    ...actions,
  };
}

export function useShops(config?: SWRConfiguration<Shop[]>) {
  const { cache, mutate: mutateCache } = useSWRConfig();
  const loadShops = () =>
    loadWithSnapshot({
      key: SHOPS_KEY,
      name: "shops",
      parse: shopsFromSnapshot,
      fetchFresh: fetchShops,
      cache,
      mutate: mutateCache,
      // SWR's revalidation toasts a failure behind the saved list and retries it.
      onRefreshError: () => void mutateCache(SHOPS_KEY),
    });
  const resp = useSWR(SHOPS_KEY, loadShops, {
    compare: compareWithSavedCopy,
    revalidateIfStale: false,
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
    // Without data, ShopsLoadState shows the failure inline; toast only when
    // a revalidation fails behind stale data that stays on screen.
    onError: (err: ApiError, key: string) => {
      if (cache.get(key)?.data) {
        // Fixed id so SWR's automatic retries replace the toast, not stack it.
        toastApiError(err, {
          id: "shops-revalidate-error",
          fallbackTitle: "店舗一覧を読み込めませんでした",
        });
      }
    },
    ...config,
  });
  const { mutate } = resp;

  const addShop = useCallback(
    (command: AddShopCommand) => {
      return withApiResult<Shop, AddShopErrorBody>(
        "/api/v1/auth/shops",
        async () => {
          const res = await apiClient.POST("/api/v1/auth/shops", {
            body: command,
            parseAs: "arrayBuffer",
          });
          const saved = responseJson<ApiShop>(res.data);
          if (res.response.status !== 200 || !validShop(saved)) {
            return apiError("/api/v1/auth/shops", res.response, res.error);
          }
          const added = decorateShop(saved);
          mutate((current) => {
            // An in-flight list refresh may already include the server's new ID.
            if (!current || current.some((shop) => shop.id === added.id)) {
              return current;
            }

            return [...current, added];
          }, false);

          return apiOk(added);
        },
      );
    },
    [mutate],
  );

  const updateShop = useCallback(
    async (id: string, command: UpdateShopCommand) => {
      const result = await putShop(id, command);
      if (!result.ok) {
        if (isApiNotFound(result.error)) {
          // Deleted elsewhere: drop it so the edit modal and selection close.
          mutate((current) => current?.filter((x) => x.id !== id), false);
        }
        return result;
      }

      if (result.data) {
        const updated = decorateShop(result.data);
        mutate(
          (current) =>
            current?.map((shop) => (shop.id === id ? updated : shop)),
          false,
        );
      } else {
        await mutate();
      }

      return result;
    },
    [mutate],
  );

  const deleteShop = useCallback(
    (id: string) => {
      return withApiResult<void, DeleteShopErrorBody>(
        "/api/v1/auth/shops/{id}",
        async () => {
          const res = await apiClient.DELETE("/api/v1/auth/shops/{id}", {
            parseAs: "arrayBuffer",
            params: {
              path: { id },
            },
          });
          // A shop that is already gone (e.g. deleted elsewhere) counts as deleted.
          if (res.response.status !== 204 && !isApiNotFound(res)) {
            return apiError("/api/v1/auth/shops/{id}", res.response, res.error);
          }

          mutate((current) => current?.filter((x) => x.id !== id), false);

          return apiOk(undefined);
        },
      );
    },
    [mutate],
  );

  const setRepresentativeMealRecord = useCallback(
    (id: string, mealRecordId?: string) =>
      withApiResult<
        void,
        ApiErrorBodyFor<
          "/api/v1/auth/shops/{id}/representative-meal-record",
          "put"
        >
      >("/api/v1/auth/shops/{id}/representative-meal-record", async () => {
        const res = await apiClient.PUT(
          "/api/v1/auth/shops/{id}/representative-meal-record",
          {
            params: { path: { id } },
            body: { mealRecordId },
            parseAs: "arrayBuffer",
          },
        );
        if (res.response.status !== 204) {
          return apiError(
            "/api/v1/auth/shops/{id}/representative-meal-record",
            res.response,
            res.error,
          );
        }
        await mutate();
        return apiOk(undefined);
      }),
    [mutate],
  );

  const setShopRate = useCallback(
    (id: string, rate?: number) =>
      withApiResult<
        void,
        ApiErrorBodyFor<"/api/v1/auth/shops/{id}/rate", "put">
      >("/api/v1/auth/shops/{id}/rate", async () => {
        const res = await apiClient.PUT("/api/v1/auth/shops/{id}/rate", {
          parseAs: "arrayBuffer",
          params: { path: { id } },
          body: { rate },
        });
        if (res.response.status !== 204) {
          return apiError(
            "/api/v1/auth/shops/{id}/rate",
            res.response,
            res.error,
          );
        }
        await mutate();
        return apiOk(undefined);
      }),
    [mutate],
  );

  return createShopsReturn(resp, {
    addShop,
    updateShop,
    deleteShop,
    setRepresentativeMealRecord,
    setShopRate,
    mutate,
  });
}

export function useTags(config?: SWRConfiguration<Tag[]>) {
  const { cache, mutate: mutateCache } = useSWRConfig();
  const resp = useSWR(
    TAGS_KEY,
    () =>
      loadWithSnapshot({
        key: TAGS_KEY,
        name: "tags",
        parse: tagsFromSnapshot,
        fetchFresh: fetchTags,
        cache,
        mutate: mutateCache,
        // The shop list's toast already says the saved copy may be old; try again once back online.
        onRefreshError: () =>
          window.addEventListener(
            "online",
            // The cache may be gone by then, as an unmounted SWRConfig's is.
            () => mutateCache(TAGS_KEY).catch(() => {}),
            { once: true },
          ),
      }).catch((err: ApiError) => {
        toastApiError(err, {
          fallbackTitle: "タグ一覧を読み込めませんでした",
        });
        throw err;
      }),
    {
      compare: compareWithSavedCopy,
      revalidateIfStale: false,
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      ...config,
    },
  );
  const { mutate } = resp;

  const saveTags = useCallback(
    (tags: TagInput[]) => {
      return withApiResult<Tag[], SaveTagsErrorBody>(
        "/api/v1/auth/tags",
        async () => {
          const res = await apiClient.PUT("/api/v1/auth/tags", {
            body: { tags },
          });
          if (res.error || !res.response.ok) {
            return apiError("/api/v1/auth/tags", res.response, res.error);
          }

          if (
            res.response.status !== 200 ||
            !confirmsTagSet(res.data?.tags, tags)
          ) {
            return apiError("/api/v1/auth/tags", res.response, undefined);
          }
          mutate(res.data.tags, false);

          return apiOk(res.data.tags);
        },
      );
    },
    [mutate],
  );

  return createTagsReturn(resp, {
    saveTags,
    mutate,
  });
}

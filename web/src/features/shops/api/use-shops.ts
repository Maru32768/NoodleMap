import { buildShopSearchFields } from "@/features/search/normalize.ts";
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
} from "@/features/shops/status.ts";
import type { components } from "@/generated/api.ts";
import {
  ApiError,
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  throwApiError,
  withApiError,
  withApiResult,
} from "@/utils/request.ts";
import { toastApiError } from "@/utils/toast.ts";
import dayjs, { type Dayjs } from "dayjs";
import { useCallback } from "react";
import useSWR, { SWRConfiguration, SWRResponse, useSWRConfig } from "swr";

type ApiShop = components["schemas"]["Shop"];

export type Shop = ApiShop & {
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
  readonly searchFields: readonly string[];
};

// Attaches the cached parsed dates, status tags, and pre-normalized search
// fields. Run wherever a raw API shop enters the SWR cache.
export function decorateShop(shop: ApiShop, now: Dayjs = dayjs()): Shop {
  const datedShop = {
    ...shop,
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
    searchFields: buildShopSearchFields(shop),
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

/** Production's shops as they are now. Throws `ApiError`. */
export const fetchShops = () =>
  withApiError("/api/v1/shops", async () => {
    const res = await apiClient.GET("/api/v1/shops");
    // openapi-fetch leaves `error` undefined for a non-OK response with an
    // empty body, so the status is checked too (here and below).
    if (res.error || !res.response.ok) {
      throwApiError("/api/v1/shops", res.response, res.error);
    }

    const now = dayjs();
    return res.data.shops.map((shop) => decorateShop(shop, now));
  });

/** Production's tags as they are now. Throws `ApiError`. */
export const fetchTags = () =>
  withApiError("/api/v1/tags", async () => {
    const res = await apiClient.GET("/api/v1/tags");
    if (res.error || !res.response.ok) {
      throwApiError("/api/v1/tags", res.response, res.error);
    }

    return res.data.tags;
  });

/** Sends one update and leaves the SWR cache alone, for callers that update many shops. */
export const putShop = (id: string, command: UpdateShopCommand) =>
  withApiResult<void, UpdateShopErrorBody>(
    "/api/v1/auth/shops/{id}",
    async () => {
      const res = await apiClient.PUT("/api/v1/auth/shops/{id}", {
        params: {
          path: { id },
        },
        body: command,
      });
      if (res.error || !res.response.ok) {
        return apiError("/api/v1/auth/shops/{id}", res.response, res.error);
      }

      return apiOk(undefined);
    },
  );

// Kept outside hooks so React Compiler compiles useShops/useTags while preserving
// SWR's lazy property access tracking on resp.data / resp.isValidating / resp.error.
function createShopsReturn<TActions extends Record<string, unknown>>(
  resp: SWRResponse<Shop[], ApiError>,
  actions: TActions,
) {
  return {
    get shops() {
      return resp.data;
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
    get isLoading() {
      return resp.isLoading;
    },
    ...actions,
  };
}

export function useShops(config?: SWRConfiguration<Shop[]>) {
  const { cache } = useSWRConfig();
  const resp = useSWR(SHOPS_KEY, fetchShops, {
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
          });
          if (res.error || !res.response.ok) {
            return apiError("/api/v1/auth/shops", res.response, res.error);
          }

          const added = decorateShop(res.data);
          mutate((current) => {
            if (!current) {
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
        if (result.error.type === "not_found") {
          // Deleted elsewhere: drop it so the edit modal and selection close.
          mutate((current) => current?.filter((x) => x.id !== id), false);
        }
        return result;
      }

      mutate((current) => {
        if (!current) {
          return current;
        }

        const i = current.findIndex((x) => x.id === id);
        const target = current[i];
        if (!target) {
          return current;
        }
        // tagIds is not part of the Shop shape and tags cannot be derived
        // from ids here; the revalidation triggered below refreshes tags.
        // eaten/rate are ignored by the server (derived from meal records).
        const {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          tagIds: _tagIds,
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          eaten: _eaten,
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          rate: _rate,
          ...shopFields
        } = command;
        const copy = [...current];
        // Re-decorate so the cached date timestamps reflect the edited
        // openedAt/closedAt values, not the previous shop's.
        copy[i] = decorateShop({
          ...current[i],
          ...shopFields,
          // Mirror the server: omitted keeps the 気になる度, "" clears it.
          wishLevel:
            shopFields.wishLevel === undefined
              ? current[i].wishLevel
              : shopFields.wishLevel || undefined,
          // Mirror the server: omitted keeps the reading, blank clears it.
          nameKana:
            shopFields.nameKana === undefined
              ? current[i].nameKana
              : shopFields.nameKana.trim() || undefined,
          // Same for the 公開メモ.
          publicNote:
            shopFields.publicNote === undefined
              ? current[i].publicNote
              : shopFields.publicNote.trim() || undefined,
          // Same: omitted keeps the 臨時休業; no startsOn clears it.
          temporaryClosure:
            shopFields.temporaryClosure === undefined
              ? current[i].temporaryClosure
              : shopFields.temporaryClosure.startsOn
                ? {
                    startsOn: shopFields.temporaryClosure.startsOn,
                    reopensOn: shopFields.temporaryClosure.reopensOn,
                  }
                : undefined,
          // Same: omitted keeps the 営業時間; no kind clears them.
          businessHours:
            shopFields.businessHours === undefined
              ? current[i].businessHours
              : shopFields.businessHours.kind
                ? {
                    kind: shopFields.businessHours.kind,
                    days: shopFields.businessHours.days ?? [],
                    note: shopFields.businessHours.note?.trim() || undefined,
                    checkedOn: shopFields.businessHours.checkedOn || undefined,
                  }
                : undefined,
          googlePlaceId:
            shopFields.googlePlaceId === undefined
              ? current[i].googlePlaceId
              : shopFields.googlePlaceId.trim() || undefined,
          // Same: omitted keeps the links; sent links are trimmed and a
          // blank label is dropped.
          links:
            shopFields.links === undefined
              ? current[i].links
              : shopFields.links.map((link) => ({
                  type: link.type,
                  label: link.label?.trim() || undefined,
                  url: link.url.trim(),
                })),
        });
        return copy;
      }, true);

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
            params: {
              path: { id },
            },
          });
          // A shop that is already gone (e.g. deleted elsewhere) counts as deleted.
          if (
            (res.error || !res.response.ok) &&
            res.error?.type !== "not_found"
          ) {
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
          { params: { path: { id } }, body: { mealRecordId } },
        );
        if (res.error || !res.response.ok) {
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
          params: { path: { id } },
          body: { rate },
        });
        if (res.error || !res.response.ok) {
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
  const resp = useSWR(
    ["/api/v1/tags"],
    () => {
      return fetchTags().catch((err: ApiError) => {
        toastApiError(err, {
          fallbackTitle: "タグ一覧を読み込めませんでした",
        });
        throw err;
      });
    },
    {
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

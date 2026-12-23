import {
  MealRecord,
  useRevalidateRecords,
} from "@/features/meal-records/api/use-meal-records.ts";
import type { PreparedImage } from "@/features/meal-records/prepare-image.ts";
import type { components } from "@/generated/api.ts";
import {
  ApiError,
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  withApiResult,
} from "@/utils/request.ts";
import { useCallback } from "react";

export type MealRecordImage = components["schemas"]["MealRecordImage"];
type UploadMealRecordImageRequest =
  components["schemas"]["UploadMealRecordImageRequest"];
export type UploadMealRecordImageErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-records/{mealRecordId}/images",
  "post"
>;
export type UpdateMealRecordImageErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-record-images/{imageId}",
  "put"
>;
type ReorderMealRecordImagesErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-records/{mealRecordId}/images/order",
  "put"
>;
type DeleteMealRecordImageErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-record-images/{imageId}",
  "delete"
>;

const UPLOAD_TIMEOUT_BASE_MS = 30_000;
// A slow mobile uplink; a request slower than this is treated as stalled.
const UPLOAD_MIN_BYTES_PER_SECOND = 50 * 1024;

/** How long one upload request of `bytes` may take before it is aborted. */
export function uploadTimeoutMs(bytes: number): number {
  return (
    UPLOAD_TIMEOUT_BASE_MS +
    Math.ceil((bytes / UPLOAD_MIN_BYTES_PER_SECOND) * 1000)
  );
}

const DEFAULT_RETRY_AFTER_MS = 5_000;
const MAX_RETRY_AFTER_MS = 30_000;

/** How long a 503 asked to wait (Retry-After in seconds), bounded; 5 s when it did not say. */
export function retryAfterMs(headers: Headers): number {
  const value = headers.get("Retry-After")?.trim();
  const seconds = value ? Number(value) : NaN;
  if (!Number.isFinite(seconds) || seconds < 0) {
    return DEFAULT_RETRY_AFTER_MS;
  }
  return Math.min(seconds * 1000, MAX_RETRY_AFTER_MS);
}

/** Waits `ms`; rejects as soon as `signal` aborts. */
function sleep(ms: number, signal: AbortSignal | undefined) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason);
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason);
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** One upload request, aborted by `signal` or after `timeoutMs`. */
async function postImage(
  mealRecordId: string,
  image: PreparedImage,
  { signal, timeoutMs }: UploadOptions,
) {
  if (signal?.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort);
  const timer =
    timeoutMs === undefined ? undefined : setTimeout(abort, timeoutMs);
  try {
    const form = new FormData();
    form.append("file", image.blob, image.fileName);
    return await apiClient.POST(
      "/api/v1/auth/meal-records/{mealRecordId}/images",
      {
        params: { path: { mealRecordId } },
        signal: controller.signal,
        // openapi-fetch sends a FormData as is (the browser sets the boundary);
        // the generated type models the file part as a string.
        body: form as unknown as UploadMealRecordImageRequest,
      },
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export type UploadMealRecordImageOutcome =
  | { readonly kind: "saved"; readonly image: MealRecordImage }
  | { readonly kind: "aborted" }
  | {
      readonly kind: "uncertain";
      readonly error: ApiError<UploadMealRecordImageErrorBody | undefined>;
    }
  | {
      readonly kind: "busy";
      readonly error: ApiError<UploadMealRecordImageErrorBody | undefined>;
    }
  | {
      readonly kind: "unauthorized";
      readonly error: ApiError<UploadMealRecordImageErrorBody | undefined>;
    }
  | {
      readonly kind: "rejected";
      readonly error: ApiError<UploadMealRecordImageErrorBody | undefined>;
    };

export interface UploadOptions {
  // Aborts the whole upload, the busy-server waits included.
  signal?: AbortSignal;
  // Limits each request; defaults to uploadTimeoutMs(image.blob.size).
  timeoutMs?: number;
  // Maximum extra attempts when the server returns meal_record_image_processing_busy.
  busyRetries?: number;
}

/**
 * Adds one image at the end of the meal record's images, retrying busy-server responses
 * after Retry-After inside a single retry loop. An aborted or timed-out request returns
 * `aborted` (when `signal` aborted) or `uncertain` (the server may still have saved it).
 */
export async function uploadMealRecordImage(
  mealRecordId: string,
  image: PreparedImage,
  options: UploadOptions = {},
): Promise<UploadMealRecordImageOutcome> {
  const effectiveTimeoutMs =
    options.timeoutMs ?? uploadTimeoutMs(image.blob.size);
  const maxBusyRetries = options.busyRetries ?? 1;

  for (let attempt = 0; ; attempt++) {
    // Short-circuit before building FormData / calling fetch so an already-aborted signal
    // avoids wasted work and Node 24 undici's extractBody closed-stream unhandled rejection.
    if (options.signal?.aborted) {
      return { kind: "aborted" };
    }
    const result = await withApiResult<
      MealRecordImage,
      UploadMealRecordImageErrorBody
    >("/api/v1/auth/meal-records/{mealRecordId}/images", async () => {
      const res = await postImage(mealRecordId, image, {
        signal: options.signal,
        timeoutMs: effectiveTimeoutMs,
      });
      if (res.error || !res.response.ok) {
        return apiError(
          "/api/v1/auth/meal-records/{mealRecordId}/images",
          res.response,
          res.error,
        );
      }
      return apiOk(res.data);
    });
    if (result.ok) {
      return { kind: "saved", image: result.data };
    }
    if (options.signal?.aborted) {
      return { kind: "aborted" };
    }
    if (result.error.type === "meal_record_image_processing_busy") {
      if (attempt < maxBusyRetries) {
        try {
          await sleep(retryAfterMs(result.error.headers), options.signal);
        } catch {
          return { kind: "aborted" };
        }
        continue;
      }
      return { kind: "busy", error: result.error };
    }
    if (result.error.status === 0) {
      return { kind: "uncertain", error: result.error };
    }
    if (result.error.status === 401) {
      return { kind: "unauthorized", error: result.error };
    }
    return { kind: "rejected", error: result.error };
  }
}

/** The meal record's images as the server has them now; undefined when they could not be read. */
async function readMealRecordImages({
  id,
  shops,
  venue,
}: Pick<MealRecord, "id" | "shops" | "venue">) {
  // There is no read of one meal record: list its first shop's, or its venue's
  // (a record without shops always has one).
  const signal = AbortSignal.timeout(UPLOAD_TIMEOUT_BASE_MS);
  const read =
    shops.length > 0
      ? apiClient.GET("/api/v1/shops/{id}/meal-records", {
          params: { path: { id: shops[0].id } },
          signal,
        })
      : venue &&
        apiClient.GET("/api/v1/venues/{venueId}/meal-records", {
          params: { path: { venueId: venue.id } },
          signal,
        });
  const res = await read?.catch(() => undefined);
  return res?.data?.mealRecords.find((record) => record.id === id)?.images;
}

/**
 * Admin writes to 記録の画像. None refetches anything: a batch of them ends with one
 * `revalidate` (the meal records and the shop list's 代表写真), failures
 * included. `readImages` is for an upload that could not be confirmed.
 */
export function useMealRecordImageMutations() {
  const revalidate = useRevalidateRecords().all;

  /** Saves the caption trimmed; a blank one clears it. */
  const updateCaption = useCallback(
    (imageId: string, caption: string) =>
      withApiResult<MealRecordImage, UpdateMealRecordImageErrorBody>(
        "/api/v1/auth/meal-record-images/{imageId}",
        async () => {
          const res = await apiClient.PUT(
            "/api/v1/auth/meal-record-images/{imageId}",
            {
              params: { path: { imageId } },
              body: { caption: caption.trim() || undefined },
            },
          );
          if (res.error || !res.response.ok) {
            return apiError(
              "/api/v1/auth/meal-record-images/{imageId}",
              res.response,
              res.error,
            );
          }
          return apiOk(res.data);
        },
      ),
    [],
  );

  /** Replaces the display order with `imageIds`, every image of the mealRecord exactly once. */
  const reorderImages = useCallback(
    (mealRecordId: string, imageIds: string[]) =>
      withApiResult<MealRecordImage[], ReorderMealRecordImagesErrorBody>(
        "/api/v1/auth/meal-records/{mealRecordId}/images/order",
        async () => {
          const res = await apiClient.PUT(
            "/api/v1/auth/meal-records/{mealRecordId}/images/order",
            { params: { path: { mealRecordId } }, body: { imageIds } },
          );
          if (res.error || !res.response.ok) {
            return apiError(
              "/api/v1/auth/meal-records/{mealRecordId}/images/order",
              res.response,
              res.error,
            );
          }
          return apiOk(res.data.images);
        },
      ),
    [],
  );

  const deleteImage = useCallback(
    (imageId: string) =>
      withApiResult<void, DeleteMealRecordImageErrorBody>(
        "/api/v1/auth/meal-record-images/{imageId}",
        async () => {
          const res = await apiClient.DELETE(
            "/api/v1/auth/meal-record-images/{imageId}",
            { params: { path: { imageId } } },
          );
          if (res.error || !res.response.ok) {
            return apiError(
              "/api/v1/auth/meal-record-images/{imageId}",
              res.response,
              res.error,
            );
          }
          return apiOk(undefined);
        },
      ),
    [],
  );

  return {
    uploadImage: uploadMealRecordImage,
    updateCaption,
    reorderImages,
    deleteImage,
    readImages: readMealRecordImages,
    revalidate,
  };
}

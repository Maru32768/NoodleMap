import {
  confirmsCaption,
  confirmsOrder,
  validMeal,
  validMealImage,
} from "@/features/meal-records/api/meal-response.ts";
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
  isUnconfirmedResponse,
  responseJson,
  responseList,
  withApiResult,
} from "@/utils/request.ts";
import { trimMealText } from "@/utils/text-limit.ts";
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

export const UPLOAD_TIMEOUT_BASE_MS = 30_000;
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
  if (!value || !/^\d+$/.test(value)) {
    return DEFAULT_RETRY_AFTER_MS;
  }
  return Math.min(Number(value) * 1000, MAX_RETRY_AFTER_MS);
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

const PUBLISHED_UPLOAD = "/api/v1/auth/meal-records/{mealRecordId}/images";
const DRAFT_UPLOAD = "/api/v1/auth/meal-record-drafts/{draftId}/images";
type UploadTarget = { mealRecordId: string } | { draftId: string };

/** One upload request, aborted by `signal` or after `timeoutMs`. */
async function postImage(
  target: UploadTarget,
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
    // openapi-fetch sends a FormData as is (the browser sets the boundary).
    // The generated type models the file part as a string.
    const request = {
      signal: controller.signal,
      body: form as unknown as UploadMealRecordImageRequest,
      parseAs: "arrayBuffer" as const,
    };
    return "draftId" in target
      ? await apiClient.POST(DRAFT_UPLOAD, {
          ...request,
          params: { path: target },
        })
      : await apiClient.POST(PUBLISHED_UPLOAD, {
          ...request,
          params: { path: target },
        });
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
  knownImageIds?: ReadonlySet<string>;
}

/**
 * Adds one image at the end of the meal record's images, retrying busy-server responses
 * after Retry-After. An `uncertain` or in-flight `aborted` request may still have been saved by the server.
 */
export async function uploadMealRecordImage(
  mealRecordId: string,
  image: PreparedImage,
  options: UploadOptions = {},
): Promise<UploadMealRecordImageOutcome> {
  return uploadRecordImage({ mealRecordId }, image, options);
}

export async function uploadRecordImage(
  target: UploadTarget,
  image: PreparedImage,
  options: UploadOptions,
): Promise<UploadMealRecordImageOutcome> {
  const path = "draftId" in target ? DRAFT_UPLOAD : PUBLISHED_UPLOAD;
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
    >(path, async () => {
      const res = await postImage(target, image, {
        signal: options.signal,
        timeoutMs: effectiveTimeoutMs,
      });
      const saved = responseJson<MealRecordImage>(res.data);
      if (
        res.response.status !== 200 ||
        !validMealImage(saved) ||
        options.knownImageIds?.has(saved.id)
      ) {
        return apiError(path, res.response, res.error);
      }
      return apiOk(saved);
    });
    if (result.ok) {
      return { kind: "saved", image: result.data };
    }
    if (options.signal?.aborted) {
      return { kind: "aborted" };
    }
    if (
      result.error.status === 503 &&
      result.error.type === "meal_record_image_processing_busy"
    ) {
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
    if (result.error.status === 0 || isUnconfirmedResponse(result.error)) {
      return { kind: "uncertain", error: result.error };
    }
    if (result.error.status === 401) {
      return { kind: "unauthorized", error: result.error };
    }
    return { kind: "rejected", error: result.error };
  }
}

/** The meal record's images as the server has them now; undefined when they could not be read. */
async function readMealRecordImages({ id }: Pick<MealRecord, "id">) {
  const signal = AbortSignal.timeout(UPLOAD_TIMEOUT_BASE_MS);
  const res = await apiClient
    .GET("/api/v1/meal-records/{mealRecordId}", {
      params: { path: { mealRecordId: id } },
      parseAs: "arrayBuffer",
      signal,
    })
    .catch(() => undefined);
  const record = responseJson<MealRecord>(res?.data);
  return res?.response.status === 200 &&
    validMeal(record) &&
    record.id === id.toLowerCase()
    ? record.images
    : undefined;
}

const DRAFT_ORDER = "/api/v1/auth/meal-record-drafts/{draftId}/images/order";

export function useImageEdits(target: "published" | "draft") {
  const imagePath =
    target === "draft"
      ? "/api/v1/auth/meal-record-draft-images/{imageId}"
      : "/api/v1/auth/meal-record-images/{imageId}";
  const orderPath =
    target === "draft"
      ? DRAFT_ORDER
      : "/api/v1/auth/meal-records/{mealRecordId}/images/order";

  /** Saves the caption trimmed; a blank one clears it. */
  const updateCaption = useCallback(
    (imageId: string, caption: string) =>
      withApiResult<MealRecordImage, UpdateMealRecordImageErrorBody>(
        imagePath,
        async () => {
          const res = await apiClient.PUT(imagePath, {
            params: { path: { imageId } },
            body: { caption: trimMealText(caption) || undefined },
            parseAs: "arrayBuffer",
          });
          const image = responseJson<MealRecordImage>(res.data);
          if (
            res.response.status !== 200 ||
            !confirmsCaption(image, imageId, caption)
          ) {
            return apiError(imagePath, res.response, res.error);
          }
          return apiOk(image);
        },
      ),
    [imagePath],
  );

  /** Replaces the display order with `imageIds`, every image of the mealRecord exactly once. */
  const reorderImages = useCallback(
    (id: string, imageIds: string[]) =>
      withApiResult<MealRecordImage[], ReorderMealRecordImagesErrorBody>(
        orderPath,
        async () => {
          const request = {
            body: { imageIds },
            parseAs: "arrayBuffer" as const,
          };
          const res =
            orderPath === DRAFT_ORDER
              ? await apiClient.PUT(orderPath, {
                  ...request,
                  params: { path: { draftId: id } },
                })
              : await apiClient.PUT(orderPath, {
                  ...request,
                  params: { path: { mealRecordId: id } },
                });
          const images = responseList(res.data, "images");
          if (res.response.status !== 200 || !confirmsOrder(images, imageIds)) {
            return apiError(orderPath, res.response, res.error);
          }
          return apiOk(images);
        },
      ),
    [orderPath],
  );

  const deleteImage = useCallback(
    (imageId: string) =>
      withApiResult<void, DeleteMealRecordImageErrorBody>(
        imagePath,
        async () => {
          const res = await apiClient.DELETE(imagePath, {
            params: { path: { imageId } },
            parseAs: "arrayBuffer",
          });
          if (res.response.status !== 204) {
            return apiError(imagePath, res.response, res.error);
          }
          return apiOk(undefined);
        },
      ),
    [imagePath],
  );

  return { updateCaption, reorderImages, deleteImage };
}

/**
 * Admin writes to 記録の画像. None refetches anything: a batch of them ends with one
 * `revalidate` (the meal records and the shop list's 代表写真), failures
 * included. `readImages` is for an upload that could not be confirmed.
 */
export function useMealRecordImageMutations() {
  const revalidate = useRevalidateRecords().all;
  const { updateCaption, reorderImages, deleteImage } =
    useImageEdits("published");

  return {
    uploadImage: uploadMealRecordImage,
    updateCaption,
    reorderImages,
    deleteImage,
    readImages: readMealRecordImages,
    revalidate,
  };
}

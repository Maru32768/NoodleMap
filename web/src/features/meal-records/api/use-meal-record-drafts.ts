import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import {
  type MealRecordImage,
  retryAfterMs,
  type UpdateMealRecordImageErrorBody,
  type UploadMealRecordImageErrorBody,
  type UploadMealRecordImageOutcome,
  type UploadOptions,
  uploadTimeoutMs,
} from "@/features/meal-records/api/use-meal-record-images.ts";
import {
  type MealRecord,
  MEAL_RECORD_DRAFTS_PATH,
  useRevalidateRecords,
} from "@/features/meal-records/api/use-meal-records.ts";
import type { PreparedImage } from "@/features/meal-records/prepare-image.ts";
import type { components } from "@/generated/api.ts";
import {
  ApiErrorBodyFor,
  apiClient,
  apiError,
  apiOk,
  throwApiError,
  withApiError,
  withApiResult,
} from "@/utils/request.ts";
import { useCallback, useMemo } from "react";
import useSWR from "swr";

export type MealRecordDraft = components["schemas"]["MealRecordDraft"];
export type MealRecordDraftInput =
  components["schemas"]["MealRecordDraftInput"];
export type SaveMealRecordDraftErrorBody =
  | ApiErrorBodyFor<"/api/v1/auth/meal-record-drafts", "post">
  | ApiErrorBodyFor<"/api/v1/auth/meal-record-drafts/{draftId}", "put">;
export type PublishMealRecordDraftErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-record-drafts/{draftId}/publish",
  "post"
>;
type DeleteMealRecordDraftErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-record-drafts/{draftId}",
  "delete"
>;
type UploadMealRecordImageRequest =
  components["schemas"]["UploadMealRecordImageRequest"];
type ReorderDraftImagesErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-record-drafts/{draftId}/images/order",
  "put"
>;
type DeleteDraftImageErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-record-draft-images/{imageId}",
  "delete"
>;

const UPLOAD_TIMEOUT_BASE_MS = 30_000;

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

async function postDraftImage(
  draftId: string,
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
      "/api/v1/auth/meal-record-drafts/{draftId}/images",
      {
        params: { path: { draftId } },
        signal: controller.signal,
        body: form as unknown as UploadMealRecordImageRequest,
      },
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export async function uploadMealRecordDraftImage(
  draftId: string,
  image: PreparedImage,
  options: UploadOptions = {},
): Promise<UploadMealRecordImageOutcome> {
  const effectiveTimeoutMs =
    options.timeoutMs ?? uploadTimeoutMs(image.blob.size);
  const maxBusyRetries = options.busyRetries ?? 1;

  for (let attempt = 0; ; attempt++) {
    if (options.signal?.aborted) {
      return { kind: "aborted" };
    }
    const result = await withApiResult<
      MealRecordImage,
      UploadMealRecordImageErrorBody
    >("/api/v1/auth/meal-record-drafts/{draftId}/images", async () => {
      const res = await postDraftImage(draftId, image, {
        signal: options.signal,
        timeoutMs: effectiveTimeoutMs,
      });
      if (res.error || !res.response.ok) {
        return apiError(
          "/api/v1/auth/meal-record-drafts/{draftId}/images",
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

async function readDraftImages({ id }: { id: string }) {
  const signal = AbortSignal.timeout(UPLOAD_TIMEOUT_BASE_MS);
  const res = await apiClient
    .GET("/api/v1/auth/meal-record-drafts/{draftId}", {
      params: { path: { draftId: id } },
      signal,
    })
    .catch(() => undefined);
  return res?.data?.images;
}

/** Admin-only unpublished drafts, newest first. */
export function useMealRecordDrafts(enabled = true) {
  const user = useCurrentUser();
  const shouldFetch = enabled && user.type === "admin";
  return useSWR(
    shouldFetch ? ([MEAL_RECORD_DRAFTS_PATH, user.id] as const) : null,
    () =>
      withApiError(MEAL_RECORD_DRAFTS_PATH, async () => {
        const res = await apiClient.GET(MEAL_RECORD_DRAFTS_PATH);
        if (res.error || !res.response.ok) {
          throwApiError(MEAL_RECORD_DRAFTS_PATH, res.response, res.error);
        }
        return res.data.drafts;
      }),
    { revalidateOnFocus: false, revalidateOnReconnect: false },
  );
}

export function useMealRecordDraftMutations() {
  const revalidate = useRevalidateRecords().all;

  const createDraft = useCallback(
    async (input: MealRecordDraftInput) => {
      const result = await withApiResult<
        MealRecordDraft,
        SaveMealRecordDraftErrorBody
      >("/api/v1/auth/meal-record-drafts", async () => {
        const res = await apiClient.POST("/api/v1/auth/meal-record-drafts", {
          body: input,
        });
        if (res.error || !res.response.ok) {
          return apiError(
            "/api/v1/auth/meal-record-drafts",
            res.response,
            res.error,
          );
        }
        return apiOk(res.data);
      });
      if (result.ok) {
        await revalidate();
      }
      return result;
    },
    [revalidate],
  );

  const updateDraft = useCallback(
    async (draftId: string, input: MealRecordDraftInput) => {
      const result = await withApiResult<
        MealRecordDraft,
        SaveMealRecordDraftErrorBody
      >("/api/v1/auth/meal-record-drafts/{draftId}", async () => {
        const res = await apiClient.PUT(
          "/api/v1/auth/meal-record-drafts/{draftId}",
          {
            params: { path: { draftId } },
            body: input,
          },
        );
        if (res.error || !res.response.ok) {
          return apiError(
            "/api/v1/auth/meal-record-drafts/{draftId}",
            res.response,
            res.error,
          );
        }
        return apiOk(res.data);
      });
      if (result.ok || result.error.type === "not_found") {
        await revalidate();
      }
      return result;
    },
    [revalidate],
  );

  const deleteDraft = useCallback(
    (draftId: string) =>
      withApiResult<void, DeleteMealRecordDraftErrorBody>(
        "/api/v1/auth/meal-record-drafts/{draftId}",
        async () => {
          const res = await apiClient.DELETE(
            "/api/v1/auth/meal-record-drafts/{draftId}",
            { params: { path: { draftId } } },
          );
          if (res.error || !res.response.ok) {
            if (res.error?.type === "not_found") {
              await revalidate();
            }
            return apiError(
              "/api/v1/auth/meal-record-drafts/{draftId}",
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

  const publishDraft = useCallback(
    async (draftId: string) => {
      const result = await withApiResult<
        MealRecord,
        PublishMealRecordDraftErrorBody
      >("/api/v1/auth/meal-record-drafts/{draftId}/publish", async () => {
        const res = await apiClient.POST(
          "/api/v1/auth/meal-record-drafts/{draftId}/publish",
          { params: { path: { draftId } } },
        );
        if (res.error || !res.response.ok) {
          return apiError(
            "/api/v1/auth/meal-record-drafts/{draftId}/publish",
            res.response,
            res.error,
          );
        }
        return apiOk(res.data);
      });
      if (result.ok || result.error.type === "not_found") {
        await revalidate();
      }
      return result;
    },
    [revalidate],
  );

  return { createDraft, updateDraft, deleteDraft, publishDraft };
}

export function useMealRecordDraftImageMutations() {
  const revalidate = useRevalidateRecords().all;

  const updateCaption = useCallback(
    (imageId: string, caption: string) =>
      withApiResult<MealRecordImage, UpdateMealRecordImageErrorBody>(
        "/api/v1/auth/meal-record-draft-images/{imageId}",
        async () => {
          const res = await apiClient.PUT(
            "/api/v1/auth/meal-record-draft-images/{imageId}",
            {
              params: { path: { imageId } },
              body: { caption: caption.trim() || undefined },
            },
          );
          if (res.error || !res.response.ok) {
            return apiError(
              "/api/v1/auth/meal-record-draft-images/{imageId}",
              res.response,
              res.error,
            );
          }
          return apiOk(res.data);
        },
      ),
    [],
  );

  const reorderImages = useCallback(
    (draftId: string, imageIds: string[]) =>
      withApiResult<MealRecordImage[], ReorderDraftImagesErrorBody>(
        "/api/v1/auth/meal-record-drafts/{draftId}/images/order",
        async () => {
          const res = await apiClient.PUT(
            "/api/v1/auth/meal-record-drafts/{draftId}/images/order",
            { params: { path: { draftId } }, body: { imageIds } },
          );
          if (res.error || !res.response.ok) {
            return apiError(
              "/api/v1/auth/meal-record-drafts/{draftId}/images/order",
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
      withApiResult<void, DeleteDraftImageErrorBody>(
        "/api/v1/auth/meal-record-draft-images/{imageId}",
        async () => {
          const res = await apiClient.DELETE(
            "/api/v1/auth/meal-record-draft-images/{imageId}",
            { params: { path: { imageId } } },
          );
          if (res.error || !res.response.ok) {
            return apiError(
              "/api/v1/auth/meal-record-draft-images/{imageId}",
              res.response,
              res.error,
            );
          }
          return apiOk(undefined);
        },
      ),
    [],
  );

  return useMemo(
    () => ({
      uploadImage: uploadMealRecordDraftImage,
      updateCaption,
      reorderImages,
      deleteImage,
      readImages: readDraftImages,
      revalidate,
    }),
    [updateCaption, reorderImages, deleteImage, revalidate],
  );
}

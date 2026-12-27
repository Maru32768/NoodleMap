import { useCurrentUser } from "@/features/auth/use-current-user.ts";
import {
  confirmsCaption,
  confirmsMealTarget,
  confirmsOrder,
  validDraft,
  validDraftList,
  validMeal,
} from "@/features/meal-records/api/meal-response.ts";
import {
  type MealRecordImage,
  type UpdateMealRecordImageErrorBody,
  type UploadMealRecordImageOutcome,
  type UploadOptions,
  uploadRecordImage,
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
  isApiNotFound,
  responseJson,
  responseList,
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
type ReorderDraftImagesErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-record-drafts/{draftId}/images/order",
  "put"
>;
type DeleteDraftImageErrorBody = ApiErrorBodyFor<
  "/api/v1/auth/meal-record-draft-images/{imageId}",
  "delete"
>;

const UPLOAD_TIMEOUT_BASE_MS = 30_000;

export async function uploadMealRecordDraftImage(
  draftId: string,
  image: PreparedImage,
  options: UploadOptions = {},
): Promise<UploadMealRecordImageOutcome> {
  return uploadRecordImage({ draftId }, image, options);
}

async function readDraftImages({ id }: { id: string }) {
  const signal = AbortSignal.timeout(UPLOAD_TIMEOUT_BASE_MS);
  const res = await apiClient
    .GET("/api/v1/auth/meal-record-drafts/{draftId}", {
      params: { path: { draftId: id } },
      parseAs: "arrayBuffer",
      signal,
    })
    .catch(() => undefined);
  const record = responseJson<MealRecordDraft>(res?.data);
  return res?.response.status === 200 &&
    validDraft(record) &&
    record.id === id.toLowerCase()
    ? record.images
    : undefined;
}

/** Admin-only unpublished drafts, newest first. */
export function useMealRecordDrafts(enabled = true) {
  const user = useCurrentUser();
  const shouldFetch = enabled && user.type === "admin";
  return useSWR(
    shouldFetch ? ([MEAL_RECORD_DRAFTS_PATH, user.id] as const) : null,
    () =>
      withApiError(MEAL_RECORD_DRAFTS_PATH, async () => {
        const res = await apiClient.GET(MEAL_RECORD_DRAFTS_PATH, {
          parseAs: "arrayBuffer",
        });
        const drafts = responseList(res.data, "drafts");
        if (res.response.status !== 200 || !validDraftList(drafts)) {
          throwApiError(MEAL_RECORD_DRAFTS_PATH, res.response, res.error);
        }
        return drafts;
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
          parseAs: "arrayBuffer",
        });
        const saved = responseJson<MealRecordDraft>(res.data);
        if (
          res.response.status !== 200 ||
          !validDraft(saved) ||
          saved.images.length > 0 ||
          !confirmsMealTarget(input, saved, saved.venueName)
        ) {
          return apiError(
            "/api/v1/auth/meal-record-drafts",
            res.response,
            res.error,
          );
        }
        return apiOk(saved);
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
            parseAs: "arrayBuffer",
          },
        );
        const saved = responseJson<MealRecordDraft>(res.data);
        if (
          res.response.status !== 200 ||
          !validDraft(saved) ||
          !confirmsMealTarget(input, saved, saved.venueName) ||
          saved.id.toLowerCase() !== draftId.toLowerCase()
        ) {
          return apiError(
            "/api/v1/auth/meal-record-drafts/{draftId}",
            res.response,
            res.error,
          );
        }
        return apiOk(saved);
      });
      if (result.ok || isApiNotFound(result.error)) {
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
            { params: { path: { draftId } }, parseAs: "arrayBuffer" },
          );
          if (res.response.status !== 204) {
            if (isApiNotFound(res)) {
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
          { params: { path: { draftId } }, parseAs: "arrayBuffer" },
        );
        const saved = responseJson<MealRecord>(res.data);
        if (
          res.response.status !== 200 ||
          !validMeal(saved) ||
          saved.id === draftId.toLowerCase() ||
          (!saved.shops.length && !saved.venue)
        ) {
          return apiError(
            "/api/v1/auth/meal-record-drafts/{draftId}/publish",
            res.response,
            res.error,
          );
        }
        return apiOk(saved);
      });
      if (result.ok || isApiNotFound(result.error)) {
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
              parseAs: "arrayBuffer",
            },
          );
          const image = responseJson<MealRecordImage>(res.data);
          if (
            res.response.status !== 200 ||
            !confirmsCaption(image, imageId, caption)
          ) {
            return apiError(
              "/api/v1/auth/meal-record-draft-images/{imageId}",
              res.response,
              res.error,
            );
          }
          return apiOk(image);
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
            {
              params: { path: { draftId } },
              body: { imageIds },
              parseAs: "arrayBuffer",
            },
          );
          const images = responseList(res.data, "images");
          if (res.response.status !== 200 || !confirmsOrder(images, imageIds)) {
            return apiError(
              "/api/v1/auth/meal-record-drafts/{draftId}/images/order",
              res.response,
              res.error,
            );
          }
          return apiOk(images);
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
            { params: { path: { imageId } }, parseAs: "arrayBuffer" },
          );
          if (res.response.status !== 204) {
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

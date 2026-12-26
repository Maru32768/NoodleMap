import { uploadMealRecordImage } from "@/features/meal-records/api/use-meal-record-images.ts";
import {
  fetchMealRecords,
  MealRecord,
  type MealRecordInput,
  mealRecordInputOf,
  postMealRecord,
  putMealRecord,
} from "@/features/meal-records/api/use-meal-records.ts";
import { fetchVenueMealRecordsByName } from "@/features/meal-records/api/use-venues.ts";
import { prepareImageForUpload } from "@/features/meal-records/prepare-image.ts";
import {
  decideAction,
  entryShopIds,
  ImportPlan,
  type MealRecordKey,
  PlanEntry,
  RecordTarget,
} from "@/features/photo-import/import-plan.ts";
import {
  RunOutcome,
  RunProgress,
  runProgressOf,
} from "@/features/photo-import/import-state.ts";
import type { Photo } from "@/features/photo-import/photos.ts";
import {
  ApiError,
  apiErrorCode,
  isApiNotFound,
  isUnconfirmedResponse,
} from "@/utils/request.ts";
import { err } from "@/utils/result.ts";
import {
  apiErrorText,
  MEAL_RECORD_IMAGE_UNDECODABLE_MESSAGE,
  MEAL_RECORD_IMAGE_UPLOAD_UNCONFIRMED_MESSAGE,
  mealRecordImageUploadErrorMessage,
} from "@/utils/toast.ts";
import { isUndefined, omitBy } from "es-toolkit";

/** The server's own output size: no pixel beyond it survives the upload anyway. */
export const IMPORT_MAX_EDGE = 2048;
/** Extra tries of one photo while the server says it is busy. */
const MAX_BUSY_RETRIES = 5;
/** Fresh looks at one entry after an outcome only the server knows: status 0, a vanished claim. */
const MAX_REENTRIES = 2;

type Counted = "created" | "claimed" | "resumed" | "alreadyDone";
type Stop =
  | {
      readonly kind: "failed";
      readonly message: string;
      readonly unconfirmed: boolean;
    }
  | { readonly kind: "stopped" }
  | { readonly kind: "unauthorized" };
/** Look at the server again: the request may or may not have taken effect. */
const REENTER = "reenter";

/** The target's meal records as the server has them now. Throws `ApiError`. */
export const fetchTargetMealRecords = (target: RecordTarget) =>
  target.kind === "shop"
    ? fetchMealRecords(target.shopId)
    : fetchVenueMealRecordsByName(target.venueName);

/** The fields that make a meal record the entry's: its venue's name, when the entry is a venue's. */
const targetFields = (entry: PlanEntry) =>
  entry.target.kind === "venue" ? { venueName: entry.target.venueName } : {};

const failed = (message: string, unconfirmed = false): Stop => ({
  kind: "failed",
  message,
  unconfirmed,
});

function stopOf(
  error: ApiError,
  signal: AbortSignal,
  {
    retryNetwork,
    unconfirmed,
  }: { retryNetwork: boolean; unconfirmed: boolean },
): Stop | typeof REENTER {
  if (signal.aborted) {
    return { kind: "stopped" };
  }
  if (error.status === 0 && !error.invalidResponse && retryNetwork) {
    return REENTER;
  }
  return error.status === 401
    ? { kind: "unauthorized" }
    : failed(apiErrorText(error), unconfirmed);
}

/**
 * Runs the plan one entry at a time and one upload at a time (the server decodes one image at a
 * time). Each entry: fetchMealRecords -> decideAction -> POST/PUT/nothing -> upload photos[m..n).
 * A failed entry is recorded and the run moves on. Same-tab confirmed photo indexes pin the
 * uploaded prefix across regrouping and appends; across tabs the server remains the source of truth.
 */
export async function runImport(
  plan: ImportPlan,
  options: {
    signal: AbortSignal;
    onProgress: (progress: RunProgress) => void;
    onPhotoUploaded?: (key: MealRecordKey, photoIndex: number) => void;
  },
): Promise<RunOutcome> {
  const { signal, onProgress, onPhotoUploaded } = options;
  let progress = runProgressOf(plan);
  const update = (change: Partial<RunProgress>) => {
    progress = { ...progress, ...change };
    onProgress(progress);
  };

  for (const entry of plan.entries) {
    if (signal.aborted) {
      return { kind: "stopped", progress };
    }
    const total = entry.photos.length;
    update({ current: { key: entry.key, uploaded: 0, total } });
    const end = await runEntry(
      entry,
      signal,
      (uploaded) =>
        update({
          uploadedImages: progress.uploadedImages + 1,
          current: { key: entry.key, uploaded, total },
        }),
      (photoIndex) => onPhotoUploaded?.(entry.key, photoIndex),
    );
    if (end.kind === "stopped" || end.kind === "unauthorized") {
      return { kind: end.kind, progress };
    }
    update(
      end.kind === "failed"
        ? {
            finished: progress.finished + 1,
            failures: [
              ...progress.failures,
              {
                key: entry.key,
                message: end.message,
                unconfirmed: end.unconfirmed,
              },
            ],
          }
        : {
            finished: progress.finished + 1,
            [end.kind]: progress[end.kind] + 1,
          },
    );
  }
  update({ current: null });
  return { kind: "finished", progress };
}

function confirmedTarget(input: MealRecordInput, record: MealRecord) {
  const shops = input.shopIds;
  return (
    record.eatenOn === input.eatenOn &&
    record.images.length === 0 &&
    record.shops.length === shops.length &&
    record.shops.every(({ id }) => shops.includes(id)) &&
    record.venue?.name === (input.venueName?.trim() || undefined)
  );
}

function writeFailure(error: ApiError, signal: AbortSignal, canRetry: boolean) {
  return isUnconfirmedResponse(error)
    ? failed(apiErrorText(error), true)
    : stopOf(error, signal, {
        retryNetwork: canRetry,
        unconfirmed: error.status === 0,
      });
}

async function runEntry(
  entry: PlanEntry,
  signal: AbortSignal,
  onUploaded: (uploaded: number) => void,
  onPhotoUploaded: (photoIndex: number) => void,
): Promise<{ readonly kind: Counted } | Stop> {
  // shortcut: two tabs running at once can both see no meal record between the GET and the POST and create two, upgrade with a server idempotency key.
  // The first write this run sends decides how the entry counts, whatever a re-read finds later.
  let counted: Counted | undefined;
  let unconfirmedWrite = false;
  for (let reads = 0; ; reads++) {
    const canRetry = reads < MAX_REENTRIES;
    let mealRecords: MealRecord[];
    try {
      mealRecords = await fetchTargetMealRecords(entry.target);
    } catch (error) {
      const stop = stopOf(error as ApiError, signal, {
        retryNetwork: canRetry,
        unconfirmed: unconfirmedWrite,
      });
      if (stop === REENTER) {
        continue;
      }
      return stop;
    }
    if (signal.aborted) {
      return { kind: "stopped" };
    }

    const action = decideAction(entry, mealRecords);
    let mealRecordId: string;
    let uploaded: number;
    switch (action.kind) {
      case "done":
        for (const photo of entry.photos) {
          onPhotoUploaded(photo.index);
        }
        return { kind: counted ?? "alreadyDone" };
      case "resume":
        for (const photo of entry.photos.slice(0, action.uploaded)) {
          onPhotoUploaded(photo.index);
        }
        counted ??= "resumed";
        mealRecordId = action.mealRecordId;
        uploaded = action.uploaded;
        break;
      case "create": {
        counted ??= "created";
        const input: MealRecordInput = {
          ...entry.details,
          ...targetFields(entry),
          shopIds: [...entryShopIds(entry)],
          eatenOn: entry.day,
        };
        const result = await postMealRecord(input);
        if (!result.ok) {
          const stop = writeFailure(result.error, signal, canRetry);
          if (stop === REENTER) {
            unconfirmedWrite = true;
            continue;
          }
          return stop;
        }
        if (!confirmedTarget(input, result.data)) {
          return failed(
            "作成した食べた記録を確認できないため、写真を送信しませんでした。",
            true,
          );
        }
        mealRecordId = result.data.id;
        uploaded = 0;
        break;
      }
      case "claim": {
        counted ??= "claimed";
        const input: MealRecordInput = {
          ...mealRecordInputOf(action.mealRecord),
          // Only what the admin wrote replaces the dateless record's own fields.
          ...omitBy(entry.details ?? {}, isUndefined),
          ...targetFields(entry),
          eatenOn: entry.day,
        };
        const result = await putMealRecord(action.mealRecord.id, input);
        if (!result.ok) {
          // not_found: the dateless meal record was deleted meanwhile, so the next look creates one.
          const stop =
            canRetry && isApiNotFound(result.error)
              ? REENTER
              : writeFailure(result.error, signal, canRetry);
          if (stop === REENTER) {
            unconfirmedWrite = result.error.status === 0;
            continue;
          }
          return stop;
        }
        if (!confirmedTarget(input, result.data)) {
          return failed(
            "更新した食べた記録を確認できないため、写真を送信しませんでした。",
            true,
          );
        }
        mealRecordId = action.mealRecord.id;
        uploaded = 0;
        break;
      }
    }

    const end = await uploadFrom(
      mealRecordId,
      entry.photos,
      uploaded,
      new Set(
        mealRecords.flatMap((record) => record.images.map((image) => image.id)),
      ),
      signal,
      onUploaded,
      onPhotoUploaded,
    );
    return end === "uploaded" ? { kind: counted } : end;
  }
}

const prepare = (photo: Photo) =>
  prepareImageForUpload(photo.file, undefined, {
    maxEdge: IMPORT_MAX_EDGE,
  }).catch(() => err("undecodable" as const));

/**
 * Uploads photos[from..] in order, one at a time, so the meal record's image count stays the number of
 * leading photos already stored: the cursor the next look at the server resumes from.
 */
async function uploadFrom(
  mealRecordId: string,
  photos: readonly Photo[],
  from: number,
  knownImageIds: Set<string>,
  signal: AbortSignal,
  onUploaded: (uploaded: number) => void,
  onPhotoUploaded: (photoIndex: number) => void,
): Promise<"uploaded" | Stop> {
  let next = from < photos.length ? prepare(photos[from]) : undefined;
  for (let i = from; i < photos.length; i++) {
    const prepared = await next!;
    // One ahead: the next photo is downscaled while this one uploads.
    next = i + 1 < photos.length ? prepare(photos[i + 1]) : undefined;
    if (signal.aborted) {
      return { kind: "stopped" };
    }
    // Named so the admin can exclude it: the count cursor cannot skip a photo, so every re-run stops here.
    const failedPhoto = (message: string) =>
      failed(`${photos[i].file.name}: ${message}`);
    if (!prepared.ok) {
      return failedPhoto(MEAL_RECORD_IMAGE_UNDECODABLE_MESSAGE);
    }
    const outcome = await uploadMealRecordImage(mealRecordId, prepared.data, {
      signal,
      busyRetries: MAX_BUSY_RETRIES,
      knownImageIds,
    });
    switch (outcome.kind) {
      case "saved":
        knownImageIds.add(outcome.image.id);
        onPhotoUploaded(photos[i].index);
        onUploaded(i + 1);
        break;
      case "aborted":
        return { kind: "stopped" };
      case "uncertain":
        // A timed-out upload may still be stored: counting now could send this photo twice.
        return failed(
          `${MEAL_RECORD_IMAGE_UPLOAD_UNCONFIRMED_MESSAGE}(${apiErrorCode(outcome.error)})`,
          true,
        );
      case "unauthorized":
        return { kind: "unauthorized" };
      case "busy":
      case "rejected":
        return failedPhoto(mealRecordImageUploadErrorMessage(outcome.error));
    }
  }
  return "uploaded";
}

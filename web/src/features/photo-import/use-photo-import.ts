import { useStartEditorTask } from "@/features/auth/use-current-user.ts";
import {
  MealRecord,
  useRevalidateRecords,
} from "@/features/meal-records/api/use-meal-records.ts";
import {
  derivePhotoImportReview,
  type GroupRow,
  type PlanSummary,
  type RowTab,
} from "@/features/photo-import/derive-review.ts";
import { groupPhotos, PhotoGroup } from "@/features/photo-import/grouping.ts";
import {
  MealRecordDetails,
  MealRecordKey,
  RecordTarget,
  ShopChoice,
  TargetKey,
  targetKey,
  targetOf,
} from "@/features/photo-import/import-plan.ts";
import {
  Analysis,
  importReducer,
  INITIAL_IMPORT_STATE,
} from "@/features/photo-import/import-state.ts";
import { matchShop } from "@/features/photo-import/matching.ts";
import { readPhotos } from "@/features/photo-import/photos.ts";
import {
  fetchTargetMealRecords,
  runImport,
} from "@/features/photo-import/run-import.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";
import { forEachConcurrently } from "@/utils/concurrency.ts";
import { isApiError } from "@/utils/request.ts";
import { trimMealText } from "@/utils/text-limit.ts";
import { toastApiError, toastError } from "@/utils/toast.ts";
import {
  useEffect,
  useEffectEvent,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";

export type { GroupRow, PlanSummary, RowTab };

const LOAD_CONCURRENCY = 4;

// A file picked, dropped or pasted twice is the same photo. lastModified is
// left out: a photo exported to two folders carries two different ones.
const fileKey = (file: File) => `${file.name}|${file.size}`;

/** Every listed target's mealRecords; a failure rejects, since a plan on partial truth would duplicate. */
async function loadServerMealRecords(
  targets: readonly RecordTarget[],
  signal: AbortSignal,
): Promise<Map<TargetKey, readonly MealRecord[]>> {
  const mealRecords = new Map<TargetKey, readonly MealRecord[]>();
  await forEachConcurrently(targets, LOAD_CONCURRENCY, signal, async (t) => {
    mealRecords.set(targetKey(t), await fetchTargetMealRecords(t));
  });
  return mealRecords;
}

/**
 * Shops with mealRecords among the candidates of any group or the choices, and the venues
 * chosen: the only ones decideAction needs.
 */
function targetsToLoad(
  groups: readonly PhotoGroup[],
  shops: readonly Shop[],
  choices: Iterable<ShopChoice> = [],
) {
  const withRecords = new Set(
    shops.filter((s) => s.mealRecordCount > 0).map((s) => s.id),
  );
  const targets = new Map<TargetKey, RecordTarget>();
  const add = (target: RecordTarget | null) => {
    if (target && (target.kind === "venue" || withRecords.has(target.shopId))) {
      targets.set(targetKey(target), target);
    }
  };
  for (const group of groups) {
    const match = matchShop(group.center, shops);
    for (const c of "candidates" in match ? match.candidates : []) {
      add({ kind: "shop", shopId: c.shop.id });
    }
  }
  for (const choice of choices) {
    add(targetOf(choice));
  }
  return [...targets.values()];
}

function toastFailure(error: unknown) {
  if (isApiError(error)) {
    toastApiError(error);
  } else {
    toastError({ title: "写真を読み込めませんでした" });
  }
}

/**
 * The photo import as the modal sees it: the state machine, the rows and the
 * plan summary derived from it, and the async steps that move it.
 */
export function usePhotoImport(shops: readonly Shop[]) {
  const [state, dispatch] = useReducer(importReducer, INITIAL_IMPORT_STATE);
  const revalidateAllMealRecords = useRevalidateRecords().all;
  const startImport = useStartEditorTask();
  const controller = useRef<AbortController>(null);
  const [adding, setAdding] = useState<{ done: number; total: number } | null>(
    null,
  );
  useEffect(() => () => controller.current?.abort(), []);

  const reviewed =
    state.kind === "select" || state.kind === "reading" ? null : state;
  const analysis = reviewed?.analysis;
  const review = reviewed?.review;
  const uploadedPhotos = reviewed?.uploadedPhotos;

  const matches = useMemo(
    () => analysis?.groups.map((g) => matchShop(g.center, shops)) ?? [],
    [analysis?.groups, shops],
  );

  const derived = useMemo(
    () =>
      derivePhotoImportReview({
        analysis,
        review,
        matches,
        shops,
        uploadedPhotos,
        isReview: state.kind === "review",
      }),
    [analysis, review, matches, shops, uploadedPhotos, state.kind],
  );

  async function selectFiles(files: readonly File[]) {
    controller.current?.abort();
    const { signal } = (controller.current = new AbortController());
    dispatch({ type: "read", total: files.length });
    try {
      const { photos, rejected } = await readPhotos(files, {
        signal,
        onProgress: (done) => dispatch({ type: "readProgress", done }),
      });
      const groups = groupPhotos(photos);
      const serverMealRecords = await loadServerMealRecords(
        targetsToLoad(groups, shops),
        signal,
      );
      dispatch({
        type: "analyzed",
        analysis: { photos, rejected, groups, serverMealRecords },
      });
    } catch (error) {
      dispatch({ type: "readFailed" });
      if (!signal.aborted) {
        toastFailure(error);
      }
    }
  }

  async function appendFiles(files: readonly File[], analysis: Analysis) {
    controller.current?.abort();
    const { signal } = (controller.current = new AbortController());
    setAdding({ done: 0, total: files.length });
    try {
      const read = await readPhotos(files, {
        signal,
        onProgress: (done) => setAdding({ done, total: files.length }),
      });
      // Indexes go on from the files read so far, so exclusions keep pointing at their photos.
      const offset = analysis.photos.length + analysis.rejected.length;
      const photos = [
        ...analysis.photos,
        ...read.photos.map((p) => ({ ...p, index: p.index + offset })),
      ];
      const groups = groupPhotos(photos);
      // After a run the meal records read before it are out of date: read them all again.
      const stale = state.kind === "finished";
      const loaded = await loadServerMealRecords(
        targetsToLoad(groups, shops, review?.choices.values()).filter(
          (t) => stale || !analysis.serverMealRecords.has(targetKey(t)),
        ),
        signal,
      );
      dispatch({
        type: "appended",
        analysis: {
          photos,
          rejected: [...analysis.rejected, ...read.rejected],
          groups,
          serverMealRecords: new Map([
            ...(stale ? [] : analysis.serverMealRecords),
            ...loaded,
          ]),
        },
      });
    } catch (error) {
      if (!signal.aborted) {
        toastFailure(error);
      }
    } finally {
      setAdding(null);
    }
  }

  /**
   * Starts a selection, or adds to the one under review or just run. A file
   * already selected is skipped, so dropping it again never uploads it twice.
   */
  function addFiles(files: readonly File[]) {
    const reviewing = state.kind === "review" || state.kind === "finished";
    if ((!reviewing && state.kind !== "select") || adding) {
      return;
    }
    const known = new Set(
      reviewing
        ? [
            ...state.analysis.photos.map((p) => p.file),
            ...state.analysis.rejected.map((r) => r.file),
          ].map(fileKey)
        : [],
    );
    const fresh = files.filter((file) => {
      const key = fileKey(file);
      return !known.has(key) && Boolean(known.add(key));
    });
    if (fresh.length === 0) {
      return;
    }
    void (reviewing ? appendFiles(fresh, state.analysis) : selectFiles(fresh));
  }

  async function run() {
    if (
      state.kind !== "review" ||
      derived.collisions.size > 0 ||
      derived.pendingHistory
    ) {
      return;
    }
    const { plan } = derived;
    controller.current?.abort();
    const { signal } = (controller.current = startImport());
    dispatch({ type: "start", plan });
    const outcome = await runImport(plan, {
      signal,
      onProgress: (progress) => dispatch({ type: "progress", progress }),
      onPhotoUploaded: (key, photoIndex) =>
        dispatch({ type: "photoUploaded", key, photoIndex }),
    });
    dispatch({ type: "finished", outcome });
    await revalidateAllMealRecords();
  }

  /** Back to review, with the server's mealRecords as they are after the run. */
  async function refresh() {
    if (state.kind !== "finished") {
      return;
    }
    controller.current?.abort();
    const { signal } = (controller.current = new AbortController());
    try {
      const serverMealRecords = await loadServerMealRecords(
        targetsToLoad(
          state.analysis.groups,
          shops,
          state.review.choices.values(),
        ),
        signal,
      );
      dispatch({ type: "refreshed", serverMealRecords });
    } catch (error) {
      if (!signal.aborted) {
        toastFailure(error);
      }
    }
  }

  async function loadMissingTargets(targets: readonly RecordTarget[]) {
    if (targets.length === 0) {
      return;
    }
    const keys = targets.map(targetKey);
    dispatch({ type: "targetLoading", keys });
    if (!controller.current || controller.current.signal.aborted) {
      controller.current = new AbortController();
    }
    // Aborted by a new selection, an append or a run, after which these records may be stale.
    const { signal } = controller.current;
    try {
      const serverMealRecords = await loadServerMealRecords(targets, signal);
      dispatch({ type: "loaded", serverMealRecords });
    } catch (error) {
      if (signal.aborted) {
        dispatch({ type: "targetLoadCleared", keys });
      } else {
        dispatch({ type: "targetLoadFailed", keys });
        toastFailure(error);
      }
    }
  }

  const fetchMissingHistory = useEffectEvent(() => {
    if (derived.missingHistoryTargets.length > 0) {
      void loadMissingTargets(derived.missingHistoryTargets);
    }
  });
  const missingHistoryKey =
    state.kind === "review" && !adding
      ? derived.missingHistoryTargets.map(targetKey).join("\0")
      : "";
  useEffect(() => {
    if (missingHistoryKey) {
      fetchMissingHistory();
    }
  }, [missingHistoryKey]);

  /**
   * Takes the choice, then reads its shop's or venue's mealRecords if not read yet, so the row
   * learns whether that day's record already exists before details are written for it.
   */
  async function choose(groupId: number, choice: ShopChoice) {
    dispatch({ type: "choose", groupId, choice });
    const targets = targetsToLoad([], shops, [choice]).filter(
      (t) => !analysis?.serverMealRecords.has(targetKey(t)),
    );
    await loadMissingTargets(targets);
  }

  async function retryTargetHistory(target: RecordTarget) {
    if (state.kind !== "review") {
      return;
    }
    await loadMissingTargets([target]);
  }

  return {
    state,
    rows: derived.rows,
    summary: derived.summary,
    collisions: derived.collisions,
    pendingHistory: derived.pendingHistory,
    hasHistoryError: derived.hasHistoryError,
    uploadedPhotoIndexes: derived.uploadedPhotoIndexes,
    addFiles,
    /** Photos being added to the selection under review. */
    adding,
    choose,
    retryTargetHistory,
    /** Takes the group as a shop-less record at `venueName`. */
    chooseVenue: (groupId: number, venueName: string) =>
      choose(groupId, { kind: "venue", venueName: trimMealText(venueName) }),
    togglePhoto: (photoIndex: number) =>
      dispatch({ type: "togglePhoto", photoIndex }),
    /** Swaps a photo with the row's next (delta 1) or previous (-1) one, in its meal record's order. */
    movePhoto: (row: GroupRow, photoIndex: number, delta: -1 | 1) => {
      const shown = row.photos.map((p) => p.index);
      const target = shown[shown.indexOf(photoIndex) + delta];
      if (!row.detailsKey || target === undefined) {
        return;
      }
      const order = derived.photosByKey
        .get(row.detailsKey)!
        .map((p) => p.index);
      const to = order.indexOf(target);
      order.splice(order.indexOf(photoIndex), 1);
      order.splice(to, 0, photoIndex);
      dispatch({ type: "setOrder", key: row.detailsKey, order });
    },
    setDetails: (key: MealRecordKey, details: MealRecordDetails) =>
      dispatch({ type: "setDetails", key, details }),
    run,
    refresh,
    /** Aborts reading or the upload in flight. */
    stop: () => controller.current?.abort(),
    reset: () => dispatch({ type: "reset" }),
  };
}

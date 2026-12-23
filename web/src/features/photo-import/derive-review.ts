import type { PhotoGroup } from "@/features/photo-import/grouping.ts";
import {
  buildPlan,
  decideAction,
  defaultChoice,
  type EntryAction,
  findCollaborationCollisions,
  type ImportPlan,
  type MealRecordKey,
  mealRecordKey,
  photoOrder,
  type PlanEntry,
  recordsOf,
  type RecordTarget,
  type ReviewState,
  type ShopChoice,
  type TargetKey,
  targetKey,
  targetOf,
} from "@/features/photo-import/import-plan.ts";
import type { Analysis } from "@/features/photo-import/import-state.ts";
import type { Candidate, Match } from "@/features/photo-import/matching.ts";
import type { Photo } from "@/features/photo-import/photos.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";

export type RowTab = "undecided" | "ready" | "imported" | "skip";
export type TargetLoadStatus = "loading" | "loaded" | "error";

/** One review row. Derived each render from analysis + review + current shops; never stored. */
export interface GroupRow {
  readonly group: PhotoGroup;
  /** The group's photos in the order they upload, which the admin may change while detailsKey is set. */
  readonly photos: readonly Photo[];
  readonly match: Match;
  readonly candidates: readonly Candidate[];
  /** review.choices.get(id) ?? defaultChoice(...) */
  readonly choice: ShopChoice;
  readonly tab: RowTab;
  /** Images already on that (target, day) mealRecord; null when it has none. */
  readonly existingImages: number | null;
  /** Photos of its (shop, day) beyond the per-mealRecord cap. */
  readonly overflow: number;
  /** The (shop, day) meal record the import makes or claims, whose details the admin may write; null otherwise. */
  readonly detailsKey: MealRecordKey | null;
  readonly hasCollision: boolean;
  readonly historyStatus: TargetLoadStatus;
}

export type PlanSummary = Record<EntryAction["kind"], number> &
  Record<"undecided", number>;

export interface DerivedReview {
  readonly rows: readonly GroupRow[];
  readonly summary: PlanSummary | null;
  readonly plan: ImportPlan;
  readonly photosByKey: Map<MealRecordKey, Photo[]>;
  readonly collisions: ReadonlySet<MealRecordKey>;
  readonly pendingHistory: boolean;
  readonly hasHistoryError: boolean;
  readonly missingHistoryTargets: readonly RecordTarget[];
  readonly uploadedPhotoIndexes: ReadonlySet<number>;
}

function targetNeedsHistory(
  target: RecordTarget,
  shopById: ReadonlyMap<string, Shop>,
): boolean {
  return (
    target.kind === "venue" ||
    (shopById.get(target.shopId)?.mealRecordCount ?? 0) > 0
  );
}

export function derivePhotoImportReview({
  analysis,
  review,
  matches,
  shops,
  uploadedPhotos,
  isReview = true,
}: {
  analysis: Analysis | undefined;
  review: ReviewState | undefined;
  matches: readonly Match[];
  shops: readonly Shop[];
  uploadedPhotos: ReadonlyMap<MealRecordKey, readonly number[]> | undefined;
  isReview?: boolean;
}): DerivedReview {
  if (!analysis || !review) {
    return {
      rows: [],
      summary: null,
      plan: { entries: [] },
      photosByKey: new Map<MealRecordKey, Photo[]>(),
      collisions: new Set<MealRecordKey>(),
      pendingHistory: false,
      hasHistoryError: false,
      missingHistoryTargets: [],
      uploadedPhotoIndexes: new Set<number>(),
    };
  }
  const { groups, serverMealRecords } = analysis;
  const targetLoadState =
    analysis.targetLoadState ?? new Map<TargetKey, "loading" | "error">();
  const shopById = new Map(shops.map((s) => [s.id, s]));
  const uploaded =
    uploadedPhotos ?? new Map<MealRecordKey, readonly number[]>();
  const uploadedPhotoIndexes = new Set<number>();
  for (const indexes of uploaded.values()) {
    for (const index of indexes) {
      uploadedPhotoIndexes.add(index);
    }
  }

  const choices = groups.map(
    (group, i) =>
      review.choices.get(group.id) ??
      defaultChoice(group, matches[i], serverMealRecords),
  );
  const choiceByGroup = new Map(groups.map((g, i) => [g, choices[i]]));
  const plan = buildPlan(
    groups,
    (g) => choiceByGroup.get(g)!,
    review.excluded,
    review.details,
    review.order,
    uploaded,
  );
  const collisions = findCollaborationCollisions(plan);
  // Every photo of each (target, day), excluded ones too, in upload order: what a move reorders.
  const photosByKey = new Map<MealRecordKey, Photo[]>();
  groups.forEach((group, i) => {
    const target = targetOf(choices[i]);
    if (target) {
      const key = mealRecordKey(target, group.day);
      photosByKey.set(key, [...(photosByKey.get(key) ?? []), ...group.photos]);
    }
  });
  for (const [key, photos] of photosByKey) {
    photos.sort(photoOrder(review.order.get(key), uploaded.get(key)));
  }
  const entries = new Map<string, PlanEntry>(
    plan.entries.map((e) => [e.key, e]),
  );
  const actionOf = (entry: PlanEntry) =>
    decideAction(entry, recordsOf(serverMealRecords, entry.target));

  const rows: GroupRow[] = groups.map((group, i) => {
    const match = matches[i];
    const choice = choices[i];
    const candidates = "candidates" in match ? match.candidates : [];
    const target = targetOf(choice);
    if (!target) {
      return {
        group,
        photos: group.photos,
        match,
        candidates,
        choice,
        tab: choice.kind === "undecided" ? "undecided" : "skip",
        existingImages: null,
        overflow: 0,
        detailsKey: null,
        hasCollision: false,
        historyStatus: "loaded",
      };
    }
    const tKey = targetKey(target);
    const key = mealRecordKey(target, group.day);
    const entry = entries.get(key);
    const needsHistory =
      isReview &&
      !!entry &&
      targetNeedsHistory(target, shopById) &&
      !serverMealRecords.has(tKey);
    const historyStatus: TargetLoadStatus = needsHistory
      ? (targetLoadState.get(tKey) ?? "loading")
      : "loaded";
    const own = new Set(group.photos);
    const action = entry && actionOf(entry);
    const historyReady = historyStatus === "loaded";
    return {
      group,
      photos: photosByKey.get(key)!.filter((p) => own.has(p)),
      match,
      candidates,
      choice,
      tab: !action ? "skip" : action.kind === "done" ? "imported" : "ready",
      // Only the record this import adds to: another shop's or a collaboration is left alone.
      existingImages:
        historyReady && action?.kind === "resume" ? action.uploaded : null,
      overflow: entry?.overflow ?? 0,
      // An existing same-day record is only added to, so what it says stays as it is.
      // Hold editing until the target's history is known so we don't overwrite an existing day.
      detailsKey:
        historyReady && (action?.kind === "create" || action?.kind === "claim")
          ? entry!.key
          : null,
      hasCollision: entry ? collisions.has(entry.key) : false,
      historyStatus,
    };
  });

  const missingTargets = new Map<TargetKey, RecordTarget>();
  let pendingHistory = false;
  let hasHistoryError = false;
  if (isReview) {
    for (const entry of plan.entries) {
      const tKey = targetKey(entry.target);
      if (
        targetNeedsHistory(entry.target, shopById) &&
        !serverMealRecords.has(tKey)
      ) {
        pendingHistory = true;
        const loadStatus = targetLoadState.get(tKey);
        if (loadStatus === "error") {
          hasHistoryError = true;
        } else if (loadStatus === undefined) {
          missingTargets.set(tKey, entry.target);
        }
      }
    }
  }

  const summary: PlanSummary = {
    create: 0,
    claim: 0,
    resume: 0,
    done: 0,
    undecided: rows.filter((r) => r.tab === "undecided").length,
  };
  for (const entry of plan.entries) {
    summary[actionOf(entry).kind]++;
  }
  return {
    rows,
    summary,
    plan,
    photosByKey,
    collisions,
    pendingHistory,
    hasHistoryError,
    missingHistoryTargets: [...missingTargets.values()],
    uploadedPhotoIndexes,
  };
}

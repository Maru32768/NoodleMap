import type { IsoDate } from "@/features/meal-records/eaten-date.ts";
import { derivePhotoImportReview } from "@/features/photo-import/derive-review.ts";
import type { PhotoGroup } from "@/features/photo-import/grouping.ts";
import {
  findCollaborationCollisions,
  mealRecordKey,
  type ReviewState,
  targetKey,
} from "@/features/photo-import/import-plan.ts";
import {
  importReducer,
  INITIAL_IMPORT_STATE,
} from "@/features/photo-import/import-state.ts";
import type { Match } from "@/features/photo-import/matching.ts";
import type { Photo } from "@/features/photo-import/photos.ts";
import { makeShop } from "@/test/fixtures.ts";
import { describe, expect, it } from "vitest";

const DAY = "2023-04-01" as IsoDate;
const SHOP_A = makeShop({ name: "A", mealRecordCount: 1 });
const SHOP_B = makeShop({ name: "B", mealRecordCount: 0 });
const KEY_A = mealRecordKey({ kind: "shop", shopId: SHOP_A.id }, DAY);
const KEY_B = mealRecordKey({ kind: "shop", shopId: SHOP_B.id }, DAY);

const photo = (index: number, minute: number): Photo => ({
  index,
  file: new File(["jpeg"], `${index}.jpg`, { type: "image/jpeg" }),
  capturedAt: new Date(Date.UTC(2023, 3, 1, 3, minute)),
  dateSource: "exif",
  location: null,
});

const group = (id: number, photos: Photo[]): PhotoGroup => ({
  id,
  day: DAY,
  photos,
  center: null,
});

const emptyReview = (): ReviewState => ({
  choices: new Map(),
  excluded: new Set(),
  order: new Map(),
  details: new Map(),
});

describe("derivePhotoImportReview", () => {
  it("pins uploaded photos at the front even when an earlier photo is appended or excluded", () => {
    const earlier = photo(10, 0);
    const uploaded = photo(1, 10);
    const second = photo(2, 20);
    const g = group(1, [earlier, uploaded, second]);
    const match: Match = {
      kind: "auto",
      candidates: [{ shop: SHOP_A, distanceM: 10 }],
    };
    const review: ReviewState = {
      ...emptyReview(),
      excluded: new Set([1]),
    };

    const derived = derivePhotoImportReview({
      analysis: {
        photos: [earlier, uploaded, second],
        rejected: [],
        groups: [g],
        serverMealRecords: new Map([
          [targetKey({ kind: "shop", shopId: SHOP_A.id }), []],
        ]),
        targetLoadState: new Map(),
      },
      review,
      matches: [match],
      shops: [SHOP_A, SHOP_B],
      uploadedPhotos: new Map([[KEY_A, [1]]]),
    });

    expect(derived.plan.entries[0].photos.map((p) => p.index)).toEqual([
      1, 10, 2,
    ]);
    expect(derived.rows[0].photos.map((p) => p.index)).toEqual([1, 10, 2]);
    expect(derived.uploadedPhotoIndexes).toEqual(new Set([1]));
  });

  it("detects same-day collaboration collisions regardless of shop order", () => {
    const gA = group(1, [photo(1, 0)]);
    const gB = group(2, [photo(2, 30)]);
    const matchA: Match = {
      kind: "auto",
      candidates: [{ shop: SHOP_A, distanceM: 10 }],
    };
    const matchB: Match = {
      kind: "auto",
      candidates: [{ shop: SHOP_B, distanceM: 10 }],
    };
    const review: ReviewState = {
      ...emptyReview(),
      details: new Map([
        [KEY_A, { shopIds: [SHOP_A.id, SHOP_B.id] }],
        [KEY_B, { shopIds: [SHOP_B.id, SHOP_A.id] }],
      ]),
    };

    const derived = derivePhotoImportReview({
      analysis: {
        photos: [photo(1, 0), photo(2, 30)],
        rejected: [],
        groups: [gA, gB],
        serverMealRecords: new Map([
          [targetKey({ kind: "shop", shopId: SHOP_A.id }), []],
        ]),
        targetLoadState: new Map(),
      },
      review,
      matches: [matchA, matchB],
      shops: [SHOP_A, SHOP_B],
      uploadedPhotos: new Map(),
    });

    expect(findCollaborationCollisions(derived.plan)).toEqual(
      new Set([KEY_A, KEY_B]),
    );
    expect(derived.collisions).toEqual(new Set([KEY_A, KEY_B]));
    expect(derived.rows.map((r) => r.hasCollision)).toEqual([true, true]);
  });

  it("reports no collision for different days or different shop sets", () => {
    const nextDay = "2023-04-02" as IsoDate;
    const keyBNextDay = mealRecordKey(
      { kind: "shop", shopId: SHOP_B.id },
      nextDay,
    );
    const gA = group(1, [photo(1, 0)]);
    const gB = { ...group(2, [photo(2, 30)]), day: nextDay };
    const matchA: Match = {
      kind: "auto",
      candidates: [{ shop: SHOP_A, distanceM: 10 }],
    };
    const matchB: Match = {
      kind: "auto",
      candidates: [{ shop: SHOP_B, distanceM: 10 }],
    };
    const derived = derivePhotoImportReview({
      analysis: {
        photos: [photo(1, 0), photo(2, 30)],
        rejected: [],
        groups: [gA, gB],
        serverMealRecords: new Map([
          [targetKey({ kind: "shop", shopId: SHOP_A.id }), []],
        ]),
        targetLoadState: new Map(),
      },
      review: {
        ...emptyReview(),
        details: new Map([
          [KEY_A, { shopIds: [SHOP_A.id, SHOP_B.id] }],
          [keyBNextDay, { shopIds: [SHOP_B.id, SHOP_A.id] }],
        ]),
      },
      matches: [matchA, matchB],
      shops: [SHOP_A, SHOP_B],
      uploadedPhotos: new Map(),
    });
    expect(derived.collisions.size).toBe(0);
    expect(derived.rows.map((r) => r.hasCollision)).toEqual([false, false]);
  });

  it("omits a photo already confirmed under another key when regrouped or retargeted", () => {
    const nextDay = "2023-04-02" as IsoDate;
    const keyNextDay = mealRecordKey(
      { kind: "shop", shopId: SHOP_A.id },
      nextDay,
    );
    const p1 = photo(1, 0);
    const p2 = photo(2, 10);
    const g = group(1, [p1, p2]);
    const matchA: Match = {
      kind: "auto",
      candidates: [{ shop: SHOP_A, distanceM: 10 }],
    };
    const regrouped = derivePhotoImportReview({
      analysis: {
        photos: [p1, p2],
        rejected: [],
        groups: [g],
        serverMealRecords: new Map([
          [targetKey({ kind: "shop", shopId: SHOP_A.id }), []],
        ]),
        targetLoadState: new Map(),
      },
      review: emptyReview(),
      matches: [matchA],
      shops: [SHOP_A, SHOP_B],
      uploadedPhotos: new Map([[keyNextDay, [2]]]),
    });
    expect(regrouped.plan.entries[0].photos.map((p) => p.index)).toEqual([1]);

    const retargeted = derivePhotoImportReview({
      analysis: {
        photos: [p1, p2],
        rejected: [],
        groups: [g],
        serverMealRecords: new Map([
          [targetKey({ kind: "shop", shopId: SHOP_A.id }), []],
        ]),
        targetLoadState: new Map(),
      },
      review: {
        ...emptyReview(),
        choices: new Map([
          [1, { kind: "shop", shopId: SHOP_B.id, source: "admin" }],
        ]),
      },
      matches: [matchA],
      shops: [SHOP_A, SHOP_B],
      uploadedPhotos: new Map([[KEY_A, [2]]]),
    });
    expect(retargeted.plan.entries[0].photos.map((p) => p.index)).toEqual([1]);
  });

  it("ignores excluded failed targets and non-review states for pendingHistory", () => {
    const gA = group(1, [photo(1, 0)]);
    const gV = group(2, [photo(2, 30)]);
    const matchA: Match = {
      kind: "auto",
      candidates: [{ shop: SHOP_A, distanceM: 10 }],
    };
    const venueChoice = { kind: "venue" as const, venueName: "催事" };
    const venueKey = targetKey(venueChoice);

    const excludedFailed = derivePhotoImportReview({
      analysis: {
        photos: [photo(1, 0), photo(2, 30)],
        rejected: [],
        groups: [gA, gV],
        serverMealRecords: new Map([
          [targetKey({ kind: "shop", shopId: SHOP_A.id }), []],
        ]),
        targetLoadState: new Map([[venueKey, "error"]]),
      },
      review: {
        ...emptyReview(),
        choices: new Map([[2, venueChoice]]),
        excluded: new Set([2]),
      },
      matches: [matchA, { kind: "no_location" }],
      shops: [SHOP_A, SHOP_B],
      uploadedPhotos: new Map(),
    });
    expect(excludedFailed.pendingHistory).toBe(false);
    expect(excludedFailed.hasHistoryError).toBe(false);
    expect(excludedFailed.rows[1].historyStatus).toBe("loaded");

    const finishedView = derivePhotoImportReview({
      analysis: {
        photos: [photo(1, 0)],
        rejected: [],
        groups: [gA],
        serverMealRecords: new Map(),
        targetLoadState: new Map(),
      },
      review: emptyReview(),
      matches: [matchA],
      shops: [SHOP_A, SHOP_B],
      uploadedPhotos: new Map(),
      isReview: false,
    });
    expect(finishedView.pendingHistory).toBe(false);
    expect(finishedView.missingHistoryTargets).toEqual([]);
    expect(finishedView.rows[0].historyStatus).toBe("loaded");
  });

  it("holds detailsKey and blocks run while a target's history is loading or failed", () => {
    const g = group(1, [photo(1, 0)]);
    const match: Match = {
      kind: "auto",
      candidates: [{ shop: SHOP_A, distanceM: 10 }],
    };

    for (const status of ["loading", "error"] as const) {
      const derived = derivePhotoImportReview({
        analysis: {
          photos: [photo(1, 0)],
          rejected: [],
          groups: [g],
          serverMealRecords: new Map(),
          targetLoadState: new Map([
            [targetKey({ kind: "shop", shopId: SHOP_A.id }), status],
          ]),
        },
        review: emptyReview(),
        matches: [match],
        shops: [SHOP_A, SHOP_B],
        uploadedPhotos: new Map(),
      });
      expect(derived.pendingHistory).toBe(true);
      expect(derived.rows[0].historyStatus).toBe(status);
      expect(derived.rows[0].detailsKey).toBeNull();
    }
  });

  it("refuses toggling uploaded photos in importReducer", () => {
    const reading = importReducer(INITIAL_IMPORT_STATE, {
      type: "read",
      total: 1,
    });
    const reviewed = importReducer(reading, {
      type: "analyzed",
      analysis: {
        photos: [],
        rejected: [],
        groups: [],
        serverMealRecords: new Map(),
      },
    });
    const running = importReducer(reviewed, {
      type: "start",
      plan: { entries: [] },
    });
    const marked = importReducer(running, {
      type: "photoUploaded",
      key: KEY_A,
      photoIndex: 3,
    });
    const finished = importReducer(marked, {
      type: "finished",
      outcome: {
        kind: "stopped",
        progress: {
          total: 0,
          finished: 0,
          created: 0,
          claimed: 0,
          resumed: 0,
          alreadyDone: 0,
          uploadedImages: 0,
          failures: [],
          current: null,
        },
      },
    });
    const back = importReducer(finished, {
      type: "refreshed",
      serverMealRecords: new Map(),
    });
    const toggled = importReducer(back, { type: "togglePhoto", photoIndex: 3 });
    expect(toggled.kind).toBe("review");
    if (toggled.kind !== "review") {
      return;
    }
    expect(toggled.review.excluded.has(3)).toBe(false);

    const toggledOther = importReducer(toggled, {
      type: "togglePhoto",
      photoIndex: 4,
    });
    expect(toggledOther.kind).toBe("review");
    if (toggledOther.kind === "review") {
      expect(toggledOther.review.excluded.has(4)).toBe(true);
    }
  });
});

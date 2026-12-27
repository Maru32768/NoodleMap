import { isApiImageUrl } from "@/features/shops/shop-links.ts";
import type { components } from "@/generated/api.ts";
import {
  hasDistinctIds,
  isApiUuid,
  optionalString,
} from "@/utils/api-values.ts";
import { trimMealText } from "@/utils/text-limit.ts";
import { MENU_ITEM_PRICE_MAX } from "@/utils/toast.ts";

type MealImage = components["schemas"]["MealRecordImage"];

function hasId(value: { id: string } | undefined) {
  return isApiUuid(value?.id);
}

function validDimension(px: number) {
  return Number.isInteger(px) && px >= 1 && px <= 2048;
}

type MealRecord = components["schemas"]["MealRecord"];
type Venue = components["schemas"]["Venue"];
type MenuItem = components["schemas"]["MenuItem"];

function distinct<T extends { id: string }>(
  rows: T[] | undefined,
  valid: (row: T) => boolean,
): rows is T[] {
  return Array.isArray(rows) && rows.every(valid) && hasDistinctIds(rows);
}

function validName(row: Venue) {
  return hasId(row) && typeof row.name === "string";
}

export function validVenues(rows: Venue[] | undefined): rows is Venue[] {
  return (
    distinct(rows, validName) &&
    new Set(rows.map(({ name }) => name)).size === rows.length
  );
}

function validDate(value: string) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const day = new Date(value);
  return (
    Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === value
  );
}

function validMenuItem(item: MenuItem) {
  return (
    typeof item?.name === "string" &&
    typeof item.isLimited === "boolean" &&
    (item.price === undefined ||
      (Number.isInteger(item.price) &&
        item.price >= 0 &&
        item.price <= MENU_ITEM_PRICE_MAX))
  );
}

export function validMeal(
  record: MealRecord | undefined,
): record is MealRecord {
  return (
    !!record &&
    hasId(record) &&
    distinct(record.shops, validName) &&
    (record.venue === undefined || validName(record.venue)) &&
    (record.eatenOn === undefined || validDate(record.eatenOn)) &&
    Array.isArray(record.menuItems) &&
    record.menuItems.every(validMenuItem) &&
    distinct(record.images, validMealImage) &&
    (record.rate === undefined ||
      (Number.isFinite(record.rate) &&
        record.rate >= 0 &&
        record.rate <= 100)) &&
    (record.totalPrice === undefined ||
      (Number.isInteger(record.totalPrice) &&
        record.totalPrice >= 0 &&
        record.totalPrice <= 2_147_483_647)) &&
    optionalString(record.publicNote) &&
    optionalString(record.privateNote)
  );
}

// The editor uses the returned ID for subsequent photo uploads and deletions.
export function confirmsMealTarget(
  input: Pick<
    components["schemas"]["MealRecordInput"],
    "shopIds" | "eatenOn" | "venueName"
  >,
  saved: Pick<MealRecord, "shops" | "eatenOn">,
  venueName: string | undefined,
) {
  return (
    saved.eatenOn === (input.eatenOn?.trim() || undefined) &&
    saved.shops.length === input.shopIds.length &&
    saved.shops.every(
      ({ id }, index) => id === input.shopIds[index]?.toLowerCase(),
    ) &&
    venueName === (trimMealText(input.venueName ?? "") || undefined)
  );
}

export function validMealList(
  records: MealRecord[] | undefined,
): records is MealRecord[] {
  return distinct(records, validMeal);
}

export function confirmsCaption(
  image: MealImage | undefined,
  imageId: string,
  caption: string,
): image is MealImage {
  return (
    validMealImage(image) &&
    image.id.toLowerCase() === imageId.toLowerCase() &&
    (image.caption ?? "") === trimMealText(caption)
  );
}

export function confirmsOrder(
  images: MealImage[] | undefined,
  ids: readonly string[],
): images is MealImage[] {
  return (
    distinct(images, validMealImage) &&
    images.length === ids.length &&
    images.every(
      (image, index) => image.id.toLowerCase() === ids[index].toLowerCase(),
    )
  );
}

type MealRecordDraft = components["schemas"]["MealRecordDraft"];

export function validDraft(
  draft: MealRecordDraft | undefined,
): draft is MealRecordDraft {
  if (
    !draft ||
    !validMeal(draft) ||
    !optionalString(draft.venueName) ||
    !Array.isArray(draft.rateShopIds)
  ) {
    return false;
  }
  const shops = new Set(draft.shops.map(({ id }) => id));
  return (
    (draft.rate !== undefined || draft.rateShopIds.length === 0) &&
    draft.rateShopIds.every((id) => shops.delete(id))
  );
}

export function validDraftList(
  drafts: MealRecordDraft[] | undefined,
): drafts is MealRecordDraft[] {
  return distinct(drafts, validDraft);
}

export function belongsToVenue(record: MealRecord, venue: Venue) {
  return record.venue?.id === venue.id && record.venue.name === venue.name;
}

export function validVenueHistory(
  data: components["schemas"]["VenueMealRecordsResponse"] | undefined,
  venueId: string,
): data is components["schemas"]["VenueMealRecordsResponse"] {
  return (
    !!data &&
    validName(data.venue) &&
    data.venue.id.toLowerCase() === venueId.toLowerCase() &&
    validMealList(data.mealRecords) &&
    data.mealRecords.every((record) => belongsToVenue(record, data.venue))
  );
}

export function validMealImage(
  value: MealImage | undefined,
): value is MealImage {
  return (
    !!value &&
    hasId(value) &&
    validDimension(value.width) &&
    validDimension(value.height) &&
    isApiImageUrl(value.url) &&
    (value.thumbUrl === undefined || isApiImageUrl(value.thumbUrl)) &&
    optionalString(value.caption)
  );
}

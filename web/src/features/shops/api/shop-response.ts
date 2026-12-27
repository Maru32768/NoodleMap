import { BUSINESS_DAYS } from "@/features/shops/business-hours.ts";
import {
  canReplaceShopLinks,
  SHOP_LINK_LABEL_MAX_LENGTH,
  SHOP_LINK_URL_MAX_LENGTH,
  SHOP_LINKS_MAX,
} from "@/features/shops/shop-links.ts";
import { WISH_LEVELS } from "@/features/shops/status.ts";
import type { components } from "@/generated/api.ts";
import { isApiUuid } from "@/utils/api-uuid.ts";
import { exceedsCodePointLimit } from "@/utils/text-limit.ts";

type Shop = components["schemas"]["Shop"];
type Tag = components["schemas"]["Tag"];

function isInt32(value: number) {
  return (
    Number.isInteger(value) && value >= -2_147_483_648 && value <= 2_147_483_647
  );
}

function hasDistinctIds(rows: readonly { id: string }[]) {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

export function validTags(tags: Tag[] | undefined): tags is Tag[] {
  return (
    Array.isArray(tags) &&
    tags.every(
      (tag) =>
        isApiUuid(tag?.id) &&
        (tag.category === undefined ||
          tag.category === "ramen" ||
          tag.category === "udon") &&
        typeof tag.label === "string" &&
        tag.label.trim() !== "" &&
        typeof tag.slug === "string" &&
        tag.slug.trim() !== "" &&
        typeof tag.color === "string" &&
        tag.color.trim() !== "" &&
        isInt32(tag.sortOrder),
    ) &&
    hasDistinctIds(tags) &&
    new Set(tags.map((tag) => tag.slug)).size === tags.length
  );
}

export function confirmsTagSet(
  saved: Tag[] | undefined,
  requested: components["schemas"]["TagInput"][],
): saved is Tag[] {
  if (!validTags(saved) || saved.length !== requested.length) {
    return false;
  }
  // A partial list would remove unrelated tags at the next full replacement.
  const bySlug = new Map(requested.map((tag) => [tag.slug, tag]));
  return saved.every((tag) => {
    const input = bySlug.get(tag.slug);
    return (
      input !== undefined &&
      (input.id === undefined || input.id.toLowerCase() === tag.id) &&
      input.category === tag.category &&
      input.label === tag.label &&
      input.color === tag.color &&
      input.sortOrder === tag.sortOrder
    );
  });
}

function optionalText(value: unknown) {
  return value === undefined || typeof value === "string";
}

function validBusinessHours(hours: Shop["businessHours"]) {
  return (
    hours === undefined ||
    ((hours?.kind === "weekly" || hours?.kind === "irregular") &&
      optionalText(hours.note) &&
      optionalText(hours.checkedOn) &&
      Array.isArray(hours.days) &&
      hours.days.every(
        (day) =>
          BUSINESS_DAYS.includes(day?.day) &&
          (day.closedWeeks === undefined ||
            (Array.isArray(day.closedWeeks) &&
              day.closedWeeks.every(
                (week) => isInt32(week) && week >= 1 && week <= 5,
              ))) &&
          Array.isArray(day.periods) &&
          day.periods.every(
            (period) =>
              typeof period?.opensAt === "string" &&
              typeof period.closesAt === "string",
          ),
      ))
  );
}

export function validShop(
  shop: Shop | undefined,
  { preserveLinks = false, preserveWishLevel = false } = {},
): shop is Shop {
  return (
    isApiUuid(shop?.id) &&
    typeof shop.name === "string" &&
    typeof shop.address === "string" &&
    optionalText(shop.nameKana) &&
    optionalText(shop.googlePlaceId) &&
    optionalText(shop.publicNote) &&
    optionalText(shop.openedAt) &&
    optionalText(shop.closedAt) &&
    optionalText(shop.coverPhotoUrl) &&
    optionalText(shop.coverThumbUrl) &&
    typeof shop.eaten === "boolean" &&
    typeof shop.favorite === "boolean" &&
    (shop.rate === undefined ||
      (Number.isFinite(shop.rate) && shop.rate >= 0 && shop.rate <= 100)) &&
    (shop.wishLevel === undefined ||
      WISH_LEVELS.includes(shop.wishLevel) ||
      (preserveWishLevel &&
        typeof shop.wishLevel === "string" &&
        shop.wishLevel.trim() !== "")) &&
    (shop.representativeMealRecordId === undefined ||
      isApiUuid(shop.representativeMealRecordId)) &&
    isInt32(shop.mealRecordCount) &&
    shop.mealRecordCount >= 0 &&
    (shop.temporaryClosure === undefined ||
      (typeof shop.temporaryClosure?.startsOn === "string" &&
        optionalText(shop.temporaryClosure.reopensOn))) &&
    (shop.nearestStation === undefined ||
      (typeof shop.nearestStation?.name === "string" &&
        isInt32(shop.nearestStation.distanceMeters) &&
        shop.nearestStation.distanceMeters >= 0)) &&
    validBusinessHours(shop.businessHours) &&
    (shop.category === "ramen" || shop.category === "udon") &&
    Number.isFinite(shop.lat) &&
    Math.abs(shop.lat) <= 90 &&
    Number.isFinite(shop.lng) &&
    Math.abs(shop.lng) <= 180 &&
    validTags(shop.tags) &&
    (shop.links === undefined ||
      (Array.isArray(shop.links) &&
        shop.links.length <= SHOP_LINKS_MAX &&
        shop.links.every(
          (link) =>
            typeof link?.type === "string" &&
            link.type.trim().length > 0 &&
            typeof link.url === "string" &&
            !exceedsCodePointLimit(link.url, SHOP_LINK_URL_MAX_LENGTH) &&
            (link.label == null ||
              (typeof link.label === "string" &&
                !exceedsCodePointLimit(
                  link.label,
                  SHOP_LINK_LABEL_MAX_LENGTH,
                ))),
        ) &&
        (preserveLinks || canReplaceShopLinks(shop.links))))
  );
}

export function readableShops(shops: Shop[]) {
  // A share URL selects by ID regardless of case. A malformed duplicate
  // makes even the readable copy ambiguous.
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const shop of shops) {
    if (typeof shop?.id !== "string") {
      continue;
    }
    const id = shop.id.toLowerCase();
    if (seen.has(id)) {
      duplicates.add(id);
    }
    seen.add(id);
  }
  return shops.filter(
    (shop) =>
      validShop(shop, { preserveLinks: true, preserveWishLevel: true }) &&
      !duplicates.has(shop.id),
  );
}

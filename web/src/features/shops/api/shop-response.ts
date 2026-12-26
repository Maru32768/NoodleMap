import { BUSINESS_DAYS } from "@/features/shops/business-hours.ts";
import { isHttpUrl, SHOP_LINK_TYPES } from "@/features/shops/shop-links.ts";
import { WISH_LEVELS } from "@/features/shops/status.ts";
import type { components } from "@/generated/api.ts";

type Shop = components["schemas"]["Shop"];
type Tag = components["schemas"]["Tag"];

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function hasDistinctIds(rows: readonly { id: string }[]) {
  return new Set(rows.map((row) => row.id)).size === rows.length;
}

export function validTags(tags: Tag[] | undefined): tags is Tag[] {
  return (
    Array.isArray(tags) &&
    tags.every(
      (tag) =>
        typeof tag?.id === "string" &&
        uuid.test(tag.id) &&
        (tag.category === undefined ||
          tag.category === "ramen" ||
          tag.category === "udon") &&
        typeof tag.label === "string" &&
        typeof tag.slug === "string" &&
        typeof tag.color === "string" &&
        Number.isInteger(tag.sortOrder),
    ) &&
    hasDistinctIds(tags)
  );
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
              day.closedWeeks.every(Number.isInteger))) &&
          Array.isArray(day.periods) &&
          day.periods.every(
            (period) =>
              typeof period?.opensAt === "string" &&
              typeof period.closesAt === "string",
          ),
      ))
  );
}

export function validShop(shop: Shop | undefined): shop is Shop {
  return (
    typeof shop?.id === "string" &&
    uuid.test(shop.id) &&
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
    (shop.wishLevel === undefined || WISH_LEVELS.includes(shop.wishLevel)) &&
    (shop.representativeMealRecordId === undefined ||
      (typeof shop.representativeMealRecordId === "string" &&
        uuid.test(shop.representativeMealRecordId))) &&
    Number.isInteger(shop.mealRecordCount) &&
    shop.mealRecordCount >= 0 &&
    (shop.temporaryClosure === undefined ||
      (typeof shop.temporaryClosure?.startsOn === "string" &&
        optionalText(shop.temporaryClosure.reopensOn))) &&
    (shop.nearestStation === undefined ||
      (typeof shop.nearestStation?.name === "string" &&
        Number.isInteger(shop.nearestStation.distanceMeters) &&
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
        shop.links.every(
          (link) =>
            SHOP_LINK_TYPES.includes(link?.type) &&
            typeof link.url === "string" &&
            isHttpUrl(link.url) &&
            (link.label == null || typeof link.label === "string"),
        )))
  );
}

export function validShops(shops: Shop[] | undefined): shops is Shop[] {
  return (
    Array.isArray(shops) && shops.every(validShop) && hasDistinctIds(shops)
  );
}

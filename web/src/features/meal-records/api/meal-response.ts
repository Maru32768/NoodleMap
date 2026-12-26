import { isHttpUrl } from "@/features/shops/shop-links.ts";
import type { components } from "@/generated/api.ts";

type MealImage = components["schemas"]["MealRecordImage"];

function hasId(value: { id: string } | undefined) {
  return typeof value?.id === "string" && value.id.trim() !== "";
}

function validDimension(px: number) {
  return Number.isInteger(px) && px >= 1 && px <= 2048;
}

function optionalString(value: unknown) {
  return value === undefined || typeof value === "string";
}

export function validMealImage(
  value: MealImage | undefined,
): value is MealImage {
  return (
    !!value &&
    hasId(value) &&
    validDimension(value.width) &&
    validDimension(value.height) &&
    typeof value.url === "string" &&
    isHttpUrl(value.url) &&
    (value.thumbUrl === undefined ||
      (typeof value.thumbUrl === "string" && isHttpUrl(value.thumbUrl))) &&
    optionalString(value.caption)
  );
}

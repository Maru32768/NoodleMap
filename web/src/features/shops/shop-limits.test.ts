import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  MIN_PIN_SEPARATION_METERS,
  TARGET_PIN_SEPARATION_METERS,
} from "@/features/map/pin-separation.ts";
import {
  BUSINESS_HOURS_NOTE_MAX_LENGTH,
  BUSINESS_HOURS_PERIODS_MAX,
} from "./business-hours.ts";
import {
  SHOP_NAME_KANA_MAX_LENGTH,
  SHOP_PUBLIC_NOTE_MAX_LENGTH,
} from "./shop-field-errors.ts";
import {
  SHOP_LINK_LABEL_MAX_LENGTH,
  SHOP_LINK_URL_MAX_LENGTH,
  SHOP_LINKS_MAX,
} from "./shop-links.ts";

const limits = JSON.parse(
  readFileSync(
    resolve(process.cwd(), "../server/src/test/resources/shop-limits.json"),
    "utf8",
  ),
) as {
  nameKanaMaxLength: number;
  publicNoteMaxLength: number;
  businessHoursNoteMaxLength: number;
  businessHoursPeriodsMax: number;
  linksMax: number;
  linkUrlMaxLength: number;
  linkLabelMaxLength: number;
  minPinSeparationMeters: number;
};

describe("shop limits", () => {
  it("matches server/src/test/resources/shop-limits.json", () => {
    expect({
      nameKanaMaxLength: SHOP_NAME_KANA_MAX_LENGTH,
      publicNoteMaxLength: SHOP_PUBLIC_NOTE_MAX_LENGTH,
      businessHoursNoteMaxLength: BUSINESS_HOURS_NOTE_MAX_LENGTH,
      businessHoursPeriodsMax: BUSINESS_HOURS_PERIODS_MAX,
      linksMax: SHOP_LINKS_MAX,
      linkUrlMaxLength: SHOP_LINK_URL_MAX_LENGTH,
      linkLabelMaxLength: SHOP_LINK_LABEL_MAX_LENGTH,
      minPinSeparationMeters: MIN_PIN_SEPARATION_METERS,
      pinShiftDistanceMeters: TARGET_PIN_SEPARATION_METERS,
    }).toEqual(limits);
  });
});

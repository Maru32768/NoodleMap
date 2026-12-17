import type { Shop } from "@/features/shops/api/use-shops.ts";

export type MealRecordFilter =
  | "all"
  | "eaten"
  | "wish"
  | "needsCheck"
  | "temporarilyClosed"
  | "closed";

/**
 * 要確認 (GLOSSARY.md): the shop has news whose date was not known when it was
 * recorded, so the admin has to look again and enter it by hand.
 */
export function needsCheck(
  shop: Pick<
    Shop,
    "lifecycleStatus" | "closureStatus" | "temporaryClosure" | "publicNote"
  >,
): boolean {
  if (shop.lifecycleStatus === "closed") {
    return false;
  }
  return (
    /予定|未定/.test(shop.publicNote ?? "") ||
    (shop.closureStatus !== "none" && !shop.temporaryClosure?.reopensOn)
  );
}

/** 食べた / 行きたい hide closed shops; 閉店 and 臨時休業 show only them. */
export function matchesMealRecordFilter(
  shop: Pick<Shop, "eaten"> & Parameters<typeof needsCheck>[0],
  filter: MealRecordFilter,
): boolean {
  switch (filter) {
    case "all":
      return true;
    case "eaten":
      return shop.eaten && shop.lifecycleStatus !== "closed";
    case "wish":
      return !shop.eaten && shop.lifecycleStatus !== "closed";
    case "needsCheck":
      return needsCheck(shop);
    case "temporarilyClosed":
      return shop.closureStatus === "temporarilyClosed";
    case "closed":
      return shop.lifecycleStatus === "closed";
  }
}

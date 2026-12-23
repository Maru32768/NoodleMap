import type { Shop } from "@/features/shops/api/use-shops.ts";

// 不動産の表示に関する公正競争規約: 80 m per minute, any remainder rounded up.
export function walkMinutes(distanceMeters: number): number {
  return Math.max(1, Math.ceil(distanceMeters / 80));
}

/** 「渋谷駅 徒歩5分」, or null when no station is within reach. */
export function stationLabel(
  shop: Pick<Shop, "nearestStation">,
): string | null {
  const station = shop.nearestStation;
  return station
    ? `${station.name}駅 徒歩${walkMinutes(station.distanceMeters)}分`
    : null;
}

export function favToHearts(rate: number | undefined): number {
  if (!rate || rate <= 0) {
    return 0;
  }
  return Math.min(5, rate / 20);
}

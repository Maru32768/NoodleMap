import { distanceM } from "@/features/map/lat-lng.ts";
import { japanDate } from "@/features/meal-records/eaten-date.ts";
import type { MealRecordFormPrefill } from "@/features/meal-records/meal-record-form.tsx";
import { matchShop } from "@/features/photo-import/matching.ts";
import { readPhotos } from "@/features/photo-import/photos.ts";
import type { Shop } from "@/features/shops/api/use-shops.ts";

const FALLBACK_GPS_RADIUS_METERS = 300;
const noopProgress = () => {};

function pickNearestShopId(
  exifLoc: { lat: number; lng: number } | null,
  fallbackLoc: { lat: number; lng: number } | null,
  shops: readonly Shop[] | undefined,
): string | undefined {
  if (!shops?.length) {
    return undefined;
  }
  if (exifLoc) {
    const matched = matchShop(exifLoc, shops);
    if (matched.kind === "auto") {
      return matched.candidates[0]?.shop.id;
    }
    if (matched.kind === "ambiguous") {
      return matched.candidates[0]?.shop.id;
    }
  }
  const anchor = exifLoc ?? fallbackLoc;
  if (!anchor) {
    return undefined;
  }
  let best: { id: string; distance: number } | undefined;
  for (const shop of shops) {
    if (shop.lifecycleStatus === "closed") {
      continue;
    }
    const d = distanceM(anchor, shop);
    if (d <= FALLBACK_GPS_RADIUS_METERS && (!best || d < best.distance)) {
      best = { id: shop.id, distance: d };
    }
  }
  return best?.id;
}

/**
 * Extracts EXIF date and nearest shop from picked photos so the full
 * MealRecordForm opens pre-populated without a separate quick-capture form.
 */
export async function buildPhotoPrefill(
  files: File[],
  shops: readonly Shop[] | undefined,
  userLocation: { lat: number; lng: number } | null,
  signal?: AbortSignal,
): Promise<MealRecordFormPrefill> {
  if (files.length === 0) {
    return {};
  }
  let eatenOn: string | undefined;
  let exifLoc: { lat: number; lng: number } | null = null;
  try {
    const { photos } = await readPhotos([files[0]], {
      signal: signal ?? new AbortController().signal,
      onProgress: noopProgress,
    });
    const first = photos[0];
    if (first?.capturedAt) {
      eatenOn = japanDate(first.capturedAt);
    }
    if (first?.location) {
      exifLoc = first.location;
    }
  } catch {
    // EXIF parsing failure still lets the user attach photos and fill fields manually.
  }
  const shopId = pickNearestShopId(exifLoc, userLocation, shops);
  return {
    files,
    eatenOn,
    shopIds: shopId ? [shopId] : [],
  };
}

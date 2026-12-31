import { distanceM, isValidLatLng } from "@/features/map/lat-lng.ts";

// Mirrors server/src/main/kotlin/dev/marulabs/noodlemap/shops/PinSeparation.kt (checked against shop-limits.json).
export const MIN_PIN_SEPARATION_METERS = 5;
// Extra 1 m margin so 6-decimal rounding and server distance calculations never dip below 5 m.
export const TARGET_PIN_SEPARATION_METERS = 6;

const EARTH_RADIUS_M = 6_371_008.8;
const METERS_PER_DEG_LAT = (EARTH_RADIUS_M * Math.PI) / 180;
// Rings this close to the pin are sampled every degree: the free space between three shops can be a sliver.
const FINE_RING_MAX_METERS = 15;

export interface PinNeighbor {
  id: string;
  name: string;
  lat: number;
  lng: number;
}

export type PinSeparationResult =
  | {
      shifted: false;
      lat: number;
      lng: number;
    }
  | {
      shifted: true;
      lat: number;
      lng: number;
      movedMeters: number;
      avoidedShops: readonly PinNeighbor[];
    };

export function roundCoordinate(value: number): number {
  return Number(value.toFixed(6));
}

function clampLat(lat: number): number {
  return Math.max(-90, Math.min(90, lat));
}

function wrapLng(lng: number): number {
  let wrapped = lng;
  while (wrapped > 180) {
    wrapped -= 360;
  }
  while (wrapped < -180) {
    wrapped += 360;
  }
  return wrapped;
}

function offsetMeters(
  origin: { lat: number; lng: number },
  dxMeters: number,
  dyMeters: number,
): { lat: number; lng: number } {
  const lat = clampLat(origin.lat + dyMeters / METERS_PER_DEG_LAT);
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const lng =
    cosLat > 1e-6
      ? wrapLng(origin.lng + dxMeters / (METERS_PER_DEG_LAT * cosLat))
      : origin.lng;
  return {
    lat: clampLat(roundCoordinate(lat)),
    lng: Math.max(-180, Math.min(180, roundCoordinate(lng))),
  };
}

function localOffsetMeters(
  origin: { lat: number; lng: number },
  target: { lat: number; lng: number },
): { dx: number; dy: number } {
  const dy = (target.lat - origin.lat) * METERS_PER_DEG_LAT;
  let dLng = target.lng - origin.lng;
  if (dLng > 180) {
    dLng -= 360;
  } else if (dLng < -180) {
    dLng += 360;
  }
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const dx = dLng * METERS_PER_DEG_LAT * cosLat;
  return { dx, dy };
}

function buildRingRadii(): number[] {
  // A pin on top of another has no direction to push along, so the rings just outside the target radius find its spot.
  const radii = [0.05, 0.15].map((pad) => TARGET_PIN_SEPARATION_METERS + pad);
  for (let r = 0.25; r <= FINE_RING_MAX_METERS; r += 0.25) {
    radii.push(r);
  }
  for (let r = FINE_RING_MAX_METERS + 0.5; r <= 30; r += 0.5) {
    radii.push(r);
  }
  for (let r = 31; r <= 100; r += 1) {
    radii.push(r);
  }
  for (let r = 105; r <= 1000; r += 5) {
    radii.push(r);
  }
  return radii.sort((a, b) => a - b);
}

const RING_RADII = buildRingRadii();

/**
 * Keeps a shop pin at least {@link MIN_PIN_SEPARATION_METERS} from every other shop.
 * When the input falls inside that radius, returns the nearest 6-decimal coordinate
 * that is at least {@link TARGET_PIN_SEPARATION_METERS} from all shops.
 */
export function separateShopPin(
  point: { lat: number; lng: number },
  shops: readonly PinNeighbor[],
  options?: { excludeShopId?: string },
): PinSeparationResult {
  if (!isValidLatLng(point)) {
    const raw: { lat: number; lng: number } = point;
    return { shifted: false, lat: raw.lat, lng: raw.lng };
  }

  const excludeId = options?.excludeShopId;
  const others = shops.filter((s) => s.id !== excludeId && isValidLatLng(s));
  const overlapping = others
    .map((shop) => ({ shop, dist: distanceM(point, shop) }))
    .filter((entry) => entry.dist < MIN_PIN_SEPARATION_METERS)
    .sort((a, b) => a.dist - b.dist || a.shop.id.localeCompare(b.shop.id));

  if (overlapping.length === 0) {
    return { shifted: false, lat: point.lat, lng: point.lng };
  }

  // Prefilter to shops within max search range + margin; exact haversine is checked on every candidate.
  const nearby = others.filter((s) => distanceM(point, s) <= 1020);
  const localObstacles = nearby.filter((s) => distanceM(point, s) <= 30);

  let bestLat = Number.NaN;
  let bestLng = Number.NaN;
  let bestDist = Number.POSITIVE_INFINITY;
  const isClear = (cand: { lat: number; lng: number }) =>
    nearby.every((s) => distanceM(cand, s) >= TARGET_PIN_SEPARATION_METERS);

  const tryCandidate = (cand: { lat: number; lng: number }) => {
    if (!isValidLatLng(cand)) {
      return;
    }
    const dist = distanceM(point, cand);
    if (dist >= bestDist - 1e-9) {
      return;
    }
    if (isClear(cand)) {
      bestLat = cand.lat;
      bestLng = cand.lng;
      bestDist = dist;
    }
  };

  // 1. Direct radial projections from each overlapping shop through `point`.
  for (const { shop } of overlapping) {
    const { dx, dy } = localOffsetMeters(shop, point);
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      const ux = dx / len;
      const uy = dy / len;
      for (const pad of [0.05, 0.15, 0.25, 0.4]) {
        const reach = TARGET_PIN_SEPARATION_METERS + pad;
        tryCandidate(offsetMeters(shop, ux * reach, uy * reach));
      }
    }
  }

  // 2. Circle-circle intersections of pairs of close obstacles (cusps of the forbidden union).
  const localXY = localObstacles.map((s) => localOffsetMeters(point, s));
  for (let i = 0; i < localXY.length; i++) {
    for (let j = i + 1; j < localXY.length; j++) {
      const dx = localXY[j].dx - localXY[i].dx;
      const dy = localXY[j].dy - localXY[i].dy;
      const d = Math.hypot(dx, dy);
      if (d <= 1e-6) {
        continue;
      }
      for (const pad of [0.05, 0.15, 0.25]) {
        const radius = TARGET_PIN_SEPARATION_METERS + pad;
        if (d >= 2 * radius) {
          continue;
        }
        const h = Math.sqrt(Math.max(0, radius * radius - (d * d) / 4));
        const mx = (localXY[i].dx + localXY[j].dx) / 2;
        const my = (localXY[i].dy + localXY[j].dy) / 2;
        const px = (-dy / d) * h;
        const py = (dx / d) * h;
        tryCandidate(offsetMeters(point, mx + px, my + py));
        tryCandidate(offsetMeters(point, mx - px, my - py));
      }
    }
  }

  // 3. Expanding concentric rings around `point`.
  for (const radius of RING_RADII) {
    // Rounding to 6 decimals moves a candidate by up to ~0.1 m, so a ring slightly farther out can still win.
    if (Number.isFinite(bestDist) && radius > bestDist + 0.15) {
      break;
    }
    const angles = radius <= FINE_RING_MAX_METERS ? 360 : 72;
    for (let step = 0; step < angles; step++) {
      const angle = (step * 2 * Math.PI) / angles;
      const cand = offsetMeters(
        point,
        radius * Math.cos(angle),
        radius * Math.sin(angle),
      );
      tryCandidate(cand);
    }
  }

  if (!Number.isFinite(bestDist)) {
    return { shifted: false, lat: point.lat, lng: point.lng };
  }

  return {
    shifted: true,
    lat: bestLat,
    lng: bestLng,
    movedMeters: bestDist,
    avoidedShops: overlapping.map((entry) => entry.shop),
  };
}

export function formatPinShiftNotice(
  result: Extract<PinSeparationResult, { shifted: true }>,
): string {
  const meters = Math.max(1, Math.round(result.movedMeters));
  const [first, ...rest] = result.avoidedShops;
  const target =
    rest.length > 0 ? `｢${first.name}｣ほか${rest.length}店` : `｢${first.name}｣`;
  return `${target}と重なるため、ピンを${meters}mずらしました`;
}

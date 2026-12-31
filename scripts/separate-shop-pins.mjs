import { mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { createApiClient, DEFAULT_ORIGIN, readResponseJson } from '../mcp/src/client.mjs';
import { catalogShops } from '../mcp/src/shop-catalog.mjs';
import { buildPatchShopPayload } from '../mcp/src/shop-patch.mjs';

// Mirrors server/src/main/kotlin/dev/marulabs/noodlemap/shops/PinSeparation.kt and
// web/src/features/map/pin-separation.ts (both checked against shop-limits.json).
export const MIN_PIN_SEPARATION_METERS = 5;
export const TARGET_PIN_SEPARATION_METERS = 6;

const EARTH_RADIUS_M = 6_371_008.8;
const METERS_PER_DEG_LAT = (EARTH_RADIUS_M * Math.PI) / 180;
// Rings this close to the pin are sampled every degree: the free space between three shops can be a sliver.
const FINE_RING_MAX_METERS = 15;

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export function todayInJapan(now = new Date()) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Tokyo' }).format(now);
}

/** Closed once the closing date has come, as the app shows it; a later date is still open (閉店予定). */
export function isClosedAsOf(shop, today) {
  return Boolean(shop.closedAt) && shop.closedAt <= today;
}

export function roundCoordinate(value) {
  return Number(value.toFixed(6));
}

export function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

function clampLat(lat) {
  return Math.max(-90, Math.min(90, lat));
}

function wrapLng(lng) {
  let wrapped = lng;
  while (wrapped > 180) wrapped -= 360;
  while (wrapped < -180) wrapped += 360;
  return wrapped;
}

function offsetMeters(origin, dxMeters, dyMeters) {
  const lat = clampLat(origin.lat + dyMeters / METERS_PER_DEG_LAT);
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const lng = cosLat > 1e-6 ? wrapLng(origin.lng + dxMeters / (METERS_PER_DEG_LAT * cosLat)) : origin.lng;
  return {
    lat: clampLat(roundCoordinate(lat)),
    lng: Math.max(-180, Math.min(180, roundCoordinate(lng))),
  };
}

function localOffsetMeters(origin, target) {
  const dy = (target.lat - origin.lat) * METERS_PER_DEG_LAT;
  let dLng = target.lng - origin.lng;
  if (dLng > 180) dLng -= 360;
  else if (dLng < -180) dLng += 360;
  const cosLat = Math.cos((origin.lat * Math.PI) / 180);
  const dx = dLng * METERS_PER_DEG_LAT * cosLat;
  return { dx, dy };
}

function buildRingRadii(targetDistanceMeters) {
  // A pin on top of another has no direction to push along, so the rings just outside the target radius find its spot.
  const radii = [0.05, 0.15].map((pad) => targetDistanceMeters + pad);
  for (let r = 0.25; r <= FINE_RING_MAX_METERS; r += 0.25) radii.push(r);
  for (let r = FINE_RING_MAX_METERS + 0.5; r <= 30; r += 0.5) radii.push(r);
  for (let r = 31; r <= 100; r += 1) radii.push(r);
  for (let r = 105; r <= 1000; r += 5) radii.push(r);
  return radii.sort((a, b) => a - b);
}

/**
 * Anchor selection priority:
 * (1) a shop that is not closed as of `today` first,
 * (2) higher mealRecordCount first,
 * (3) smaller id first.
 */
export function compareAnchorPriority(a, b, today = todayInJapan()) {
  const closedDiff = (isClosedAsOf(a, today) ? 1 : 0) - (isClosedAsOf(b, today) ? 1 : 0);
  if (closedDiff !== 0) return closedDiff;
  const mealDiff = (b.mealRecordCount ?? 0) - (a.mealRecordCount ?? 0);
  if (mealDiff !== 0) return mealDiff;
  return byId(a, b);
}

/**
 * Groups shops into connected components where an edge exists between any two shops
 * closer than `minDistanceMeters`. Only groups with 2 or more shops are returned.
 */
export function findOverlapGroups(
  shops,
  { minDistanceMeters = MIN_PIN_SEPARATION_METERS, today = todayInJapan() } = {},
) {
  const sorted = [...shops].sort(byId);
  const n = sorted.length;
  const parent = Array.from({ length: n }, (_, i) => i);

  const find = (x) => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };
  const unite = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dist = haversineMeters(sorted[i].lat, sorted[i].lng, sorted[j].lat, sorted[j].lng);
      if (dist < minDistanceMeters) {
        unite(i, j);
      }
    }
  }

  const byRoot = new Map();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    if (!byRoot.has(root)) byRoot.set(root, []);
    byRoot.get(root).push(sorted[i]);
  }

  const groups = [];
  for (const members of byRoot.values()) {
    if (members.length < 2) continue;
    members.sort((a, b) => compareAnchorPriority(a, b, today));
    groups.push(members);
  }
  groups.sort((a, b) => byId(a[0], b[0]));
  return groups;
}

/**
 * Finds the nearest 6-decimal coordinate to `point` that is at least `targetDistanceMeters`
 * from every point in `obstacles`.
 */
export function findNearestClearCoordinate(
  point,
  obstacles,
  { targetDistanceMeters = TARGET_PIN_SEPARATION_METERS } = {},
) {
  const nearby = obstacles.filter((o) => haversineMeters(point.lat, point.lng, o.lat, o.lng) <= 1020);
  const localObstacles = nearby.filter((o) => haversineMeters(point.lat, point.lng, o.lat, o.lng) <= 30);

  let best = null;
  const isClear = (cand) =>
    nearby.every((o) => haversineMeters(cand.lat, cand.lng, o.lat, o.lng) >= targetDistanceMeters);

  const tryCandidate = (cand) => {
    const dist = haversineMeters(point.lat, point.lng, cand.lat, cand.lng);
    if (best && dist >= best.dist - 1e-9) return;
    if (isClear(cand)) {
      best = { lat: cand.lat, lng: cand.lng, dist };
    }
  };

  for (const obs of localObstacles) {
    const { dx, dy } = localOffsetMeters(obs, point);
    const len = Math.hypot(dx, dy);
    if (len > 1e-6) {
      const ux = dx / len;
      const uy = dy / len;
      for (const pad of [0.05, 0.15, 0.25, 0.4]) {
        const reach = targetDistanceMeters + pad;
        tryCandidate(offsetMeters(obs, ux * reach, uy * reach));
      }
    }
  }

  const localXY = localObstacles.map((o) => localOffsetMeters(point, o));
  for (let i = 0; i < localXY.length; i += 1) {
    for (let j = i + 1; j < localXY.length; j += 1) {
      const dx = localXY[j].dx - localXY[i].dx;
      const dy = localXY[j].dy - localXY[i].dy;
      const d = Math.hypot(dx, dy);
      if (d <= 1e-6) continue;
      for (const pad of [0.05, 0.15, 0.25]) {
        const radius = targetDistanceMeters + pad;
        if (d >= 2 * radius) continue;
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

  for (const radius of buildRingRadii(targetDistanceMeters)) {
    // Rounding to 6 decimals moves a candidate by up to ~0.1 m, so a ring slightly farther out can still win.
    if (best !== null && radius > best.dist + 0.15) break;
    const angles = radius <= FINE_RING_MAX_METERS ? 360 : 72;
    for (let step = 0; step < angles; step += 1) {
      const angle = (step * 2 * Math.PI) / angles;
      tryCandidate(offsetMeters(point, radius * Math.cos(angle), radius * Math.sin(angle)));
    }
  }

  if (!best) {
    throw new Error(`Could not find a clear position within 1000m of (${point.lat}, ${point.lng})`);
  }
  return best;
}

/**
 * Builds a deterministic separation plan for all overlapping shop groups.
 * Every planned destination stays >= 6m away from all existing shop coordinates and all
 * previously planned destinations, so updates can be applied safely in any order.
 */
export function buildSeparationPlan(
  shops,
  {
    minDistanceMeters = MIN_PIN_SEPARATION_METERS,
    targetDistanceMeters = TARGET_PIN_SEPARATION_METERS,
    origin = null,
    today = todayInJapan(),
  } = {},
) {
  // The API's order is not part of the input: ties between equally near spots go to the first candidate tried.
  const ordered = [...shops].sort(byId);
  const groups = findOverlapGroups(ordered, { minDistanceMeters, today });
  const plannedDestinations = [];
  const planGroups = [];

  for (let idx = 0; idx < groups.length; idx += 1) {
    const members = groups[idx];
    const [anchor, ...movers] = members;
    const moves = [];

    for (const shop of movers) {
      const obstacles = [
        ...ordered.filter((s) => s.id !== shop.id).map((s) => ({ lat: s.lat, lng: s.lng })),
        ...plannedDestinations,
      ];
      const next = findNearestClearCoordinate(
        { lat: shop.lat, lng: shop.lng },
        obstacles,
        { targetDistanceMeters },
      );
      plannedDestinations.push({ lat: next.lat, lng: next.lng });
      moves.push({
        id: shop.id,
        name: shop.name,
        closed: isClosedAsOf(shop, today),
        mealRecordCount: shop.mealRecordCount ?? 0,
        before: { lat: shop.lat, lng: shop.lng },
        after: { lat: next.lat, lng: next.lng },
        movedMeters: Number(next.dist.toFixed(2)),
        distanceFromAnchorBeforeMeters: Number(
          haversineMeters(anchor.lat, anchor.lng, shop.lat, shop.lng).toFixed(2),
        ),
      });
    }

    planGroups.push({
      groupIndex: idx + 1,
      size: members.length,
      anchor: {
        id: anchor.id,
        name: anchor.name,
        closed: isClosedAsOf(anchor, today),
        mealRecordCount: anchor.mealRecordCount ?? 0,
        lat: anchor.lat,
        lng: anchor.lng,
      },
      moves,
    });
  }

  return {
    origin,
    asOf: today,
    minDistanceMeters,
    targetDistanceMeters,
    totalShops: shops.length,
    groupCount: planGroups.length,
    affectedShopCount: planGroups.reduce((sum, g) => sum + g.size, 0),
    moveCount: planGroups.reduce((sum, g) => sum + g.moves.length, 0),
    groups: planGroups,
  };
}

function escapeMarkdownCell(value) {
  return String(value ?? '').replaceAll('|', '\\|').replaceAll(/\r?\n/g, ' ');
}

function formatCoord(point) {
  return `${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`;
}

export function formatPlanMarkdown(plan) {
  const lines = [
    `対象店舗数: ${plan.totalShops}店 / 5m未満のグループ数: ${plan.groupCount}組(${plan.affectedShopCount}店) / 移動対象: ${plan.moveCount}店`,
    '',
  ];

  if (plan.groups.length === 0) {
    lines.push('5m未満で重なっている店舗はありません。');
    return `${lines.join('\n')}\n`;
  }

  lines.push('| グループ | 固定する店 | 動かす店 | 移動前の座標 | 移動後の座標 | 動かす距離 |');
  lines.push('| --- | --- | --- | --- | --- | ---: |');

  for (const group of plan.groups) {
    const anchorLabel = `${escapeMarkdownCell(group.anchor.name)}${group.anchor.closed ? '(閉店)' : ''}`;
    for (const move of group.moves) {
      const moveLabel = `${escapeMarkdownCell(move.name)}${move.closed ? '(閉店)' : ''}`;
      lines.push(
        `| #${group.groupIndex}(${group.size}店) | ${anchorLabel} | ${moveLabel} | \`${formatCoord(move.before)}\` | \`${formatCoord(move.after)}\` | ${move.movedMeters.toFixed(2)}m |`,
      );
    }
  }

  return `${lines.join('\n')}\n`;
}

export async function fetchPublicShops({ origin = DEFAULT_ORIGIN, fetchImpl = fetch } = {}) {
  const base = origin.replace(/\/+$/, '');
  const response = await fetchImpl(`${base}/api/v1/shops`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    redirect: 'error',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`NoodleMap API GET /api/v1/shops failed with ${response.status}`);
  }
  const body = await readResponseJson(response);
  if (!Array.isArray(body?.shops)) {
    throw new Error('NoodleMap API returned no shops list');
  }
  return catalogShops(body.shops);
}

const normalizeOrigin = (origin) => String(origin ?? '').replace(/\/+$/, '');
const sameCoordinates = (a, b) => a.lat === b.lat && a.lng === b.lng;

/**
 * Checks a plan against the live shops before anything is written: it must be for this origin and these
 * thresholds, every shop it moves must still be where the plan found it (or already at its destination,
 * after an apply that stopped half way), and every destination must still be clear.
 * Returns the moves still to write.
 */
export function pendingMoves(plan, shops, { origin }) {
  if (normalizeOrigin(plan.origin) !== normalizeOrigin(origin)) {
    throw new Error(`Aborting apply: the plan was built for ${plan.origin}, not ${origin}`);
  }
  if (
    plan.minDistanceMeters !== MIN_PIN_SEPARATION_METERS ||
    plan.targetDistanceMeters !== TARGET_PIN_SEPARATION_METERS
  ) {
    throw new Error(
      `Aborting apply: the plan keeps pins ${plan.minDistanceMeters}m/${plan.targetDistanceMeters}m apart, this script ${MIN_PIN_SEPARATION_METERS}m/${TARGET_PIN_SEPARATION_METERS}m`,
    );
  }

  const byShopId = new Map(shops.map((shop) => [shop.id.toLowerCase(), shop]));
  const moves = plan.groups.flatMap((group) => group.moves);
  const problems = [];
  const pending = [];
  for (const move of moves) {
    const latest = byShopId.get(move.id.toLowerCase());
    if (!latest) {
      problems.push(`${move.id} (${move.name}): shop deleted`);
    } else if (sameCoordinates(latest, move.after)) {
      continue;
    } else if (!sameCoordinates(latest, move.before)) {
      problems.push(
        `${move.id} (${move.name}): coordinates changed from (${move.before.lat}, ${move.before.lng}) to (${latest.lat}, ${latest.lng})`,
      );
    } else {
      pending.push(move);
    }
  }

  for (const move of moves) {
    const tooClose = [
      ...shops.filter((shop) => shop.id.toLowerCase() !== move.id.toLowerCase()),
      ...moves.filter((other) => other !== move).map((other) => ({ ...other.after, name: `${other.name} (planned)` })),
    ].find(
      (other) =>
        haversineMeters(move.after.lat, move.after.lng, other.lat, other.lng) < TARGET_PIN_SEPARATION_METERS,
    );
    if (tooClose) {
      problems.push(`${move.id} (${move.name}): destination is within ${TARGET_PIN_SEPARATION_METERS}m of ${tooClose.name}`);
    }
  }

  if (problems.length > 0) {
    throw new Error(`Aborting apply because the plan no longer fits the shops:\n${problems.join('\n')}`);
  }
  return pending;
}

/**
 * Applies a separation plan via PUT /api/v1/auth/shops/{id}; `pendingMoves` guards it before the first write.
 * After writing, re-reads all shops and verifies no pairs remain within the minimum distance.
 * A run that stops half way can be repeated with the same plan: moves already written are skipped.
 */
export async function applySeparationPlan(api, plan, { origin }) {
  const [shops, allTags] = await Promise.all([api.listShops(), api.listTags()]);
  const pending = pendingMoves(plan, shops, { origin });

  let updated = 0;
  for (const move of pending) {
    try {
      // PUT replaces the whole shop, so build it from a read made just before, not from the first one.
      // shortcut: an edit landing between this read and the PUT is still overwritten; closing that needs a conditional update on the server.
      const latest = (await api.listShops()).find((shop) => shop.id.toLowerCase() === move.id.toLowerCase());
      if (!latest || !sameCoordinates(latest, move.before)) {
        throw new Error('the shop was edited or deleted while applying');
      }
      const { payload } = buildPatchShopPayload(
        latest,
        { lat: move.after.lat, lng: move.after.lng, allowOverwrite: true },
        allTags,
      );
      await api.updateShop(latest.id, payload);
    } catch (error) {
      throw new Error(
        `Stopped after ${updated} of ${pending.length} updates at ${move.id} (${move.name}): ${error.message}`,
        { cause: error },
      );
    }
    updated += 1;
  }

  const remaining = findOverlapGroups(await api.listShops());
  if (remaining.length > 0) {
    throw new Error(
      `Verification failed after apply: ${remaining.length} overlap group(s) remain within ${MIN_PIN_SEPARATION_METERS}m`,
    );
  }

  return { updated, remainingGroups: remaining.length };
}

export async function runSeparateShopPins({
  origin = DEFAULT_ORIGIN,
  apply = false,
  jsonPath = null,
  planPath = null,
  token = process.env.NOODLEMAP_API_TOKEN,
  fetchImpl = fetch,
  createClient = createApiClient,
  log = console.log,
} = {}) {
  let plan;
  if (planPath) {
    plan = JSON.parse(readFileSync(planPath, 'utf8'));
  } else {
    const shops = token
      ? await createClient({ origin, token, fetchImpl }).listShops()
      : await fetchPublicShops({ origin, fetchImpl });
    plan = buildSeparationPlan(shops, { origin });
  }

  log(formatPlanMarkdown(plan));

  if (jsonPath) {
    mkdirSync(dirname(jsonPath), { recursive: true });
    writeFileSync(jsonPath, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
    log(`Wrote plan JSON: ${jsonPath}`);
  }

  if (!apply) {
    log('Dry-run only. Re-run with --apply (and NOODLEMAP_API_TOKEN) to update coordinates via PUT /api/v1/auth/shops/{id}.');
    return { plan, applied: false, updated: 0 };
  }

  const api = createClient({ origin, token, fetchImpl });
  const result = await applySeparationPlan(api, plan, { origin });
  log(`Applied separation plan: updated=${result.updated}, remainingGroups=${result.remainingGroups}`);
  return { plan, applied: true, ...result };
}

async function main() {
  const { values } = parseArgs({
    options: {
      origin: { type: 'string', default: process.env.NOODLEMAP_API_ORIGIN || DEFAULT_ORIGIN },
      apply: { type: 'boolean', default: false },
      json: { type: 'string' },
      plan: { type: 'string' },
    },
  });

  await runSeparateShopPins({
    origin: values.origin,
    apply: values.apply,
    jsonPath: values.json ?? null,
    planPath: values.plan ?? null,
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  await main();
}

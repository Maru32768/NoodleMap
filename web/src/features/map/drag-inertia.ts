import { DragPanOptions, Map as MapLibreMap, Point } from "maplibre-gl";

export type DragInertiaSample = {
  center: { lat: number; lng: number };
  time: number;
  zoom: number;
};

export type DragGlideMotion = {
  startTime: number;
  duration: number;
  distancePx: number;
  initialSpeedPxPerMs: number;
  alpha: number;
};

export type DragGlideState =
  | { type: "idle" }
  | { type: "dragging"; samples: DragInertiaSample[] }
  | {
      type: "pending-glide";
      samples: DragInertiaSample[];
      releaseTime: number;
    }
  | { type: "gliding"; motion: DragGlideMotion }
  | { type: "interrupted-glide" };

const DRAG_INERTIA_SAMPLE_WINDOW_MS = 100;
const DRAG_INERTIA_VELOCITY_TAU_MS = 24;
const DRAG_INERTIA_MIN_EFFECTIVE_DT_MS = 8;
const DRAG_INERTIA_MAX_INITIAL_ANCHOR_AGE_MS = 32;
const DRAG_INERTIA_FULL_SPEED_IDLE_MS = 68;
const DRAG_INERTIA_MAX_IDLE_MS = 115;

const DRAG_INERTIA_MIN_PIXEL_DISTANCE = 14;
const DRAG_INERTIA_MIN_PIXEL_SPEED = 0.18;
const DRAG_INERTIA_MAX_PIXEL_SPEED = 4.8;

const DRAG_INERTIA_FRICTION_TAU_MS = 240;
const DRAG_INERTIA_STOP_SPEED = 0.05;

const CATCH_GLIDE_MIN_REMAINING_PIXELS = 10;
const CATCH_GLIDE_MIN_SPEED = 0.12;

export const DRAG_INERTIA_MULTI_TOUCH_COOLDOWN_MS = 140;

// Zero maxSpeed makes MapLibre's built-in HandlerInertia finish synchronously on the
// release frame instead of scheduling a 1-frame dummy ease before moveend.
export const DRAG_PAN_INERTIA_OPTIONS: DragPanOptions = {
  linearity: 1,
  maxSpeed: 0,
  deceleration: 1,
};

function hasZoomChanged(a: number, b: number) {
  return Math.abs(a - b) > 1e-4;
}

function isSameCenter(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number },
) {
  return a.lat === b.lat && a.lng === b.lng;
}

export function createDragInertiaSample(
  map: MapLibreMap,
  now = performance.now(),
): DragInertiaSample {
  const center = map.getCenter();
  return {
    center: { lat: center.lat, lng: center.lng },
    time: now,
    zoom: map.getZoom(),
  };
}

export function startDragInertiaSamples(
  map: MapLibreMap,
  anchorSample: DragInertiaSample | null,
  now = performance.now(),
): DragInertiaSample[] {
  const current = createDragInertiaSample(map, now);
  if (
    !anchorSample ||
    hasZoomChanged(anchorSample.zoom, current.zoom) ||
    isSameCenter(anchorSample.center, current.center)
  ) {
    return [current];
  }

  const clampedAnchorTime = Math.min(
    Math.max(anchorSample.time, now - DRAG_INERTIA_MAX_INITIAL_ANCHOR_AGE_MS),
    now - DRAG_INERTIA_MIN_EFFECTIVE_DT_MS,
  );

  return [{ ...anchorSample, time: clampedAnchorTime }, current];
}

export function appendDragInertiaSample(
  map: MapLibreMap,
  samples: DragInertiaSample[],
  now = performance.now(),
): DragInertiaSample[] {
  const current = createDragInertiaSample(map, now);
  const last = samples.at(-1);
  if (last) {
    if (hasZoomChanged(last.zoom, current.zoom)) {
      return [current];
    }
    if (isSameCenter(last.center, current.center)) {
      return samples;
    }
  }

  const nextSamples = [...samples, current];
  return nextSamples.filter((sample, i) => {
    return (
      i >= nextSamples.length - 2 ||
      now - sample.time <= DRAG_INERTIA_SAMPLE_WINDOW_MS
    );
  });
}

function getDecayTerms(alpha: number) {
  const epsilon = Math.exp(-alpha);
  return {
    epsilon,
    denom: 1 - epsilon - alpha * epsilon,
  };
}

function evaluateDecayProgress(
  alpha: number,
  t: number,
  { epsilon, denom } = getDecayTerms(alpha),
) {
  if (t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  return (1 - Math.exp(-alpha * t) - alpha * epsilon * t) / denom;
}

function createExponentialDecayEasing(alpha: number) {
  const terms = getDecayTerms(alpha);
  return (t: number) => evaluateDecayProgress(alpha, t, terms);
}

export function isActivelyGliding(
  motion: DragGlideMotion,
  now = performance.now(),
): boolean {
  const elapsed = now - motion.startTime;
  if (elapsed >= motion.duration) {
    return false;
  }
  if (elapsed <= 0) {
    return (
      motion.distancePx > CATCH_GLIDE_MIN_REMAINING_PIXELS ||
      motion.initialSpeedPxPerMs > CATCH_GLIDE_MIN_SPEED
    );
  }

  const terms = getDecayTerms(motion.alpha);
  const t = elapsed / motion.duration;
  const progress = evaluateDecayProgress(motion.alpha, t, terms);
  const remainingPx = motion.distancePx * (1 - progress);
  const currentSpeed =
    (motion.initialSpeedPxPerMs *
      (Math.exp(-motion.alpha * t) - terms.epsilon)) /
    (1 - terms.epsilon);

  return (
    remainingPx > CATCH_GLIDE_MIN_REMAINING_PIXELS ||
    currentSpeed > CATCH_GLIDE_MIN_SPEED
  );
}

export function resolveInputTimestamp(
  originalEvent: Event | undefined,
  fallbackNow = performance.now(),
): number {
  const ts = originalEvent?.timeStamp;
  if (
    typeof ts === "number" &&
    ts > 0 &&
    ts <= fallbackNow + 50 &&
    fallbackNow - ts < 5_000
  ) {
    return ts;
  }
  return fallbackNow;
}

export function glideAfterDrag(
  map: MapLibreMap,
  samples: DragInertiaSample[],
  releaseTime?: number,
  glideStartTime?: number,
): DragGlideMotion | null {
  if (samples.length < 2) {
    return null;
  }

  const lastSample = samples.at(-1)!;
  const effectiveReleaseTime = releaseTime ?? lastSample.time;
  const idleMs = Math.max(0, effectiveReleaseTime - lastSample.time);
  if (idleMs >= DRAG_INERTIA_MAX_IDLE_MS) {
    return null;
  }

  const idleFactor =
    idleMs <= DRAG_INERTIA_FULL_SPEED_IDLE_MS
      ? 1
      : 1 -
        (idleMs - DRAG_INERTIA_FULL_SPEED_IDLE_MS) /
          (DRAG_INERTIA_MAX_IDLE_MS - DRAG_INERTIA_FULL_SPEED_IDLE_MS);

  const points = samples.map((s) => map.project([s.center.lng, s.center.lat]));
  const firstPoint = points[0];
  const lastPoint = points.at(-1)!;
  if (firstPoint.dist(lastPoint) < DRAG_INERTIA_MIN_PIXEL_DISTANCE) {
    return null;
  }

  let weightedDx = 0;
  let weightedDy = 0;
  let weightedDt = 0;
  let totalDt = 0;

  for (let i = 1; i < samples.length; i++) {
    const dt = samples[i].time - samples[i - 1].time;
    if (dt <= 0) {
      continue;
    }
    const midTime = (samples[i - 1].time + samples[i].time) * 0.5;
    const age = Math.max(0, lastSample.time - midTime);
    const weight = Math.exp(-age / DRAG_INERTIA_VELOCITY_TAU_MS);
    const delta = points[i].sub(points[i - 1]);
    weightedDx += delta.x * weight;
    weightedDy += delta.y * weight;
    weightedDt += dt * weight;
    totalDt += dt;
  }

  if (weightedDt <= 0 || totalDt <= 0) {
    return null;
  }

  const dtScale = Math.min(1, totalDt / DRAG_INERTIA_MIN_EFFECTIVE_DT_MS);
  const velocityScale = (idleFactor * dtScale) / weightedDt;
  const vx = weightedDx * velocityScale;
  const vy = weightedDy * velocityScale;
  const rawSpeed = Math.hypot(vx, vy);
  if (rawSpeed < DRAG_INERTIA_MIN_PIXEL_SPEED) {
    return null;
  }

  const speed = Math.min(rawSpeed, DRAG_INERTIA_MAX_PIXEL_SPEED);
  const dirX = vx / rawSpeed;
  const dirY = vy / rawSpeed;

  const alpha = Math.log(1 + speed / DRAG_INERTIA_STOP_SPEED);
  const { epsilon, denom } = getDecayTerms(alpha);
  const duration = DRAG_INERTIA_FRICTION_TAU_MS * alpha;
  const distancePx =
    (speed * DRAG_INERTIA_FRICTION_TAU_MS * denom) / (1 - epsilon);

  const targetPoint = new Point(
    lastPoint.x + dirX * distancePx,
    lastPoint.y + dirY * distancePx,
  );
  const targetCenter = map.unproject(targetPoint);

  map.easeTo({
    center: [targetCenter.lng, targetCenter.lat],
    duration,
    easing: createExponentialDecayEasing(alpha),
    essential: true,
  });

  return {
    startTime: glideStartTime ?? effectiveReleaseTime,
    duration,
    distancePx,
    initialSpeedPxPerMs: speed,
    alpha,
  };
}

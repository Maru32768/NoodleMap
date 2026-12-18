import { DragPanOptions, Map as MapLibreMap, Point } from "maplibre-gl";

export type ScreenPoint = {
  x: number;
  y: number;
};

export type DragInertiaSample = {
  center: { lat: number; lng: number };
  time: number;
  zoom: number;
};

export type PinchZoomSample = {
  zoom: number;
  time: number;
  aroundPoint?: ScreenPoint;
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
  | { type: "pinching"; samples: PinchZoomSample[] }
  | {
      type: "pending-pinch-glide";
      samples: PinchZoomSample[];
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

const PINCH_INERTIA_MIN_ZOOM_DELTA = 0.04;
const PINCH_INERTIA_MIN_ZOOM_SPEED = 0.00075;
const PINCH_INERTIA_MAX_ZOOM_SPEED = 0.0095;
const PINCH_INERTIA_FRICTION_TAU_MS = 180;
const PINCH_INERTIA_STOP_ZOOM_SPEED = 0.00022;
const PINCH_INERTIA_MIN_CLAMPED_ZOOM_DELTA = 0.01;
// Apparent radial pixel motion at a ~160 px pinch radius (160 * ln 2 ≈ 111 px/zoom),
// mapping zoom glides onto the shared active-glide catch threshold.
const PINCH_GLIDE_EQUIVALENT_PX_PER_ZOOM = 111;

const CATCH_GLIDE_MIN_REMAINING_PIXELS = 10;
const CATCH_GLIDE_MIN_SPEED = 0.12;

const WHEEL_ZOOM_MAGIC_DELTA = 4.000244140625;
const TRACKPAD_PINCH_MAX_ABS_DELTA_Y = 80;
const TRACKPAD_PINCH_PIXELS_PER_ZOOM = 100 * Math.LN2;
const TRACKPAD_PINCH_MAX_STEP_ZOOM_DELTA = 1;

export const DRAG_INERTIA_MULTI_TOUCH_COOLDOWN_MS = 140;

// MapLibre's default 0.1 zoom threshold (~7.2% finger spread) swallows initial pinch
// movement while 2-finger pan is already active, causing landmarks to slip under the fingers.
export const TOUCH_PINCH_ZOOM_THRESHOLD = 0.006;

// Tolerate minor fingertip wobble so a genuine 2-finger single tap still zooms out,
// while muting TapZoomHandler once an intentional pinch (~2.1% spread) or pan begins.
export const TWO_FINGER_TAP_MUTE_ZOOM_DELTA = 0.03;
export const TWO_FINGER_TAP_MUTE_PAN_PX = 6;

export const TRACKPAD_PINCH_SETTLE_MS = 120;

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

function clampAnchorTime(anchorTime: number, now: number) {
  return Math.min(
    Math.max(anchorTime, now - DRAG_INERTIA_MAX_INITIAL_ANCHOR_AGE_MS),
    now - DRAG_INERTIA_MIN_EFFECTIVE_DT_MS,
  );
}

function trimSampleWindow<T extends { time: number }>(
  samples: T[],
  now: number,
): T[] {
  return samples.filter((sample, i) => {
    return (
      i >= samples.length - 2 ||
      now - sample.time <= DRAG_INERTIA_SAMPLE_WINDOW_MS
    );
  });
}

function computeIdleFactor(
  lastSampleTime: number,
  releaseTime: number | undefined,
): { effectiveReleaseTime: number; idleFactor: number } | null {
  const effectiveReleaseTime = releaseTime ?? lastSampleTime;
  const idleMs = Math.max(0, effectiveReleaseTime - lastSampleTime);
  if (idleMs >= DRAG_INERTIA_MAX_IDLE_MS) {
    return null;
  }

  const idleFactor =
    idleMs <= DRAG_INERTIA_FULL_SPEED_IDLE_MS
      ? 1
      : 1 -
        (idleMs - DRAG_INERTIA_FULL_SPEED_IDLE_MS) /
          (DRAG_INERTIA_MAX_IDLE_MS - DRAG_INERTIA_FULL_SPEED_IDLE_MS);
  return { effectiveReleaseTime, idleFactor };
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

  return [
    { ...anchorSample, time: clampAnchorTime(anchorSample.time, now) },
    current,
  ];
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

  return trimSampleWindow([...samples, current], now);
}

export function createPinchZoomSample(
  map: MapLibreMap,
  aroundPoint?: ScreenPoint,
  now = performance.now(),
): PinchZoomSample {
  return {
    zoom: map.getZoom(),
    time: now,
    ...(aroundPoint ? { aroundPoint } : {}),
  };
}

export function startPinchZoomSamples(
  map: MapLibreMap,
  anchorSample: PinchZoomSample | null,
  aroundPoint?: ScreenPoint,
  now = performance.now(),
): PinchZoomSample[] {
  const current = createPinchZoomSample(
    map,
    aroundPoint ?? anchorSample?.aroundPoint,
    now,
  );
  if (!anchorSample || !hasZoomChanged(anchorSample.zoom, current.zoom)) {
    return [current];
  }

  return [
    {
      ...anchorSample,
      aroundPoint: anchorSample.aroundPoint ?? aroundPoint,
      time: clampAnchorTime(anchorSample.time, now),
    },
    current,
  ];
}

export function appendPinchZoomSample(
  map: MapLibreMap,
  samples: PinchZoomSample[],
  aroundPoint?: ScreenPoint,
  now = performance.now(),
): PinchZoomSample[] {
  const last = samples.at(-1);
  const resolvedAroundPoint = aroundPoint ?? last?.aroundPoint;
  const current = createPinchZoomSample(map, resolvedAroundPoint, now);
  if (last && !hasZoomChanged(last.zoom, current.zoom)) {
    if (aroundPoint && !last.aroundPoint) {
      return [...samples.slice(0, -1), { ...last, aroundPoint }];
    }
    return samples;
  }

  return trimSampleWindow([...samples, current], now);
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

export function isTrackpadPinchWheelEvent(
  event: Pick<WheelEvent, "ctrlKey" | "deltaMode" | "deltaY">,
): boolean {
  const { ctrlKey, deltaMode, deltaY } = event;
  if (!ctrlKey || deltaMode !== 0 || !Number.isFinite(deltaY) || deltaY === 0) {
    return false;
  }
  if (Math.abs(deltaY) >= TRACKPAD_PINCH_MAX_ABS_DELTA_Y) {
    return false;
  }
  return deltaY % WHEEL_ZOOM_MAGIC_DELTA !== 0;
}

export function trackpadPinchWheelZoomDelta(deltaY: number): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return 0;
  }
  const raw = -deltaY / TRACKPAD_PINCH_PIXELS_PER_ZOOM;
  return Math.max(
    -TRACKPAD_PINCH_MAX_STEP_ZOOM_DELTA,
    Math.min(TRACKPAD_PINCH_MAX_STEP_ZOOM_DELTA, raw),
  );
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
  const idle = computeIdleFactor(lastSample.time, releaseTime);
  if (!idle) {
    return null;
  }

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
  const velocityScale = (idle.idleFactor * dtScale) / weightedDt;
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
    startTime: glideStartTime ?? idle.effectiveReleaseTime,
    duration,
    distancePx,
    initialSpeedPxPerMs: speed,
    alpha,
  };
}

export function glideAfterPinch(
  map: MapLibreMap,
  samples: PinchZoomSample[],
  releaseTime?: number,
  glideStartTime?: number,
): DragGlideMotion | null {
  if (samples.length < 2) {
    return null;
  }

  const firstSample = samples[0];
  const lastSample = samples.at(-1)!;
  if (
    Math.abs(lastSample.zoom - firstSample.zoom) < PINCH_INERTIA_MIN_ZOOM_DELTA
  ) {
    return null;
  }

  const idle = computeIdleFactor(lastSample.time, releaseTime);
  if (!idle) {
    return null;
  }

  let weightedDz = 0;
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
    weightedDz += (samples[i].zoom - samples[i - 1].zoom) * weight;
    weightedDt += dt * weight;
    totalDt += dt;
  }

  if (weightedDt <= 0 || totalDt <= 0) {
    return null;
  }

  const dtScale = Math.min(1, totalDt / DRAG_INERTIA_MIN_EFFECTIVE_DT_MS);
  const rawZoomVelocity = (weightedDz * idle.idleFactor * dtScale) / weightedDt;
  const rawZoomSpeed = Math.abs(rawZoomVelocity);
  if (rawZoomSpeed < PINCH_INERTIA_MIN_ZOOM_SPEED) {
    return null;
  }

  const zoomSpeed = Math.min(rawZoomSpeed, PINCH_INERTIA_MAX_ZOOM_SPEED);
  const direction = Math.sign(rawZoomVelocity);
  const alpha = Math.log(1 + zoomSpeed / PINCH_INERTIA_STOP_ZOOM_SPEED);
  const { epsilon, denom } = getDecayTerms(alpha);
  const fullDuration = PINCH_INERTIA_FRICTION_TAU_MS * alpha;
  const fullZoomDistance =
    (zoomSpeed * PINCH_INERTIA_FRICTION_TAU_MS * denom) / (1 - epsilon);

  const currentZoom = map.getZoom();
  const targetZoom = Math.min(
    map.getMaxZoom(),
    Math.max(map.getMinZoom(), currentZoom + direction * fullZoomDistance),
  );
  const actualZoomDelta = targetZoom - currentZoom;
  const actualZoomDistance = Math.abs(actualZoomDelta);
  if (
    actualZoomDistance < PINCH_INERTIA_MIN_CLAMPED_ZOOM_DELTA ||
    Math.sign(actualZoomDelta) !== direction
  ) {
    return null;
  }

  const clampRatio = Math.min(1, actualZoomDistance / fullZoomDistance);
  const duration = fullDuration * clampRatio;
  const around = lastSample.aroundPoint
    ? map.unproject([lastSample.aroundPoint.x, lastSample.aroundPoint.y])
    : map.getCenter();

  map.easeTo({
    zoom: targetZoom,
    around: [around.lng, around.lat],
    duration,
    easing: createExponentialDecayEasing(alpha),
    essential: true,
  });

  return {
    startTime: glideStartTime ?? idle.effectiveReleaseTime,
    duration,
    distancePx: actualZoomDistance * PINCH_GLIDE_EQUIVALENT_PX_PER_ZOOM,
    initialSpeedPxPerMs: zoomSpeed * PINCH_GLIDE_EQUIVALENT_PX_PER_ZOOM,
    alpha,
  };
}

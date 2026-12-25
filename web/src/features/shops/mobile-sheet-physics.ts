export type SheetMode = "list" | "detail";

export type SheetDetentName = "full" | "half" | "peek" | "collapsed";

export interface SheetDetent {
  name: SheetDetentName;
  /** Visible height from the viewport bottom (including the mobile footer). */
  visibleHeight: number;
  /** translateY offset from the sheet's top resting edge (0 = full). */
  y: number;
}

export interface SheetGeometry {
  sheetHeight: number;
  viewportHeight: number;
  footerHeight: number;
}

export interface VelocitySample {
  y: number;
  time: number;
}

export interface SpringConfig {
  stiffness: number;
  damping: number;
  mass: number;
}

export interface SpringState {
  value: number;
  velocity: number;
  settled: boolean;
}

export const COLLAPSED_ABOVE_FOOTER_PX = 56;
export const PEEK_CONFIG = {
  minPx: 132,
  ratio: 0.205,
  maxPx: 144,
} as const;

const LIST_HALF_RATIO = 0.45;
const LIST_HALF_MIN_PX = 220;
const LIST_HALF_MAX_PX = 380;

const DETAIL_HALF_RATIO = 0.48;
const DETAIL_HALF_MIN_PX = 250;
const DETAIL_HALF_MAX_PX = 420;

const MIN_DETENT_GAP_PX = 72;

export const FLICK_VELOCITY_PX_S = 260;
export const STRONG_FLICK_VELOCITY_PX_S = 950;
export const MOMENTUM_PROJECTION_S = 0.24;
export const MIN_DRAG_COMMIT_PX = 18;
export const SLOW_DRAG_COMMIT_RATIO = 0.25;
export const SLOW_DRAG_MAX_COMMIT_PX = 56;
export const MAX_RELEASE_VELOCITY_PX_S = 3200;

// Mirrors drag-inertia.ts so stationary holds before lift shed stale momentum.
export const VELOCITY_WINDOW_MS = 100;
export const VELOCITY_FULL_SPEED_IDLE_MS = 75;
export const VELOCITY_MAX_IDLE_MS = 130;
const VELOCITY_MIN_DT_MS = 4;

const RUBBER_BAND_DIMENSION_PX = 72;
const RUBBER_BAND_CONSTANT = 0.55;

// Near-critically damped spring (zeta ≈ 0.975): snappy, velocity-preserving, no wobble.
export const DEFAULT_SPRING_CONFIG: SpringConfig = {
  stiffness: 380,
  damping: 38,
  mass: 1,
};

const SPRING_REST_DISPLACEMENT_PX = 0.5;
const SPRING_REST_VELOCITY_PX_S = 5;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function computePeekAboveFooter(viewportHeight: number): number {
  if (viewportHeight <= 0) {
    return PEEK_CONFIG.minPx;
  }
  return Math.round(
    clamp(
      viewportHeight * PEEK_CONFIG.ratio,
      PEEK_CONFIG.minPx,
      PEEK_CONFIG.maxPx,
    ),
  );
}

/**
 * Computes ordered detents from top (`y = 0`, `full`) to bottom (largest `y`).
 * Detail mode omits `collapsed` so a selected shop card is never sliced in half.
 */
export function computeSheetDetents(
  mode: SheetMode,
  { sheetHeight, viewportHeight, footerHeight }: SheetGeometry,
): SheetDetent[] {
  const safeSheetHeight = Math.max(0, Math.round(sheetHeight));
  const safeFooterHeight = Math.max(0, Math.round(footerHeight));
  if (safeSheetHeight === 0) {
    return [{ name: "full", visibleHeight: 0, y: 0 }];
  }

  const usableAboveFooter = Math.max(0, safeSheetHeight - safeFooterHeight);
  const full: SheetDetent = {
    name: "full",
    visibleHeight: safeSheetHeight,
    y: 0,
  };

  if (mode === "detail") {
    const peekAboveFooter = computePeekAboveFooter(viewportHeight);
    const peekVisible = clamp(
      safeFooterHeight + peekAboveFooter,
      0,
      safeSheetHeight,
    );
    const peek: SheetDetent = {
      name: "peek",
      visibleHeight: peekVisible,
      y: safeSheetHeight - peekVisible,
    };

    const halfAboveFooter = clamp(
      Math.round(usableAboveFooter * DETAIL_HALF_RATIO),
      DETAIL_HALF_MIN_PX,
      DETAIL_HALF_MAX_PX,
    );
    const halfVisible = clamp(
      safeFooterHeight + halfAboveFooter,
      peekVisible,
      safeSheetHeight,
    );

    const detents: SheetDetent[] = [full];
    if (
      safeSheetHeight - halfVisible >= MIN_DETENT_GAP_PX &&
      halfVisible - peekVisible >= MIN_DETENT_GAP_PX
    ) {
      detents.push({
        name: "half",
        visibleHeight: halfVisible,
        y: safeSheetHeight - halfVisible,
      });
    }
    if (safeSheetHeight - peekVisible >= 1) {
      detents.push(peek);
    }
    return detents;
  }

  const collapsedVisible = clamp(
    safeFooterHeight + COLLAPSED_ABOVE_FOOTER_PX,
    0,
    safeSheetHeight,
  );
  const collapsed: SheetDetent = {
    name: "collapsed",
    visibleHeight: collapsedVisible,
    y: safeSheetHeight - collapsedVisible,
  };

  const halfAboveFooter = clamp(
    Math.round(usableAboveFooter * LIST_HALF_RATIO),
    LIST_HALF_MIN_PX,
    LIST_HALF_MAX_PX,
  );
  const halfVisible = clamp(
    safeFooterHeight + halfAboveFooter,
    collapsedVisible,
    safeSheetHeight,
  );

  const detents: SheetDetent[] = [full];
  if (
    safeSheetHeight - halfVisible >= MIN_DETENT_GAP_PX &&
    halfVisible - collapsedVisible >= MIN_DETENT_GAP_PX
  ) {
    detents.push({
      name: "half",
      visibleHeight: halfVisible,
      y: safeSheetHeight - halfVisible,
    });
  }
  if (safeSheetHeight - collapsedVisible >= 1) {
    detents.push(collapsed);
  }
  return detents;
}

export function findDetentByName(
  detents: readonly SheetDetent[],
  name: SheetDetentName,
): SheetDetent {
  const exact = detents.find((d) => d.name === name);
  if (exact) {
    return exact;
  }
  if (name === "collapsed" || name === "peek") {
    return detents[detents.length - 1];
  }
  if (name === "half" && detents.length >= 2) {
    return detents[Math.floor(detents.length / 2)];
  }
  return detents[0];
}

export function findNearestDetent(
  detents: readonly SheetDetent[],
  y: number,
): SheetDetent {
  let closest = detents[0];
  let bestDistance = Math.abs(y - closest.y);
  for (let i = 1; i < detents.length; i++) {
    const distance = Math.abs(y - detents[i].y);
    if (distance < bestDistance) {
      bestDistance = distance;
      closest = detents[i];
    }
  }
  return closest;
}

/**
 * Returns the next detent when the user taps the drag handle pill:
 * cycles up (`collapsed`/`peek` -> `half` -> `full`), then back to the lowest detent.
 */
export function nextTapDetent(
  detents: readonly SheetDetent[],
  currentName: SheetDetentName,
): SheetDetent {
  if (detents.length <= 1) {
    return detents[0];
  }
  const currentIndex = detents.findIndex((d) => d.name === currentName);
  if (currentIndex <= 0) {
    return detents[detents.length - 1];
  }
  return detents[currentIndex - 1];
}

/**
 * Clamps top travel strictly at `minY` (preventing a bottom gap) and applies
 * soft iOS-style rubber-band resistance below `maxY`.
 */
export function applyDragBounds(
  rawY: number,
  minY: number,
  maxY: number,
): number {
  if (rawY < minY) {
    return minY;
  }
  if (rawY <= maxY) {
    return rawY;
  }
  const overshoot = rawY - maxY;
  const damped =
    (overshoot * RUBBER_BAND_DIMENSION_PX * RUBBER_BAND_CONSTANT) /
    (RUBBER_BAND_DIMENSION_PX + RUBBER_BAND_CONSTANT * overshoot);
  return maxY + damped;
}

export function appendVelocitySample(
  samples: VelocitySample[],
  y: number,
  time: number,
): VelocitySample[] {
  const next = [...samples, { y, time }];
  return next.filter(
    (sample, index) =>
      index >= next.length - 2 || time - sample.time <= VELOCITY_WINDOW_MS,
  );
}

/**
 * Computes release velocity in px/s (positive = downward, negative = upward)
 * with stationary-hold decay so pausing a finger before lifting stops cleanly.
 */
export function computeReleaseVelocity(
  samples: readonly VelocitySample[],
  releaseTime: number,
): number {
  if (samples.length < 2) {
    return 0;
  }
  const latest = samples[samples.length - 1];
  const idleMs = Math.max(0, releaseTime - latest.time);
  if (idleMs >= VELOCITY_MAX_IDLE_MS) {
    return 0;
  }
  const idleFactor =
    idleMs <= VELOCITY_FULL_SPEED_IDLE_MS
      ? 1
      : 1 -
        (idleMs - VELOCITY_FULL_SPEED_IDLE_MS) /
          (VELOCITY_MAX_IDLE_MS - VELOCITY_FULL_SPEED_IDLE_MS);

  // Walk backward to span roughly 48 ms within the window so single-frame timestamp
  // jitter is smoothed out without averaging in stale earlier motion.
  let anchor = samples[0];
  for (let i = samples.length - 2; i >= 0; i--) {
    const candidate = samples[i];
    if (latest.time - candidate.time >= VELOCITY_MIN_DT_MS) {
      anchor = candidate;
      if (latest.time - candidate.time >= 48) {
        break;
      }
    }
  }

  const dtMs = latest.time - anchor.time;
  if (dtMs < VELOCITY_MIN_DT_MS) {
    return 0;
  }

  const rawPxPerSec = ((latest.y - anchor.y) / dtMs) * 1000 * idleFactor;
  return clamp(
    rawPxPerSec,
    -MAX_RELEASE_VELOCITY_PX_S,
    MAX_RELEASE_VELOCITY_PX_S,
  );
}

/**
 * Resolves the target detent after a drag ends: strong flicks glide to an extreme,
 * lighter flicks advance at least one detent in the flick direction, and slow drags
 * commit once past a bounded fraction of the interval.
 */
export function resolveTargetDetent({
  detents,
  currentY,
  startY,
  velocityY,
}: {
  detents: readonly SheetDetent[];
  currentY: number;
  startY: number;
  velocityY: number;
}): SheetDetent {
  if (detents.length <= 1) {
    return detents[0];
  }

  const minY = detents[0].y;
  const maxY = detents[detents.length - 1].y;
  const clampedY = clamp(currentY, minY, maxY);
  const offsetY = clampedY - startY;
  const absVelocity = Math.abs(velocityY);

  // Tiny slow wiggle: keep the nearest detent without accidental switching.
  if (
    absVelocity < FLICK_VELOCITY_PX_S &&
    Math.abs(offsetY) < MIN_DRAG_COMMIT_PX
  ) {
    return findNearestDetent(detents, clampedY);
  }

  const projectedY = clamp(
    clampedY + velocityY * MOMENTUM_PROJECTION_S,
    minY,
    maxY,
  );
  const projectedDetent = findNearestDetent(detents, projectedY);

  if (absVelocity >= STRONG_FLICK_VELOCITY_PX_S) {
    return velocityY < 0 ? detents[0] : detents[detents.length - 1];
  }

  if (absVelocity >= FLICK_VELOCITY_PX_S) {
    if (velocityY < 0) {
      let nextAbove: SheetDetent = detents[0];
      for (let i = detents.length - 1; i >= 0; i--) {
        if (detents[i].y < clampedY - 4) {
          nextAbove = detents[i];
          break;
        }
      }
      return projectedDetent.y < nextAbove.y ? projectedDetent : nextAbove;
    }

    let nextBelow: SheetDetent = detents[detents.length - 1];
    for (let i = 0; i < detents.length; i++) {
      if (detents[i].y > clampedY + 4) {
        nextBelow = detents[i];
        break;
      }
    }
    return projectedDetent.y > nextBelow.y ? projectedDetent : nextBelow;
  }

  // Slow drag: locate bracketing detents around clampedY.
  let upper = detents[0];
  let lower = detents[detents.length - 1];
  for (let i = 0; i < detents.length - 1; i++) {
    if (clampedY >= detents[i].y && clampedY <= detents[i + 1].y) {
      upper = detents[i];
      lower = detents[i + 1];
      break;
    }
  }

  const span = lower.y - upper.y;
  if (span <= 0) {
    return upper;
  }

  const commitDistance = Math.min(
    span * SLOW_DRAG_COMMIT_RATIO,
    SLOW_DRAG_MAX_COMMIT_PX,
  );

  if (offsetY > 0) {
    return clampedY - upper.y >= commitDistance ? lower : upper;
  }
  if (offsetY < 0) {
    return lower.y - clampedY >= commitDistance ? upper : lower;
  }
  return findNearestDetent(detents, clampedY);
}

/**
 * Caps upward release velocity toward `minY` to `omega0 * distance` so the spring
 * glides smoothly into the top edge without lifting the sheet bottom off screen.
 */
export function clampSpringInitialVelocity({
  initialValue,
  targetValue,
  initialVelocity,
  minY,
  config = DEFAULT_SPRING_CONFIG,
}: {
  initialValue: number;
  targetValue: number;
  initialVelocity: number;
  minY: number;
  config?: SpringConfig;
}): number {
  if (targetValue <= minY && initialVelocity < 0) {
    const distance = Math.max(0, initialValue - targetValue);
    if (distance === 0) {
      return 0;
    }
    const omega0 = Math.sqrt(config.stiffness / config.mass);
    return Math.max(initialVelocity, -omega0 * distance);
  }
  return initialVelocity;
}

/**
 * Exact closed-form analytical spring evaluator (frame-rate independent).
 * Computes displacement and velocity at `elapsedSec` from `(initialValue, initialVelocity)`
 * toward `targetValue`.
 */
export function evaluateSpring({
  initialValue,
  targetValue,
  initialVelocity,
  elapsedSec,
  config = DEFAULT_SPRING_CONFIG,
}: {
  initialValue: number;
  targetValue: number;
  initialVelocity: number;
  elapsedSec: number;
  config?: SpringConfig;
}): SpringState {
  if (elapsedSec <= 0) {
    const settled =
      Math.abs(initialValue - targetValue) < SPRING_REST_DISPLACEMENT_PX &&
      Math.abs(initialVelocity) < SPRING_REST_VELOCITY_PX_S;
    return {
      value: settled ? targetValue : initialValue,
      velocity: settled ? 0 : initialVelocity,
      settled,
    };
  }

  const x0 = initialValue - targetValue;
  const v0 = initialVelocity;
  const omega0 = Math.sqrt(config.stiffness / config.mass);
  const zeta = config.damping / (2 * Math.sqrt(config.stiffness * config.mass));

  let displacement: number;
  let velocity: number;

  if (zeta < 1 - 1e-6) {
    // Underdamped
    const omegaD = omega0 * Math.sqrt(1 - zeta * zeta);
    const decay = Math.exp(-zeta * omega0 * elapsedSec);
    const cos = Math.cos(omegaD * elapsedSec);
    const sin = Math.sin(omegaD * elapsedSec);
    const c1 = x0;
    const c2 = (v0 + zeta * omega0 * x0) / omegaD;
    displacement = decay * (c1 * cos + c2 * sin);
    velocity =
      decay *
      ((-zeta * omega0 * c1 + omegaD * c2) * cos +
        (-zeta * omega0 * c2 - omegaD * c1) * sin);
  } else if (zeta > 1 + 1e-6) {
    // Overdamped
    const s = omega0 * Math.sqrt(zeta * zeta - 1);
    const r1 = -omega0 * zeta + s;
    const r2 = -omega0 * zeta - s;
    const c1 = (v0 - r2 * x0) / (r1 - r2);
    const c2 = x0 - c1;
    const e1 = Math.exp(r1 * elapsedSec);
    const e2 = Math.exp(r2 * elapsedSec);
    displacement = c1 * e1 + c2 * e2;
    velocity = c1 * r1 * e1 + c2 * r2 * e2;
  } else {
    // Critically damped
    const decay = Math.exp(-omega0 * elapsedSec);
    const c1 = x0;
    const c2 = v0 + omega0 * x0;
    displacement = decay * (c1 + c2 * elapsedSec);
    velocity = decay * (c2 - omega0 * (c1 + c2 * elapsedSec));
  }

  const value = targetValue + displacement;
  const settled =
    Math.abs(displacement) < SPRING_REST_DISPLACEMENT_PX &&
    Math.abs(velocity) < SPRING_REST_VELOCITY_PX_S;

  return {
    value: settled ? targetValue : value,
    velocity: settled ? 0 : velocity,
    settled,
  };
}

/**
 * Computes the upward transform offset (in px above the footer) for map controls
 * that ride above the sheet up to its peek height.
 */
export function computeMapControlsOffset({
  sheetHeight,
  currentY,
  footerHeight,
  viewportHeight,
}: {
  sheetHeight: number;
  currentY: number;
  footerHeight: number;
  viewportHeight: number;
}): number {
  const visibleHeight = Math.max(0, sheetHeight - currentY);
  const aboveFooter = Math.max(0, visibleHeight - footerHeight);
  const maxOffset = computePeekAboveFooter(viewportHeight);
  return Math.round(Math.min(aboveFooter, maxOffset) * 2) / 2;
}

import {
  appendVelocitySample,
  applyDragBounds,
  clampSpringInitialVelocity,
  COLLAPSED_ABOVE_FOOTER_PX,
  computeMapControlsOffset,
  computePeekAboveFooter,
  computeReleaseVelocity,
  computeSheetDetents,
  DEFAULT_SPRING_CONFIG,
  evaluateSpring,
  findDetentByName,
  MAX_RELEASE_VELOCITY_PX_S,
  nextTapDetent,
  REDUCED_MOTION_SPRING_CONFIG,
  resolveTargetDetent,
  sampleSpringTrajectory,
  type VelocitySample,
} from "@/features/shops/mobile-sheet-physics.ts";
import { describe, expect, it } from "vitest";

describe("computeSheetDetents", () => {
  it("creates full, half, and collapsed detents for list mode", () => {
    const detents = computeSheetDetents("list", {
      sheetHeight: 828,
      viewportHeight: 844,
      footerHeight: 56,
    });
    expect(detents.map((d) => d.name)).toEqual(["full", "half", "collapsed"]);
    expect(detents[0]).toEqual({ name: "full", visibleHeight: 828, y: 0 });
    expect(detents[2]).toEqual({
      name: "collapsed",
      visibleHeight: 56 + COLLAPSED_ABOVE_FOOTER_PX,
      y: 828 - (56 + COLLAPSED_ABOVE_FOOTER_PX),
    });
    expect(detents[1].y).toBeGreaterThan(detents[0].y + 72);
    expect(detents[1].y).toBeLessThan(detents[2].y - 72);
  });

  it("creates full, half, and peek detents for detail mode without slicing at collapsed", () => {
    const detents = computeSheetDetents("detail", {
      sheetHeight: 624,
      viewportHeight: 640,
      footerHeight: 56,
    });
    expect(detents.map((d) => d.name)).toEqual(["full", "half", "peek"]);
    const peek = findDetentByName(detents, "peek");
    expect(peek.visibleHeight).toBe(56 + 132);
    expect(640 - peek.visibleHeight).toBeGreaterThan(640 * 0.7);
  });

  it("omits half detent on very short landscape viewports", () => {
    const detents = computeSheetDetents("detail", {
      sheetHeight: 280,
      viewportHeight: 296,
      footerHeight: 56,
    });
    expect(detents.map((d) => d.name)).toEqual(["full", "peek"]);
  });

  it("handles zero height gracefully before layout measurement", () => {
    const detents = computeSheetDetents("list", {
      sheetHeight: 0,
      viewportHeight: 0,
      footerHeight: 0,
    });
    expect(detents).toEqual([{ name: "full", visibleHeight: 0, y: 0 }]);
  });
});

it.each(["detail", "list"] as const)(
  "keeps %s stops ordered and every release reachable across viewport sizes",
  (mode) => {
    const heights = [0, 56, 130, 156, 240, 319.5, 375, 540, 668, 844, 1024, 1600];
    for (const viewportHeight of heights) {
      for (const footerHeight of [0, 55.5, 72, 99.75]) {
        const sheetHeight = Math.max(0, viewportHeight - 16);
        const geometry = { viewportHeight, sheetHeight, footerHeight };
        const detents = computeSheetDetents(mode, geometry);
        const lowest = detents[detents.length - 1];
        let tapped = lowest;
        const visited = new Set<string>();
        for (const [index, stop] of detents.entries()) {
          visited.add(tapped.name);
          tapped = nextTapDetent(detents, tapped.name);
          expect(stop.y).toBeGreaterThan(detents[index - 1]?.y ?? -1);
          expect(stop.y + stop.visibleHeight).toBe(Math.round(sheetHeight));
          expect(stop.visibleHeight).toBeGreaterThanOrEqual(0);
          const offset = computeMapControlsOffset({
            ...geometry,
            currentY: stop.y,
          });
          expect(offset).toBeGreaterThanOrEqual(0);
          expect(offset).toBeLessThanOrEqual(
            computePeekAboveFooter(viewportHeight),
          );

          for (const delta of [-2000, -131, -18, 0, 18, 131, 2000]) {
            const currentY = applyDragBounds(stop.y + delta, 0, lowest.y);
            const samples = [
              { y: stop.y, time: 0 },
              { y: currentY, time: 32 },
            ];
            const velocityY = computeReleaseVelocity(samples, 32);
            expect(Math.abs(velocityY)).toBeLessThanOrEqual(
              MAX_RELEASE_VELOCITY_PX_S,
            );
            expect(computeReleaseVelocity(samples, 200)).toBe(0);
            const target = resolveTargetDetent({
              detents,
              startY: stop.y,
              currentY,
              velocityY,
            });
            expect(detents).toContain(target);
            const initialVelocity = clampSpringInitialVelocity({
              initialValue: currentY,
              targetValue: target.y,
              initialVelocity: velocityY,
              minY: 0,
            });
            const settled = evaluateSpring({
              initialValue: currentY,
              targetValue: target.y,
              initialVelocity,
              elapsedSec: 2,
            });
            expect(settled).toEqual({
              value: target.y,
              velocity: 0,
              settled: true,
            });
          }
        }
        expect(tapped).toBe(lowest);
        expect(visited.size).toBe(detents.length);
      }
    }
  },
);

describe("resolveTargetDetent", () => {
  const detailDetents = computeSheetDetents("detail", {
    sheetHeight: 828,
    viewportHeight: 844,
    footerHeight: 56,
  });
  const [full, half, peek] = detailDetents;

  it("steps up to half on a light upward flick from peek instead of snapping back", () => {
    const target = resolveTargetDetent({
      detents: detailDetents,
      currentY: peek.y - 45,
      startY: peek.y,
      velocityY: -340,
    });
    expect(target.name).toBe("half");
  });

  it("stops at half on a short, strong upward flick from peek and glides to full only on a long follow-through throw", () => {
    const shortStrongUp = resolveTargetDetent({
      detents: detailDetents,
      currentY: peek.y - 80,
      startY: peek.y,
      velocityY: -1800,
    });
    expect(shortStrongUp.name).toBe("half");

    const longThrowUp = resolveTargetDetent({
      detents: detailDetents,
      currentY: peek.y - 220,
      startY: peek.y,
      velocityY: -1500,
    });
    expect(longThrowUp.name).toBe("full");
  });

  it("steps down to half on both gentle and short-strong downward flicks from full", () => {
    const gentle = resolveTargetDetent({
      detents: detailDetents,
      currentY: 50,
      startY: full.y,
      velocityY: 360,
    });
    expect(gentle.name).toBe("half");

    const shortStrongDown = resolveTargetDetent({
      detents: detailDetents,
      currentY: 75,
      startY: full.y,
      velocityY: 1850,
    });
    expect(shortStrongDown.name).toBe("half");
  });

  it("glides straight from full to peek on a long follow-through downward throw", () => {
    const target = resolveTargetDetent({
      detents: detailDetents,
      currentY: 300,
      startY: full.y,
      velocityY: 1200,
    });
    expect(target.name).toBe("peek");
  });

  it("returns to full when pulling down and reversing upward before release", () => {
    const target = resolveTargetDetent({
      detents: detailDetents,
      currentY: 80,
      startY: full.y,
      velocityY: -900,
    });
    expect(target.name).toBe("full");
  });

  it("commits slow drags after 56 px without requiring hauling halfway across the screen", () => {
    const target = resolveTargetDetent({
      detents: detailDetents,
      currentY: peek.y - 60,
      startY: peek.y,
      velocityY: 0,
    });
    expect(target.name).toBe("half");
  });

  it("ignores tiny slow touch jitter below commit threshold", () => {
    const target = resolveTargetDetent({
      detents: detailDetents,
      currentY: half.y + 10,
      startY: half.y,
      velocityY: 20,
    });
    expect(target.name).toBe("half");
  });
});

describe("velocity sampling and drag bounds", () => {
  it("computes release velocity from recent samples and decays to zero on stationary hold", () => {
    let samples: VelocitySample[] = [];
    samples = appendVelocitySample(samples, 500, 100);
    samples = appendVelocitySample(samples, 460, 116);
    samples = appendVelocitySample(samples, 420, 132);
    samples = appendVelocitySample(samples, 380, 148);

    const brisk = computeReleaseVelocity(samples, 152);
    expect(brisk).toBeLessThan(-2000);

    const held = computeReleaseVelocity(samples, 288);
    expect(held).toBe(0);
  });

  it("clamps above minY and rubber-bands below maxY", () => {
    expect(applyDragBounds(-50, 0, 600)).toBe(0);
    expect(applyDragBounds(250, 0, 600)).toBe(250);
    const pulled = applyDragBounds(660, 0, 600);
    expect(pulled).toBeGreaterThan(600);
    expect(pulled).toBeLessThan(640);
  });
});

describe("evaluateSpring", () => {
  it("preserves initial velocity and settles smoothly to target across damping regimes", () => {
    const initial = evaluateSpring({
      initialValue: 600,
      targetValue: 0,
      initialVelocity: -1200,
      elapsedSec: 0,
    });
    expect(initial).toEqual({ value: 600, velocity: -1200, settled: false });

    const early = evaluateSpring({
      initialValue: 600,
      targetValue: 0,
      initialVelocity: -1200,
      elapsedSec: 0.05,
    });
    expect(early.value).toBeLessThan(540);
    expect(early.velocity).toBeLessThan(0);

    const late = evaluateSpring({
      initialValue: 600,
      targetValue: 0,
      initialVelocity: -1200,
      elapsedSec: 1.0,
    });
    expect(late).toEqual({ value: 0, velocity: 0, settled: true });

    const critical = evaluateSpring({
      initialValue: 200,
      targetValue: 0,
      initialVelocity: 0,
      elapsedSec: 0.1,
      config: { stiffness: 400, damping: 40, mass: 1 },
    });
    expect(critical.value).toBeGreaterThan(0);
    expect(critical.value).toBeLessThan(200);

    const overdamped = evaluateSpring({
      initialValue: 200,
      targetValue: 0,
      initialVelocity: 0,
      elapsedSec: 0.1,
      config: { stiffness: 400, damping: 60, mass: 1 },
    });
    expect(overdamped.value).toBeGreaterThan(critical.value);

    const zeta =
      DEFAULT_SPRING_CONFIG.damping /
      (2 *
        Math.sqrt(
          DEFAULT_SPRING_CONFIG.stiffness * DEFAULT_SPRING_CONFIG.mass,
        ));
    expect(zeta).toBeGreaterThanOrEqual(0.85);
    expect(zeta).toBeLessThanOrEqual(1.05);
  });

  it("caps upward release velocity toward minY so the sheet never lifts past the top edge", () => {
    expect(
      clampSpringInitialVelocity({
        initialValue: 0,
        targetValue: 0,
        initialVelocity: -3000,
        minY: 0,
      }),
    ).toBe(0);

    const nearTopVelocity = clampSpringInitialVelocity({
      initialValue: 20,
      targetValue: 0,
      initialVelocity: -3000,
      minY: 0,
    });
    for (let t = 0; t <= 0.4; t += 0.01) {
      const state = evaluateSpring({
        initialValue: 20,
        targetValue: 0,
        initialVelocity: nearTopVelocity,
        elapsedSec: t,
      });
      expect(state.value).toBeGreaterThanOrEqual(-0.5);
    }

    expect(
      clampSpringInitialVelocity({
        initialValue: 300,
        targetValue: 0,
        initialVelocity: -3000,
        minY: 0,
      }),
    ).toBe(-3000);
  });

  it("prevents intermediate detent overshoot and samples monotonic trajectories including reduced motion", () => {
    const intoHalfTrajectory = sampleSpringTrajectory({
      initialValue: 395,
      targetValue: 414,
      initialVelocity: 2800,
      minY: 0,
    });
    expect(intoHalfTrajectory.durationMs).toBeGreaterThan(0);
    expect(intoHalfTrajectory.values[0]).toBe(395);
    expect(
      intoHalfTrajectory.values[intoHalfTrajectory.values.length - 1],
    ).toBe(414);
    for (const y of intoHalfTrajectory.values) {
      expect(y).toBeLessThanOrEqual(414);
    }

    const normalTrajectory = sampleSpringTrajectory({
      initialValue: 540,
      targetValue: 0,
      initialVelocity: -800,
      minY: 0,
      reducedMotion: false,
    });
    const sameDistanceReducedTrajectory = sampleSpringTrajectory({
      initialValue: 540,
      targetValue: 0,
      initialVelocity: -800,
      minY: 0,
      reducedMotion: true,
    });
    expect(sameDistanceReducedTrajectory.config).toEqual(
      REDUCED_MOTION_SPRING_CONFIG,
    );
    expect(sameDistanceReducedTrajectory.durationMs).toBeGreaterThan(100);
    expect(sameDistanceReducedTrajectory.durationMs).toBeLessThan(
      normalTrajectory.durationMs,
    );

    const reducedRubberBandReturn = sampleSpringTrajectory({
      initialValue: 640,
      targetValue: 600,
      initialVelocity: 600,
      minY: 0,
      reducedMotion: true,
    });
    for (let i = 1; i < reducedRubberBandReturn.values.length; i++) {
      expect(reducedRubberBandReturn.values[i]).toBeLessThanOrEqual(
        reducedRubberBandReturn.values[i - 1],
      );
    }
    expect(
      reducedRubberBandReturn.values[reducedRubberBandReturn.values.length - 1],
    ).toBe(600);
  });
});

describe("nextTapDetent and computeMapControlsOffset", () => {
  it("cycles tap detents up then back to lowest", () => {
    const detents = computeSheetDetents("detail", {
      sheetHeight: 828,
      viewportHeight: 844,
      footerHeight: 56,
    });
    expect(nextTapDetent(detents, "peek").name).toBe("half");
    expect(nextTapDetent(detents, "half").name).toBe("full");
    expect(nextTapDetent(detents, "full").name).toBe("peek");
  });

  it("caps map control offset at peek above footer so peek-to-full drags trigger zero updates", () => {
    const peekAbove = computePeekAboveFooter(844);
    expect(
      computeMapControlsOffset({
        sheetHeight: 828,
        currentY: 828 - (56 + 56),
        footerHeight: 56,
        viewportHeight: 844,
      }),
    ).toBe(56);
    expect(
      computeMapControlsOffset({
        sheetHeight: 828,
        currentY: 828 - (56 + peekAbove),
        footerHeight: 56,
        viewportHeight: 844,
      }),
    ).toBe(peekAbove);
    expect(
      computeMapControlsOffset({
        sheetHeight: 828,
        currentY: 0,
        footerHeight: 56,
        viewportHeight: 844,
      }),
    ).toBe(peekAbove);
  });
});

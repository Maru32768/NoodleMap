import {
  appendDragInertiaSample,
  appendPinchZoomSample,
  classifyWheelZoomEvent,
  createWheelZoomController,
  DragInertiaSample,
  glideAfterDrag,
  glideAfterPinch,
  isActivelyGliding,
  isTrackpadPinchWheelEvent,
  PinchZoomSample,
  resolveInputTimestamp,
  ScreenPoint,
  startDragInertiaSamples,
  startPinchZoomSamples,
  TRACKPAD_PINCH_SETTLE_MS,
  trackpadPinchWheelZoomDelta,
  WheelZoomMapPort,
} from "@/features/map/drag-inertia.ts";
import { EaseToOptions, Map as MapLibreMap, Point } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

// A flat 1 px per 0.001 degree projection stands in for the real map.
const SCALE = 1000;

function fakeMap(
  center = { lat: 35, lng: 139 },
  zoom = 13,
  { minZoom = 0, maxZoom = 19 } = {},
) {
  const easeTo = vi.fn<(options: EaseToOptions) => MapLibreMap>();
  const map = {
    getCenter: () => center,
    getZoom: () => zoom,
    getMinZoom: () => minZoom,
    getMaxZoom: () => maxZoom,
    project: ([lng, lat]: [number, number]) =>
      new Point(lng * SCALE, lat * SCALE),
    unproject: (point: Point | [number, number]) => {
      const [x, y] = Array.isArray(point) ? point : [point.x, point.y];
      return {
        lng: x / SCALE,
        lat: y / SCALE,
      };
    },
    easeTo,
  } as unknown as MapLibreMap;
  return { map, easeTo };
}

function pinchSample(
  zoom: number,
  time: number,
  aroundPoint?: ScreenPoint,
): PinchZoomSample {
  return {
    zoom,
    time,
    ...(aroundPoint ? { aroundPoint } : {}),
  };
}

function sample(
  lng: number,
  time: number,
  lat = 35,
  zoom = 13,
): DragInertiaSample {
  return { center: { lat, lng }, time, zoom };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("startDragInertiaSamples", () => {
  it("seeds the drag with the pointerdown anchor and clamps pre-drag dwell", () => {
    const { map } = fakeMap({ lat: 35, lng: 139.05 });
    const anchor = sample(139.0, 100);

    expect(startDragInertiaSamples(map, anchor, 250)).toEqual([
      sample(139.0, 218),
      sample(139.05, 250),
    ]);

    expect(startDragInertiaSamples(map, sample(139.0, 250), 250)).toEqual([
      sample(139.0, 242),
      sample(139.05, 250),
    ]);
  });

  it("drops the anchor when zoom changed or center has not moved", () => {
    const { map: zoomedMap } = fakeMap({ lat: 35, lng: 139.05 }, 14);
    expect(
      startDragInertiaSamples(
        zoomedMap,
        { center: { lat: 35, lng: 139.0 }, time: 100, zoom: 13 },
        116,
      ),
    ).toEqual([{ center: { lat: 35, lng: 139.05 }, time: 116, zoom: 14 }]);

    const { map: stationaryMap } = fakeMap({ lat: 35, lng: 139.0 });
    expect(
      startDragInertiaSamples(stationaryMap, sample(139.0, 100), 116),
    ).toEqual([sample(139.0, 116)]);
  });
});

describe("appendDragInertiaSample", () => {
  it("keeps recent samples and always the last two", () => {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    const { map } = fakeMap({ lat: 35, lng: 139.3 });

    const samples = appendDragInertiaSample(map, [
      sample(139.0, 500),
      sample(139.1, 600),
      sample(139.2, 900),
    ]);

    expect(samples).toEqual([sample(139.2, 900), sample(139.3, 1000)]);
  });

  it("keeps an old sample when it is one of the last two", () => {
    vi.spyOn(performance, "now").mockReturnValue(1000);
    const { map } = fakeMap();

    expect(appendDragInertiaSample(map, [sample(138, 0)])).toEqual([
      sample(138, 0),
      sample(139, 1000),
    ]);
  });

  it("deduplicates consecutive samples with the same center", () => {
    const { map } = fakeMap({ lat: 35, lng: 139.1 });
    const existing = [sample(139.0, 100), sample(139.1, 116)];

    expect(appendDragInertiaSample(map, existing, 116)).toBe(existing);
  });

  it("resets samples when zoom changes mid-drag", () => {
    const { map } = fakeMap({ lat: 35, lng: 139.2 }, 14.5);
    const existing: DragInertiaSample[] = [
      { center: { lat: 35, lng: 139.0 }, time: 100, zoom: 13 },
      { center: { lat: 35, lng: 139.1 }, time: 116, zoom: 13 },
    ];

    expect(appendDragInertiaSample(map, existing, 132)).toEqual([
      { center: { lat: 35, lng: 139.2 }, time: 132, zoom: 14.5 },
    ]);
  });
});

describe("glideAfterDrag", () => {
  it("does not glide without two samples", () => {
    const { map, easeTo } = fakeMap();

    expect(glideAfterDrag(map, [sample(139, 0)])).toBeNull();
    expect(easeTo).not.toHaveBeenCalled();
  });

  it("does not glide after a short drag", () => {
    const { map, easeTo } = fakeMap();

    expect(glideAfterDrag(map, [sample(139, 0), sample(139.01, 5)])).toBeNull();
    expect(easeTo).not.toHaveBeenCalled();
  });

  it("does not glide after a slow drag", () => {
    const { map, easeTo } = fakeMap();

    expect(
      glideAfterDrag(map, [sample(139, 0), sample(139.1, 1000)]),
    ).toBeNull();
    expect(easeTo).not.toHaveBeenCalled();
  });

  it("does not glide when the pointer pauses before release", () => {
    const { map, easeTo } = fakeMap();

    expect(
      glideAfterDrag(map, [sample(139, 0), sample(139.1, 50)], 170),
    ).toBeNull();
    expect(easeTo).not.toHaveBeenCalled();
  });

  it("stops cleanly when the pointer brakes to near-rest before release", () => {
    const { map, easeTo } = fakeMap();

    const motion = glideAfterDrag(map, [
      sample(139.0, 16),
      sample(139.02, 32),
      sample(139.04, 48),
      sample(139.06, 64),
      sample(139.0605, 80),
      sample(139.061, 96),
      sample(139.0615, 112),
    ]);

    expect(motion).toBeNull();
    expect(easeTo).not.toHaveBeenCalled();
  });

  it("glides smoothly on an everyday moderate swipe", () => {
    const { map, easeTo } = fakeMap();

    // 45 px over 90 ms = 0.5 px/ms (500 px/s).
    const motion = glideAfterDrag(map, [
      sample(139.0, 0),
      sample(139.015, 30),
      sample(139.03, 60),
      sample(139.045, 90),
    ]);

    expect(motion).not.toBeNull();
    expect(motion!.initialSpeedPxPerMs).toBeCloseTo(0.5, 3);
    expect(motion!.distancePx).toBeGreaterThan(80);
    expect(motion!.distancePx).toBeLessThan(130);
    expect(easeTo).toHaveBeenCalledTimes(1);
  });

  it("matches release velocity continuously and eases smoothly to zero speed", () => {
    const { map, easeTo } = fakeMap();

    // 100 px over 50 ms = 2.0 px/ms (2000 px/s).
    const motion = glideAfterDrag(map, [sample(139, 0), sample(139.1, 50)]);
    expect(motion).not.toBeNull();

    const [{ center, duration, easing }] = easeTo.mock.calls[0];
    const [lng, lat] = center as [number, number];
    expect(lng).toBeGreaterThan(139.1);
    expect(lat).toBeCloseTo(35);
    expect(duration).toBeGreaterThan(800);
    expect(duration).toBeLessThan(1000);

    const dt = 1e-5;
    const initialSlope = easing!(dt) / dt;
    const initialGlideSpeed = (motion!.distancePx / duration!) * initialSlope;
    expect(initialGlideSpeed).toBeCloseTo(2.0, 2);

    const terminalSlope = (1 - easing!(1 - dt)) / dt;
    expect(terminalSlope).toBeLessThan(1e-3);
  });

  it("follows the release tangent on a curved swipe", () => {
    const { map, easeTo } = fakeMap();

    // Starts moving east, then turns north in the final frames.
    const motion = glideAfterDrag(map, [
      sample(139.0, 0, 35.0),
      sample(139.04, 20, 35.0),
      sample(139.05, 40, 35.03),
      sample(139.05, 60, 35.07),
      sample(139.05, 80, 35.11),
    ]);

    expect(motion).not.toBeNull();
    const [{ center }] = easeTo.mock.calls[0];
    const [lng, lat] = center as [number, number];
    const dLng = lng - 139.05;
    const dLat = lat - 35.11;
    expect(dLat).toBeGreaterThan(dLng * 3);
  });

  it("guards sub-frame timestamp spikes and caps extreme speeds", () => {
    const { map, easeTo } = fakeMap();

    const motion = glideAfterDrag(map, [sample(139.0, 0), sample(139.1, 1)]);
    expect(motion).not.toBeNull();
    expect(motion!.initialSpeedPxPerMs).toBeLessThanOrEqual(4.8);
    expect(easeTo).toHaveBeenCalledTimes(1);
  });
});

describe("isActivelyGliding", () => {
  it("stays true while actively coasting and turns false in the settled tail", () => {
    const { map } = fakeMap();
    const motion = glideAfterDrag(
      map,
      [sample(139, 0), sample(139.1, 50)],
      50,
    )!;

    expect(isActivelyGliding(motion, 60)).toBe(true);
    expect(isActivelyGliding(motion, 50 + motion.duration * 0.4)).toBe(true);
    expect(isActivelyGliding(motion, 50 + motion.duration - 20)).toBe(false);
    expect(isActivelyGliding(motion, 50 + motion.duration + 10)).toBe(false);
  });
});

describe("resolveInputTimestamp", () => {
  it("uses DOMHighResTimeStamp event times and falls back for synthetic or epoch timestamps", () => {
    expect(resolveInputTimestamp({ timeStamp: 940 } as Event, 1000)).toBe(940);
    expect(resolveInputTimestamp({ timeStamp: 0 } as Event, 1000)).toBe(1000);
    expect(
      resolveInputTimestamp({ timeStamp: 1_700_000_000_000 } as Event, 1000),
    ).toBe(1000);
    expect(resolveInputTimestamp(undefined, 1000)).toBe(1000);
  });
});

describe("pinch zoom sampling and glideAfterPinch", () => {
  it("seeds pinch samples with the 2-finger anchor and clamps pre-pinch dwell", () => {
    const { map } = fakeMap({ lat: 35, lng: 139 }, 13.4);
    const anchor = pinchSample(13.0, 100, { x: 180, y: 320 });

    expect(startPinchZoomSamples(map, anchor, { x: 190, y: 330 }, 250)).toEqual(
      [
        pinchSample(13.0, 218, { x: 180, y: 320 }),
        pinchSample(13.4, 250, { x: 190, y: 330 }),
      ],
    );

    const { map: unzoomedMap } = fakeMap({ lat: 35, lng: 139 }, 13.0);
    expect(
      startPinchZoomSamples(unzoomedMap, anchor, { x: 190, y: 330 }, 116),
    ).toEqual([pinchSample(13.0, 116, { x: 190, y: 330 })]);
  });

  it("keeps recent pinch samples, deduplicates unchanged zoom, and preserves focal point", () => {
    const { map } = fakeMap({ lat: 35, lng: 139 }, 14.0);
    const samples = appendPinchZoomSample(
      map,
      [
        pinchSample(13.0, 100, { x: 200, y: 400 }),
        pinchSample(13.4, 150, { x: 204, y: 402 }),
        pinchSample(13.8, 220, { x: 208, y: 404 }),
      ],
      undefined,
      250,
    );

    expect(samples).toEqual([
      pinchSample(13.4, 150, { x: 204, y: 402 }),
      pinchSample(13.8, 220, { x: 208, y: 404 }),
      pinchSample(14.0, 250, { x: 208, y: 404 }),
    ]);
    expect(appendPinchZoomSample(map, samples, undefined, 255)).toBe(samples);
  });

  it("does not glide on tiny, slow, or stationary-held pinches", () => {
    const { map, easeTo } = fakeMap({ lat: 35, lng: 139 }, 13.02);
    expect(
      glideAfterPinch(map, [pinchSample(13.0, 0), pinchSample(13.02, 16)]),
    ).toBeNull();

    const { map: slowMap } = fakeMap({ lat: 35, lng: 139 }, 13.5);
    expect(
      glideAfterPinch(slowMap, [pinchSample(13.0, 0), pinchSample(13.5, 900)]),
    ).toBeNull();

    const { map: heldMap } = fakeMap({ lat: 35, lng: 139 }, 14.0);
    expect(
      glideAfterPinch(
        heldMap,
        [pinchSample(13.0, 0), pinchSample(14.0, 120)],
        245,
      ),
    ).toBeNull();
    expect(easeTo).not.toHaveBeenCalled();
  });

  it("coasts smoothly around the pinch focal point with velocity continuity for both pinch-out and pinch-in", () => {
    // Pinch-out (zoom in): +0.4 zoom over 100 ms = +0.004 zoom/ms (4.0 zoom/s).
    const { map: zoomInMap, easeTo: zoomInEase } = fakeMap(
      { lat: 35, lng: 139 },
      13.4,
    );
    const focal = { x: 139_250, y: 35_120 };
    const inMotion = glideAfterPinch(
      zoomInMap,
      [pinchSample(13.0, 0, focal), pinchSample(13.4, 100, focal)],
      100,
    );

    expect(inMotion).not.toBeNull();
    const [inOpts] = zoomInEase.mock.calls[0];
    expect(inOpts.zoom).toBeGreaterThan(13.85);
    expect(inOpts.zoom).toBeLessThan(14.3);
    expect(inOpts.around).toEqual([139.25, 35.12]);
    expect(inOpts.essential).toBe(true);

    const dt = 1e-5;
    const initialSlope = inOpts.easing!(dt) / dt;
    const initialZoomRate =
      (((inOpts.zoom as number) - 13.4) / inOpts.duration!) * initialSlope;
    expect(initialZoomRate).toBeCloseTo(0.004, 4);
    expect((1 - inOpts.easing!(1 - dt)) / dt).toBeLessThan(1e-3);
    expect(isActivelyGliding(inMotion!, 120)).toBe(true);
    expect(isActivelyGliding(inMotion!, 100 + inMotion!.duration - 15)).toBe(
      false,
    );

    // Pinch-in (zoom out): -0.4 zoom over 100 ms = -0.004 zoom/ms.
    const { map: zoomOutMap, easeTo: zoomOutEase } = fakeMap(
      { lat: 35, lng: 139 },
      12.6,
    );
    const outMotion = glideAfterPinch(
      zoomOutMap,
      [pinchSample(13.0, 0, focal), pinchSample(12.6, 100, focal)],
      100,
    );
    expect(outMotion).not.toBeNull();
    const [outOpts] = zoomOutEase.mock.calls[0];
    expect(outOpts.zoom).toBeLessThan(12.15);
    expect(outOpts.around).toEqual([139.25, 35.12]);
  });

  it("clamps target zoom and shortens duration proportionally near zoom bounds", () => {
    const { map, easeTo } = fakeMap({ lat: 35, lng: 139 }, 18.85, {
      minZoom: 0,
      maxZoom: 19,
    });
    const motion = glideAfterPinch(
      map,
      [pinchSample(18.25, 0), pinchSample(18.85, 100)],
      100,
    );

    expect(motion).not.toBeNull();
    const [opts] = easeTo.mock.calls[0];
    expect(opts.zoom).toBe(19);
    expect(opts.duration).toBeLessThan(200);

    const { map: cappedMap, easeTo: cappedEase } = fakeMap(
      { lat: 35, lng: 139 },
      19,
      { minZoom: 0, maxZoom: 19 },
    );
    expect(
      glideAfterPinch(cappedMap, [pinchSample(18.4, 0), pinchSample(19, 100)]),
    ).toBeNull();
    expect(cappedEase).not.toHaveBeenCalled();
  });
});

describe("trackpad pinch wheel helpers", () => {
  it("distinguishes pixel-mode trackpad pinches from mouse wheel and line-mode events", () => {
    expect(
      isTrackpadPinchWheelEvent({ ctrlKey: true, deltaMode: 0, deltaY: -2.5 }),
    ).toBe(true);
    expect(
      isTrackpadPinchWheelEvent({ ctrlKey: true, deltaMode: 0, deltaY: -16 }),
    ).toBe(true);
    expect(
      isTrackpadPinchWheelEvent({ ctrlKey: false, deltaMode: 0, deltaY: -8 }),
    ).toBe(false);
    expect(
      isTrackpadPinchWheelEvent({ ctrlKey: true, deltaMode: 1, deltaY: -3 }),
    ).toBe(false);
    expect(
      isTrackpadPinchWheelEvent({
        ctrlKey: true,
        deltaMode: 0,
        deltaY: -4.000244140625 * 3,
      }),
    ).toBe(false);
    expect(
      isTrackpadPinchWheelEvent({ ctrlKey: true, deltaMode: 0, deltaY: -100 }),
    ).toBe(false);
  });

  it("maps -100 * ln(scale) trackpad pinch deltaY to 1:1 logarithmic zoom delta", () => {
    // Doubling pinch scale produces cumulative deltaY = -100 * ln(2) -> +1.0 zoom level.
    expect(trackpadPinchWheelZoomDelta(-100 * Math.LN2)).toBeCloseTo(1, 6);
    expect(trackpadPinchWheelZoomDelta(100 * Math.LN2)).toBeCloseTo(-1, 6);
    expect(trackpadPinchWheelZoomDelta(-500)).toBe(1);
    expect(trackpadPinchWheelZoomDelta(0)).toBe(0);
  });
});

function createWheelTestHarness({
  initialZoom = 13,
  minZoom = 0,
  effectiveMinZoom,
  maxZoom = 19,
  dpr = 1,
}: {
  initialZoom?: number;
  minZoom?: number;
  effectiveMinZoom?: number;
  maxZoom?: number;
  dpr?: number;
} = {}) {
  const zoomFloor = effectiveMinZoom ?? minZoom;
  let zoom = initialZoom;
  let center = { lat: 35, lng: 139 };
  let disposed = false;
  let nowMs = 100;
  let nextId = 1;
  let suppressDepth = 0;

  const frames = new Map<number, (frameTime: number) => void>();
  const timers = new Map<number, { dueAt: number; cb: () => void }>();
  const appliedSteps: Array<{
    zoom: number;
    around: [number, number];
    suppressed: boolean;
  }> = [];
  let settleCount = 0;

  const mapPort: WheelZoomMapPort = {
    getZoom: () => zoom,
    getMinZoom: () => minZoom,
    getMaxZoom: () => maxZoom,
    getCenter: () => center,
    unproject: ([x, y]) => ({
      lng: center.lng + (x - 400) / SCALE,
      lat: center.lat - (y - 300) / SCALE,
    }),
    easeTo: (opts) => {
      zoom = Math.max(zoomFloor, Math.min(maxZoom, opts.zoom));
      center = { lng: opts.around[0], lat: opts.around[1] };
      appliedSteps.push({
        zoom,
        around: opts.around,
        suppressed: suppressDepth > 0,
      });
    },
  };

  const controller = createWheelZoomController({
    map: mapPort,
    isDisposed: () => disposed,
    onApplyZoom: (apply) => {
      suppressDepth += 1;
      try {
        apply();
      } finally {
        suppressDepth -= 1;
      }
    },
    onSettleMoveEnd: () => {
      settleCount += 1;
    },
    scheduler: {
      now: () => nowMs,
      getDevicePixelRatio: () => dpr,
      requestFrame: (cb) => {
        const id = nextId++;
        frames.set(id, cb);
        return id;
      },
      cancelFrame: (id) => {
        frames.delete(id);
      },
      setTimer: (cb, delayMs) => {
        const id = nextId++;
        timers.set(id, { dueAt: nowMs + delayMs, cb });
        return id;
      },
      clearTimer: (id) => {
        timers.delete(id);
      },
    },
  });

  const stepNextFrame = (dtMs = 16) => {
    nowMs += dtMs;
    const pending = Array.from(frames.entries());
    frames.clear();
    for (const [, cb] of pending) {
      cb(nowMs);
    }
  };

  const advanceTimers = (dtMs: number) => {
    nowMs += dtMs;
    for (const [id, timer] of Array.from(timers.entries())) {
      if (timer.dueAt <= nowMs) {
        timers.delete(id);
        timer.cb();
      }
    }
  };

  return {
    controller,
    getZoom: () => zoom,
    getSettleCount: () => settleCount,
    appliedSteps,
    hasPendingFrame: () => frames.size > 0,
    hasPendingTimer: () => timers.size > 0,
    setDisposed: (next: boolean) => {
      disposed = next;
    },
    stepNextFrame,
    advanceTimers,
  };
}

describe("classifyWheelZoomEvent", () => {
  it("normalizes Windows HiDPI mouse-wheel notches across 100%-200% display scaling", () => {
    const dpr100 = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -100 },
      1,
    );
    const dpr125 = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -80 },
      1.25,
    );
    const dpr150 = classifyWheelZoomEvent(
      {
        ctrlKey: false,
        shiftKey: false,
        deltaMode: 0,
        deltaY: -100 / 1.5,
      },
      1.5,
    );
    const dpr200 = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -50 },
      2,
    );

    expect(dpr100).toEqual({ mode: "smooth-wheel", zoomDelta: 0.45 });
    expect(dpr125?.mode).toBe("smooth-wheel");
    expect(dpr125?.zoomDelta).toBeCloseTo(0.45, 6);
    expect(dpr150?.mode).toBe("smooth-wheel");
    expect(dpr150?.zoomDelta).toBeCloseTo(0.45, 6);
    expect(dpr200?.mode).toBe("smooth-wheel");
    expect(dpr200?.zoomDelta).toBeCloseTo(0.45, 6);

    // 120 px OS wheel quantum scaled at 150% DPI (-80 CSS px -> -120 physical px).
    const notch120At150 = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -80 },
      1.5,
    );
    expect(notch120At150?.mode).toBe("smooth-wheel");
    expect(notch120At150?.zoomDelta).toBeCloseTo(0.54, 6);
  });

  it("classifies line/page/magic wheel modes as smooth-wheel and small pixel deltas as direct trackpad", () => {
    expect(
      classifyWheelZoomEvent(
        { ctrlKey: false, shiftKey: false, deltaMode: 1, deltaY: -3 },
        1.5,
      ),
    ).toEqual({ mode: "smooth-wheel", zoomDelta: 0.54 });

    expect(
      classifyWheelZoomEvent(
        { ctrlKey: false, shiftKey: false, deltaMode: 2, deltaY: 1 },
        1,
      ),
    ).toEqual({ mode: "smooth-wheel", zoomDelta: -1.2 });

    const magic = classifyWheelZoomEvent(
      {
        ctrlKey: false,
        shiftKey: false,
        deltaMode: 0,
        deltaY: -4.000244140625 * 25,
      },
      1,
    );
    expect(magic?.mode).toBe("smooth-wheel");
    expect(magic?.zoomDelta).toBeCloseTo(0.45, 3);

    // Smooth 2-finger trackpad scroll on a 2x Retina/HiDPI screen is not inflated by DPR,
    // and keeps continuous gain across the 47 px (direct) -> 48 px (smooth-wheel) boundary.
    const smoothPad = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -12 },
      2,
    );
    expect(smoothPad?.mode).toBe("direct");
    expect(smoothPad?.zoomDelta).toBeCloseTo(0.054, 6);

    const pad70At2x = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -70 },
      2,
    );
    expect(pad70At2x).toEqual({ mode: "smooth-wheel", zoomDelta: 0.315 });

    const direct47 = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -47 },
      1,
    );
    const wheel48 = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -48 },
      1,
    );
    expect(direct47?.mode).toBe("direct");
    expect(wheel48?.mode).toBe("smooth-wheel");
    expect(Math.abs(wheel48!.zoomDelta - direct47!.zoomDelta)).toBeLessThan(
      0.01,
    );

    // Shift-wheel scales precision to 0.25x.
    const shiftWheel = classifyWheelZoomEvent(
      { ctrlKey: false, shiftKey: true, deltaMode: 0, deltaY: -100 },
      1,
    );
    expect(shiftWheel?.mode).toBe("smooth-wheel");
    expect(shiftWheel?.zoomDelta).toBeCloseTo(0.1125, 6);

    expect(
      classifyWheelZoomEvent(
        { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: 0 },
        1,
      ),
    ).toBeNull();
  });
});

describe("createWheelZoomController", () => {
  it("steps zoom on the very first animation frame (even at 0 ms dt) and emits moveend once on settle", () => {
    const h = createWheelTestHarness({ initialZoom: 13, dpr: 1.5 });

    const handled = h.controller.handleWheel(
      { ctrlKey: false, shiftKey: false, deltaMode: 0, deltaY: -100 / 1.5 },
      { x: 600, y: 250 },
    );
    expect(handled).toBe(true);
    expect(h.controller.isActive()).toBe(true);

    // Frame 1 arriving in the same millisecond still advances >= 17% of the notch.
    h.stepNextFrame(0);
    expect(h.getZoom() - 13).toBeGreaterThan(0.075);
    expect(h.appliedSteps[0]?.suppressed).toBe(true);
    expect(h.appliedSteps[0]?.around).toEqual([139.2, 35.05]);
    expect(h.getSettleCount()).toBe(0);

    let guard = 0;
    while (h.hasPendingFrame() && guard < 40) {
      h.stepNextFrame(16);
      guard += 1;
    }

    expect(h.getZoom()).toBeCloseTo(13.45, 5);
    expect(h.controller.isActive()).toBe(false);
    expect(h.getSettleCount()).toBe(1);
    // Repeated frames keep the exact same unprojected anchor coordinate when cursor stays still.
    for (const step of h.appliedSteps) {
      expect(step.around).toEqual([139.2, 35.05]);
    }
  });

  it("accumulates rapid same-direction notches and reverses immediately from current zoom on opposite-direction wheel", () => {
    const h = createWheelTestHarness({ initialZoom: 13 });

    h.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: -100,
    });
    h.stepNextFrame(16);
    h.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: -100,
    });
    h.stepNextFrame(16);
    const midZoom = h.getZoom();
    expect(midZoom).toBeGreaterThan(13.15);
    expect(midZoom).toBeLessThan(13.7);

    // Reverse wheel mid-ease: target anchors from current midZoom rather than 13.90.
    h.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: 100,
    });
    h.stepNextFrame(8);
    expect(h.getZoom()).toBeLessThan(midZoom);

    let guard = 0;
    while (h.hasPendingFrame() && guard < 40) {
      h.stepNextFrame(16);
      guard += 1;
    }
    expect(h.getZoom()).toBeCloseTo(midZoom - 0.45, 5);
    expect(h.getSettleCount()).toBe(1);
  });

  it("coalesces multiple direct trackpad events into one frame and settles once after idle timeout", () => {
    const h = createWheelTestHarness({ initialZoom: 13 });

    h.controller.handleWheel(
      { ctrlKey: true, shiftKey: false, deltaMode: 0, deltaY: -10 },
      { x: 450, y: 300 },
    );
    h.controller.handleWheel(
      { ctrlKey: true, shiftKey: false, deltaMode: 0, deltaY: -10 },
      { x: 450, y: 300 },
    );
    expect(h.appliedSteps).toHaveLength(0);

    h.stepNextFrame(8);
    expect(h.appliedSteps).toHaveLength(1);
    expect(h.getZoom()).toBeGreaterThan(13.25);
    expect(h.getSettleCount()).toBe(0);
    expect(h.hasPendingTimer()).toBe(true);

    h.advanceTimers(TRACKPAD_PINCH_SETTLE_MS - 20);
    expect(h.getSettleCount()).toBe(0);
    h.advanceTimers(25);
    expect(h.getSettleCount()).toBe(1);
    expect(h.controller.isActive()).toBe(false);
  });

  it("handles mid-gesture cancel(true/false), zoom-bound clamping, and glide-interruption moveend guarantees", () => {
    // 1. cancel(true) mid-wheel-ease freezes at current mid-ease zoom and emits moveend once.
    const midEase = createWheelTestHarness({ initialZoom: 13 });
    midEase.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: -100,
    });
    midEase.stepNextFrame(16);
    const frozenZoom = midEase.getZoom();
    expect(frozenZoom).toBeGreaterThan(13.07);
    expect(frozenZoom).toBeLessThan(13.4);
    midEase.controller.cancel(true);
    expect(midEase.getZoom()).toBe(frozenZoom);
    expect(midEase.getSettleCount()).toBe(1);
    expect(midEase.controller.isActive()).toBe(false);

    // 2. cancel(true) before rAF flushes pending direct trackpad delta and emits moveend once.
    const pendingDirect = createWheelTestHarness({ initialZoom: 13 });
    pendingDirect.controller.handleWheel({
      ctrlKey: true,
      shiftKey: false,
      deltaMode: 0,
      deltaY: -15,
    });
    pendingDirect.controller.cancel(true);
    expect(pendingDirect.getZoom()).toBeGreaterThan(13.2);
    expect(pendingDirect.getSettleCount()).toBe(1);

    // 3. cancel(false) discards pending work without emitting moveend (for programmatic moves / unmount).
    const programmatic = createWheelTestHarness({ initialZoom: 13 });
    programmatic.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: -100,
    });
    programmatic.stepNextFrame(16);
    programmatic.controller.cancel(false);
    expect(programmatic.getSettleCount()).toBe(0);

    // 4. Wheel against maxZoom emits zero moveend and schedules no idle timer when already clamped,
    // and pulling back in the same frame immediately zooms out without sticky overflow.
    const atMax = createWheelTestHarness({ initialZoom: 19, maxZoom: 19 });
    expect(
      atMax.controller.handleWheel({
        ctrlKey: false,
        shiftKey: false,
        deltaMode: 0,
        deltaY: -100,
      }),
    ).toBe(true);
    expect(atMax.controller.isActive()).toBe(false);
    expect(atMax.getSettleCount()).toBe(0);

    expect(
      atMax.controller.handleWheel({
        ctrlKey: true,
        shiftKey: false,
        deltaMode: 0,
        deltaY: -20,
      }),
    ).toBe(true);
    expect(atMax.controller.isActive()).toBe(false);
    atMax.controller.handleWheel({
      ctrlKey: true,
      shiftKey: false,
      deltaMode: 0,
      deltaY: 12,
    });
    atMax.stepNextFrame(8);
    expect(atMax.getZoom()).toBeLessThan(19);
    atMax.controller.markUnsettledMove();
    atMax.advanceTimers(TRACKPAD_PINCH_SETTLE_MS + 5);
    expect(atMax.getSettleCount()).toBe(1);

    // 5. Continuous per-frame wheel events advance by the real frame dt (~32% at 16 ms)
    // instead of resetting the step clock back to the 8 ms first-frame floor (~17%).
    const continuous = createWheelTestHarness({ initialZoom: 13 });
    continuous.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: -100,
    });
    continuous.stepNextFrame(16);
    const z1 = continuous.getZoom();
    continuous.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: -100,
    });
    const remainingBeforeFrame2 = 13.9 - z1;
    continuous.stepNextFrame(16);
    const frame2Progress = (continuous.getZoom() - z1) / remainingBeforeFrame2;
    expect(frame2Progress).toBeGreaterThan(0.3);

    // 6. When projection constraints (Mercator viewport-height floor) clamp actual zoom
    // above getMinZoom(), wheel-out stops immediately without an infinite rAF loop.
    const mercatorFloor = createWheelTestHarness({
      initialZoom: 0.7,
      minZoom: -2,
      effectiveMinZoom: 0.585,
    });
    mercatorFloor.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: 100,
    });
    let floorFrames = 0;
    while (mercatorFloor.hasPendingFrame() && floorFrames < 10) {
      mercatorFloor.stepNextFrame(16);
      floorFrames += 1;
    }
    expect(mercatorFloor.hasPendingFrame()).toBe(false);
    expect(mercatorFloor.getZoom()).toBeCloseTo(0.585, 5);
    expect(mercatorFloor.getSettleCount()).toBe(1);

    // Already at the effective floor: emits zero moveend and terminates in 1 frame.
    mercatorFloor.controller.handleWheel({
      ctrlKey: false,
      shiftKey: false,
      deltaMode: 0,
      deltaY: 100,
    });
    mercatorFloor.stepNextFrame(16);
    expect(mercatorFloor.hasPendingFrame()).toBe(false);
    expect(mercatorFloor.getSettleCount()).toBe(1);

    // 7. Disposed controller refuses input cleanly.
    atMax.setDisposed(true);
    expect(
      atMax.controller.handleWheel({
        ctrlKey: false,
        shiftKey: false,
        deltaMode: 0,
        deltaY: -100,
      }),
    ).toBe(false);
  });
});

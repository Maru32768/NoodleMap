import {
  appendDragInertiaSample,
  appendPinchZoomSample,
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
  trackpadPinchWheelZoomDelta,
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

import {
  appendDragInertiaSample,
  DragInertiaSample,
  glideAfterDrag,
  isActivelyGliding,
  resolveInputTimestamp,
  startDragInertiaSamples,
} from "@/features/map/drag-inertia.ts";
import { EaseToOptions, Map as MapLibreMap, Point } from "maplibre-gl";
import { afterEach, describe, expect, it, vi } from "vitest";

// A flat 1 px per 0.001 degree projection stands in for the real map.
const SCALE = 1000;

function fakeMap(center = { lat: 35, lng: 139 }, zoom?: number) {
  const easeTo = vi.fn<(options: EaseToOptions) => MapLibreMap>();
  const base: Record<string, unknown> = {
    getCenter: () => center,
    project: ([lng, lat]: [number, number]) =>
      new Point(lng * SCALE, lat * SCALE),
    unproject: (point: Point) => ({
      lng: point.x / SCALE,
      lat: point.y / SCALE,
    }),
    easeTo,
  };
  if (zoom !== undefined) {
    base.getZoom = () => zoom;
  }
  return { map: base as unknown as MapLibreMap, easeTo };
}

function sample(lng: number, time: number, lat = 35): DragInertiaSample {
  return { center: { lat, lng }, time };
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

    expect(samples).toEqual([
      sample(139.2, 900),
      { center: { lat: 35, lng: 139.3 }, time: 1000 },
    ]);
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

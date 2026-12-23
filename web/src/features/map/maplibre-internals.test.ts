import { Map as MapLibreMap, Point } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";
import {
  clearBuiltinInertia,
  configureMousePanTolerance,
} from "./maplibre-internals.ts";

describe("clearBuiltinInertia", () => {
  it("clears only the built-in buffer while a finger remains", () => {
    const clear = vi.fn();
    const stop = vi.fn();
    const map = {
      handlers: { _inertia: { clear } },
      stop,
    } as unknown as MapLibreMap;
    clearBuiltinInertia(map, true);
    expect(clear).toHaveBeenCalledOnce();
    expect(stop).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "checks easing in the fallback microtask (easing %s)",
    async (easing) => {
      const internal = { isEasing: () => easing, _stop: vi.fn() };
      clearBuiltinInertia(internal as unknown as MapLibreMap, true);
      expect(internal._stop).not.toHaveBeenCalled();
      await Promise.resolve();
      expect(internal._stop.mock.calls).toEqual(easing ? [[true]] : []);
    },
  );
  it.each([
    [false, false, 1],
    [true, false, 0],
    [false, true, 0],
  ] as const)(
    "stops only idle maps after release (moving %s, easing %s)",
    (moving, easing, calls) => {
      const map = {
        isMoving: () => moving,
        isEasing: () => easing,
        stop: vi.fn(),
      };
      clearBuiltinInertia(map as unknown as MapLibreMap, false);
      expect(map.stop).toHaveBeenCalledTimes(calls);
    },
  );
});

describe("configureMousePanTolerance", () => {
  it("preserves clicks below the original threshold and resets between gestures", () => {
    const pan = {
      _clickTolerance: 3,
      _lastPoint: null as Point | null,
      _moved: false,
      mousedown(_event: MouseEvent, point: Point) {
        this._lastPoint = point;
      },
      mousemoveWindow(_event: MouseEvent, point: Point) {
        this._moved = point.dist(this._lastPoint!) >= this._clickTolerance;
      },
      mouseup(event: MouseEvent) {
        return event.button === 0 && this._moved;
      },
      reset() {
        this._lastPoint = null;
        this._moved = false;
      },
    };
    expect(
      configureMousePanTolerance({
        dragPan: { _mousePan: pan },
      } as unknown as MapLibreMap),
    ).toBe(true);
    const mouse = new MouseEvent("mousedown");
    for (const dx of [1, 2, 3, 4, 1]) {
      pan.mousedown(mouse, new Point(0, 0));
      pan.mousemoveWindow(mouse, new Point(dx, 0));
      expect(pan._moved).toBe(true);
      expect(pan.mouseup(mouse)).toBe(dx >= 3);
      pan.reset();
    }
  });

  it("accepts missing private handlers without mutating partial shapes", () => {
    expect(configureMousePanTolerance({} as MapLibreMap)).toBe(false);

    const origMouseDown = vi.fn();
    const partial = {
      _clickTolerance: 3,
      mousedown: origMouseDown,
      mousemoveWindow: vi.fn(),
      mouseup: vi.fn(),
    };
    expect(
      configureMousePanTolerance({
        dragPan: { _mousePan: partial },
      } as unknown as MapLibreMap),
    ).toBe(false);
    expect(partial._clickTolerance).toBe(3);
    expect(partial.mousedown).toBe(origMouseDown);
  });
});

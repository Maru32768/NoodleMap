import { EaseToOptions, Evented, Map as MapLibreMap, Point } from "maplibre-gl";
import { afterEach, beforeEach, expect, it, onTestFinished, vi } from "vitest";
import { createMapHandle } from "./map-handle.ts";
import { createMapInteractionController } from "./map-interaction.ts";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup() {
  const container = document.createElement("div");
  const canvasContainer = document.createElement("div");
  const canvas = document.createElement("canvas");
  container.append(canvasContainer);
  canvasContainer.append(canvas);
  const events = new Evented();
  const view = { lng: 0, zoom: 10, easing: false };
  const cancelEasing = () => {
    if (view.easing) {
      view.easing = false;
      events.fire("moveend");
    }
  };
  const stop = vi.fn(cancelEasing);
  const jumpTo = vi.fn(() => {
    cancelEasing();
    events.fire("moveend");
  });
  const easeTo = vi.fn((options: EaseToOptions) => {
    cancelEasing();
    if (options.duration === 0) {
      view.zoom = options.zoom!;
      events.fire("moveend");
    } else {
      view.easing = true;
    }
  });
  let dblEnabled = true;
  const doubleClickZoom = {
    isEnabled: () => dblEnabled,
    disable: vi.fn(() => {
      dblEnabled = false;
    }),
    enable: vi.fn(() => {
      dblEnabled = true;
    }),
  };
  const query = vi.fn(() => [{}]);
  const clear = vi.fn();
  const map = Object.assign(events, {
    getCanvas: () => canvas,
    getCanvasContainer: () => canvasContainer,
    getZoom: () => view.zoom,
    getMinZoom: () => 0,
    getMaxZoom: () => 19,
    getCenter: () => ({ lat: 0, lng: view.lng }),
    project: ([x, y]: [number, number]) => new Point(x, y),
    unproject: (p: Point | [number, number]) =>
      Array.isArray(p) ? { lng: p[0], lat: p[1] } : { lng: p.x, lat: p.y },
    getLayer: () => ({}),
    queryRenderedFeatures: query,
    isZooming: () => false,
    isMoving: () => view.easing,
    isEasing: () => view.easing,
    doubleClickZoom,
    handlers: { _inertia: { clear } },
    stop,
    easeTo,
    jumpTo,
  }) as unknown as MapLibreMap;
  const onMoveEnd = vi.fn();
  const stopTracking = vi.fn();
  const controller = createMapInteractionController({
    map,
    isMapDisposed: () => false,
    isSourceReady: () => true,
    onMoveEnd,
    stopTracking,
  });
  const detach = controller.attach({
    container,
    handleMapClick: vi.fn(),
  });
  onTestFinished(detach);
  const handle = createMapHandle(
    map,
    { current: null },
    vi.fn(),
    controller.beginProgrammaticMove,
  );
  const pointer = (type: string, id = 1) => {
    const target = type === "pointerdown" ? canvas : window;
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: id,
        pointerType: "touch",
        clientX: id * 20,
        clientY: 10,
      }),
    );
  };
  const drag = (distance: number) => {
    pointer("pointerdown");
    events.fire("dragstart");
    vi.advanceTimersByTime(16);
    view.lng = distance;
    events.fire("drag");
    pointer("pointerup");
    events.fire("dragend");
    events.fire("moveend");
  };
  const pinch = () => {
    pointer("pointerdown");
    pointer("pointerdown", 2);
    vi.advanceTimersByTime(16);
    view.zoom = 10.4;
    events.fire("zoomstart");
    pointer("pointerup", 2);
    events.fire("zoomend");
    events.fire("moveend");
  };
  return {
    view,
    events,
    stop,
    jumpTo,
    easeTo,
    doubleClickZoom,
    clear,
    query,
    onMoveEnd,
    stopTracking,
    canvas,
    container,
    pointer,
    drag,
    pinch,
    handle,
    controller,
  };
}

it("waits for a fast drag glide to finish before emitting a single user move", () => {
  const { drag, easeTo, events, onMoveEnd, view } = setup();
  drag(50);
  expect(easeTo).toHaveBeenCalledOnce();
  expect(easeTo.mock.calls[0][0]).toMatchObject({
    center: [expect.any(Number), 0],
  });
  expect(onMoveEnd).not.toHaveBeenCalled();
  view.easing = false;
  events.fire("moveend");
  expect(onMoveEnd.mock.calls).toEqual([["user"]]);
});

it("restores double tap after a glide catch with a finger still on the sheet", () => {
  const { drag, pointer, canvas, container, stop, doubleClickZoom } = setup();
  const sheet = document.createElement("div");
  const endTouches = (...targets: HTMLElement[]) =>
    container.dispatchEvent(
      Object.assign(new Event("touchend"), {
        touches: targets.map((target) => ({ target })),
      }),
    );
  drag(60);
  pointer("pointerdown");
  pointer("pointerup");
  expect(doubleClickZoom.disable).toHaveBeenCalledOnce();
  endTouches(sheet, canvas);
  expect(doubleClickZoom.enable).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalledOnce();
  endTouches(sheet);
  expect(doubleClickZoom.enable).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledTimes(2);
  endTouches();
  expect(doubleClickZoom.enable).toHaveBeenCalledOnce();
  expect(stop).toHaveBeenCalledTimes(2);
});

it("settles a slow drag immediately", () => {
  const { drag, easeTo, onMoveEnd } = setup();
  drag(2);
  expect(easeTo).not.toHaveBeenCalled();
  expect(onMoveEnd.mock.calls).toEqual([["user"]]);
});

it.each([499, 500])(
  "catches a glide and suppresses double click only below 500 ms (%i ms)",
  (delay) => {
    const {
      drag,
      pointer,
      canvas,
      container,
      stop,
      onMoveEnd,
      doubleClickZoom,
    } = setup();
    drag(60);
    pointer("pointerdown");
    expect(stop).toHaveBeenCalledOnce();
    expect(onMoveEnd).not.toHaveBeenCalled();
    expect(doubleClickZoom.disable).toHaveBeenCalledOnce();
    pointer("pointerup");
    container.dispatchEvent(
      Object.assign(new Event("touchend"), { touches: [] }),
    );
    expect(doubleClickZoom.enable).toHaveBeenCalledOnce();
    expect(stop).toHaveBeenCalledTimes(2);
    expect(onMoveEnd.mock.calls).toEqual([["user"]]);
    const click = (type: string) =>
      canvas.dispatchEvent(
        new MouseEvent(type, { bubbles: true, cancelable: true }),
      );
    expect(click("click")).toBe(false);
    vi.advanceTimersByTime(delay);
    expect(click("dblclick")).toBe(delay === 500);
    expect(click("click")).toBe(true);
    expect(click("dblclick")).toBe(true);
  },
);
it("waits until both fingers lift to start a pinch glide around their midpoint", () => {
  const { pinch, pointer, clear, stop, easeTo } = setup();
  pinch();
  expect(clear).toHaveBeenCalledOnce();
  expect(stop).not.toHaveBeenCalled();
  expect(easeTo).not.toHaveBeenCalled();
  pointer("pointerup");
  expect(easeTo).toHaveBeenCalledOnce();
  expect(easeTo.mock.calls[0][0].zoom).toBeGreaterThan(10.4);
  expect(easeTo.mock.calls[0][0].around).toEqual([30, 10]);
});

it.each([139, 140])(
  "re-seeds the remaining finger during cooldown and resumes pan inertia at 140 ms (%i ms)",
  (elapsed) => {
    const { pinch, events, pointer, view, easeTo } = setup();
    pinch();
    vi.advanceTimersByTime(125);
    view.lng = 100;
    events.fire("drag");
    vi.advanceTimersByTime(elapsed - 125);
    view.lng = 60;
    events.fire("drag");
    pointer("pointerup");
    events.fire("dragend");
    events.fire("moveend");
    if (elapsed < 140) {
      expect(easeTo).not.toHaveBeenCalled();
    } else {
      expect(easeTo).toHaveBeenCalledOnce();
      const { center, zoom } = easeTo.mock.calls[0][0];
      expect(zoom).toBeUndefined();
      expect((center as number[])[0]).toBeLessThan(60);
    }
  },
);
it("cancels pending pinch inertia on pointercancel", () => {
  const { pinch, pointer, events, easeTo, doubleClickZoom } = setup();
  pinch();
  pointer("pointercancel");
  events.fire("moveend");
  expect(doubleClickZoom.enable).toHaveBeenCalledOnce();
  expect(easeTo).not.toHaveBeenCalled();
});

it("suppresses the glide stop before counting a synchronous programmatic jump", () => {
  const { drag, handle, jumpTo, stop, events, onMoveEnd, controller } = setup();
  drag(60);
  handle.panTo([35, 139], { animate: false });
  expect(stop).toHaveBeenCalledBefore(jumpTo);
  expect(jumpTo).toHaveBeenCalledWith({ center: [139, 35] });
  expect(onMoveEnd.mock.calls).toEqual([["programmatic"]]);
  controller.beginProgrammaticMove();
  controller.beginProgrammaticMove();
  events.fire("moveend").fire("moveend").fire("moveend");
  expect(onMoveEnd.mock.calls).toEqual([
    ["programmatic"],
    ["programmatic"],
    ["programmatic"],
    ["user"],
  ]);
});

it("clears drag samples before the window blur listener can replay dragend", () => {
  window.addEventListener(
    "blur",
    () => events.fire("dragend").fire("moveend"),
    { once: true },
  );
  const { pointer, events, view, easeTo, onMoveEnd } = setup();
  pointer("pointerdown");
  events.fire("dragstart");
  vi.advanceTimersByTime(16);
  view.lng = 50;
  events.fire("drag");
  // Vitest exposes a proxy for jsdom's Window, so a native blur target fails the identity check.
  const blur = new FocusEvent("blur");
  Object.defineProperty(blur, "target", { value: window });
  window.dispatchEvent(blur);
  expect(easeTo).not.toHaveBeenCalled();
  expect(onMoveEnd.mock.calls).toEqual([["user"]]);
});

it("blocks wheel zoom during touch and coalesces synchronous wheel moves after release", () => {
  const { pointer, events, easeTo, onMoveEnd } = setup();
  const wheel = () => {
    const originalEvent = new WheelEvent("wheel", {
      deltaY: -10,
      cancelable: true,
    });
    events.fire("wheel", { originalEvent });
    expect(originalEvent.defaultPrevented).toBe(true);
  };
  pointer("pointerdown");
  wheel();
  vi.advanceTimersByTime(200);
  expect(easeTo).not.toHaveBeenCalled();
  pointer("pointerup");
  wheel();
  wheel();
  vi.advanceTimersByTime(20);
  expect(easeTo).toHaveBeenCalledOnce();
  expect(onMoveEnd).not.toHaveBeenCalled();
  vi.advanceTimersByTime(100);
  expect(onMoveEnd.mock.calls).toEqual([["user"]]);
});

it("queries only the latest hover point per frame and rechecks busy state at paint", () => {
  const { events, canvas, query, pointer } = setup();
  const point = new Point(12, 34);
  events
    .fire("mousemove", { point: new Point(0, 0) })
    .fire("mousemove", { point });
  expect(query).not.toHaveBeenCalled();
  vi.advanceTimersToNextFrame();
  expect(query).toHaveBeenCalledOnce();
  expect(query).toHaveBeenCalledWith(point, { layers: ["shop-pins"] });
  expect(canvas.style.cursor).toBe("pointer");
  events.fire("mousemove", { point });
  pointer("pointerdown");
  vi.advanceTimersToNextFrame();
  expect(query).toHaveBeenCalledOnce();
  events.fire("mouseout");
  expect(canvas.style.cursor).toBe("");
});

it("keeps the hover when the pointer moves onto a marker, and drops it when the pointer leaves the map", () => {
  const { events, canvas } = setup();
  const marker = canvas.parentElement!.appendChild(
    document.createElement("button"),
  );
  events.fire("mousemove", { point: new Point(12, 34) });
  vi.advanceTimersToNextFrame();
  expect(canvas.style.cursor).toBe("pointer");

  events.fire("mouseout", { originalEvent: { relatedTarget: marker } });
  expect(canvas.style.cursor).toBe("pointer");
  events.fire("mouseout", { originalEvent: { relatedTarget: document.body } });
  expect(canvas.style.cursor).toBe("");
});

it("emits a single user moveend when window blur interrupts a trackpad pinch", () => {
  const { events, onMoveEnd, doubleClickZoom } = setup();
  const originalEvent = new WheelEvent("wheel", {
    deltaY: -12,
    ctrlKey: true,
    cancelable: true,
  });
  events.fire("wheel", { originalEvent });
  vi.advanceTimersByTime(50);
  const blur = new FocusEvent("blur");
  Object.defineProperty(blur, "target", { value: window });
  window.dispatchEvent(blur);
  expect(onMoveEnd.mock.calls).toEqual([["user"]]);
  vi.advanceTimersByTime(500);
  expect(onMoveEnd.mock.calls).toEqual([["user"]]);
  expect(doubleClickZoom.isEnabled()).toBe(true);
});

it("keeps a drag alive when a child element blurs instead of the window", () => {
  const { pointer, events, container, canvas, view, easeTo, onMoveEnd } =
    setup();
  document.body.append(container);
  onTestFinished(() => container.remove());
  pointer("pointerdown");
  events.fire("dragstart");
  vi.advanceTimersByTime(16);
  view.lng = 50;
  events.fire("drag");
  canvas.dispatchEvent(new FocusEvent("blur"));
  pointer("pointerup");
  events.fire("dragend");
  events.fire("moveend");
  expect(easeTo).toHaveBeenCalledOnce();
  expect(onMoveEnd).not.toHaveBeenCalled();
  view.easing = false;
  events.fire("moveend");
  expect(onMoveEnd.mock.calls).toEqual([["user"]]);
});

it("does not mute doubleClickZoom on a delayed zoomstart after both fingers lift", () => {
  const { pinch, pointer, container, canvas, view, events, doubleClickZoom } =
    setup();
  pinch();
  pointer("pointerup");
  container.dispatchEvent(
    Object.assign(new Event("touchend"), { touches: [] }),
  );
  expect(doubleClickZoom.isEnabled()).toBe(true);
  const twoTouchEvent = Object.assign(new Event("touchmove"), {
    touches: [
      { target: canvas, clientX: 20, clientY: 10 },
      { target: canvas, clientX: 60, clientY: 10 },
    ],
  });
  events.fire("zoomstart", { originalEvent: twoTouchEvent });
  vi.advanceTimersByTime(16);
  view.zoom = 11.2;
  events.fire("zoom", { originalEvent: twoTouchEvent });
  expect(doubleClickZoom.isEnabled()).toBe(true);
  events.fire("zoomend");
  events.fire("moveend");
  expect(doubleClickZoom.isEnabled()).toBe(true);
});

it("leaves no pending inertia when pointercancel is followed by delayed zoomend", () => {
  const { pointer, events, view, easeTo, doubleClickZoom } = setup();
  pointer("pointerdown", 1);
  pointer("pointerdown", 2);
  events.fire("zoomstart");
  vi.advanceTimersByTime(16);
  view.zoom = 10.6;
  events.fire("zoom");
  pointer("pointercancel", 1);
  pointer("pointercancel", 2);
  events.fire("zoomend");
  events.fire("moveend");
  expect(easeTo).not.toHaveBeenCalled();
  expect(doubleClickZoom.isEnabled()).toBe(true);
});

function mulberry32(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

it("restores double-click zoom and gesture handling after arbitrary interrupted sequences", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const rand = mulberry32(seed);
    const {
      pointer,
      events,
      view,
      easeTo,
      onMoveEnd,
      doubleClickZoom,
      drag,
      handle,
    } = setup();
    const down = new Set<number>();

    for (let step = 0; step < 30; step++) {
      const pick = Math.floor(rand() * 11);
      if (pick === 0 || pick === 1) {
        const id = pick + 1;
        if (down.has(id)) {
          pointer(rand() < 0.7 ? "pointerup" : "pointercancel", id);
          down.delete(id);
        } else {
          pointer("pointerdown", id);
          down.add(id);
        }
      } else if (pick === 2) {
        events.fire("dragstart");
      } else if (pick === 3) {
        view.lng += (rand() - 0.5) * 40;
        events.fire("drag");
      } else if (pick === 4) {
        events.fire("dragend");
        events.fire("moveend");
      } else if (pick === 5) {
        events.fire("zoomstart");
      } else if (pick === 6) {
        view.zoom = Math.max(0, Math.min(19, view.zoom + (rand() - 0.5)));
        events.fire("zoom");
      } else if (pick === 7) {
        events.fire("zoomend");
        events.fire("moveend");
      } else if (pick === 8) {
        events.fire("wheel", {
          originalEvent: new WheelEvent("wheel", {
            deltaY: rand() < 0.5 ? -10 : 10,
            ctrlKey: rand() < 0.5,
            cancelable: true,
          }),
        });
      } else if (pick === 9) {
        const blur = new FocusEvent("blur");
        Object.defineProperty(blur, "target", { value: window });
        window.dispatchEvent(blur);
      } else {
        handle.panTo([35, 139], { animate: rand() < 0.5 });
      }
      if (rand() < 0.5) {
        vi.advanceTimersByTime(Math.floor(rand() * 160));
      }
    }

    for (const id of [...down]) {
      pointer("pointerup", id);
      down.delete(id);
    }
    if (view.easing) {
      view.easing = false;
      events.fire("moveend");
    }
    vi.advanceTimersByTime(1000);
    if (view.easing) {
      view.easing = false;
      events.fire("moveend");
    }

    expect(doubleClickZoom.isEnabled(), `seed=${seed}`).toBe(true);
    easeTo.mockClear();
    onMoveEnd.mockClear();
    drag(view.lng + 50);
    expect(easeTo, `seed=${seed} drag easeTo`).toHaveBeenCalledOnce();
    expect(onMoveEnd, `seed=${seed} drag pending`).not.toHaveBeenCalled();
    view.easing = false;
    events.fire("moveend");
    expect(onMoveEnd.mock.calls, `seed=${seed} drag moveend`).toEqual([
      ["user"],
    ]);

    onMoveEnd.mockClear();
    handle.panTo([35, 139], { animate: false });
    expect(onMoveEnd.mock.calls, `seed=${seed} panTo`).toEqual([
      ["programmatic"],
    ]);
  }
});

it("lets plain wheel events scroll the page when cooperativeWheelZoom is enabled, while Ctrl+wheel still zooms", () => {
  const container = document.createElement("div");
  const canvasContainer = document.createElement("div");
  const canvas = document.createElement("canvas");
  container.append(canvasContainer);
  canvasContainer.append(canvas);
  const events = new Evented();
  const easeTo = vi.fn();
  const map = Object.assign(events, {
    getCanvas: () => canvas,
    getCanvasContainer: () => canvasContainer,
    getZoom: () => 13,
    getMinZoom: () => 0,
    getMaxZoom: () => 19,
    getCenter: () => ({ lat: 35.68, lng: 139.76 }),
    getLayer: () => undefined,
    isZooming: () => false,
    isMoving: () => false,
    isEasing: () => false,
    doubleClickZoom: {
      isEnabled: () => true,
      disable: vi.fn(),
      enable: vi.fn(),
    },
    handlers: { _inertia: { clear: vi.fn() } },
    stop: vi.fn(),
    easeTo,
    jumpTo: vi.fn(),
    unproject: () => ({ lat: 35.68, lng: 139.76 }),
  }) as unknown as MapLibreMap;

  const controller = createMapInteractionController({
    map,
    isMapDisposed: () => false,
    isSourceReady: () => false,
    onMoveEnd: vi.fn(),
    stopTracking: vi.fn(),
    cooperativeWheelZoom: true,
  });
  const detach = controller.attach({ container, handleMapClick: vi.fn() });
  onTestFinished(detach);

  const plainWheel = new WheelEvent("wheel", {
    deltaY: 120,
    cancelable: true,
  });
  events.fire("wheel", { originalEvent: plainWheel });
  expect(plainWheel.defaultPrevented).toBe(false);
  expect(easeTo).not.toHaveBeenCalled();

  const pinchWheel = new WheelEvent("wheel", {
    deltaY: -120,
    ctrlKey: true,
    cancelable: true,
  });
  events.fire("wheel", { originalEvent: pinchWheel });
  expect(pinchWheel.defaultPrevented).toBe(true);
});

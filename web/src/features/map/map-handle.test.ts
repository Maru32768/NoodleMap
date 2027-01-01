import { Evented, type Map as MapLibreMap } from "maplibre-gl";
import { expect, it, onTestFinished, vi } from "vitest";
import {
  createMapHandle,
  createPendingMapHandle,
  type MapHandle,
  type UserLocation,
} from "./map-handle.ts";
import { createMapInteractionController } from "./map-interaction.ts";

it.each([
  [false, 13.99, 100, 15],
  [false, 14, 100, 14],
  [false, 16, 100, 16],
  [true, 13, 99, 13],
  [true, 13, 100, null],
  [true, 15, 601, 15],
] as const)(
  "places a selection with fromMap=%s zoom=%s x=%s",
  (fromMap, zoom, x, expected) => {
    const events = new Evented();
    const easeTo = vi.fn();
    const tracking = vi.fn();
    const begin = vi.fn();
    const settled = vi.fn();
    const map = {
      getZoom: () => zoom,
      transform: { width: fromMap ? 800 : 400, height: fromMap ? 600 : 300 },
      resize: vi.fn(),
      getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
      project: () => ({ x, y: 200 }),
      once: events.once.bind(events),
      stop: () => events.fire("moveend"),
      easeTo,
    } as unknown as MapLibreMap;
    const handle = createMapHandle(map, { current: null }, tracking, begin);
    handle.panTo([35, 139], {
      selection: {
        fromMap,
        padding: { left: 100, right: 200, top: 50, bottom: 200 },
        onSettled: settled,
      },
    });
    if (fromMap) {
      expect(map.resize).not.toHaveBeenCalled();
    } else {
      expect(map.resize).toHaveBeenCalledBefore(begin);
    }
    if (expected === null) {
      expect(easeTo).not.toHaveBeenCalled();
      expect(tracking).not.toHaveBeenCalled();
      expect(begin).not.toHaveBeenCalled();
      return;
    }
    expect(easeTo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        center: [139, 35],
        zoom: expected,
        offset: [-50, -75],
      }),
    );
    expect(tracking).toHaveBeenCalledWith("off");
    expect(begin).toHaveBeenCalledOnce();
    expect(settled).not.toHaveBeenCalled();
    events.fire("moveend").fire("moveend");
    expect(settled).toHaveBeenCalledOnce();
  },
);

it("reads the middle of what the padding leaves of the map, also through a pending handle", () => {
  const unproject = vi.fn(([x, y]: [number, number]) => ({ lng: x, lat: y }));
  const map = {
    getContainer: () => ({ clientWidth: 800, clientHeight: 600 }),
    unproject,
  } as unknown as MapLibreMap;
  const handle = createMapHandle(map, { current: null }, vi.fn(), vi.fn());
  const padding = { left: 100, right: 300, top: 50, bottom: 250 };
  expect(handle.getVisibleCenter?.(padding)).toEqual({ lng: 300, lat: 200 });

  const handleRef: { current: MapHandle | null } = { current: null };
  const pending = createPendingMapHandle(
    handleRef,
    { current: [35, 139] },
    { current: 13 },
  );
  expect(pending.getVisibleCenter?.(padding)).toBeNull();
  handleRef.current = handle;
  expect(pending.getVisibleCenter?.(padding)).toEqual({ lng: 300, lat: 200 });
});

it("reads coordinates, dispatches animated and instant pans, and tracks user location once", () => {
  const easeTo = vi.fn();
  const jumpTo = vi.fn();
  const beginProgrammaticMove = vi.fn();
  const setTrackingMode = vi.fn();
  const onFollowStarted = vi.fn();
  const userLocationRef: { current: UserLocation | null } = { current: null };
  const map = {
    getCenter: () => ({ lat: 35.6, lng: 139.7 }),
    getZoom: () => 14,
    easeTo,
    jumpTo,
  } as unknown as MapLibreMap;

  const handle = createMapHandle(
    map,
    userLocationRef,
    setTrackingMode,
    beginProgrammaticMove,
    onFollowStarted,
  );

  expect(handle.getCenter()).toEqual({ lat: 35.6, lng: 139.7 });
  expect(handle.getZoom()).toBe(14);
  expect(handle.requestUserLocationTracking()).toBe(false);
  expect(setTrackingMode).not.toHaveBeenCalled();

  handle.panTo([35.7, 139.8], { animate: false });
  expect(jumpTo).toHaveBeenCalledWith({ center: [139.8, 35.7] });

  handle.panTo([35.8, 139.9], { duration: 250 });
  expect(easeTo).toHaveBeenCalledWith(
    expect.objectContaining({
      center: [139.9, 35.8],
      duration: 250,
      essential: true,
    }),
  );

  const location = { lat: 35.65, lng: 139.75 };
  userLocationRef.current = location;
  expect(handle.requestUserLocationTracking()).toBe(true);
  expect(onFollowStarted).toHaveBeenCalledWith(location);
  expect(setTrackingMode).toHaveBeenCalledWith("follow");
  expect(easeTo).toHaveBeenCalledTimes(2);
  expect(beginProgrammaticMove).toHaveBeenCalledTimes(3);
});

it("queues the latest pan issued before mount and flushes it once the real handle arrives", () => {
  const realHandle: MapHandle = {
    getCenter: vi.fn(() => ({ lat: 36, lng: 140 })),
    getZoom: vi.fn(() => 15),
    panTo: vi.fn(),
    requestUserLocationTracking: vi.fn(() => true),
  };
  const handleRef: { current: MapHandle | null } = { current: null };
  const pending = createPendingMapHandle(
    handleRef,
    { current: [35, 139] },
    { current: 12 },
  );

  expect(pending.getCenter()).toEqual({ lat: 35, lng: 139 });
  expect(pending.getZoom()).toBe(12);
  expect(pending.requestUserLocationTracking()).toBe(false);

  pending.panTo([35.1, 139.1], { animate: false });
  pending.panTo([35.2, 139.2], { animate: true });
  expect(realHandle.panTo).not.toHaveBeenCalled();

  handleRef.current = realHandle;
  pending.flush(realHandle);
  expect(realHandle.panTo).toHaveBeenCalledOnce();
  expect(realHandle.panTo).toHaveBeenCalledWith([35.2, 139.2], {
    animate: true,
  });

  pending.flush(realHandle);
  expect(realHandle.panTo).toHaveBeenCalledOnce();

  pending.panTo([35.3, 139.3], { animate: false });
  expect(realHandle.panTo).toHaveBeenCalledTimes(2);
  expect(pending.getCenter()).toEqual({ lat: 36, lng: 140 });
  expect(pending.getZoom()).toBe(15);
  expect(pending.requestUserLocationTracking()).toBe(true);
});

it("attaches interaction listeners before flushing a queued instant pan so the next user drag stays user-initiated", () => {
  const container = document.createElement("div");
  const canvasContainer = document.createElement("div");
  const canvas = document.createElement("canvas");
  container.append(canvasContainer);
  canvasContainer.append(canvas);
  const events = new Evented();
  const map = Object.assign(events, {
    getCanvas: () => canvas,
    getCanvasContainer: () => canvasContainer,
    getZoom: () => 14,
    getCenter: () => ({ lat: 35.6, lng: 139.7 }),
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
    easeTo: vi.fn(),
    jumpTo: vi.fn(() => {
      events.fire("moveend");
    }),
  }) as unknown as MapLibreMap;

  const onMoveEnd = vi.fn();
  const interaction = createMapInteractionController({
    map,
    isMapDisposed: () => false,
    isSourceReady: () => false,
    onMoveEnd,
    stopTracking: vi.fn(),
  });
  const handleRef: { current: MapHandle | null } = { current: null };
  const pending = createPendingMapHandle(
    handleRef,
    { current: [35.6, 139.7] },
    { current: 14 },
  );
  pending.panTo([35.7, 139.7], { animate: false });

  handleRef.current = createMapHandle(
    map,
    { current: null },
    vi.fn(),
    interaction.beginProgrammaticMove,
  );
  const detach = interaction.attach({ container, handleMapClick: vi.fn() });
  onTestFinished(detach);
  pending.flush(handleRef.current);

  canvas.dispatchEvent(
    new PointerEvent("pointerdown", {
      pointerId: 1,
      pointerType: "touch",
      clientX: 20,
      clientY: 10,
    }),
  );
  events.fire("dragstart");
  events.fire("drag");
  window.dispatchEvent(
    new PointerEvent("pointerup", {
      pointerId: 1,
      pointerType: "touch",
      clientX: 20,
      clientY: 10,
    }),
  );
  events.fire("dragend");
  events.fire("moveend");

  expect(onMoveEnd.mock.calls).toEqual([["programmatic"], ["user"]]);
});

it("dispatches fitBounds with [west,south]/[east,north] coordinates and marks the move programmatic", () => {
  const fitBounds = vi.fn();
  const cameraForBounds = vi.fn(() => ({
    center: { lat: 35.65, lng: 139.75 },
    zoom: 11.5,
  }));
  const beginProgrammaticMove = vi.fn();
  const setTrackingMode = vi.fn();
  const map = {
    getCenter: () => ({ lat: 35.6, lng: 139.7 }),
    getZoom: () => 12,
    easeTo: vi.fn(),
    jumpTo: vi.fn(),
    fitBounds,
    cameraForBounds,
  } as unknown as MapLibreMap;

  const handle = createMapHandle(
    map,
    { current: null },
    setTrackingMode,
    beginProgrammaticMove,
  );

  const moved = handle.fitBounds?.(
    { north: 35.8, south: 35.5, east: 139.9, west: 139.6 },
    { padding: 44, maxZoom: 14, animate: false },
  );
  expect(beginProgrammaticMove).toHaveBeenCalledOnce();
  expect(fitBounds).toHaveBeenCalledWith(
    [
      [139.6, 35.5],
      [139.9, 35.8],
    ],
    { padding: 44, maxZoom: 14, animate: false, duration: 0 },
  );
  expect(cameraForBounds).toHaveBeenCalledWith(
    [
      [139.6, 35.5],
      [139.9, 35.8],
    ],
    { padding: 44, maxZoom: 14 },
  );
  expect(moved).toBe(true);
  expect(setTrackingMode).toHaveBeenCalledWith("off");
});

it("leaves the camera, the tracking mode and the move count alone when the bounds cannot fit", () => {
  const fitBounds = vi.fn();
  const beginProgrammaticMove = vi.fn();
  const setTrackingMode = vi.fn();
  const map = {
    getCenter: () => ({ lat: 35.6, lng: 139.7 }),
    getZoom: () => 12,
    easeTo: vi.fn(),
    jumpTo: vi.fn(),
    fitBounds,
    cameraForBounds: () => undefined,
  } as unknown as MapLibreMap;

  const handle = createMapHandle(
    map,
    { current: null },
    setTrackingMode,
    beginProgrammaticMove,
  );

  expect(
    handle.fitBounds?.({ north: 35.8, south: 35.5, east: 139.9, west: 139.6 }),
  ).toBe(false);
  expect(fitBounds).not.toHaveBeenCalled();
  expect(beginProgrammaticMove).not.toHaveBeenCalled();
  expect(setTrackingMode).not.toHaveBeenCalled();
});

it("queues fitBounds before mount and keeps the latest move when panTo and fitBounds interleave", () => {
  const realHandle: MapHandle = {
    getCenter: vi.fn(() => ({ lat: 36, lng: 140 })),
    getZoom: vi.fn(() => 15),
    panTo: vi.fn(),
    fitBounds: vi.fn(),
    requestUserLocationTracking: vi.fn(() => true),
  };
  const handleRef: { current: MapHandle | null } = { current: null };
  const pending = createPendingMapHandle(
    handleRef,
    { current: [35, 139] },
    { current: 12 },
  );

  const bounds = { north: 35.8, south: 35.5, east: 139.9, west: 139.6 };
  pending.panTo([35.1, 139.1], { animate: false });
  pending.fitBounds?.(bounds, { maxZoom: 14, animate: false });
  expect(realHandle.panTo).not.toHaveBeenCalled();
  expect(realHandle.fitBounds).not.toHaveBeenCalled();

  handleRef.current = realHandle;
  pending.flush(realHandle);
  expect(realHandle.panTo).not.toHaveBeenCalled();
  expect(realHandle.fitBounds).toHaveBeenCalledOnce();
  expect(realHandle.fitBounds).toHaveBeenCalledWith(bounds, {
    maxZoom: 14,
    animate: false,
  });

  // Subsequent fitBounds forwards directly after mount.
  pending.fitBounds?.(bounds, { padding: 32 });
  expect(realHandle.fitBounds).toHaveBeenCalledTimes(2);
});

it("invokes onLocationMissing only when user location is missing", () => {
  const easeTo = vi.fn();
  const beginProgrammaticMove = vi.fn();
  const setTrackingMode = vi.fn();
  const onLocationMissing = vi.fn();
  const userLocationRef: { current: UserLocation | null } = { current: null };
  const map = {
    getCenter: () => ({ lat: 35.6, lng: 139.7 }),
    getZoom: () => 14,
    easeTo,
    jumpTo: vi.fn(),
  } as unknown as MapLibreMap;

  const handle = createMapHandle(
    map,
    userLocationRef,
    setTrackingMode,
    beginProgrammaticMove,
    undefined,
    onLocationMissing,
  );

  expect(handle.requestUserLocationTracking()).toBe(false);
  expect(onLocationMissing).toHaveBeenCalledTimes(1);
  expect(setTrackingMode).not.toHaveBeenCalled();

  userLocationRef.current = { lat: 35.65, lng: 139.75 };
  expect(handle.requestUserLocationTracking()).toBe(true);
  expect(onLocationMissing).toHaveBeenCalledTimes(1);
  expect(setTrackingMode).toHaveBeenCalledWith("follow");
});

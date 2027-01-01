import {
  appendDragInertiaSample,
  appendPinchZoomSample,
  classifyWheelZoomEvent,
  createDragInertiaSample,
  createPinchZoomSample,
  createWheelZoomController,
  DRAG_INERTIA_MULTI_TOUCH_COOLDOWN_MS,
  DragGlideState,
  DragInertiaSample,
  glideAfterDrag,
  glideAfterPinch,
  isActivelyGliding,
  PinchZoomSample,
  resolveInputTimestamp,
  ScreenPoint,
  startDragInertiaSamples,
  startPinchZoomSamples,
  TWO_FINGER_TAP_MUTE_PAN_PX,
  TWO_FINGER_TAP_MUTE_ZOOM_DELTA,
} from "@/features/map/drag-inertia.ts";
import maplibregl, { type Map as MapLibreMap } from "maplibre-gl";
import type { HoveredPin } from "./hover-pin-overlay.ts";
import { clearBuiltinInertia } from "./maplibre-internals.ts";
import { createPinHoverCursor } from "./pin-hover-cursor.ts";

function toCanvasPoint(
  canvas: HTMLCanvasElement,
  clientX: number,
  clientY: number,
): ScreenPoint {
  const rect = canvas.getBoundingClientRect();
  return { x: clientX - rect.left, y: clientY - rect.top };
}

function getActivePointersMidpoint(
  activePointers: ReadonlyMap<number, ScreenPoint>,
): ScreenPoint | undefined {
  if (activePointers.size < 2) {
    return undefined;
  }
  const [first, second] = activePointers.values();
  return {
    x: (first.x + second.x) * 0.5,
    y: (first.y + second.y) * 0.5,
  };
}

function isMapTouch(canvasContainer: HTMLElement, { target }: Touch) {
  return !(target instanceof Node) || canvasContainer.contains(target);
}

function hasTwoMapTouches(
  canvasContainer: HTMLElement,
  originalEvent: Event | undefined,
): boolean {
  if (!originalEvent || !("touches" in originalEvent)) {
    return false;
  }
  let mapTouchCount = 0;
  for (const touch of Array.from((originalEvent as TouchEvent).touches)) {
    if (isMapTouch(canvasContainer, touch)) {
      mapTouchCount += 1;
      if (mapTouchCount >= 2) {
        return true;
      }
    }
  }
  return false;
}

function resolvePinchMidpoint(
  canvas: HTMLCanvasElement,
  canvasContainer: HTMLElement,
  originalEvent: Event | undefined,
  activePointers: ReadonlyMap<number, ScreenPoint>,
): ScreenPoint | undefined {
  if (originalEvent && "touches" in originalEvent) {
    let first: Touch | null = null;
    for (const touch of Array.from((originalEvent as TouchEvent).touches)) {
      if (isMapTouch(canvasContainer, touch)) {
        if (!first) {
          first = touch;
        } else {
          return toCanvasPoint(
            canvas,
            (first.clientX + touch.clientX) * 0.5,
            (first.clientY + touch.clientY) * 0.5,
          );
        }
      }
    }
  }
  return getActivePointersMidpoint(activePointers);
}

export function createMapInteractionController({
  map,
  isMapDisposed,
  isSourceReady,
  onMoveEnd,
  stopTracking,
  onHoverChange,
  namesAreTargets = false,
  cooperativeWheelZoom = false,
}: {
  map: MapLibreMap;
  isMapDisposed: () => boolean;
  isSourceReady: () => boolean;
  onMoveEnd: (source: "user" | "programmatic") => void;
  stopTracking: () => void;
  onHoverChange?: (hovered: HoveredPin | null) => void;
  namesAreTargets?: boolean;
  cooperativeWheelZoom?: boolean;
}) {
  let pendingProgrammaticMoveEnds = 0;
  let glideState: DragGlideState = { type: "idle" };
  const canvas = map.getCanvas();
  const canvasContainer = map.getCanvasContainer();

  const activePointers = new globalThis.Map<number, ScreenPoint>();
  let pointerDownSample: DragInertiaSample | null = null;
  let pinchDownSample: PinchZoomSample | null = null;
  let initialTwoPointerDistance = 0;
  let initialTwoPointerMidpoint: ScreenPoint | null = null;
  let lastMultiTouchTime = -Infinity;
  let caughtMovingGlide = false;
  let caughtTapGestureResetPending = false;
  let lastCaughtClickTime = -Infinity;
  let mutedDoubleClickZoom = false;
  let suppressMoveEnd = false;

  const wheelZoom = createWheelZoomController({
    map,
    isDisposed: isMapDisposed,
    onApplyZoom: (apply) => {
      suppressMoveEnd = true;
      apply();
      suppressMoveEnd = false;
    },
    onSettleMoveEnd: settleWheelZoom,
    scheduler: {
      now: () => performance.now(),
      getDevicePixelRatio: () => window.devicePixelRatio || 1,
      requestFrame: (cb) => window.requestAnimationFrame(cb),
      cancelFrame: (id) => window.cancelAnimationFrame(id),
      setTimer: (cb, delayMs) => window.setTimeout(cb, delayMs),
      clearTimer: (id) => window.clearTimeout(id),
    },
  });

  const hover = createPinHoverCursor(
    map,
    () =>
      isMapDisposed() ||
      !isSourceReady() ||
      activePointers.size > 0 ||
      wheelZoom.isActive() ||
      glideState.type !== "idle" ||
      map.isMoving() ||
      map.isEasing(),
    onHoverChange,
    namesAreTargets,
  );

  function settleWheelZoom() {
    if (isMapDisposed()) {
      return;
    }
    onMoveEnd("user");
    hover.refresh();
  }

  const muteDoubleClickZoom = () => {
    if (!mutedDoubleClickZoom && map.doubleClickZoom.isEnabled()) {
      mutedDoubleClickZoom = true;
      map.doubleClickZoom.disable();
    }
  };

  const restoreDoubleClickZoom = () => {
    if (mutedDoubleClickZoom) {
      mutedDoubleClickZoom = false;
      map.doubleClickZoom.enable();
    }
  };

  const beginProgrammaticMove = () => {
    wheelZoom.cancel(false);
    const wasGliding = glideState.type === "gliding";
    glideState = { type: "idle" };
    pointerDownSample = null;
    pinchDownSample = null;
    caughtMovingGlide = false;
    caughtTapGestureResetPending = false;
    restoreDoubleClickZoom();
    if (wasGliding && map.isEasing()) {
      suppressMoveEnd = true;
      map.stop();
      suppressMoveEnd = false;
    }

    pendingProgrammaticMoveEnds += 1;
  };
  const isMultiTouchLocked = (now: number) =>
    activePointers.size >= 2 ||
    glideState.type === "pinching" ||
    map.isZooming() ||
    now - lastMultiTouchTime < DRAG_INERTIA_MULTI_TOUCH_COOLDOWN_MS;

  const settleInterruptedGlide = () => {
    if (
      isMapDisposed() ||
      glideState.type !== "interrupted-glide" ||
      map.isMoving()
    ) {
      return;
    }

    glideState = { type: "idle" };
    stopTracking();
    onMoveEnd("user");
  };

  const settlePendingPinchGlide = (
    samples: PinchZoomSample[],
    releaseTime: number,
  ) => {
    if (isMapDisposed()) {
      glideState = { type: "idle" };
      return;
    }
    const motion = glideAfterPinch(
      map,
      samples,
      releaseTime,
      performance.now(),
    );
    if (motion) {
      glideState = { type: "gliding", motion };
      return;
    }
    glideState = { type: "idle" };
    stopTracking();
    onMoveEnd("user");
  };

  const handleMoveEnd = () => {
    if (isMapDisposed() || suppressMoveEnd) {
      return;
    }

    if (pendingProgrammaticMoveEnds > 0) {
      pendingProgrammaticMoveEnds -= 1;
      onMoveEnd("programmatic");
      hover.refresh();
      return;
    }

    const dragGlideState = glideState;
    if (dragGlideState.type === "pending-glide") {
      const motion = glideAfterDrag(
        map,
        dragGlideState.samples,
        dragGlideState.releaseTime,
        performance.now(),
      );
      if (motion) {
        glideState = { type: "gliding", motion };
        return;
      }

      glideState = { type: "idle" };
    } else if (dragGlideState.type === "pending-pinch-glide") {
      if (activePointers.size > 0) {
        return;
      }
      settlePendingPinchGlide(
        dragGlideState.samples,
        dragGlideState.releaseTime,
      );
      return;
    } else if (dragGlideState.type === "gliding") {
      glideState = { type: "idle" };
    } else if (dragGlideState.type === "interrupted-glide") {
      if (activePointers.size > 0) {
        return;
      }
      glideState = { type: "idle" };
    }

    stopTracking();
    onMoveEnd("user");
    hover.refresh();
  };

  const handlePointerDown = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) {
      return;
    }
    wheelZoom.cancel(true);
    caughtMovingGlide = false;
    caughtTapGestureResetPending = false;
    const perfNow = performance.now();
    const inputNow = resolveInputTimestamp(e, perfNow);
    activePointers.set(
      e.pointerId,
      toCanvasPoint(canvas, e.clientX, e.clientY),
    );

    if (activePointers.size >= 2) {
      lastMultiTouchTime = inputNow;
      pointerDownSample = null;
      if (glideState.type === "dragging") {
        glideState = { type: "dragging", samples: [] };
      }
      if (activePointers.size === 2) {
        const [first, second] = activePointers.values();
        initialTwoPointerDistance = Math.hypot(
          second.x - first.x,
          second.y - first.y,
        );
        initialTwoPointerMidpoint =
          getActivePointersMidpoint(activePointers) ?? null;
        pinchDownSample = createPinchZoomSample(
          map,
          initialTwoPointerMidpoint ?? undefined,
          inputNow,
        );
      }
    }

    if (glideState.type === "gliding") {
      caughtMovingGlide = isActivelyGliding(glideState.motion, perfNow);
      if (caughtMovingGlide) {
        caughtTapGestureResetPending = activePointers.size === 1;
        muteDoubleClickZoom();
      }
      glideState = { type: "interrupted-glide" };
      map.stop();
    }

    if (activePointers.size === 1) {
      pinchDownSample = null;
      pointerDownSample = createDragInertiaSample(map, inputNow);
    }
  };

  const handlePointerMove = (e: PointerEvent) => {
    if (!activePointers.has(e.pointerId)) {
      return;
    }
    if (e.pointerType === "mouse" && activePointers.size < 2) {
      return;
    }
    activePointers.set(
      e.pointerId,
      toCanvasPoint(canvas, e.clientX, e.clientY),
    );
    if (activePointers.size >= 2 && !mutedDoubleClickZoom) {
      const [first, second] = activePointers.values();
      const distance = Math.hypot(second.x - first.x, second.y - first.y);
      const hasPinched =
        initialTwoPointerDistance > 0 &&
        distance > 0 &&
        Math.abs(Math.log2(distance / initialTwoPointerDistance)) >=
          TWO_FINGER_TAP_MUTE_ZOOM_DELTA;
      const midpoint = getActivePointersMidpoint(activePointers);
      const hasPanned =
        Boolean(midpoint && initialTwoPointerMidpoint) &&
        Math.hypot(
          midpoint!.x - initialTwoPointerMidpoint!.x,
          midpoint!.y - initialTwoPointerMidpoint!.y,
        ) >= TWO_FINGER_TAP_MUTE_PAN_PX;
      if (hasPinched || hasPanned) {
        muteDoubleClickZoom();
      }
    }
  };

  const handlePointerFinish = (e: PointerEvent) => {
    if (!activePointers.has(e.pointerId)) {
      return;
    }
    const hadMultiTouch = activePointers.size >= 2;
    const inputNow = resolveInputTimestamp(e, performance.now());
    activePointers.delete(e.pointerId);
    if (hadMultiTouch) {
      lastMultiTouchTime = inputNow;
    }
    if (e.type === "pointercancel") {
      pointerDownSample = null;
      pinchDownSample = null;
      caughtMovingGlide = false;
      caughtTapGestureResetPending = false;
      clearBuiltinInertia(map, activePointers.size > 0);
      if (
        glideState.type === "dragging" ||
        glideState.type === "pinching" ||
        glideState.type === "pending-pinch-glide"
      ) {
        glideState = { type: "idle" };
      }
    }
    if (activePointers.size === 0) {
      if (e.pointerType !== "touch" || e.type === "pointercancel") {
        restoreDoubleClickZoom();
      }
      if (
        glideState.type === "pending-pinch-glide" &&
        !map.isMoving() &&
        !map.isEasing()
      ) {
        settlePendingPinchGlide(glideState.samples, inputNow);
        return;
      }
      settleInterruptedGlide();
    }
  };

  const handleContainerTouchEnd = (e: TouchEvent) => {
    if (
      Array.from(e.touches).some((touch) => isMapTouch(canvasContainer, touch))
    ) {
      return;
    }
    restoreDoubleClickZoom();
    if (!caughtTapGestureResetPending) {
      return;
    }
    caughtTapGestureResetPending = false;
    // Reset MapLibre's TapDragZoomHandler and TapZoomHandler so an immediate
    // re-swipe after a catch tap pans instead of turning into 1-finger zoom.
    if (!map.isMoving() && !map.isEasing()) {
      map.stop();
    }
  };

  const handleWindowBlur = (e: FocusEvent) => {
    if (e.target !== window) {
      return;
    }
    wheelZoom.cancel(true);
    if (activePointers.size >= 2) {
      lastMultiTouchTime = performance.now();
    }
    activePointers.clear();
    pointerDownSample = null;
    pinchDownSample = null;
    caughtMovingGlide = false;
    caughtTapGestureResetPending = false;
    restoreDoubleClickZoom();
    if (
      glideState.type === "dragging" ||
      glideState.type === "pending-glide" ||
      glideState.type === "pinching" ||
      glideState.type === "pending-pinch-glide"
    ) {
      glideState = { type: "idle" };
      return;
    }
    settleInterruptedGlide();
  };

  const handleCaptureClick = (e: MouseEvent) => {
    if (!caughtMovingGlide) {
      return;
    }
    caughtMovingGlide = false;
    lastCaughtClickTime = performance.now();
    e.preventDefault();
    e.stopPropagation();
  };

  const handleCaptureDblClick = (e: MouseEvent) => {
    if (performance.now() - lastCaughtClickTime >= 500) {
      return;
    }
    lastCaughtClickTime = -Infinity;
    e.preventDefault();
    e.stopPropagation();
  };

  const handleDragStart = (e: { originalEvent?: Event }) => {
    caughtMovingGlide = false;
    caughtTapGestureResetPending = false;
    if (activePointers.size === 1) {
      restoreDoubleClickZoom();
    }
    hover.handleMapMouseOut();
    stopTracking();
    if (glideState.type === "pinching") {
      pointerDownSample = null;
      return;
    }
    const now = resolveInputTimestamp(e.originalEvent, performance.now());
    const anchor = pointerDownSample;
    pointerDownSample = null;

    if (isMultiTouchLocked(now)) {
      glideState = { type: "dragging", samples: [] };
      return;
    }

    glideState = {
      type: "dragging",
      samples: startDragInertiaSamples(map, anchor, now),
    };
  };

  const handleDrag = (e: { originalEvent?: Event }) => {
    const dragGlideState = glideState;
    const now = resolveInputTimestamp(e.originalEvent, performance.now());
    if (dragGlideState.type === "pending-pinch-glide") {
      if (activePointers.size === 1) {
        if (isMultiTouchLocked(now)) {
          pointerDownSample = createDragInertiaSample(map, now);
        } else {
          const anchor = pointerDownSample;
          pointerDownSample = null;
          glideState = {
            type: "dragging",
            samples: startDragInertiaSamples(map, anchor, now),
          };
        }
      }
      return;
    }
    if (dragGlideState.type !== "dragging") {
      return;
    }

    if (isMultiTouchLocked(now)) {
      if (dragGlideState.samples.length > 0) {
        glideState = { type: "dragging", samples: [] };
      }
      return;
    }

    glideState = {
      type: "dragging",
      samples: appendDragInertiaSample(map, dragGlideState.samples, now),
    };
  };

  const handleDragEnd = (e: { originalEvent?: Event }) => {
    const dragGlideState = glideState;
    const endEventType = e.originalEvent?.type;
    const isCancelled =
      endEventType === "touchcancel" || endEventType === "pointercancel";
    if (isCancelled) {
      clearBuiltinInertia(map, activePointers.size > 0);
      if (
        dragGlideState.type === "dragging" ||
        dragGlideState.type === "pending-pinch-glide"
      ) {
        glideState = { type: "idle" };
      }
      return;
    }

    const now = resolveInputTimestamp(e.originalEvent, performance.now());

    if (dragGlideState.type === "pending-pinch-glide") {
      clearBuiltinInertia(map, activePointers.size > 0);
      glideState = {
        type: "pending-pinch-glide",
        samples: dragGlideState.samples,
        releaseTime: now,
      };
      return;
    }

    if (dragGlideState.type !== "dragging") {
      return;
    }

    if (isMultiTouchLocked(now) || dragGlideState.samples.length < 2) {
      clearBuiltinInertia(map, activePointers.size > 0);
      glideState = { type: "idle" };
      return;
    }

    glideState = {
      type: "pending-glide",
      samples: dragGlideState.samples,
      releaseTime: now,
    };
  };

  const handleZoomStart = (e: { originalEvent?: Event }) => {
    if (
      activePointers.size < 2 &&
      !hasTwoMapTouches(canvasContainer, e.originalEvent)
    ) {
      return;
    }
    caughtMovingGlide = false;
    caughtTapGestureResetPending = false;
    hover.handleMapMouseOut();
    stopTracking();
    const now = resolveInputTimestamp(e.originalEvent, performance.now());
    lastMultiTouchTime = now;
    const anchor = pinchDownSample;
    pinchDownSample = null;
    pointerDownSample = null;
    const samples = startPinchZoomSamples(
      map,
      anchor,
      resolvePinchMidpoint(
        canvas,
        canvasContainer,
        e.originalEvent,
        activePointers,
      ),
      now,
    );
    // Only mute while fingers are still on screen; a single-frame pinch whose
    // touchend already ran must not leave doubleClickZoom disabled for the next tap.
    if (
      activePointers.size >= 2 &&
      Math.abs(samples.at(-1)!.zoom - samples[0].zoom) >=
        TWO_FINGER_TAP_MUTE_ZOOM_DELTA
    ) {
      muteDoubleClickZoom();
    }
    glideState = {
      type: "pinching",
      samples,
    };
  };

  const handleZoom = (e: { originalEvent?: Event }) => {
    const dragGlideState = glideState;
    if (dragGlideState.type !== "pinching") {
      if (
        activePointers.size >= 2 ||
        hasTwoMapTouches(canvasContainer, e.originalEvent)
      ) {
        handleZoomStart(e);
      }
      return;
    }
    if (
      activePointers.size < 2 &&
      !hasTwoMapTouches(canvasContainer, e.originalEvent)
    ) {
      return;
    }
    const now = resolveInputTimestamp(e.originalEvent, performance.now());
    lastMultiTouchTime = now;
    const samples = appendPinchZoomSample(
      map,
      dragGlideState.samples,
      resolvePinchMidpoint(
        canvas,
        canvasContainer,
        e.originalEvent,
        activePointers,
      ),
      now,
    );
    if (
      activePointers.size >= 2 &&
      Math.abs(samples.at(-1)!.zoom - samples[0].zoom) >=
        TWO_FINGER_TAP_MUTE_ZOOM_DELTA
    ) {
      muteDoubleClickZoom();
    }
    glideState = {
      type: "pinching",
      samples,
    };
  };

  const handleZoomEnd = (e: { originalEvent?: Event }) => {
    const endEventType = e.originalEvent?.type;
    if (endEventType === "touchcancel" || endEventType === "pointercancel") {
      clearBuiltinInertia(map, activePointers.size > 0);
      if (
        glideState.type === "pinching" ||
        glideState.type === "pending-pinch-glide"
      ) {
        glideState = { type: "idle" };
      }
      return;
    }

    const dragGlideState = glideState;
    if (dragGlideState.type !== "pinching") {
      return;
    }

    // Clear MapLibre's built-in zoom HandlerInertia buffer before _fireEvents
    // runs _inertia._onMoveEnd, avoiding double inertia and stationary-hold overshoot.
    clearBuiltinInertia(map, activePointers.size > 0);
    if (dragGlideState.samples.length < 2) {
      glideState = { type: "idle" };
      return;
    }

    const now = resolveInputTimestamp(e.originalEvent, performance.now());
    if (activePointers.size === 1) {
      pointerDownSample = createDragInertiaSample(map, now);
    }
    glideState = {
      type: "pending-pinch-glide",
      samples: dragGlideState.samples,
      releaseTime: now,
    };
  };

  const handleWheel = (e: maplibregl.MapWheelEvent) => {
    // Embedded maps inside scrollable pages let plain wheel scroll the page;
    // pinch-to-zoom (ctrlKey) and Ctrl/Cmd+wheel still zoom the map.
    if (
      cooperativeWheelZoom &&
      !e.originalEvent.ctrlKey &&
      !e.originalEvent.metaKey
    ) {
      return;
    }
    e.originalEvent.preventDefault();
    if (activePointers.size > 0) {
      return;
    }
    const aroundPoint = toCanvasPoint(
      canvas,
      e.originalEvent.clientX,
      e.originalEvent.clientY,
    );
    hover.remember(new maplibregl.Point(aroundPoint.x, aroundPoint.y));
    const wasGliding = glideState.type === "gliding";
    if (!wasGliding && map.isEasing()) {
      if (
        classifyWheelZoomEvent(
          e.originalEvent,
          window.devicePixelRatio || 1,
        ) === null
      ) {
        return;
      }
      // Let an interrupted programmatic panTo/flyTo emit its own unsuppressed
      // moveend before wheelZoom's suppressed easeTo steps run.
      map.stop();
    }
    const handled = wheelZoom.handleWheel(e.originalEvent, aroundPoint);
    if (!handled) {
      return;
    }

    caughtMovingGlide = false;
    caughtTapGestureResetPending = false;
    restoreDoubleClickZoom();
    if (wasGliding && map.isEasing()) {
      suppressMoveEnd = true;
      map.stop();
      suppressMoveEnd = false;
    }
    glideState = { type: "idle" };
    stopTracking();
    if (wheelZoom.isActive() || wasGliding) {
      hover.reset();
    }
    if (wasGliding) {
      if (wheelZoom.isActive()) {
        wheelZoom.markUnsettledMove();
      } else if (!isMapDisposed()) {
        onMoveEnd("user");
      }
    }
  };

  function attach({
    container,
    handleMapClick,
  }: {
    container: HTMLElement;
    handleMapClick: (e: maplibregl.MapMouseEvent) => void;
  }) {
    const { handleMapMouseMove, handleMapMouseOut } = hover;
    map.on("movestart", hover.reset);
    map.on("resize", hover.reset);
    map.on("moveend", handleMoveEnd);
    map.on("click", handleMapClick);
    map.on("mousemove", handleMapMouseMove);
    map.on("mouseout", handleMapMouseOut);
    map.on("dragstart", handleDragStart);
    map.on("drag", handleDrag);
    map.on("dragend", handleDragEnd);
    map.on("zoomstart", handleZoomStart);
    map.on("zoom", handleZoom);
    map.on("zoomend", handleZoomEnd);
    map.on("wheel", handleWheel);
    canvas.addEventListener("pointerdown", handlePointerDown, {
      passive: true,
    });
    container.addEventListener("touchend", handleContainerTouchEnd, {
      passive: true,
    });
    canvasContainer.addEventListener("click", handleCaptureClick, true);
    canvasContainer.addEventListener("dblclick", handleCaptureDblClick, true);
    window.addEventListener("pointermove", handlePointerMove, {
      passive: true,
    });
    window.addEventListener("pointerup", handlePointerFinish, {
      passive: true,
    });
    window.addEventListener("pointercancel", handlePointerFinish, {
      passive: true,
    });
    // Capture phase runs before MapLibre's bubble-phase window blur listener,
    // which reuses the last move event on dragend and would otherwise trigger inertia.
    window.addEventListener("blur", handleWindowBlur, true);

    return () => {
      wheelZoom.cancel(false);
      hover.cancel();
      map.off("mousemove", handleMapMouseMove);
      map.off("mouseout", handleMapMouseOut);
      map.off("movestart", hover.reset);
      map.off("resize", hover.reset);
      map.off("moveend", handleMoveEnd);
      map.off("click", handleMapClick);
      map.off("dragstart", handleDragStart);
      map.off("drag", handleDrag);
      map.off("dragend", handleDragEnd);
      map.off("zoomstart", handleZoomStart);
      map.off("zoom", handleZoom);
      map.off("zoomend", handleZoomEnd);
      map.off("wheel", handleWheel);
      canvas.removeEventListener("pointerdown", handlePointerDown);
      container.removeEventListener("touchend", handleContainerTouchEnd);
      canvasContainer.removeEventListener("click", handleCaptureClick, true);
      canvasContainer.removeEventListener(
        "dblclick",
        handleCaptureDblClick,
        true,
      );
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerFinish);
      window.removeEventListener("pointercancel", handlePointerFinish);
      window.removeEventListener("blur", handleWindowBlur, true);
    };
  }

  return {
    attach,
    beginProgrammaticMove,
    refreshHoverCursor: hover.refresh,
    resetHover: hover.reset,
  };
}

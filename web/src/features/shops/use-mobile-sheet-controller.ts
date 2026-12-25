import {
  appendVelocitySample,
  applyDragBounds,
  COLLAPSED_ABOVE_FOOTER_PX,
  computeMapControlsOffset,
  computeReleaseVelocity,
  computeSheetDetents,
  evaluateSpring,
  findDetentByName,
  findNearestDetent,
  nextTapDetent,
  resolveTargetDetent,
  type SheetDetent,
  type SheetDetentName,
  type SheetMode,
  type VelocitySample,
} from "@/features/shops/mobile-sheet-physics.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";

const TOUCH_DRAG_SLOP_PX = 5;
const SCROLL_TOP_PULL_SLOP_PX = 3;
const CAUGHT_MID_FLIGHT_SLOP_PX = 2;
const FULL_SETTLE_SCROLL_TOLERANCE_PX = 40;
const HORIZONTAL_LOCK_RATIO = 1.2;
const CLICK_SUPPRESS_FALLBACK_MS = 80;

type GesturePhase = "pending" | "sheet-drag" | "native-scroll" | "ignore";

interface ActiveTouch {
  id: number;
  startX: number;
  startY: number;
  lastY: number;
  inHeader: boolean;
  inScroller: boolean;
  caughtMidFlight: boolean;
  caughtSpringTarget: SheetDetentName | null;
  phase: GesturePhase;
  dragAnchorFingerY: number;
  dragAnchorSheetY: number;
  dragStartSheetY: number;
  samples: VelocitySample[];
}

interface ActivePointer {
  id: number;
  startX: number;
  startY: number;
  caughtMidFlight: boolean;
  phase: "pending" | "sheet-drag" | "ignore";
  dragAnchorFingerY: number;
  dragAnchorSheetY: number;
  dragStartSheetY: number;
  samples: VelocitySample[];
}

function resolveEventTime(event: Event): number {
  const now = performance.now();
  const ts = event.timeStamp;
  if (typeof ts === "number" && ts > 0 && ts <= now + 50 && now - ts < 5_000) {
    return ts;
  }
  return now;
}

function readTouchPoint(touch: Touch): { x: number; y: number } {
  // Synthetic Touch instances may specify only pageX/pageY, leaving clientX/clientY at 0.
  return {
    x: touch.clientX === 0 && touch.pageX !== 0 ? touch.pageX : touch.clientX,
    y: touch.clientY === 0 && touch.pageY !== 0 ? touch.pageY : touch.clientY,
  };
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export interface UseMobileSheetControllerOptions {
  mode: SheetMode;
  shopId: string | undefined;
  hidden: boolean;
  enabled: boolean;
  mapControlsHostRef?: RefObject<HTMLDivElement | null>;
  onRevealList?: () => void;
}

export function useMobileSheetController({
  mode,
  shopId,
  hidden,
  enabled,
  mapControlsHostRef,
  onRevealList,
}: UseMobileSheetControllerOptions) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const footerProbeRef = useRef<HTMLDivElement | null>(null);
  const scrollerElRef = useRef<HTMLElement | null>(null);

  const [currentDetent, setCurrentDetent] = useState<SheetDetentName>(() =>
    mode === "detail" ? "peek" : "collapsed",
  );
  // Adjust target detent during render when shop selection changes so the DOM
  // layout effect animates directly to it without cascading setState calls.
  const [trackedShopId, setTrackedShopId] = useState<string | undefined>(
    shopId,
  );
  if (trackedShopId !== shopId) {
    setTrackedShopId(shopId);
    if (shopId !== undefined && currentDetent === "collapsed") {
      setCurrentDetent("peek");
    } else if (shopId === undefined) {
      setCurrentDetent("collapsed");
    }
  }

  const modeRef = useRef<SheetMode>(mode);
  const hiddenRef = useRef<boolean>(hidden);
  const onRevealListRef = useRef(onRevealList);
  const mapControlsHostRefStable = useRef(mapControlsHostRef);

  const detentNameRef = useRef<SheetDetentName>(currentDetent);
  const detentsRef = useRef<SheetDetent[]>([
    { name: "full", visibleHeight: 0, y: 0 },
  ]);
  const geometryRef = useRef({
    sheetHeight: 0,
    viewportHeight: 0,
    footerHeight: 0,
  });
  const currentYRef = useRef(0);
  const currentVelocityRef = useRef(0);
  const springRafRef = useRef<number | null>(null);
  const springTargetNameRef = useRef<SheetDetentName | null>(null);
  const lastControlsOffsetRef = useRef<number | null>(null);
  const suppressNextClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const activeTouchRef = useRef<ActiveTouch | null>(null);
  const activePointerRef = useRef<ActivePointer | null>(null);
  const prevShopIdRef = useRef<string | undefined>(shopId);
  const prevHiddenRef = useRef<boolean>(hidden);
  const hasPositionedRef = useRef(false);

  useLayoutEffect(() => {
    modeRef.current = mode;
    hiddenRef.current = hidden;
    detentNameRef.current = currentDetent;
    onRevealListRef.current = onRevealList;
    mapControlsHostRefStable.current = mapControlsHostRef;
  });

  const clearClickSuppression = useCallback(() => {
    suppressNextClickRef.current = false;
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
  }, []);

  const armClickSuppression = useCallback(() => {
    clearClickSuppression();
    suppressNextClickRef.current = true;
    suppressClickTimerRef.current = window.setTimeout(() => {
      suppressNextClickRef.current = false;
      suppressClickTimerRef.current = null;
    }, CLICK_SUPPRESS_FALLBACK_MS);
  }, [clearClickSuppression]);

  const syncScrollerTouchAction = useCallback(() => {
    const scroller = scrollerElRef.current;
    if (!scroller) {
      return;
    }
    if (detentNameRef.current !== "full") {
      scroller.style.touchAction = "none";
      return;
    }
    scroller.style.touchAction = scroller.scrollTop <= 0 ? "pan-down" : "pan-y";
  }, []);

  const clearMapControlsOffset = useCallback(() => {
    lastControlsOffsetRef.current = null;
    mapControlsHostRefStable.current?.current?.style.removeProperty(
      "--nm-mobile-sheet-offset",
    );
  }, []);

  const applyY = useCallback((nextY: number) => {
    currentYRef.current = nextY;
    const sheetEl = sheetRef.current;
    if (sheetEl) {
      sheetEl.style.transform = `translate3d(0, ${nextY}px, 0)`;
    }

    const { sheetHeight, footerHeight, viewportHeight } = geometryRef.current;
    if (sheetHeight > 0) {
      const host = mapControlsHostRefStable.current?.current;
      if (host && !hiddenRef.current) {
        const offset = computeMapControlsOffset({
          sheetHeight,
          currentY: nextY,
          footerHeight,
          viewportHeight,
        });
        if (offset !== lastControlsOffsetRef.current) {
          lastControlsOffsetRef.current = offset;
          host.style.setProperty("--nm-mobile-sheet-offset", `${offset}px`);
        }
      }

      if (
        modeRef.current === "list" &&
        sheetHeight - nextY > footerHeight + COLLAPSED_ABOVE_FOOTER_PX + 8
      ) {
        onRevealListRef.current?.();
      }
    }
  }, []);

  const cancelSpring = useCallback(() => {
    if (springRafRef.current !== null) {
      cancelAnimationFrame(springRafRef.current);
      springRafRef.current = null;
    }
    springTargetNameRef.current = null;
  }, []);

  const startMotionTo = useCallback(
    (
      target: SheetDetent,
      initialVelocity: number,
      { animate = true }: { animate?: boolean } = {},
    ) => {
      cancelSpring();
      detentNameRef.current = target.name;
      if (target.name !== "full" && scrollerElRef.current) {
        scrollerElRef.current.scrollTop = 0;
      }
      syncScrollerTouchAction();

      if (!animate || hiddenRef.current || prefersReducedMotion()) {
        currentVelocityRef.current = 0;
        applyY(target.y);
        return;
      }

      const startValue = currentYRef.current;
      const targetValue = target.y;
      if (
        Math.abs(startValue - targetValue) < 0.5 &&
        Math.abs(initialVelocity) < 5
      ) {
        currentVelocityRef.current = 0;
        applyY(targetValue);
        return;
      }

      springTargetNameRef.current = target.name;
      const startTime = performance.now();
      const step = (now: number) => {
        const elapsedSec = Math.max(0, (now - startTime) / 1000);
        const state = evaluateSpring({
          initialValue: startValue,
          targetValue,
          initialVelocity,
          elapsedSec,
        });
        currentVelocityRef.current = state.velocity;
        applyY(state.value);
        if (state.settled) {
          springRafRef.current = null;
          springTargetNameRef.current = null;
          currentVelocityRef.current = 0;
          return;
        }
        springRafRef.current = requestAnimationFrame(step);
      };
      springRafRef.current = requestAnimationFrame(step);
    },
    [applyY, cancelSpring, syncScrollerTouchAction],
  );

  const commitDetent = useCallback(
    (
      target: SheetDetent,
      initialVelocity: number,
      options?: { animate?: boolean },
    ) => {
      if (target.name !== "collapsed" && modeRef.current === "list") {
        onRevealListRef.current?.();
      }
      setCurrentDetent(target.name);
      startMotionTo(target, initialVelocity, options);
    },
    [startMotionTo],
  );

  const measureGeometry = useCallback(
    (targetMode: SheetMode): SheetDetent[] | null => {
      const sheetEl = sheetRef.current;
      if (!sheetEl) {
        return null;
      }
      const sheetHeight = Math.round(sheetEl.offsetHeight);
      if (sheetHeight <= 0) {
        return null;
      }
      const footerHeight = Math.round(
        footerProbeRef.current?.offsetHeight ?? 0,
      );
      const viewportHeight =
        typeof window === "undefined" ? sheetHeight : window.innerHeight;
      geometryRef.current = { sheetHeight, viewportHeight, footerHeight };
      const detents = computeSheetDetents(targetMode, geometryRef.current);
      detentsRef.current = detents;
      return detents;
    },
    [],
  );

  const handleStepToggle = useCallback(() => {
    if (suppressNextClickRef.current) {
      return;
    }
    const detents = measureGeometry(modeRef.current) ?? detentsRef.current;
    const next = nextTapDetent(detents, detentNameRef.current);
    commitDetent(next, 0);
  }, [commitDetent, measureGeometry]);

  const handleExpandFromCollapsed = useCallback(() => {
    if (suppressNextClickRef.current) {
      return;
    }
    if (detentNameRef.current !== "collapsed") {
      return;
    }
    const detents = measureGeometry(modeRef.current) ?? detentsRef.current;
    const target = findDetentByName(detents, "half");
    commitDetent(target, 0);
  }, [commitDetent, measureGeometry]);

  const setScrollerEl = useCallback(
    (el: HTMLElement | null) => {
      const prev = scrollerElRef.current;
      if (prev === el) {
        return;
      }
      if (prev) {
        prev.removeEventListener("scroll", syncScrollerTouchAction);
      }
      scrollerElRef.current = el;
      if (el) {
        el.addEventListener("scroll", syncScrollerTouchAction, {
          passive: true,
        });
        syncScrollerTouchAction();
      }
    },
    [syncScrollerTouchAction],
  );

  // Pure DOM synchronization for initial mount, tab visibility return,
  // and shop <-> list mode changes (no setState inside the effect).
  useLayoutEffect(() => {
    const prevShopId = prevShopIdRef.current;
    const prevHidden = prevHiddenRef.current;
    prevShopIdRef.current = shopId;
    prevHiddenRef.current = hidden;

    if (!enabled) {
      cancelSpring();
      clearMapControlsOffset();
      hasPositionedRef.current = false;
      return;
    }

    const shopChanged = prevShopId !== shopId;
    if (shopChanged && scrollerElRef.current) {
      scrollerElRef.current.scrollTop = 0;
    }

    if (hidden) {
      cancelSpring();
      activeTouchRef.current = null;
      activePointerRef.current = null;
      return;
    }

    const detents = measureGeometry(mode);
    if (!detents) {
      syncScrollerTouchAction();
      return;
    }

    const target = findDetentByName(detents, currentDetent);
    const returnedFromHidden = prevHidden && !hidden;
    if (!hasPositionedRef.current || returnedFromHidden) {
      hasPositionedRef.current = true;
      startMotionTo(target, 0, { animate: false });
      return;
    }

    if (shopChanged) {
      startMotionTo(target, currentVelocityRef.current, { animate: true });
    }
  }, [
    cancelSpring,
    clearMapControlsOffset,
    currentDetent,
    enabled,
    hidden,
    measureGeometry,
    mode,
    shopId,
    startMotionTo,
    syncScrollerTouchAction,
  ]);

  // Keep detents synchronized with viewport / dynamic toolbar resizes.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const sheetEl = sheetRef.current;
    if (!sheetEl) {
      return;
    }

    const resync = () => {
      if (
        hiddenRef.current ||
        activeTouchRef.current ||
        activePointerRef.current
      ) {
        return;
      }
      const detents = measureGeometry(modeRef.current);
      if (!detents) {
        return;
      }
      const target = findDetentByName(detents, detentNameRef.current);
      hasPositionedRef.current = true;
      if (target.name !== detentNameRef.current) {
        setCurrentDetent(target.name);
      }
      startMotionTo(target, 0, { animate: false });
    };

    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(resync) : null;
    observer?.observe(sheetEl);
    window.addEventListener("resize", resync);
    window.visualViewport?.addEventListener("resize", resync);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", resync);
      window.visualViewport?.removeEventListener("resize", resync);
    };
  }, [enabled, measureGeometry, startMotionTo]);

  // Scoped strictly to the sheet element so non-passive touchmove never blocks MapLibre gestures.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const sheetEl = sheetRef.current;
    if (!sheetEl) {
      return;
    }

    const isInsideScroller = (target: EventTarget | null) =>
      Boolean(
        scrollerElRef.current &&
          target instanceof Node &&
          scrollerElRef.current.contains(target),
      );

    const isInsideHeader = (target: EventTarget | null) => {
      if (!(target instanceof Node)) {
        return false;
      }
      if (headerRef.current?.contains(target)) {
        return true;
      }
      // Everything outside the active scroller (e.g. list count row) drags directly.
      return !isInsideScroller(target);
    };

    const finishDrag = (
      startSheetY: number,
      samples: VelocitySample[],
      releaseTime: number,
    ) => {
      armClickSuppression();
      const velocityY = computeReleaseVelocity(samples, releaseTime);
      const detents = detentsRef.current;
      const target = resolveTargetDetent({
        detents,
        currentY: currentYRef.current,
        startY: startSheetY,
        velocityY,
      });
      commitDetent(target, velocityY);
    };

    const onTouchStart = (event: TouchEvent) => {
      clearClickSuppression();
      if (hiddenRef.current || event.touches.length !== 1) {
        activeTouchRef.current = null;
        return;
      }
      measureGeometry(modeRef.current);
      const touch = event.touches[0];
      const point = readTouchPoint(touch);
      const caughtMidFlight = springRafRef.current !== null;
      const caughtSpringTarget = springTargetNameRef.current;
      if (caughtMidFlight) {
        cancelSpring();
      }
      const now = resolveEventTime(event);
      activeTouchRef.current = {
        id: touch.identifier,
        startX: point.x,
        startY: point.y,
        lastY: point.y,
        inHeader: isInsideHeader(event.target),
        inScroller: isInsideScroller(event.target),
        caughtMidFlight,
        caughtSpringTarget,
        phase: "pending",
        dragAnchorFingerY: point.y,
        dragAnchorSheetY: currentYRef.current,
        dragStartSheetY: currentYRef.current,
        samples: [{ y: currentYRef.current, time: now }],
      };
    };

    const onTouchMove = (event: TouchEvent) => {
      const active = activeTouchRef.current;
      if (!active) {
        return;
      }
      if (event.touches.length !== 1) {
        activeTouchRef.current = null;
        return;
      }
      const touch =
        Array.from(event.touches).find((t) => t.identifier === active.id) ??
        null;
      if (!touch) {
        return;
      }

      const point = readTouchPoint(touch);
      const touchX = point.x;
      const touchY = point.y;
      const totalDx = touchX - active.startX;
      const totalDy = touchY - active.startY;
      const stepDy = touchY - active.lastY;
      active.lastY = touchY;

      if (active.phase === "ignore") {
        return;
      }

      const scroller = scrollerElRef.current;
      const canScrollContent =
        detentNameRef.current === "full" &&
        (currentYRef.current <= 1 ||
          (active.caughtMidFlight &&
            active.caughtSpringTarget === "full" &&
            currentYRef.current <= FULL_SETTLE_SCROLL_TOLERANCE_PX));

      if (active.phase === "pending") {
        if (
          !active.inHeader &&
          canScrollContent &&
          active.inScroller &&
          scroller
        ) {
          if (
            Math.abs(totalDx) > TOUCH_DRAG_SLOP_PX &&
            Math.abs(totalDx) > Math.abs(totalDy) * HORIZONTAL_LOCK_RATIO
          ) {
            active.phase = "ignore";
            return;
          }
          if (
            totalDy >= SCROLL_TOP_PULL_SLOP_PX &&
            Math.abs(totalDy) >= Math.abs(totalDx)
          ) {
            if (scroller.scrollTop <= 0) {
              if (event.cancelable) {
                event.preventDefault();
              }
              active.phase = "sheet-drag";
              active.dragAnchorFingerY = active.startY;
              active.dragAnchorSheetY = currentYRef.current;
            } else {
              if (currentYRef.current > 0) {
                applyY(0);
              }
              active.caughtMidFlight = false;
              active.phase = "native-scroll";
              return;
            }
          } else if (
            totalDy <= -SCROLL_TOP_PULL_SLOP_PX &&
            Math.abs(totalDy) >= Math.abs(totalDx)
          ) {
            if (currentYRef.current > 0) {
              applyY(0);
            }
            active.caughtMidFlight = false;
            active.phase = "native-scroll";
            return;
          } else {
            return;
          }
        } else {
          if (
            Math.abs(totalDx) > TOUCH_DRAG_SLOP_PX &&
            Math.abs(totalDx) > Math.abs(totalDy) * HORIZONTAL_LOCK_RATIO
          ) {
            active.phase = "ignore";
            return;
          }
          const slop = active.caughtMidFlight
            ? CAUGHT_MID_FLIGHT_SLOP_PX
            : TOUCH_DRAG_SLOP_PX;
          if (Math.abs(totalDy) < slop) {
            return;
          }
          if (event.cancelable) {
            event.preventDefault();
          }
          active.phase = "sheet-drag";
          active.dragAnchorFingerY = active.startY;
          active.dragAnchorSheetY = currentYRef.current;
        }
      } else if (active.phase === "native-scroll") {
        // Seamless single-swipe handoff when scrolling back up reaches the top
        // on browsers that keep touchmove cancelable.
        if (
          scroller &&
          scroller.scrollTop <= 0 &&
          stepDy > 0 &&
          event.cancelable
        ) {
          event.preventDefault();
          active.phase = "sheet-drag";
          active.dragAnchorFingerY = touchY;
          active.dragAnchorSheetY = currentYRef.current;
          active.dragStartSheetY = currentYRef.current;
          active.samples = [
            { y: currentYRef.current, time: resolveEventTime(event) },
          ];
        } else {
          return;
        }
      }

      if (active.phase === "sheet-drag") {
        if (event.cancelable) {
          event.preventDefault();
        }
        const detents = detentsRef.current;
        const rawY =
          active.dragAnchorSheetY + (touchY - active.dragAnchorFingerY);
        const nextY = applyDragBounds(
          rawY,
          detents[0].y,
          detents[detents.length - 1].y,
        );
        applyY(nextY);
        active.samples = appendVelocitySample(
          active.samples,
          nextY,
          resolveEventTime(event),
        );
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      const active = activeTouchRef.current;
      if (!active) {
        return;
      }
      const stillDown = Array.from(event.touches).some(
        (t) => t.identifier === active.id,
      );
      if (stillDown) {
        return;
      }
      activeTouchRef.current = null;

      if (active.phase === "sheet-drag") {
        finishDrag(
          active.dragStartSheetY,
          active.samples,
          resolveEventTime(event),
        );
      } else if (active.caughtMidFlight) {
        const nearest = findNearestDetent(
          detentsRef.current,
          currentYRef.current,
        );
        commitDetent(nearest, 0);
      }
    };

    // Mouse / pen dragging for desktop emulation and Playwright mouse drags.
    const onWindowPointerMove = (event: PointerEvent) => {
      const active = activePointerRef.current;
      if (!active || event.pointerId !== active.id) {
        return;
      }
      const totalDx = event.clientX - active.startX;
      const totalDy = event.clientY - active.startY;

      if (active.phase === "ignore") {
        return;
      }
      if (active.phase === "pending") {
        if (
          Math.abs(totalDx) > TOUCH_DRAG_SLOP_PX &&
          Math.abs(totalDx) > Math.abs(totalDy) * HORIZONTAL_LOCK_RATIO
        ) {
          active.phase = "ignore";
          return;
        }
        const slop = active.caughtMidFlight
          ? CAUGHT_MID_FLIGHT_SLOP_PX
          : TOUCH_DRAG_SLOP_PX;
        if (Math.abs(totalDy) < slop) {
          return;
        }
        window.getSelection()?.removeAllRanges();
        active.phase = "sheet-drag";
        active.dragAnchorFingerY = active.startY;
        active.dragAnchorSheetY = currentYRef.current;
      }

      const detents = detentsRef.current;
      const rawY =
        active.dragAnchorSheetY + (event.clientY - active.dragAnchorFingerY);
      const nextY = applyDragBounds(
        rawY,
        detents[0].y,
        detents[detents.length - 1].y,
      );
      applyY(nextY);
      active.samples = appendVelocitySample(
        active.samples,
        nextY,
        resolveEventTime(event),
      );
    };

    const endPointerDrag = (event: PointerEvent) => {
      const active = activePointerRef.current;
      if (!active || event.pointerId !== active.id) {
        return;
      }
      activePointerRef.current = null;
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", endPointerDrag);
      window.removeEventListener("pointercancel", endPointerDrag);

      if (active.phase === "sheet-drag") {
        finishDrag(
          active.dragStartSheetY,
          active.samples,
          resolveEventTime(event),
        );
      } else if (active.caughtMidFlight) {
        const nearest = findNearestDetent(
          detentsRef.current,
          currentYRef.current,
        );
        commitDetent(nearest, 0);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      clearClickSuppression();
      if (
        hiddenRef.current ||
        event.pointerType === "touch" ||
        event.button !== 0
      ) {
        return;
      }
      const inHeader = isInsideHeader(event.target);
      const isAtFull =
        detentNameRef.current === "full" && currentYRef.current <= 1;
      // Keep text selection and scrollbar dragging usable inside full details on mouse.
      if (isAtFull && !inHeader) {
        return;
      }
      measureGeometry(modeRef.current);
      const caughtMidFlight = springRafRef.current !== null;
      if (caughtMidFlight) {
        cancelSpring();
      }
      const now = resolveEventTime(event);
      activePointerRef.current = {
        id: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        caughtMidFlight,
        phase: "pending",
        dragAnchorFingerY: event.clientY,
        dragAnchorSheetY: currentYRef.current,
        dragStartSheetY: currentYRef.current,
        samples: [{ y: currentYRef.current, time: now }],
      };
      window.addEventListener("pointermove", onWindowPointerMove);
      window.addEventListener("pointerup", endPointerDrag);
      window.addEventListener("pointercancel", endPointerDrag);
    };

    const onClickCapture = (event: MouseEvent) => {
      if (suppressNextClickRef.current) {
        event.preventDefault();
        event.stopPropagation();
        clearClickSuppression();
      }
    };

    sheetEl.addEventListener("touchstart", onTouchStart, { passive: true });
    sheetEl.addEventListener("touchmove", onTouchMove, { passive: false });
    sheetEl.addEventListener("touchend", onTouchEnd, { passive: true });
    sheetEl.addEventListener("touchcancel", onTouchEnd, { passive: true });
    sheetEl.addEventListener("pointerdown", onPointerDown);
    sheetEl.addEventListener("click", onClickCapture, { capture: true });

    return () => {
      sheetEl.removeEventListener("touchstart", onTouchStart);
      sheetEl.removeEventListener("touchmove", onTouchMove);
      sheetEl.removeEventListener("touchend", onTouchEnd);
      sheetEl.removeEventListener("touchcancel", onTouchEnd);
      sheetEl.removeEventListener("pointerdown", onPointerDown);
      sheetEl.removeEventListener("click", onClickCapture, { capture: true });
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", endPointerDrag);
      window.removeEventListener("pointercancel", endPointerDrag);
    };
  }, [
    applyY,
    armClickSuppression,
    cancelSpring,
    clearClickSuppression,
    commitDetent,
    enabled,
    measureGeometry,
  ]);

  useEffect(() => {
    return () => {
      cancelSpring();
      clearClickSuppression();
      scrollerElRef.current?.removeEventListener(
        "scroll",
        syncScrollerTouchAction,
      );
      clearMapControlsOffset();
    };
  }, [
    cancelSpring,
    clearClickSuppression,
    clearMapControlsOffset,
    syncScrollerTouchAction,
  ]);

  return {
    sheetRef,
    headerRef,
    footerProbeRef,
    setScrollerEl,
    currentDetent,
    isFull: currentDetent === "full",
    handleStepToggle,
    handleExpandFromCollapsed,
  };
}

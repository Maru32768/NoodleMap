import {
  appendVelocitySample,
  applyDragBounds,
  clamp,
  COLLAPSED_ABOVE_FOOTER_PX,
  computeMapControlsOffset,
  computeReleaseVelocity,
  computeSheetDetents,
  evaluateSpring,
  findDetentByName,
  findNearestDetent,
  nextTapDetent,
  resolveTargetDetent,
  sampleSpringTrajectory,
  type SheetDetent,
  type SheetDetentName,
  type SheetMode,
  type SpringConfig,
  type VelocitySample,
} from "@/features/shops/mobile-sheet-physics.ts";
import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";

const TOUCH_DRAG_SLOP_PX = 5;
const SCROLL_TOP_PULL_SLOP_PX = 3;
const CAUGHT_MID_FLIGHT_SLOP_PX = 1;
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

interface ActiveSpring {
  targetName: SheetDetentName;
  targetValue: number;
  startValue: number;
  initialVelocity: number;
  minY: number;
  config: SpringConfig;
  startTime: number;
  startTimelineMs: number | null;
  durationMs: number;
  rafId: number | null;
  timerId: number | null;
  animations: Animation[];
  sheetAnimation: Animation | null;
  controlOffsets: number[] | null;
}

function readDocumentTimelineMs(): number | null {
  if (
    typeof document !== "undefined" &&
    typeof document.timeline?.currentTime === "number"
  ) {
    return document.timeline.currentTime;
  }
  return null;
}

function resolveWaapiElapsedMs(spring: ActiveSpring): number {
  const anim = spring.sheetAnimation;
  if (!anim) {
    return clamp(performance.now() - spring.startTime, 0, spring.durationMs);
  }
  if (typeof anim.currentTime === "number") {
    return clamp(anim.currentTime, 0, spring.durationMs);
  }
  // While pending before the compositor's first commit, currentTime is null and
  // the element is still visually at startValue.
  return 0;
}

function formatMapControlTransform(offset: number): string {
  return offset > 0
    ? `translate3d(0, -${offset}px, 0)`
    : "translate3d(0, 0px, 0)";
}

function isAboveCollapsedRevealThreshold(
  sheetHeight: number,
  footerHeight: number,
  y: number,
  epsilonPx: number,
): boolean {
  return (
    sheetHeight > 0 &&
    sheetHeight - y > footerHeight + COLLAPSED_ABOVE_FOOTER_PX + epsilonPx
  );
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

function supportsTouchActionPanDown(): boolean {
  return (
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("touch-action", "pan-down")
  );
}

type ScrollerOwner = "detail" | "list";

export interface UseMobileSheetControllerOptions {
  mode: SheetMode;
  shopId: string | undefined;
  returnDetent?: "half" | "full";
  hidden: boolean;
  enabled: boolean;
  mapControlsHostRef?: RefObject<HTMLDivElement | null>;
  onRevealList?: () => void;
}

export function useMobileSheetController({
  mode,
  shopId,
  returnDetent,
  hidden,
  enabled,
  mapControlsHostRef,
  onRevealList,
}: UseMobileSheetControllerOptions) {
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const footerProbeRef = useRef<HTMLDivElement | null>(null);
  const scrollerElRef = useRef<HTMLElement | null>(null);
  const scrollerOwnerRef = useRef<ScrollerOwner | null>(null);

  const [currentDetent, setCurrentDetent] = useState<SheetDetentName>(() =>
    mode === "detail" ? "peek" : "collapsed",
  );
  // Adjust target detent during render when shop selection changes so the DOM
  // layout effect animates directly to it without cascading setState calls.
  const [trackedShopId, setTrackedShopId] = useState<string | undefined>(
    shopId,
  );
  const [listDetent, setListDetent] = useState<SheetDetentName>(
    returnDetent ?? "collapsed",
  );
  if (trackedShopId !== shopId) {
    setTrackedShopId(shopId);
    if (trackedShopId === undefined) {
      setListDetent(returnDetent ?? currentDetent);
    }
    if (shopId === undefined) {
      setCurrentDetent(listDetent);
    } else if (currentDetent === "collapsed") {
      setCurrentDetent("peek");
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
  const activeSpringRef = useRef<ActiveSpring | null>(null);
  const lastControlsOffsetRef = useRef<number | null>(null);
  const flyToControlElRef = useRef<HTMLElement | null>(null);
  const mapBottomLeftCtrlElRef = useRef<HTMLElement | null>(null);
  const listRevealedOnceRef = useRef(mode === "detail");
  const suppressNextClickRef = useRef(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const activeTouchRef = useRef<ActiveTouch | null>(null);
  const activePointerRef = useRef<ActivePointer | null>(null);
  const detachPointerListenersRef = useRef<(() => void) | null>(null);
  const pendingResyncRef = useRef(false);
  const prevShopIdRef = useRef<string | undefined>(shopId);
  const prevHiddenRef = useRef<boolean>(hidden);
  const hasPositionedRef = useRef(false);

  useLayoutEffect(() => {
    modeRef.current = mode;
    hiddenRef.current = hidden;
    onRevealListRef.current = onRevealList;
    mapControlsHostRefStable.current = mapControlsHostRef;
    if (sheetRef.current) {
      sheetRef.current.dataset.detent = detentNameRef.current;
    }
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
    // Safari and Firefox ignore `pan-down` assignments, which would leave the
    // non-full `"none"` value stuck and block native scrolling; fall back to `pan-y`.
    const fullTopTouchAction = supportsTouchActionPanDown()
      ? "pan-down"
      : "pan-y";
    scroller.style.touchAction =
      scroller.scrollTop <= 0 ? fullTopTouchAction : "pan-y";
  }, []);

  const writeLeafMapControlTransforms = useCallback(
    (host: HTMLElement, transformValue: string) => {
      if (!flyToControlElRef.current?.isConnected) {
        flyToControlElRef.current = host.querySelector<HTMLElement>(
          "[data-map-sheet-control]",
        );
      }
      if (!mapBottomLeftCtrlElRef.current?.isConnected) {
        const ctrl = host.querySelector<HTMLElement>(
          ".maplibregl-ctrl-bottom-left",
        );
        if (ctrl) {
          ctrl.style.willChange = "transform";
        }
        mapBottomLeftCtrlElRef.current = ctrl;
      }
      if (flyToControlElRef.current) {
        flyToControlElRef.current.style.transform = transformValue;
      }
      if (mapBottomLeftCtrlElRef.current) {
        mapBottomLeftCtrlElRef.current.style.transform = transformValue;
      }
    },
    [],
  );

  const clearMapControlsOffset = useCallback(() => {
    lastControlsOffsetRef.current = null;
    flyToControlElRef.current?.style.removeProperty("transform");
    mapBottomLeftCtrlElRef.current?.style.removeProperty("transform");
    mapBottomLeftCtrlElRef.current?.style.removeProperty("will-change");
    const host = mapControlsHostRefStable.current?.current;
    if (host) {
      host
        .querySelector<HTMLElement>("[data-map-sheet-control]")
        ?.style.removeProperty("transform");
      const mapCtrl = host.querySelector<HTMLElement>(
        ".maplibregl-ctrl-bottom-left",
      );
      mapCtrl?.style.removeProperty("transform");
      mapCtrl?.style.removeProperty("will-change");
    }
    flyToControlElRef.current = null;
    mapBottomLeftCtrlElRef.current = null;
  }, []);

  const revealListOnce = useCallback((urgent: boolean) => {
    if (listRevealedOnceRef.current) {
      return;
    }
    listRevealedOnceRef.current = true;
    if (urgent) {
      flushSync(() => {
        onRevealListRef.current?.();
      });
    } else {
      startTransition(() => {
        onRevealListRef.current?.();
      });
    }
  }, []);

  const applyY = useCallback(
    (nextY: number) => {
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
          if (
            offset !== lastControlsOffsetRef.current ||
            !mapBottomLeftCtrlElRef.current?.isConnected
          ) {
            lastControlsOffsetRef.current = offset;
            writeLeafMapControlTransforms(
              host,
              formatMapControlTransform(offset),
            );
          }
        }

        if (
          modeRef.current === "list" &&
          isAboveCollapsedRevealThreshold(sheetHeight, footerHeight, nextY, 8)
        ) {
          revealListOnce(false);
        }
      }
    },
    [revealListOnce, writeLeafMapControlTransforms],
  );

  const cancelSpring = useCallback(() => {
    const spring = activeSpringRef.current;
    if (!spring) {
      return;
    }
    activeSpringRef.current = null;
    if (spring.rafId !== null) {
      cancelAnimationFrame(spring.rafId);
    }
    if (spring.timerId !== null) {
      window.clearTimeout(spring.timerId);
    }
    for (const anim of spring.animations) {
      anim.onfinish = null;
      anim.cancel();
    }
  }, []);

  const interruptActiveSpring = useCallback(() => {
    const spring = activeSpringRef.current;
    if (!spring) {
      return;
    }
    if (!spring.sheetAnimation) {
      cancelSpring();
      return;
    }
    const elapsedSec = resolveWaapiElapsedMs(spring) / 1000;
    const state = evaluateSpring({
      initialValue: spring.startValue,
      targetValue: spring.targetValue,
      initialVelocity: spring.initialVelocity,
      elapsedSec,
      config: spring.config,
    });
    const caughtY = Math.max(spring.minY, state.value);
    const hitTopCeiling =
      state.value <= spring.minY &&
      spring.targetValue <= spring.minY &&
      state.velocity <= 0;
    cancelSpring();
    currentVelocityRef.current = hitTopCeiling ? 0 : state.velocity;
    applyY(caughtY);
  }, [applyY, cancelSpring]);

  const finalizeSettledDetent = useCallback(
    (name: SheetDetentName) => {
      detentNameRef.current = name;
      if (sheetRef.current) {
        sheetRef.current.dataset.detent = name;
      }
      if (
        name !== "full" &&
        scrollerOwnerRef.current === "detail" &&
        scrollerElRef.current
      ) {
        scrollerElRef.current.scrollTop = 0;
      }
      syncScrollerTouchAction();
      setCurrentDetent((prev) => (prev === name ? prev : name));
    },
    [syncScrollerTouchAction],
  );

  const startMotionTo = useCallback(
    (
      target: SheetDetent,
      initialVelocity: number,
      { animate = true }: { animate?: boolean } = {},
    ) => {
      interruptActiveSpring();
      detentNameRef.current = target.name;
      if (sheetRef.current) {
        sheetRef.current.dataset.detent = target.name;
        // The map and Virtuoso both measure before the spring settles.
        sheetRef.current.dataset.mapCoverHeight = String(target.visibleHeight);
        sheetRef.current.style.setProperty(
          "--nm-list-overhang",
          target.name === "half" && modeRef.current === "list"
            ? `${target.y}px`
            : "0px",
        );
      }
      // Lock scroller touch-action immediately when leaving `full`, while deferring
      // React re-renders, overflowY layer changes, and scrollTop reset until settle
      // so frame 0 of the spring never drops frames on layout or layer rebuilds.
      if (target.name !== "full" && scrollerElRef.current) {
        scrollerElRef.current.style.touchAction = "none";
      }

      if (!animate || hiddenRef.current) {
        currentVelocityRef.current = 0;
        applyY(target.y);
        finalizeSettledDetent(target.name);
        return;
      }

      const minY = detentsRef.current[0]?.y ?? 0;
      const startValue = currentYRef.current;
      const targetValue = target.y;
      const trajectory = sampleSpringTrajectory({
        initialValue: startValue,
        targetValue,
        initialVelocity,
        minY,
        reducedMotion: prefersReducedMotion(),
      });
      if (trajectory.durationMs <= 0 || trajectory.values.length < 2) {
        currentVelocityRef.current = 0;
        applyY(targetValue);
        finalizeSettledDetent(target.name);
        return;
      }

      const { sheetHeight, footerHeight, viewportHeight } = geometryRef.current;
      if (
        modeRef.current === "list" &&
        isAboveCollapsedRevealThreshold(
          sheetHeight,
          footerHeight,
          Math.min(startValue, targetValue),
          0.5,
        )
      ) {
        revealListOnce(false);
      }

      const baseSpring: ActiveSpring = {
        targetName: target.name,
        targetValue,
        startValue: trajectory.values[0],
        initialVelocity: trajectory.effectiveVelocity,
        minY,
        config: trajectory.config,
        startTime: performance.now(),
        startTimelineMs: null,
        durationMs: trajectory.durationMs,
        rafId: null,
        timerId: null,
        animations: [],
        sheetAnimation: null,
        controlOffsets: null,
      };

      const sheetEl = sheetRef.current;
      if (sheetEl && typeof sheetEl.animate === "function") {
        const sheetKeyframes = trajectory.values.map((y) => ({
          transform: `translate3d(0, ${y}px, 0)`,
        }));
        // Pre-write target transform under the fill:"none" WAAPI effect so compositor
        // completion never flashes startValue before main-thread onfinish runs.
        sheetEl.style.transform = `translate3d(0, ${targetValue}px, 0)`;
        const sheetAnimation = sheetEl.animate(sheetKeyframes, {
          duration: trajectory.durationMs,
          easing: "linear",
        });
        if (sheetAnimation) {
          const animations: Animation[] = [sheetAnimation];
          let animatedControlOffsets: number[] | null = null;
          const host = mapControlsHostRefStable.current?.current;
          if (sheetHeight > 0 && host && !hiddenRef.current) {
            const controlOffsets = trajectory.values.map((y) =>
              computeMapControlsOffset({
                sheetHeight,
                currentY: y,
                footerHeight,
                viewportHeight,
              }),
            );
            const endOffset = controlOffsets[controlOffsets.length - 1];
            lastControlsOffsetRef.current = endOffset;
            writeLeafMapControlTransforms(
              host,
              formatMapControlTransform(endOffset),
            );
            if (controlOffsets.some((offset) => offset !== endOffset)) {
              animatedControlOffsets = controlOffsets;
              const controlKeyframes = controlOffsets.map((offset) => ({
                transform: formatMapControlTransform(offset),
              }));
              for (const ctrl of [
                flyToControlElRef.current,
                mapBottomLeftCtrlElRef.current,
              ]) {
                if (ctrl && typeof ctrl.animate === "function") {
                  const ctrlAnim = ctrl.animate(controlKeyframes, {
                    duration: trajectory.durationMs,
                    easing: "linear",
                  });
                  if (ctrlAnim) {
                    animations.push(ctrlAnim);
                  }
                }
              }
            }
          }

          const activeSpring: ActiveSpring = {
            ...baseSpring,
            startTimelineMs: readDocumentTimelineMs(),
            animations,
            sheetAnimation,
            controlOffsets: animatedControlOffsets,
          };
          const finish = () => {
            if (activeSpringRef.current !== activeSpring) {
              return;
            }
            cancelSpring();
            currentVelocityRef.current = 0;
            applyY(targetValue);
            finalizeSettledDetent(target.name);
          };
          const scheduleFallbackFinish = (delayMs: number) => {
            activeSpring.timerId = window.setTimeout(() => {
              if (activeSpringRef.current !== activeSpring) {
                return;
              }
              const timelineMs =
                typeof sheetAnimation.currentTime === "number"
                  ? sheetAnimation.currentTime
                  : null;
              const clockElapsedMs = Math.max(
                0,
                performance.now() - activeSpring.startTime,
              );
              const nowDocTimelineMs = readDocumentTimelineMs();
              const docElapsedMs =
                activeSpring.startTimelineMs !== null &&
                nowDocTimelineMs !== null
                  ? Math.max(0, nowDocTimelineMs - activeSpring.startTimelineMs)
                  : null;
              // Playwright's paused page.clock jumps setTimeout/performance.now() ahead
              // without advancing Chromium's C++ DocumentTimeline; real main-thread
              // delays advance both clocks equally, so delayed WAAPI animations keep playing.
              const virtualClockFastForwarded =
                docElapsedMs !== null && clockElapsedMs - docElapsedMs > 250;
              if (
                !virtualClockFastForwarded &&
                sheetAnimation.playState !== "finished" &&
                (timelineMs === null || timelineMs < activeSpring.durationMs)
              ) {
                const remainingMs =
                  timelineMs === null
                    ? activeSpring.durationMs
                    : activeSpring.durationMs - timelineMs;
                scheduleFallbackFinish(Math.ceil(remainingMs) + 32);
                return;
              }
              finish();
            }, delayMs);
          };
          sheetAnimation.onfinish = finish;
          scheduleFallbackFinish(Math.ceil(trajectory.durationMs) + 32);
          activeSpringRef.current = activeSpring;
          return;
        }
      }

      const activeSpring: ActiveSpring = baseSpring;
      const step = (now: number) => {
        if (activeSpringRef.current !== activeSpring) {
          return;
        }
        const elapsedSec = Math.max(0, (now - activeSpring.startTime) / 1000);
        const state = evaluateSpring({
          initialValue: activeSpring.startValue,
          targetValue,
          initialVelocity: activeSpring.initialVelocity,
          elapsedSec,
          config: activeSpring.config,
        });
        const activeMinY = detentsRef.current[0]?.y ?? 0;
        const clampedValue = Math.max(activeMinY, state.value);
        const hitTopCeiling =
          state.value <= activeMinY &&
          targetValue <= activeMinY &&
          state.velocity <= 0;
        currentVelocityRef.current = hitTopCeiling ? 0 : state.velocity;
        applyY(clampedValue);
        if (state.settled || hitTopCeiling) {
          activeSpringRef.current = null;
          currentVelocityRef.current = 0;
          finalizeSettledDetent(target.name);
          return;
        }
        activeSpring.rafId = requestAnimationFrame(step);
      };
      activeSpring.rafId = requestAnimationFrame(step);
      activeSpringRef.current = activeSpring;
    },
    [
      applyY,
      cancelSpring,
      finalizeSettledDetent,
      interruptActiveSpring,
      revealListOnce,
      writeLeafMapControlTransforms,
    ],
  );

  const commitDetent = useCallback(
    (
      target: SheetDetent,
      initialVelocity: number,
      options?: { animate?: boolean },
    ) => {
      startMotionTo(target, initialVelocity, options);
      if (target.name !== "collapsed" && modeRef.current === "list") {
        revealListOnce(false);
      }
    },
    [revealListOnce, startMotionTo],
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
    interruptActiveSpring();
    const detents = measureGeometry(modeRef.current) ?? detentsRef.current;
    const next = nextTapDetent(detents, detentNameRef.current);
    commitDetent(next, currentVelocityRef.current);
  }, [commitDetent, interruptActiveSpring, measureGeometry]);

  const handleExpandFromCollapsed = useCallback(() => {
    if (suppressNextClickRef.current) {
      return;
    }
    if (detentNameRef.current !== "collapsed") {
      return;
    }
    const detents = measureGeometry(modeRef.current) ?? detentsRef.current;
    const target = nextTapDetent(detents, detentNameRef.current);
    commitDetent(target, 0);
  }, [commitDetent, measureGeometry]);

  const applyDeferredResync = useCallback(
    ({ allowSpringRetarget }: { allowSpringRetarget: boolean }) => {
      pendingResyncRef.current = false;
      if (hiddenRef.current) {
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
      if (allowSpringRetarget && activeSpringRef.current !== null) {
        interruptActiveSpring();
        const clampedCurrentY = clamp(
          currentYRef.current,
          detents[0].y,
          detents[detents.length - 1].y,
        );
        if (clampedCurrentY !== currentYRef.current) {
          applyY(clampedCurrentY);
        }
        startMotionTo(target, currentVelocityRef.current, { animate: true });
        return;
      }
      startMotionTo(target, 0, { animate: false });
    },
    [applyY, interruptActiveSpring, measureGeometry, startMotionTo],
  );

  // Scroller registration is tagged by owner because react-virtuoso reports
  // scrollerRef(null) in a passive effect cleanup *after* the detail pane's
  // layout ref has already registered the new scroller element.
  const registerScrollerEl = useCallback(
    (owner: ScrollerOwner, el: HTMLElement | null) => {
      const prev = scrollerElRef.current;
      if (el === null) {
        if (scrollerOwnerRef.current !== owner) {
          return;
        }
        if (prev) {
          prev.removeEventListener("scroll", syncScrollerTouchAction);
        }
        scrollerElRef.current = null;
        scrollerOwnerRef.current = null;
        return;
      }
      if (prev === el) {
        scrollerOwnerRef.current = owner;
        return;
      }
      if (prev) {
        prev.removeEventListener("scroll", syncScrollerTouchAction);
      }
      scrollerElRef.current = el;
      scrollerOwnerRef.current = owner;
      el.addEventListener("scroll", syncScrollerTouchAction, {
        passive: true,
      });
      syncScrollerTouchAction();
    },
    [syncScrollerTouchAction],
  );

  const setDetailScrollerEl = useCallback(
    (el: HTMLElement | null) => {
      registerScrollerEl("detail", el);
    },
    [registerScrollerEl],
  );

  const setListScrollerEl = useCallback(
    (el: HTMLElement | null) => {
      registerScrollerEl("list", el);
    },
    [registerScrollerEl],
  );

  // Synchronize DOM position on mount, hidden prop return, and shop <-> list changes.
  useLayoutEffect(() => {
    const prevShopId = prevShopIdRef.current;
    const prevHidden = prevHiddenRef.current;
    prevShopIdRef.current = shopId;
    prevHiddenRef.current = hidden;

    if (!enabled) {
      cancelSpring();
      activeTouchRef.current = null;
      detachPointerListenersRef.current?.();
      pendingResyncRef.current = false;
      clearMapControlsOffset();
      hasPositionedRef.current = false;
      return;
    }

    const shopChanged = prevShopId !== shopId;
    if (shopChanged) {
      detentNameRef.current = currentDetent;
      if (shopId && scrollerElRef.current) {
        scrollerElRef.current.scrollTop = 0;
      }
    }

    if (hidden) {
      cancelSpring();
      activeTouchRef.current = null;
      detachPointerListenersRef.current?.();
      pendingResyncRef.current = false;
      return;
    }

    const detents = measureGeometry(mode);
    if (!detents) {
      syncScrollerTouchAction();
      return;
    }

    let cancelled = false;
    const desiredName = shopChanged ? currentDetent : detentNameRef.current;
    const target = findDetentByName(detents, desiredName);
    if (target.name !== currentDetent && activeSpringRef.current === null) {
      queueMicrotask(() => {
        if (!cancelled) {
          setCurrentDetent((prev) =>
            prev === currentDetent ? target.name : prev,
          );
        }
      });
    }

    const returnedFromHidden = prevHidden && !hidden;
    if (!hasPositionedRef.current || returnedFromHidden) {
      hasPositionedRef.current = true;
      startMotionTo(target, 0, { animate: false });
      return () => {
        cancelled = true;
      };
    }

    if (shopChanged) {
      interruptActiveSpring();
      startMotionTo(target, currentVelocityRef.current, { animate: true });
    }
    return () => {
      cancelled = true;
    };
  }, [
    cancelSpring,
    clearMapControlsOffset,
    currentDetent,
    enabled,
    hidden,
    interruptActiveSpring,
    measureGeometry,
    mode,
    shopId,
    startMotionTo,
    syncScrollerTouchAction,
  ]);

  // Apply initial offset to MapLibre's bottom-left attribution control as soon as
  // LazyMap mounts it, without setting inherited CSS variables on SearchMapViewport.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const host = mapControlsHostRefStable.current?.current;
    if (!host || host.querySelector(".maplibregl-ctrl-bottom-left")) {
      return;
    }
    const observer = new MutationObserver(() => {
      const ctrl = host.querySelector<HTMLElement>(
        ".maplibregl-ctrl-bottom-left",
      );
      if (ctrl) {
        ctrl.style.willChange = "transform";
        mapBottomLeftCtrlElRef.current = ctrl;
        const offset = lastControlsOffsetRef.current ?? 0;
        if (!hiddenRef.current) {
          ctrl.style.transform = formatMapControlTransform(offset);
          const spring = activeSpringRef.current;
          if (
            spring?.sheetAnimation &&
            spring.controlOffsets &&
            spring.controlOffsets.length >= 2 &&
            typeof ctrl.animate === "function"
          ) {
            const elapsedMs = resolveWaapiElapsedMs(spring);
            const remainingMs = spring.durationMs - elapsedMs;
            if (remainingMs > 8) {
              const progress = clamp(elapsedMs / spring.durationMs, 0, 1);
              const startIdx = Math.min(
                spring.controlOffsets.length - 2,
                Math.floor(progress * (spring.controlOffsets.length - 1)),
              );
              const remainingKeyframes = spring.controlOffsets
                .slice(startIdx)
                .map((o) => ({ transform: formatMapControlTransform(o) }));
              const ctrlAnim = ctrl.animate(remainingKeyframes, {
                duration: remainingMs,
                easing: "linear",
              });
              if (ctrlAnim) {
                spring.animations.push(ctrlAnim);
              }
            }
          }
        }
        observer.disconnect();
      }
    });
    observer.observe(host, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
    };
  }, [enabled]);

  // visualViewport resize catches iOS software keyboard and dynamic toolbar changes.
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const sheetEl = sheetRef.current;
    if (!sheetEl) {
      return;
    }

    const resync = () => {
      if (hiddenRef.current) {
        return;
      }
      if (activeTouchRef.current || activePointerRef.current) {
        pendingResyncRef.current = true;
        return;
      }
      applyDeferredResync({ allowSpringRetarget: true });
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
  }, [applyDeferredResync, enabled]);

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
      cancelled: boolean,
      animate = true,
    ) => {
      armClickSuppression();
      pendingResyncRef.current = false;
      const detents = measureGeometry(modeRef.current) ?? detentsRef.current;
      if (cancelled) {
        const nearest = findNearestDetent(detents, currentYRef.current);
        commitDetent(nearest, 0, { animate });
        return;
      }
      const velocityY = computeReleaseVelocity(samples, releaseTime);
      const target = resolveTargetDetent({
        detents,
        currentY: currentYRef.current,
        startY: startSheetY,
        velocityY,
      });
      commitDetent(target, velocityY, { animate });
    };

    const dragTo = (
      active: Pick<
        ActiveTouch,
        "dragAnchorSheetY" | "dragAnchorFingerY" | "samples"
      >,
      pointerY: number,
      time: number,
    ) => {
      const detents = detentsRef.current;
      const rawY =
        active.dragAnchorSheetY + (pointerY - active.dragAnchorFingerY);
      const nextY = applyDragBounds(
        rawY,
        detents[0].y,
        detents[detents.length - 1].y,
      );
      const { sheetHeight, footerHeight } = geometryRef.current;
      if (
        modeRef.current === "list" &&
        isAboveCollapsedRevealThreshold(sheetHeight, footerHeight, nextY, 0.5)
      ) {
        revealListOnce(true);
      }
      applyY(nextY);
      active.samples = appendVelocitySample(active.samples, nextY, time);
    };

    const settleGesture = (
      active: Pick<
        ActiveTouch,
        "phase" | "caughtMidFlight" | "dragStartSheetY" | "samples"
      >,
      releaseTime: number,
      cancelled: boolean,
      animate = true,
    ) => {
      if (active.phase === "sheet-drag") {
        finishDrag(
          active.dragStartSheetY,
          active.samples,
          releaseTime,
          cancelled,
          animate,
        );
      } else if (active.caughtMidFlight) {
        pendingResyncRef.current = false;
        const detents = measureGeometry(modeRef.current) ?? detentsRef.current;
        const nearest = findNearestDetent(detents, currentYRef.current);
        commitDetent(nearest, 0, { animate });
      } else if (pendingResyncRef.current) {
        applyDeferredResync({ allowSpringRetarget: false });
      }
    };

    const abortActiveTouch = (animate = true) => {
      const active = activeTouchRef.current;
      activeTouchRef.current = null;
      if (!active) {
        return;
      }
      if (active.phase === "sheet-drag" || active.caughtMidFlight) {
        if (active.phase === "sheet-drag") {
          armClickSuppression();
        }
        pendingResyncRef.current = false;
        const detents = measureGeometry(modeRef.current) ?? detentsRef.current;
        const nearest = findNearestDetent(detents, currentYRef.current);
        commitDetent(nearest, 0, { animate });
      } else if (pendingResyncRef.current) {
        applyDeferredResync({ allowSpringRetarget: false });
      }
    };

    const onTouchStart = (event: TouchEvent) => {
      if (activePointerRef.current) {
        return;
      }
      clearClickSuppression();
      if (hiddenRef.current || event.touches.length !== 1) {
        abortActiveTouch();
        return;
      }
      measureGeometry(modeRef.current);
      const touch = event.touches[0];
      const point = readTouchPoint(touch);
      const caughtMidFlight = activeSpringRef.current !== null;
      const caughtSpringTarget = activeSpringRef.current?.targetName ?? null;
      if (caughtMidFlight) {
        interruptActiveSpring();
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
        abortActiveTouch();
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
          // Block WebKit from latching onto downward overscroll on the first 1-2 px
          // move while at scrollTop === 0 before the drag slop threshold is crossed.
          if (
            scroller.scrollTop <= 0 &&
            totalDy > 0 &&
            Math.abs(totalDy) >= Math.abs(totalDx) &&
            event.cancelable
          ) {
            event.preventDefault();
          }
          if (
            totalDy >= SCROLL_TOP_PULL_SLOP_PX &&
            Math.abs(totalDy) >= Math.abs(totalDx)
          ) {
            // Momentum may reach the top before the first move while native scrolling still owns it.
            if (scroller.scrollTop <= 0 && event.cancelable) {
              event.preventDefault();
              active.phase = "sheet-drag";
              active.dragAnchorFingerY =
                active.startY + SCROLL_TOP_PULL_SLOP_PX;
              active.dragAnchorSheetY = currentYRef.current;
            } else {
              if (currentYRef.current > 0) {
                applyY(0);
                finalizeSettledDetent("full");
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
              finalizeSettledDetent("full");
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
          active.dragAnchorFingerY = active.startY + Math.sign(totalDy) * slop;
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
        dragTo(active, touchY, resolveEventTime(event));
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      const active = activeTouchRef.current;
      if (!active) {
        return;
      }
      const stillDown =
        event.type !== "touchcancel" &&
        Array.from(event.touches).some((t) => t.identifier === active.id);
      if (stillDown) {
        return;
      }
      activeTouchRef.current = null;
      settleGesture(
        active,
        resolveEventTime(event),
        event.type === "touchcancel",
      );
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
        active.dragAnchorFingerY = active.startY + Math.sign(totalDy) * slop;
        active.dragAnchorSheetY = currentYRef.current;
      }

      dragTo(active, event.clientY, resolveEventTime(event));
    };

    const detachPointerListeners = () => {
      activePointerRef.current = null;
      detachPointerListenersRef.current = null;
      window.removeEventListener("pointermove", onWindowPointerMove);
      window.removeEventListener("pointerup", endPointerDrag);
      window.removeEventListener("pointercancel", endPointerDrag);
    };

    const endPointerDrag = (event: PointerEvent) => {
      const active = activePointerRef.current;
      if (!active || event.pointerId !== active.id) {
        return;
      }
      detachPointerListeners();
      settleGesture(
        active,
        resolveEventTime(event),
        event.type === "pointercancel",
      );
    };

    const onWindowBlur = (event: FocusEvent) => {
      if (event.target !== event.currentTarget) {
        return;
      }
      abortActiveTouch(false);
      const pointer = activePointerRef.current;
      if (pointer) {
        detachPointerListeners();
        settleGesture(pointer, resolveEventTime(event), true, false);
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      if (
        hiddenRef.current ||
        event.pointerType === "touch" ||
        event.button !== 0 ||
        activeTouchRef.current ||
        (activePointerRef.current &&
          activePointerRef.current.id !== event.pointerId)
      ) {
        return;
      }
      clearClickSuppression();
      const inHeader = isInsideHeader(event.target);
      const isAtFull =
        activeSpringRef.current === null &&
        detentNameRef.current === "full" &&
        currentYRef.current <= 1;
      // Keep text selection and scrollbar dragging usable inside full details on mouse.
      if (isAtFull && !inHeader) {
        return;
      }
      detachPointerListeners();
      measureGeometry(modeRef.current);
      const caughtMidFlight = activeSpringRef.current !== null;
      if (caughtMidFlight) {
        interruptActiveSpring();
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
      detachPointerListenersRef.current = detachPointerListeners;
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
    window.addEventListener("blur", onWindowBlur);
    sheetEl.addEventListener("pointerdown", onPointerDown);
    sheetEl.addEventListener("click", onClickCapture, { capture: true });

    return () => {
      sheetEl.removeEventListener("touchstart", onTouchStart);
      sheetEl.removeEventListener("touchmove", onTouchMove);
      sheetEl.removeEventListener("touchend", onTouchEnd);
      sheetEl.removeEventListener("touchcancel", onTouchEnd);
      window.removeEventListener("blur", onWindowBlur);
      sheetEl.removeEventListener("pointerdown", onPointerDown);
      sheetEl.removeEventListener("click", onClickCapture, { capture: true });
      detachPointerListeners();
    };
  }, [
    applyDeferredResync,
    applyY,
    armClickSuppression,
    clearClickSuppression,
    commitDetent,
    enabled,
    finalizeSettledDetent,
    interruptActiveSpring,
    measureGeometry,
    revealListOnce,
  ]);

  useEffect(() => {
    return () => {
      cancelSpring();
      clearClickSuppression();
      detachPointerListenersRef.current?.();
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
    setDetailScrollerEl,
    setListScrollerEl,
    currentDetent,
    isFull: currentDetent === "full",
    handleStepToggle,
    handleExpandFromCollapsed,
  };
}

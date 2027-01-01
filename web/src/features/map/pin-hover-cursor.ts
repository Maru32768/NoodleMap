import type { Map as MapLibreMap, MapMouseEvent, Point } from "maplibre-gl";
import type { HoveredPin } from "./hover-pin-overlay.ts";
import { shopFeatureAt } from "./shop-layers.ts";

export function createPinHoverCursor(
  map: MapLibreMap,
  isBusy: () => boolean,
  onHoverChange?: (hovered: HoveredPin | null) => void,
  namesAreTargets = false,
) {
  const canvas = map.getCanvas();
  let isHoveringPin = false;
  let hoveredPin: HoveredPin | null = null;
  let lastHoverPoint: Point | null = null;
  let pendingHoverPoint: Point | null = null;
  let hoverCursorRafId: number | null = null;

  const isSameHoveredPin = (a: HoveredPin | null, b: HoveredPin | null) =>
    a === b ||
    (a !== null &&
      b !== null &&
      a.id === b.id &&
      a.icon === b.icon &&
      a.lngLat[0] === b.lngLat[0] &&
      a.lngLat[1] === b.lngLat[1]);

  const setPinHoverState = (hovering: boolean, hovered: HoveredPin | null) => {
    if (isHoveringPin !== hovering) {
      isHoveringPin = hovering;
      canvas.style.cursor = hovering ? "pointer" : "";
    }
    if (!isSameHoveredPin(hoveredPin, hovered)) {
      hoveredPin = hovered;
      onHoverChange?.(hovered);
    }
  };

  const cancelPendingHoverCursorCheck = () => {
    if (hoverCursorRafId !== null) {
      window.cancelAnimationFrame(hoverCursorRafId);
      hoverCursorRafId = null;
    }
    pendingHoverPoint = null;
  };

  const resetPointer = () => {
    cancelPendingHoverCursorCheck();
    setPinHoverState(false, null);
  };

  const scheduleHoverCursorCheck = (point: Point) => {
    if (isBusy()) {
      return;
    }
    pendingHoverPoint = point;
    if (hoverCursorRafId !== null) {
      return;
    }
    hoverCursorRafId = window.requestAnimationFrame(() => {
      hoverCursorRafId = null;
      const queryPoint = pendingHoverPoint;
      pendingHoverPoint = null;
      if (!queryPoint || isBusy()) {
        return;
      }
      const top = shopFeatureAt(map, queryPoint, namesAreTargets);
      const rawId = top?.properties?.id;
      const rawIcon = top?.properties?.icon;
      let nextHovered: HoveredPin | null = null;
      if (
        typeof rawId === "string" &&
        typeof rawIcon === "string" &&
        top?.geometry.type === "Point"
      ) {
        const [lng, lat] = top.geometry.coordinates;
        nextHovered = { id: rawId, icon: rawIcon, lngLat: [lng, lat] };
      }
      setPinHoverState(Boolean(top), nextHovered);
    });
  };

  const refresh = () => {
    if (lastHoverPoint) {
      scheduleHoverCursorCheck(lastHoverPoint);
    }
  };

  const handleMapMouseMove = (e: MapMouseEvent) => {
    lastHoverPoint = e.point;
    scheduleHoverCursorCheck(e.point);
  };

  const handleMapMouseOut = () => {
    lastHoverPoint = null;
    resetPointer();
  };

  return {
    refresh,
    reset: resetPointer,
    cancel: cancelPendingHoverCursorCheck,
    handleMapMouseMove,
    handleMapMouseOut,
    remember(point: Point) {
      lastHoverPoint = point;
    },
  };
}

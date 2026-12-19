import type { Map as MapLibreMap, MapMouseEvent, Point } from "maplibre-gl";
import { SHOP_PINS_LAYER_ID } from "./shop-layers.ts";

export function createPinHoverCursor(map: MapLibreMap, isBusy: () => boolean) {
  const canvas = map.getCanvas();
  let isHoveringPin = false;
  let lastHoverPoint: Point | null = null;
  let pendingHoverPoint: Point | null = null;
  let hoverCursorRafId: number | null = null;

  const setPinHoverCursor = (hovering: boolean) => {
    if (isHoveringPin === hovering) {
      return;
    }
    isHoveringPin = hovering;
    canvas.style.cursor = hovering ? "pointer" : "";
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
    setPinHoverCursor(false);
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
      if (!queryPoint || isBusy() || !map.getLayer(SHOP_PINS_LAYER_ID)) {
        return;
      }
      const features = map.queryRenderedFeatures(queryPoint, {
        layers: [SHOP_PINS_LAYER_ID],
      });
      setPinHoverCursor(features.length > 0);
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

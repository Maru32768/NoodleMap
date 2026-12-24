import type { Map as MapLibreMap, MapMouseEvent, Point } from "maplibre-gl";
import { SHOP_PINS_LAYER_ID } from "./shop-layers.ts";

export function createPinHoverCursor(
  map: MapLibreMap,
  isBusy: () => boolean,
  onHoverChange?: (hoveredId: string | null) => void,
) {
  const canvas = map.getCanvas();
  let isHoveringPin = false;
  let hoveredShopId: string | null = null;
  let lastHoverPoint: Point | null = null;
  let pendingHoverPoint: Point | null = null;
  let hoverCursorRafId: number | null = null;

  const setPinHoverState = (hovering: boolean, shopId: string | null) => {
    if (isHoveringPin !== hovering) {
      isHoveringPin = hovering;
      canvas.style.cursor = hovering ? "pointer" : "";
    }
    if (hoveredShopId !== shopId) {
      hoveredShopId = shopId;
      onHoverChange?.(shopId);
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
      if (!queryPoint || isBusy() || !map.getLayer(SHOP_PINS_LAYER_ID)) {
        return;
      }
      const features = map.queryRenderedFeatures(queryPoint, {
        layers: [SHOP_PINS_LAYER_ID],
      });
      const rawId = features[0]?.properties?.id;
      const nextHoveredId = typeof rawId === "string" ? rawId : null;
      setPinHoverState(features.length > 0, nextHoveredId);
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

import type { Map as MapLibreMap, MapMouseEvent, Point } from "maplibre-gl";
import type { HoveredPin } from "./hover-pin-overlay.ts";
import { SHOP_PINS_LAYER_ID } from "./shop-layers.ts";

export function createPinHoverCursor(
  map: MapLibreMap,
  isBusy: () => boolean,
  onHoverChange?: (hovered: HoveredPin | null) => void,
) {
  const canvas = map.getCanvas();
  let isHoveringPin = false;
  let hoveredShopId: string | null = null;
  let lastHoverPoint: Point | null = null;
  let pendingHoverPoint: Point | null = null;
  let hoverCursorRafId: number | null = null;

  const setPinHoverState = (hovering: boolean, hovered: HoveredPin | null) => {
    if (isHoveringPin !== hovering) {
      isHoveringPin = hovering;
      canvas.style.cursor = hovering ? "pointer" : "";
    }
    const nextId = hovered?.id ?? null;
    if (hoveredShopId !== nextId) {
      hoveredShopId = nextId;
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
      if (!queryPoint || isBusy() || !map.getLayer(SHOP_PINS_LAYER_ID)) {
        return;
      }
      const features = map.queryRenderedFeatures(queryPoint, {
        layers: [SHOP_PINS_LAYER_ID],
      });
      const top = features[0];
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
      setPinHoverState(features.length > 0, nextHovered);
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

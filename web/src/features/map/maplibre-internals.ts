import type maplibregl from "maplibre-gl";
import type { Map as MapLibreMap } from "maplibre-gl";
import { MOUSE_PAN_CLICK_TOLERANCE_PX } from "./drag-inertia.ts";

type MapLibreInternalInertia = MapLibreMap & {
  handlers?: { _inertia?: { clear?: () => void } };
  _stop?: (allowGestures?: boolean) => void;
};

export function clearBuiltinInertia(
  map: MapLibreMap,
  preserveActiveGestures: boolean,
) {
  if (!preserveActiveGestures) {
    if (!map.isMoving() && !map.isEasing()) {
      map.stop();
    }
    return;
  }
  // Clearing _inertia directly keeps TouchPanHandler active when one finger lifts
  // after a symmetric pinch and the remaining finger continues panning.
  const internalMap = map as MapLibreInternalInertia;
  if (typeof internalMap.handlers?._inertia?.clear === "function") {
    internalMap.handlers._inertia.clear();
    return;
  }
  queueMicrotask(() => {
    if (map.isEasing()) {
      internalMap._stop?.(true);
    }
  });
}

type MapLibreInternalMousePan = {
  _clickTolerance?: number;
  _lastPoint?: maplibregl.Point;
  _moved?: boolean;
  mousedown?: (e: MouseEvent, point: maplibregl.Point) => unknown;
  mousemoveWindow?: (e: MouseEvent, point: maplibregl.Point) => unknown;
  mouseup?: (e: MouseEvent) => unknown;
  reset?: (e?: MouseEvent) => void;
};

type MapLibreInternalDragPan = {
  dragPan?: {
    _mousePan?: MapLibreInternalMousePan;
  };
};

export function configureMousePanTolerance(map: MapLibreMap): boolean {
  const mousePan = (map as unknown as MapLibreInternalDragPan).dragPan
    ?._mousePan;
  if (!mousePan || typeof mousePan._clickTolerance !== "number") {
    return false;
  }
  const origMouseDown = mousePan.mousedown;
  const origMouseMoveWindow = mousePan.mousemoveWindow;
  const origMouseUp = mousePan.mouseup;
  const origReset = mousePan.reset;
  if (
    typeof origMouseDown !== "function" ||
    typeof origMouseMoveWindow !== "function" ||
    typeof origMouseUp !== "function" ||
    typeof origReset !== "function"
  ) {
    return false;
  }

  const clickSuppressTolerance = Math.max(
    mousePan._clickTolerance,
    MOUSE_PAN_CLICK_TOLERANCE_PX,
  );
  mousePan._clickTolerance = MOUSE_PAN_CLICK_TOLERANCE_PX;

  let startPoint: maplibregl.Point | null = null;
  let exceededClickTolerance = false;

  // Pan immediately at 1 CSS px, while deferring DragHandler's DOM.suppressClick()
  // until cursor travel reaches MapLibre's 3 px click tolerance so 1-2 px pin clicks still open.
  mousePan.mousedown = function (e, point) {
    const hadActiveStart = Boolean(this._lastPoint);
    const result = origMouseDown.call(this, e, point);
    if (!hadActiveStart && this._lastPoint) {
      startPoint = point;
      exceededClickTolerance = false;
    }
    return result;
  };
  mousePan.mousemoveWindow = function (e, point) {
    if (startPoint && point.dist(startPoint) >= clickSuppressTolerance) {
      exceededClickTolerance = true;
    }
    return origMouseMoveWindow.call(this, e, point);
  };
  mousePan.mouseup = function (e) {
    if (!exceededClickTolerance && e.button === 0) {
      this._moved = false;
    }
    return origMouseUp.call(this, e);
  };
  mousePan.reset = function (e) {
    startPoint = null;
    exceededClickTolerance = false;
    return origReset.call(this, e);
  };
  return true;
}

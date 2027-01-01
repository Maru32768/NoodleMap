import type { Map as MapLibreMap } from "maplibre-gl";
import {
  getCachedPinImage,
  PIN_HOVER_SCALE,
  PIN_IMAGE_HEIGHT,
  PIN_IMAGE_PIXEL_RATIO,
  PIN_IMAGE_WIDTH,
} from "./shop-pin-images.ts";

export interface HoveredPin {
  id: string;
  icon: string;
  lngLat: [number, number];
}

/**
 * Renders the single hovered shop pin on a lightweight DOM canvas instead of
 * calling MapLibre's `setFilter` on a symbol layer (which triggers a worker
 * tile reload and a full global symbol placement pass on every hover change).
 */
export function createHoverPinOverlay(map: MapLibreMap) {
  let disposed = false;
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let renderedIcon: string | null = null;
  let visible = false;

  const ensureCanvas = () => {
    if (canvas) {
      return canvas;
    }
    const el = document.createElement("canvas");
    el.className = "nm-hover-pin";
    el.width = PIN_IMAGE_WIDTH * PIN_IMAGE_PIXEL_RATIO;
    el.height = PIN_IMAGE_HEIGHT * PIN_IMAGE_PIXEL_RATIO;
    el.setAttribute("aria-hidden", "true");
    ctx = el.getContext("2d");
    map.getCanvasContainer().appendChild(el);
    canvas = el;
    return el;
  };

  const hide = () => {
    if (!visible || !canvas) {
      return;
    }
    visible = false;
    canvas.style.opacity = "0";
  };

  const setHovered = (target: HoveredPin | null) => {
    if (disposed || !target) {
      hide();
      return;
    }
    const image = getCachedPinImage(target.icon);
    if (!image) {
      hide();
      return;
    }
    const el = ensureCanvas();
    if (ctx && renderedIcon !== target.icon) {
      ctx.putImageData(image, 0, 0);
      renderedIcon = target.icon;
    }
    const pt = map.project(target.lngLat);
    // Match MapLibre's icon-anchor: "bottom" (horizontally centered, bottom edge on coordinate).
    const x = pt.x - PIN_IMAGE_WIDTH / 2;
    const y = pt.y - PIN_IMAGE_HEIGHT;
    el.style.transform = `translate3d(${x}px, ${y}px, 0) scale(${PIN_HOVER_SCALE})`;
    if (!visible) {
      visible = true;
      el.style.opacity = "1";
    }
  };

  map.on("movestart", hide);

  return {
    setHovered,
    hide,
    dispose() {
      disposed = true;
      map.off("movestart", hide);
      canvas?.remove();
      canvas = null;
      ctx = null;
      renderedIcon = null;
      visible = false;
    },
  };
}

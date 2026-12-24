import { Evented, type Map as MapLibreMap, Point } from "maplibre-gl";
import { describe, expect, it, vi } from "vitest";
import { createHoverPinOverlay } from "./hover-pin-overlay.ts";
import { ensurePinImages, getPinImageId } from "./shop-pin-images.ts";

describe("createHoverPinOverlay", () => {
  it("positions a single reusable canvas overlay on hover and hides on movestart/null/dispose", async () => {
    const canvasContainer = document.createElement("div");
    const events = new Evented();
    const fakeMap = Object.assign(events, {
      getCanvasContainer: () => canvasContainer,
      project: ([lng, lat]: [number, number]) => new Point(lng * 2, lat * 3),
      hasImage: () => false,
      addImage: vi.fn(),
      updateImage: vi.fn(),
    }) as unknown as MapLibreMap;

    // Seed cached pin images cleanly via jsdom-safe stubbed Image.decode & Canvas 2D.
    const origDecode = HTMLImageElement.prototype.decode;
    const origGetContext = HTMLCanvasElement.prototype.getContext;
    const putImageData = vi.fn();
    HTMLImageElement.prototype.decode = vi.fn().mockResolvedValue(undefined);
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      setTransform: vi.fn(),
      clearRect: vi.fn(),
      scale: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      closePath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      bezierCurveTo: vi.fn(),
      quadraticCurveTo: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      stroke: vi.fn(),
      drawImage: vi.fn(),
      fillText: vi.fn(),
      getImageData: () => ({ width: 76, height: 92, data: new Uint8ClampedArray(4) }),
      putImageData,
    })) as unknown as typeof HTMLCanvasElement.prototype.getContext;

    try {
      await ensurePinImages(fakeMap, () => false);
      const overlay = createHoverPinOverlay(fakeMap);
      const icon = getPinImageId("eaten", "ramen", true, false);

      overlay.setHovered({ id: "shop-1", icon, lngLat: [100, 50] });
      const el = canvasContainer.querySelector("canvas.nm-hover-pin") as HTMLCanvasElement;
      expect(el).not.toBeNull();
      expect(el.style.opacity).toBe("1");
      expect(el.style.transform).toBe("translate3d(181px, 104px, 0) scale(1.15)");
      expect(putImageData).toHaveBeenCalledOnce();

      // Re-hovering another pin with the same icon reuses the canvas pixels.
      overlay.setHovered({ id: "shop-2", icon, lngLat: [120, 60] });
      expect(putImageData).toHaveBeenCalledOnce();
      expect(el.style.transform).toBe("translate3d(221px, 134px, 0) scale(1.15)");

      // Map movement hides immediately without removing the element.
      events.fire("movestart");
      expect(el.style.opacity).toBe("0");

      overlay.setHovered({ id: "shop-2", icon, lngLat: [120, 60] });
      expect(el.style.opacity).toBe("1");
      overlay.setHovered(null);
      expect(el.style.opacity).toBe("0");

      overlay.dispose();
      expect(canvasContainer.querySelector("canvas.nm-hover-pin")).toBeNull();
    } finally {
      HTMLImageElement.prototype.decode = origDecode;
      HTMLCanvasElement.prototype.getContext = origGetContext;
    }
  });
});

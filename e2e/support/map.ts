import type { Page } from "@playwright/test";

const FRAME_MS = 16;

export const SEARCH_STATE_STORAGE_KEY = "noodle-map:search-state:v1";

/**
 * Stops the page's clock so that a map gesture and its glide run on frames the
 * test steps through. On a slow runner one software-rendered WebGL frame takes
 * longer than the 115 ms pause that cancels inertia, so real time cannot tell a
 * flick from a held drag. Needs `page.clock.install()` before the page loads.
 */
export async function pauseMapClock(page: Page) {
  const now = await page.evaluate(() => Date.now());
  // Ahead of now, because the page's clock keeps running until it is paused.
  await page.clock.pauseAt(now + 10_000);

  const frames = (count = 1) => page.clock.runFor(FRAME_MS * count);
  return {
    frames,
    hold: (ms: number) => page.clock.runFor(ms),
    /** Ends a glide by jumping past it, without rendering each of its frames. */
    settle: async () => {
      // The release itself, and the glide it starts, each need a frame first.
      await frames(3);
      await page.clock.fastForward(5_000);
      await frames(3);
    },
    resume: () => page.clock.resume(),
  };
}

export function readSavedView(page: Page) {
  return page.evaluate((key) => {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      mapView?: { center?: [number, number]; zoom?: number };
    };
    const center = parsed.mapView?.center;
    const zoom = parsed.mapView?.zoom;
    if (!center || typeof zoom !== "number") return null;
    return { lat: center[0], lng: center[1], zoom };
  }, SEARCH_STATE_STORAGE_KEY);
}

export function nextFrames(page: Page, count = 1) {
  return page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        let left = n;
        const step = () => {
          left -= 1;
          if (left <= 0) {
            resolve();
            return;
          }
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

function exposeMapObject(
  page: Page,
  kind: "map" | "handle",
  globalName: "__testMap" | "__testMapHandle",
) {
  return page.evaluate(
    ({ targetKind, name }) => {
      const el = document.querySelector(".nm-maplibre")!;
      const key = Object.keys(el).find((k) => k.startsWith("__reactFiber$"))!;
      let fiber = (el as unknown as Record<string, any>)[key];
      while (fiber) {
        let hook = fiber.memoizedState;
        while (hook) {
          const cur = hook.memoizedState?.current;
          const matches =
            targetKind === "map"
              ? cur &&
                typeof cur.getZoom === "function" &&
                typeof cur.project === "function"
              : cur &&
                typeof cur.panTo === "function" &&
                typeof cur.requestUserLocationTracking === "function";
          if (matches) {
            (window as unknown as Record<string, any>)[name] = cur;
            return;
          }
          hook = hook.next;
        }
        fiber = fiber.return;
      }
      throw new Error(
        targetKind === "map"
          ? "MapLibre map not found"
          : "MapHandle not found",
      );
    },
    { targetKind: kind, name: globalName },
  );
}

/** Puts the page's MapLibre map, which the app does not expose, on `window.__testMap`. */
export function exposeMap(page: Page) {
  return exposeMapObject(page, "map", "__testMap");
}

/** Puts the page's imperative MapHandle on `window.__testMapHandle`. */
export function exposeMapHandle(page: Page) {
  return exposeMapObject(page, "handle", "__testMapHandle");
}

import type { Page } from "@playwright/test";

const FRAME_MS = 16;

/**
 * Stops the page's clock so that a map gesture and its glide run on frames the
 * test steps through. On a slow runner one software-rendered WebGL frame takes
 * longer than the 115 ms pause that cancels inertia, so real time cannot tell a
 * flick from a held drag. Needs `page.clock.install()` before the page loads.
 */
export async function pauseMapClock(page: Page) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 1_000);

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

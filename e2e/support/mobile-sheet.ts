import type { Page } from "@playwright/test";
import { expect } from "./fixtures.ts";

/**
 * Waits until the mobile sheet settles at its peek detent.
 */
export async function waitForSheetPeek(page: Page) {
  const header = page.locator('[data-mobile-sheet="header"]');
  let previousY: number | undefined;
  await expect
    .poll(
      async () => {
        const y = (await header.boundingBox())?.y;
        const still = y !== undefined && y === previousY;
        previousY = y;
        // The peek is about 190px tall, footer included; collapsed is 112px.
        const visible = page.viewportSize()!.height - (y ?? 0);
        return still && visible > 150 && visible < 260;
      },
      { intervals: [100] },
    )
    .toBe(true);
}

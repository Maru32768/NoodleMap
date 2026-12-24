import type { Page } from "@playwright/test";
import { expect } from "./fixtures.ts";

/**
 * Waits until the mobile sheet rests at its peek. It opens fully before settling there, so a click
 * on a button in the still-moving sheet can miss it.
 */
export async function waitForSheetPeek(page: Page) {
  const header = page.locator(".react-modal-sheet-header-container");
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

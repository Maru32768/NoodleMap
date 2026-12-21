import { waitFor } from "@testing-library/react";
import { expect } from "vitest";

/** The focused element, when it is one jest-dom can look for. */
const focused = () =>
  document.activeElement instanceof HTMLElement ? document.activeElement : null;

/**
 * The dialog around `element` (or `element` itself), once it reacts to input.
 * zag starts tracking an open dialog in an animation frame after it renders.
 * Until then Escape does nothing, a dialog over another one inherits the body's
 * `pointer-events: none`, and a dialog opened from it ends up `aria-hidden`.
 * A fixed number of frames can fall short on a loaded machine, so this waits
 * for the focus trap to move focus into the dialog.
 */
export async function readyDialog(element: HTMLElement) {
  const dialog = element.closest<HTMLElement>("[role=dialog]");
  if (!dialog) {
    throw new Error("the element is not in a dialog");
  }
  await waitFor(() => expect(dialog).toContainElement(focused()));
  return dialog;
}

import { toaster } from "@/components/ui/toaster.tsx";
import { toastError } from "@/utils/toast.ts";
import type { BoxProps } from "@chakra-ui/react";
import type React from "react";
import { useCallback, useEffect, useRef } from "react";

export const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE_PX = 10;

// Fallback for browsers where navigator.clipboard.writeText is unavailable or rejected.
// Mounts inside the active dialog container (when any) so FocusTrap does not steal focus.
function copyWithExecCommand(text: string, container: Element): boolean {
  const previousActive =
    document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  container.appendChild(textarea);
  textarea.focus({ preventScroll: true });
  textarea.select();
  try {
    return typeof document.execCommand === "function"
      ? document.execCommand("copy")
      : false;
  } catch {
    return false;
  } finally {
    textarea.remove();
    previousActive?.focus({ preventScroll: true });
  }
}

async function writeToClipboard(
  text: string,
  container: Element,
): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback.
    }
  }
  return copyWithExecCommand(text, container);
}

/**
 * Returns Chakra Box props that copy `text` to the clipboard when the element
 * is long-pressed (500 ms without moving more than 10 px).
 *
 * Touch browsers (notably iOS Safari) grant transient user activation on
 * `pointerup`, not `pointerdown`, so touch presses mark the long press ready at
 * 500 ms and execute the clipboard write inside `pointerup`.
 */
export function useLongPressCopy(
  text: string | undefined,
  options?: {
    delayMs?: number;
    successMessage?: string;
    errorMessage?: string;
  },
): Pick<
  BoxProps,
  | "onPointerDown"
  | "onPointerMove"
  | "onPointerUp"
  | "onPointerCancel"
  | "onPointerLeave"
  | "onContextMenu"
  | "title"
  | "css"
> {
  const value = text?.trim() || "";
  const copyable = value.length > 0;
  const delayMs = options?.delayMs ?? LONG_PRESS_MS;
  const successMessage = options?.successMessage ?? "店名をコピーしました";
  const errorMessage = options?.errorMessage ?? "店名をコピーできませんでした";

  const timerRef = useRef<number | null>(null);
  const activePointerRef = useRef<{
    id: number;
    x: number;
    y: number;
    pointerType: string;
    container: Element;
    readyToCopy: boolean;
  } | null>(null);
  // Suppresses the browser contextmenu that touch browsers fire on long press.
  const suppressContextMenuRef = useRef(false);

  const performCopy = useCallback(
    (copyText: string, container: Element) => {
      void writeToClipboard(copyText, container).then((copied) => {
        if (copied) {
          toaster.success({ description: successMessage });
        } else {
          toastError({ title: errorMessage });
        }
      });
    },
    [errorMessage, successMessage],
  );

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    activePointerRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      cancel();
    };
  }, [cancel, value]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (!copyable) {
        return;
      }
      if (e.pointerType === "mouse" && e.button !== 0) {
        return;
      }
      if (activePointerRef.current !== null) {
        cancel();
        return;
      }
      suppressContextMenuRef.current = false;
      const container =
        e.currentTarget.closest('[role="dialog"]') ?? document.body;
      activePointerRef.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        pointerType: e.pointerType,
        container,
        readyToCopy: false,
      };
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const active = activePointerRef.current;
        if (!active) {
          return;
        }
        if (active.pointerType === "mouse") {
          activePointerRef.current = null;
          performCopy(value, active.container);
          return;
        }
        // Touch/pen: defer clipboard write to pointerup so Safari grants user activation.
        active.readyToCopy = true;
        suppressContextMenuRef.current = true;
        navigator.vibrate?.(10);
      }, delayMs);
    },
    [cancel, copyable, delayMs, performCopy, value],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const active = activePointerRef.current;
      if (!active || active.id !== e.pointerId || active.readyToCopy) {
        return;
      }
      if (
        Math.hypot(e.clientX - active.x, e.clientY - active.y) >
        MOVE_TOLERANCE_PX
      ) {
        cancel();
      }
    },
    [cancel],
  );

  const onPointerUp = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const active = activePointerRef.current;
      if (!active || active.id !== e.pointerId) {
        return;
      }
      const { readyToCopy, container } = active;
      cancel();
      if (readyToCopy) {
        performCopy(value, container);
      }
    },
    [cancel, performCopy, value],
  );

  const onPointerCancel = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (activePointerRef.current?.id === e.pointerId) {
        cancel();
      }
    },
    [cancel],
  );

  const onPointerLeave = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (
        activePointerRef.current?.id === e.pointerId &&
        e.pointerType === "mouse"
      ) {
        cancel();
      }
    },
    [cancel],
  );

  const onContextMenu = useCallback((e: React.MouseEvent<HTMLElement>) => {
    // Block the native touch long-press menu while a touch press is in flight
    // or right after the long-press copy triggered; keep desktop right-click intact.
    if (
      suppressContextMenuRef.current ||
      activePointerRef.current?.pointerType === "touch"
    ) {
      e.preventDefault();
      suppressContextMenuRef.current = false;
    }
  }, []);

  if (!copyable) {
    return {};
  }

  return {
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerLeave,
    onContextMenu,
    title: "長押しで店名をコピー",
    // Disable text selection only on coarse-pointer (touch) devices so desktop users can still select text.
    css: {
      "@media (pointer: coarse)": {
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
      },
    },
  };
}

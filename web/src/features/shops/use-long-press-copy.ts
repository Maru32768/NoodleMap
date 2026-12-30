import { toaster } from "@/components/ui/toaster.tsx";
import { toastError } from "@/utils/toast.ts";
import type { BoxProps } from "@chakra-ui/react";
import type React from "react";
import { useCallback, useEffect, useRef } from "react";

export const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE_PX = 10;
const HELD_ATTRIBUTE = "data-long-press-held";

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

type Press = {
  id: number;
  x: number;
  y: number;
  pointerType: string;
  element: HTMLElement;
  container: Element;
  readyToCopy: boolean;
  thresholdWrite?: Promise<boolean>;
  copied: boolean;
};

/**
 * Returns Chakra Box props that copy `text` to the clipboard as soon as the
 * element has been held for 500 ms without moving more than 10 px.
 *
 * A touch press that reaches 500 ms dims the element until release. It gets no
 * user activation until `pointerup`, so browsers that require one for clipboard
 * writes (such as Safari) refuse the write at 500 ms; there the dim tells the
 * user to let go, and the copy runs again inside `pointerup`.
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
  const activePointerRef = useRef<Press | null>(null);
  // Suppresses the browser contextmenu that touch browsers fire on long press.
  const suppressContextMenuRef = useRef(false);

  // A press can write twice: at the threshold and again on pointerup.
  const settle = useCallback(
    (press: Press, copied: boolean) => {
      if (press.copied) {
        return;
      }
      press.copied = copied;
      if (copied) {
        toaster.success({ description: successMessage });
      } else {
        toastError({ title: errorMessage });
      }
    },
    [errorMessage, successMessage],
  );

  const performCopy = useCallback(
    (press: Press) => {
      // A failure waits for the threshold write, which may still succeed.
      void writeToClipboard(value, press.container).then(async (copied) =>
        settle(press, copied || (await press.thresholdWrite) === true),
      );
    },
    [settle, value],
  );

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    activePointerRef.current?.element.removeAttribute(HELD_ATTRIBUTE);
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
        element: e.currentTarget,
        container,
        readyToCopy: false,
        copied: false,
      };
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        const active = activePointerRef.current;
        if (!active) {
          return;
        }
        if (active.pointerType === "mouse") {
          activePointerRef.current = null;
          performCopy(active);
          return;
        }
        active.readyToCopy = true;
        active.element.setAttribute(HELD_ATTRIBUTE, "");
        suppressContextMenuRef.current = true;
        navigator.vibrate?.(10);
        // Skips the execCommand fallback, which moves focus mid-press; pointerup retries a refusal.
        active.thresholdWrite = navigator.clipboard
          ? navigator.clipboard.writeText(value).then(
              () => true,
              () => false,
            )
          : Promise.resolve(false);
        void active.thresholdWrite.then(
          (copied) => copied && settle(active, true),
        );
      }, delayMs);
    },
    [cancel, copyable, delayMs, performCopy, settle, value],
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
      cancel();
      if (active.readyToCopy && !active.copied) {
        performCopy(active);
      }
    },
    [cancel, performCopy],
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
      // Only touch is captured implicitly; a mouse or pen lifted elsewhere sends no pointerup here.
      if (
        activePointerRef.current?.id === e.pointerId &&
        e.pointerType !== "touch"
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
      "&[data-long-press-held]": { opacity: 0.5 },
      "@media (pointer: coarse)": {
        userSelect: "none",
        WebkitUserSelect: "none",
        WebkitTouchCallout: "none",
      },
    },
  };
}

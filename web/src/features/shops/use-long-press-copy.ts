import { toaster } from "@/components/ui/toaster.tsx";
import { toastError } from "@/utils/toast.ts";
import type { BoxProps } from "@chakra-ui/react";
import type React from "react";
import { useCallback, useEffect, useRef } from "react";

export const LONG_PRESS_MS = 500;
const MOVE_TOLERANCE_PX = 10;

// Fallback for browsers (e.g. Safari) where async clipboard.writeText inside a
// setTimeout loses transient user activation.
function copyWithExecCommand(text: string): boolean {
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";
  document.body.appendChild(textarea);
  textarea.select();
  try {
    return typeof document.execCommand === "function"
      ? document.execCommand("copy")
      : false;
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

async function writeToClipboard(text: string): Promise<boolean> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback.
    }
  }
  return copyWithExecCommand(text);
}

/**
 * Returns Chakra Box props that copy `text` to the clipboard when the element
 * is long-pressed (500 ms without moving more than 10 px).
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
  | "userSelect"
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
  } | null>(null);
  // Suppresses the browser contextmenu that mobile browsers fire on long press.
  const suppressContextMenuRef = useRef(false);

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
      activePointerRef.current = {
        id: e.pointerId,
        x: e.clientX,
        y: e.clientY,
        pointerType: e.pointerType,
      };
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        activePointerRef.current = null;
        suppressContextMenuRef.current = true;
        void writeToClipboard(value).then((copied) => {
          if (copied) {
            navigator.vibrate?.(10);
            toaster.success({ description: successMessage });
          } else {
            toastError({ title: errorMessage });
          }
        });
      }, delayMs);
    },
    [cancel, copyable, delayMs, errorMessage, successMessage, value],
  );

  const onPointerMove = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      const active = activePointerRef.current;
      if (!active || active.id !== e.pointerId) {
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
      if (activePointerRef.current?.id === e.pointerId) {
        cancel();
      }
    },
    [cancel],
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
    // or right after the long-press copy succeeded; keep desktop right-click intact.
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
    userSelect: "none",
    css: { WebkitTouchCallout: "none" },
  };
}

"use client";

import {
  Toaster as ChakraToaster,
  Portal,
  Spinner,
  Stack,
  Text,
  Toast,
  createToaster,
} from "@chakra-ui/react";
import { useRef } from "react";

export const toaster = createToaster({
  placement: "bottom-end",
  pauseOnPageIdle: true,
  // Above the phone-width tab bar, which a toast would otherwise cover.
  offsets: {
    top: "1rem",
    right: "1rem",
    bottom: "calc(var(--nm-footer-h) + 1rem)",
    left: "1rem",
  },
});

const SWIPE_DISMISS_PX = 48;

/** A toast that a rightward swipe or drag dismisses; without `onSwipe`, a plain toast. */
function SwipeableToastRoot({
  onSwipe,
  ...props
}: Toast.RootProps & { onSwipe?: () => void }) {
  const start = useRef<{ x: number; pointerId: number } | null>(null);
  if (!onSwipe) {
    return <Toast.Root {...props} />;
  }
  return (
    <Toast.Root
      {...props}
      // Keeps horizontal swipes from the browser, and mouse drags from selecting text.
      touchAction="pan-y"
      userSelect="none"
      css={{ "& code": { userSelect: "text" } }}
      onPointerDown={(e) => {
        // A press on a button must stay a click, and the error code stays selectable.
        if (e.button !== 0 || (e.target as Element).closest("button, code")) {
          return;
        }
        start.current = { x: e.clientX, pointerId: e.pointerId };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (start.current?.pointerId !== e.pointerId) {
          return;
        }
        const dx = Math.max(0, e.clientX - start.current.x);
        e.currentTarget.style.transform = `translateX(${dx}px)`;
      }}
      onPointerUp={(e) => {
        if (start.current?.pointerId !== e.pointerId) {
          return;
        }
        const dx = e.clientX - start.current.x;
        start.current = null;
        // A dismissed toast fades out from where it was dragged.
        if (dx >= SWIPE_DISMISS_PX) {
          onSwipe();
        } else {
          e.currentTarget.style.transform = "";
        }
      }}
      onPointerCancel={(e) => {
        start.current = null;
        e.currentTarget.style.transform = "";
      }}
    />
  );
}

export const Toaster = () => {
  return (
    <Portal>
      <ChakraToaster toaster={toaster} insetInline={{ mdDown: "4" }}>
        {(toast) => (
          <SwipeableToastRoot
            width={{ md: "sm" }}
            onSwipe={
              toast.id && toast.type !== "loading"
                ? () => toaster.dismiss(toast.id)
                : undefined
            }
          >
            {toast.type === "loading" ? (
              <Spinner size="sm" color="blue.solid" />
            ) : (
              <Toast.Indicator />
            )}
            <Stack gap="1" flex="1" maxWidth="100%">
              {toast.title && <Toast.Title>{toast.title}</Toast.Title>}
              {toast.description && (
                <Toast.Description>{toast.description}</Toast.Description>
              )}
              {typeof toast.meta?.apiErrorCode === "string" && (
                <Text as="code" fontSize="xs" overflowWrap="anywhere">
                  {toast.meta.apiErrorCode}
                </Text>
              )}
            </Stack>
            {toast.action && (
              <Toast.ActionTrigger>{toast.action.label}</Toast.ActionTrigger>
            )}
            {toast.type !== "loading" && (
              <Toast.CloseTrigger aria-label="通知を消す" />
            )}
          </SwipeableToastRoot>
        )}
      </ChakraToaster>
    </Portal>
  );
};
